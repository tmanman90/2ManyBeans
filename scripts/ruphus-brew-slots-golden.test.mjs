// Golden snapshot for the recipe-slot registry. Saved revisions are keyed by
// recipeSourceHash, so a registry refactor that changes a single byte of a
// hash, canonical snapshot or command-service projection would make every
// saved revision look stale. The fixture was written from the pre-registry
// code (commit 6e0e65d); regenerate it only for a deliberate, reviewed change:
//   UPDATE_BREW_SLOT_GOLDEN=1 node --test scripts/ruphus-brew-slots-golden.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';

import { createMemoryCommandStore } from '../api/_lib/ruphusCommandService.js';
import { recipeSourceHash } from '../src/lib/ruphus/contracts.js';
import { canonicalRecipeSnapshot } from '../src/lib/ruphus/legacyRecipeResolver.js';

const FIXTURE = new URL('./fixtures/brew-slots-golden.json', import.meta.url);
const SLOTS = ['aiden', 'v60_hot', 'v60_iced', 'kalita_hot', 'kalita_iced', 'espresso'];
const ESPRESSO_SETUP = { espressoMachine: 'breville-barista-express', espressoBasket: 'stock-double-single-wall', espressoGrinder: 'integrated', espressoSetupConfirmed: true };

async function buildInputs() {
  const { generateV60Recipe } = await import('../src/lib/v60Adapter.js');
  const { generateV60IcedRecipe } = await import('../src/lib/v60IcedAdapter.js');
  const { generateV60SwitchRecipe } = await import('../src/lib/v60SwitchAdapter.js');
  const { generateKalitaRecipe } = await import('../src/lib/kalitaAdapter.js');
  const { generateKalitaIcedRecipe } = await import('../src/lib/kalitaIcedAdapter.js');
  const { buildEspressoRecipe } = await import('../src/lib/espressoRecipes.js');
  const { generateManualSourceTechniqueOption } = await import('../src/lib/ruphus/techniqueOptions.js');
  const aiden = { title: 'Aiden', profileType: 0, ratio: 16, bloomEnabled: true, bloomRatio: 2, bloomDuration: 30, bloomTemperature: 96, ssPulsesEnabled: true, ssPulsesNumber: 1, ssPulsesInterval: 20, ssPulseTemperatures: [96], batchPulsesEnabled: true, batchPulsesNumber: 1, batchPulsesInterval: 30, batchPulseTemperatures: [96], device: 'aiden', method: 'aiden' };
  return {
    aiden: { aiden },
    v60_hot: {
      classic: generateV60Recipe({}, { dose: 15 }),
      switch: generateV60SwitchRecipe({}, { dose: 15 }),
      source: generateManualSourceTechniqueOption('kurasu-v60-classic-02-20-2018', {}, { device: 'v60', variant: 'classic', size: '02', dose: 20 }).recipe,
    },
    v60_iced: { classic: generateV60IcedRecipe({}, { dose: 15 }) },
    kalita_hot: {
      wave: generateKalitaRecipe({}, { size: '155', dose: 15 }),
      source: generateManualSourceTechniqueOption('kurasu-wave-155-2023', {}, { device: 'kalita', size: '155', dose: 15 }).recipe,
    },
    kalita_iced: { wave: generateKalitaIcedRecipe({}, { size: '185', dose: 20 }) },
    espresso: { espresso: buildEspressoRecipe({ bean: { id: 'golden-bean', roastLevel: 'medium' }, setup: ESPRESSO_SETUP }).recipe },
  };
}

// A SHA-256 of the exact JSON keeps the fixture small while still failing on
// any byte change, key order included.
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const attempt = (work) => {
  try { return work(); } catch (error) { return { error: error.code || error.message }; }
};

function neighbours(inputs) {
  return {
    aidenRecipe: inputs.aiden.aiden,
    handBrewRecipes: { v60: inputs.v60_hot.classic, kalita: inputs.kalita_hot.wave },
    handBrewIcedRecipes: { v60: inputs.v60_iced.classic, kalita: inputs.kalita_iced.wave },
    handBrewRecipe: inputs.v60_hot.classic,
  };
}

function withoutSlot(bean, slotKey) {
  const next = structuredClone(bean);
  if (slotKey === 'aiden') delete next.aidenRecipe;
  if (slotKey === 'v60_hot') { delete next.handBrewRecipes.v60; delete next.handBrewRecipe; }
  if (slotKey === 'kalita_hot') delete next.handBrewRecipes.kalita;
  if (slotKey === 'v60_iced') delete next.handBrewIcedRecipes.v60;
  if (slotKey === 'kalita_iced') delete next.handBrewIcedRecipes.kalita;
  return next;
}

// Replace, resize and undo through the memory command store; record every
// bean projection (or the refusal code) the service produces.
function commandProjection(slotKey, recipe, seed) {
  const store = createMemoryCommandStore({ uid: 'golden-owner', clock: () => 0, preferences: ESPRESSO_SETUP });
  store.seedBean('golden-bean', seed);
  const patch = slotKey === 'espresso' ? { espressoRecipe: recipe } : undefined;
  const steps = {};
  const replaced = attempt(() => store.execute({ actionId: 'golden-replace', mode: 'replace_active_recipe', coffeeId: 'golden-bean', slotKey, recipe, ...(patch ? { patch } : {}) }));
  steps.replace = replaced.error ? replaced : { revisionId: replaced.revision?.id, snapshotHash: replaced.revision?.snapshotHash, bean: digest(store.getBean('golden-bean')) };
  if (slotKey !== 'aiden' && slotKey !== 'espresso') {
    const resized = attempt(() => store.execute({ actionId: 'golden-dose', mode: 'set_dose', coffeeId: 'golden-bean', slotKey, dose: 17 }));
    steps.setDose = resized.error ? resized : { bean: digest(store.getBean('golden-bean')) };
  }
  const undone = replaced.error ? { error: 'skipped' } : attempt(() => store.execute({ actionId: 'golden-undo', mode: 'undo_revision', coffeeId: 'golden-bean', slotKey, expectedRevisionId: replaced.revision.id }));
  steps.undo = undone.error ? undone : { bean: digest(store.getBean('golden-bean')) };
  return steps;
}

function snapshot(inputs) {
  const output = {};
  for (const slotKey of SLOTS) {
    output[slotKey] = {};
    for (const [name, recipe] of Object.entries(inputs[slotKey])) {
      const full = neighbours(inputs);
      output[slotKey][name] = {
        recipeSourceHash: recipeSourceHash(recipe, slotKey),
        unslottedHash: recipeSourceHash(recipe),
        absentHash: recipeSourceHash(null, slotKey),
        canonicalRecipeSnapshot: digest(canonicalRecipeSnapshot(recipe, slotKey)),
        emptyBean: commandProjection(slotKey, recipe, {}),
        populatedBean: commandProjection(slotKey, recipe, withoutSlot(full, slotKey)),
      };
    }
  }
  return output;
}

test('recipe slots: hashes, canonical snapshots and command projections are byte-identical to the golden', async () => {
  if (process.env.UPDATE_BREW_SLOT_GOLDEN === '1') {
    const inputs = await buildInputs();
    writeFileSync(FIXTURE, `${JSON.stringify({ inputs, expected: snapshot(inputs) }, null, 2)}\n`);
  }
  const golden = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  const actual = JSON.parse(JSON.stringify(snapshot(golden.inputs)));
  assert.deepEqual(Object.keys(actual), SLOTS);
  for (const slotKey of SLOTS) {
    for (const name of Object.keys(golden.inputs[slotKey])) {
      assert.deepEqual(actual[slotKey][name], golden.expected[slotKey][name], `${slotKey}/${name} drifted from the golden`);
    }
  }
});
