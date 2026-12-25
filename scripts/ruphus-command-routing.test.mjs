import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { commandForBeanUpdate, createSaveIds, PROTECTED_KEYS, recipelessGrindUpdate, slotlessRecipeUpdate, splitProtectedRecipeUpdates } from '../src/lib/recipeCommands.js';
import { generateV60Recipe } from '../src/lib/v60Adapter.js';
import { generateV60IcedRecipe } from '../src/lib/v60IcedAdapter.js';

const recipe = generateV60Recipe({}, { dose: 15 });
const iced = generateV60IcedRecipe({}, { dose: 15 });
const bean = { id: 'bean-1', handBrewRecipe: recipe, handBrewRecipes: { v60: recipe }, handBrewIcedRecipes: { v60: iced }, aidenRecipe: { method: 'aiden', device: 'aiden', mode: 'hot' }, activeRevisionIds: {} };

test('every protected writer shape resolves to a canonical command mode', () => {
  assert.equal(commandForBeanUpdate(bean, { aidenGrind: { singleServe: 5 } }).mode, 'set_aiden_grind');
  assert.equal(commandForBeanUpdate(bean, { aidenGrind: { singleServe: 5 }, aidenLink: 'https://example.test' }).mode, 'set_aiden_grind');
  assert.equal(commandForBeanUpdate(bean, { aidenRecipe: bean.aidenRecipe, aidenGrind: { singleServe: 5 }, aidenLink: null }).mode, 'replace_active_recipe');
  assert.equal(commandForBeanUpdate(bean, { aidenLink: 'https://example.test', aidenUsedRelay: false }).mode, 'set_aiden_link');
  assert.equal(commandForBeanUpdate(bean, { 'handBrewRecipe.userCoffeeGrams': 16, 'handBrewRecipes.v60.userCoffeeGrams': 16 }).mode, 'set_dose');
  assert.equal(commandForBeanUpdate(bean, { 'handBrewIcedRecipes.v60': iced }).slotKey, 'v60_iced');
  assert.equal(commandForBeanUpdate(bean, { handBrewRecipe: recipe, 'handBrewRecipes.v60': recipe }).mode, 'replace_active_recipe');
  for (const key of ['aidenRecipe', 'aidenGrind', 'aidenLink', 'aidenIcedLink', 'activeRevisionIds', 'recipeProvenance', 'handBrewRecipes', 'handBrewIcedRecipes', 'handBrewRecipe']) assert.ok(PROTECTED_KEYS.has(key));
});

test('the app update seam intercepts protected fields before direct Firestore update', async () => {
  const source = await readFile(new URL('../src/hooks/useAppData.js', import.meta.url), 'utf8');
  assert.match(source, /if \(!directUpdate && isProtectedRecipeUpdate\(updates\)\)/);
  assert.match(source, /executeRecipeCommand\(/);
  assert.match(source, /await updateDoc\(beanRef/);
  assert.ok(source.indexOf('isProtectedRecipeUpdate(updates)') < source.indexOf('await updateDoc(beanRef'));
});

test('only a whole recipe for a brewer without a slot skips the command', () => {
  const chemex = { device: 'chemex', coffeeGrams: 30, waterGrams: 480, technique: undefined };
  const save = { handBrewRecipe: chemex, 'handBrewRecipes.chemex': chemex };
  const written = { device: 'chemex', coffeeGrams: 30, waterGrams: 480 };
  assert.deepEqual(slotlessRecipeUpdate(bean, save), { handBrewRecipe: written, 'handBrewRecipes.chemex': written });
  // An old bean can keep its V60 recipe only in the flat field.
  assert.deepEqual(slotlessRecipeUpdate({ handBrewRecipe: recipe }, save), { 'handBrewRecipes.chemex': written });
  assert.deepEqual(slotlessRecipeUpdate({ handBrewRecipe: { coffeeGrams: 15 } }, save), { 'handBrewRecipes.chemex': written });
  for (const other of [
    { handBrewRecipe: recipe, 'handBrewRecipes.v60': recipe },
    { ...save, 'handBrewRecipes.v60': recipe },
    { ...save, 'handBrewIcedRecipes.v60': iced },
    { ...save, handBrewRecipe: recipe },
    { ...save, activeRevisionIds: {} },
    { ...save, recipeProvenance: {} },
    { ...save, aidenRecipe: bean.aidenRecipe },
    { 'handBrewRecipes.chemex': recipe },
    { 'handBrewRecipes.unknown': { device: 'unknown' } },
    { displayName: 'Updated label' },
  ]) assert.equal(slotlessRecipeUpdate(bean, other), null, Object.keys(other).join(' '));
});

test('recipe provenance is a server-owned bean field in the compatible rules seam', async () => {
  const rules = await readFile(new URL('../firestore.rules', import.meta.url), 'utf8');
  assert.match(rules, /match \/users\/{userId}\/beans\/{beanId}/);
  assert.match(rules, /!request\.resource\.data\.keys\(\)\.hasAny\(\['recipeProvenance'\]\)/);
  assert.match(rules, /!request\.resource\.data\.diff\(resource\.data\)\.affectedKeys\(\)\.hasAny\(\['recipeProvenance'\]\)/);
});

test('mixed Edit Bean payload routes its protected generation field without swallowing ordinary fields', () => {
  const command = commandForBeanUpdate(bean, {
    displayName: 'Updated label',
    sourceContextHash: 'new-source',
    aidenGrind: { singleServe: 6, batch: 7 },
  });
  assert.equal(command.mode, 'set_aiden_grind');
  assert.deepEqual(command.patch, { aidenGrind: { singleServe: 6, batch: 7 } });
});

test('generated Aiden payloads without device metadata still target the Aiden slot', () => {
  const generatedAiden = { profileType: 0, ratio: 16, bloomEnabled: true, bloomRatio: 2, bloomDuration: 30, bloomTemperature: 96, ssPulsesEnabled: true, ssPulsesNumber: 1, ssPulsesInterval: 20, ssPulseTemperatures: [96], batchPulsesEnabled: true, batchPulsesNumber: 1, batchPulsesInterval: 30, batchPulseTemperatures: [96] };
  assert.equal(commandForBeanUpdate(bean, { aidenRecipe: generatedAiden }).slotKey, 'aiden');
});

test('mixed hot and iced editor payloads split into ordered selected-slot commands', () => {
  const groups = splitProtectedRecipeUpdates({ 'handBrewRecipes.v60': recipe, 'handBrewIcedRecipes.v60': iced });
  assert.equal(groups.length, 2);
  assert.equal(commandForBeanUpdate(bean, groups[0]).slotKey, 'v60_hot');
  assert.equal(commandForBeanUpdate(bean, groups[1]).slotKey, 'v60_iced');
  assert.notDeepEqual(groups[0], groups[1]);
});

test('a dose goes to the brewer it was set for, not to the last brewed one', () => {
  const save = { 'handBrewRecipe.userCoffeeGrams': 16, 'handBrewRecipes.kalita.userCoffeeGrams': 16 };
  const command = commandForBeanUpdate({ ...bean, handBrewRecipe: { ...recipe, device: 'v60' } }, save);
  assert.deepEqual([command.mode, command.slotKey, command.dose], ['set_dose', 'kalita_hot', 16]);
});

test('only an unanswered save sent again keeps its id', () => {
  const ids = createSaveIds();
  const first = ids.idFor('bean-1:sd1_hot', { dose: 16 });
  assert.equal(ids.idFor('bean-1:sd1_hot', { dose: 16 }), first, 'the reply was lost: same save');
  ids.idFor('bean-1:aiden', { grind: 5 });
  assert.equal(ids.idFor('bean-1:sd1_hot', { dose: 16 }), first, 'another slot does not matter');
  ids.answered('bean-1:sd1_hot', first);
  const again = ids.idFor('bean-1:sd1_hot', { dose: 16 });
  assert.notEqual(again, first, 'answered: the same dose later is a new save');
  ids.idFor('bean-1:sd1_hot', { dose: 15 });
  assert.notEqual(ids.idFor('bean-1:sd1_hot', { dose: 16 }), again, 'another dose came in between');
});

test('only a grind for a bean without an Aiden recipe skips the command', () => {
  const grind = { aidenGrind: { singleServe: 5, batch: null }, name: 'Placeholder' };
  const plain = { id: 'bean-1' };
  assert.equal(recipelessGrindUpdate(plain, grind), grind);
  assert.deepEqual(recipelessGrindUpdate(plain, { aidenGrind: null }), { aidenGrind: null });
  for (const [saved, update] of [
    [bean, grind],
    [undefined, grind],
    [plain, { name: 'Placeholder' }],
    [plain, { ...grind, aidenLink: 'https://example.com' }],
    [plain, { ...grind, aidenRecipe: bean.aidenRecipe }],
  ]) assert.equal(recipelessGrindUpdate(saved, update), null);
});
