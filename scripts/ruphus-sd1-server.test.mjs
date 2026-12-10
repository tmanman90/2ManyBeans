// Server writes for the Suprima SD1 slot. Before the slot registry, every
// unknown slot fell through to V60: the command service wrote it under
// handBrewRecipes.v60, the hash labelled it V60 and Undo removed the V60.
import assert from 'node:assert/strict';
import test from 'node:test';

import { createMemoryCommandStore } from '../api/_lib/ruphusCommandService.js';
import { createMemoryRuphusRepository } from '../api/_lib/ruphusRepository.js';
import { clone, recipeSourceHash } from '../src/lib/ruphus/contracts.js';
import { absentRecipeSourceHash } from '../src/lib/ruphus/recipeSourceState.js';
import { canonicalRecipeSnapshot } from '../src/lib/ruphus/legacyRecipeResolver.js';
import { generateSd1Recipe } from '../src/lib/sd1Generation.js';
import { generateV60Recipe } from '../src/lib/v60Adapter.js';
import { savedSourceDosePersistence } from '../src/lib/savedSourceDose.js';
import { commandForBeanUpdate } from '../src/lib/recipeCommands.js';

const uid = 'sd1-owner';
const coffeeId = 'sd1-bean';
const sd1 = generateSd1Recipe({ dose: 10 });
const v60 = generateV60Recipe({}, { dose: 15 });

function storeWithV60() {
  const store = createMemoryCommandStore({ uid, clock: () => 0 });
  store.seedBean(coffeeId, { name: 'Mameya Ethiopia', handBrewRecipes: { v60 }, handBrewRecipe: v60 });
  store.execute({ actionId: 'v60-initial', mode: 'replace_active_recipe', coffeeId, slotKey: 'v60_hot', recipe: v60 });
  return store;
}

const v60Side = (bean) => clone({ v60: bean.handBrewRecipes?.v60, flat: bean.handBrewRecipe, revision: bean.activeRevisionIds?.v60_hot });

test('sd1 hashes as the SD1, never as a V60, and an unknown slot throws', () => {
  const canonical = canonicalRecipeSnapshot(sd1, 'sd1_hot');
  assert.equal(canonical.method, 'sd1');
  assert.equal(canonical.device, 'sd1');
  assert.notEqual(recipeSourceHash(sd1, 'sd1_hot'), recipeSourceHash(sd1, 'v60_hot'));
  assert.notEqual(absentRecipeSourceHash('sd1_hot'), absentRecipeSourceHash('v60_hot'));
  assert.throws(() => recipeSourceHash(sd1, 'foo_hot'), RangeError);
});

test('applying an sd1_hot proposal writes only handBrewRecipes.sd1; undo removes only the SD1', () => {
  const store = storeWithV60();
  const before = v60Side(store.getBean(coffeeId));
  store.seedProposal({ id: 'sd1-proposal', ownerId: uid, coffeeId, slotKey: 'sd1_hot', sourceState: 'absent', before: null, sourceHash: absentRecipeSourceHash('sd1_hot'), after: sd1, status: 'proposed' });
  const applied = store.execute({ actionId: 'sd1-apply', mode: 'apply_proposal', coffeeId, slotKey: 'sd1_hot', proposalId: 'sd1-proposal' });
  const bean = store.getBean(coffeeId);
  assert.deepEqual(bean.handBrewRecipes.sd1, sd1);
  assert.deepEqual(v60Side(bean), before, 'the V60 recipe, the flat field and the V60 revision are untouched');
  assert.equal(bean.activeRevisionIds.sd1_hot, applied.revision.id);
  assert.equal(applied.revision.snapshotHash, recipeSourceHash(sd1, 'sd1_hot'));

  store.execute({ actionId: 'sd1-dose', mode: 'set_dose', coffeeId, slotKey: 'sd1_hot', dose: 12 });
  assert.equal(store.getBean(coffeeId).handBrewRecipes.sd1.userCoffeeGrams, 12);
  assert.deepEqual(v60Side(store.getBean(coffeeId)), before);

  store.execute({ actionId: 'sd1-undo', mode: 'undo_revision', coffeeId, slotKey: 'sd1_hot', expectedRevisionId: applied.revision.id });
  const undone = store.getBean(coffeeId);
  assert.equal(undone.handBrewRecipes.sd1, undefined);
  assert.equal(undone.activeRevisionIds.sd1_hot, undefined);
  assert.deepEqual(v60Side(undone), before);
});

test('an sd1_hot patch may only touch handBrewRecipes.sd1', () => {
  const invalid = (patch) => assert.throws(() => storeWithV60().execute({ actionId: 'sd1-replace', mode: 'replace_active_recipe', coffeeId, slotKey: 'sd1_hot', recipe: sd1, patch }), (error) => error.code === 'invalid_action');
  invalid({ 'handBrewRecipes.v60': sd1 });
  invalid({ handBrewRecipes: { v60: sd1 } });
  invalid({ handBrewRecipe: sd1 });
  const store = storeWithV60();
  store.execute({ actionId: 'sd1-replace', mode: 'replace_active_recipe', coffeeId, slotKey: 'sd1_hot', recipe: sd1, patch: { 'handBrewRecipes.sd1': sd1 } });
  assert.deepEqual(store.getBean(coffeeId).handBrewRecipes.sd1, sd1);
  assert.deepEqual(store.getBean(coffeeId).handBrewRecipe, v60);
});

test('a projection-less SD1 recipe is rejected, never validated as a V60', () => {
  const { sourceProjection: _projection, ...bare } = sd1;
  assert.throws(() => storeWithV60().execute({ actionId: 'sd1-bare', mode: 'replace_active_recipe', coffeeId, slotKey: 'sd1_hot', recipe: { ...bare, steps: v60.steps } }), (error) => error.code === 'invalid_recipe');
});

test('repository proposals for sd1_hot keep the SD1 identity', () => {
  const repository = createMemoryRuphusRepository();
  repository.seedBean(uid, { id: coffeeId, ownerId: uid, handBrewRecipes: { v60 } });
  const proposal = repository.createProposal({ uid, coffeeId, slotKey: 'sd1_hot', sessionId: 'sd1-session', after: sd1 });
  assert.equal(proposal.after.method, 'sd1');
  assert.equal(proposal.after.device, 'sd1');
  assert.equal(proposal.sourceHash, absentRecipeSourceHash('sd1_hot'));
});

test('client writes: an SD1 dose save and recipe save name only the SD1 slot', () => {
  const persistence = savedSourceDosePersistence(sd1, 10);
  assert.deepEqual(Object.keys(persistence.update), ['handBrewRecipes.sd1.userCoffeeGrams']);
  const v60Persistence = savedSourceDosePersistence(generateSd1Recipe({ dose: 10 }), 10);
  assert.equal(Object.hasOwn(v60Persistence.update, 'handBrewRecipe.userCoffeeGrams'), false);
  const bean = { id: coffeeId, handBrewRecipe: v60, activeRevisionIds: {} };
  assert.equal(commandForBeanUpdate(bean, { 'handBrewRecipes.sd1': sd1 }, { actionId: 'a' }).slotKey, 'sd1_hot');
  assert.equal(commandForBeanUpdate(bean, { 'handBrewRecipes.sd1': sd1 }, { actionId: 'a' }).recipe, sd1);
  assert.equal(commandForBeanUpdate(bean, { 'handBrewRecipes.sd1.userCoffeeGrams': 12 }, { actionId: 'b' }).slotKey, 'sd1_hot');
});
