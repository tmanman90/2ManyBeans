import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { KALITA_SOURCES } from '../src/data/manualSources/kalita.js';
import { SWITCH_SOURCES } from '../src/data/manualSources/switch.js';
import { V60_SOURCES } from '../src/data/manualSources/v60.js';
import {
  confirmManualSourceEvent,
  resolveManualSourceStage,
} from '../src/lib/manualSourceTiming.js';
import {
  listManualSourceRecords,
  manualSourceCompatibility,
  manualSourceDisplay,
  manualSourceReadiness,
  manualSourceGrindGuidance,
  projectManualSource,
  validateManualSourceProjection,
} from '../src/lib/manualSourceProjection.js';
import { validateManualSourceRecord } from '../src/lib/manualRecipeContract.js';
import { generateManualSourceTechniqueOption, projectManualSourceForApp, recipeFromManualSourceProjection } from '../src/lib/ruphus/techniqueOptions.js';
import { activePourCue, buildTimerSteps, recipeEndsWithPull } from '../src/lib/brewTimerSteps.js';
import { timingContextFromRecipe } from '../src/lib/brewTimingMemory.js';
import { manualSourceRecipeView } from '../src/lib/manualSourceRecipeView.js';

const fixture = JSON.parse(await readFile(new URL('./fixtures/ruphus-techniques/primary-cases.json', import.meta.url), 'utf8'));
const records = [...KALITA_SOURCES, ...SWITCH_SOURCES, ...V60_SOURCES];
const byId = new Map(records.map((record) => [record.id, record]));

function atPath(value, path) {
  return path.split('.').reduce((current, key) => current == null ? undefined : current[key], value);
}

function record(id) {
  const result = byId.get(id);
  assert.ok(result, `missing source record ${id}`);
  return result;
}

function configFor(source, overrides = {}) {
  const device = source.equipment.brewer === 'switch' ? 'v60' : source.equipment.brewer;
  return {
    device,
    variant: source.equipment.brewer === 'switch' ? 'switch' : source.equipment.brewer === 'v60' ? 'classic' : null,
    size: source.equipment.size === 'any' ? source.equipment.supportedSizes?.[0] : source.equipment.size,
    model: source.equipment.model,
    filter: source.equipment.filter,
    material: source.equipment.material,
    mode: source.mode,
    ...overrides,
  };
}

test('independent primary fixture matches every scoped source fact', () => {
  assert.equal(fixture.sourceFoundationCommit, '9f1b547');
  assert.ok(fixture.cases.length >= 7);
  for (const expectedCase of fixture.cases) {
    const source = record(expectedCase.id);
    for (const [path, expected] of Object.entries(expectedCase.assertions)) {
      assert.deepEqual(atPath(source, path), expected, `${expectedCase.id} ${path}`);
    }
    const structural = validateManualSourceRecord(source);
    assert.equal(structural.valid, true, `${expectedCase.id}: ${structural.errors.join(', ')}`);
    if (expectedCase.expectedReadiness) {
      const readiness = manualSourceReadiness(source);
      for (const [key, expected] of Object.entries(expectedCase.expectedReadiness)) {
        assert.equal(readiness[key], expected, `${expectedCase.id} readiness.${key}`);
      }
    }
  }
});

test('source projections preserve identity, typed native units and readiness', () => {
  const kurasu = record('kurasu-wave-155-2023');
  const kurasuProjection = projectManualSource(kurasu, configFor(kurasu));
  assert.equal(kurasuProjection.timerReady, true);
  assert.deepEqual(kurasuProjection.water, { value: 200, unit: 'g' });
  assert.deepEqual(kurasuProjection.stages.map((stage) => stage.water), [
    { value: 30, unit: 'g' },
    { value: 60, unit: 'g' },
    { value: 200, unit: 'g' },
  ]);
  assert.equal(kurasuProjection.sourceId, kurasu.id);
  assert.equal(kurasuProjection.sourceRevision, 1);
  assert.equal(validateManualSourceProjection(kurasuProjection).valid, true);
  assert.equal(Object.isFrozen(kurasuProjection.sourceSnapshot), true);
  assert.equal(Object.isFrozen(kurasuProjection.stages), true);

  const switch03 = record('hario-switch-03-matt-winton-hybrid-24-2022');
  const switchProjection = projectManualSource(switch03, configFor(switch03));
  assert.equal(switchProjection.timerReady, true);
  assert.deepEqual(switchProjection.water, { value: 360, unit: 'mL' });
  assert.deepEqual(switchProjection.stages[0].water, { value: 50, unit: 'g' });
  assert.deepEqual(switchProjection.stages[2].water, { value: 360, unit: 'mL' });
  assert.equal(switchProjection.stages[0].valve, 'open');
  assert.equal(switchProjection.stages[1].valve, 'closed');
  assert.equal(switchProjection.stages[3].valve, 'open');
  assert.equal(validateManualSourceProjection(switchProjection).valid, true);

  const immersion03 = record('hario-switch-03-instruction-manual-36-2023');
  const immersionProjection = projectManualSource(immersion03, configFor(immersion03));
  assert.equal(immersionProjection.timerReady, true);
  assert.deepEqual(immersionProjection.water, { value: 440, unit: 'mL' });
  assert.deepEqual(immersionProjection.stages[1].water, { value: 440, unit: 'mL' });
  assert.equal(immersionProjection.stages[1].trigger.event, 'main-pour:complete');
  assert.equal(immersionProjection.stages[1].trigger.seconds, 120);
  assert.equal(immersionProjection.stages[0].valve, 'closed');
  assert.equal(immersionProjection.stages[2].valve, 'open');
  assert.equal(validateManualSourceProjection(immersionProjection).valid, true);

  const ozone155 = record('ozone-wave-155-scaled-from-185-2026');
  const ozoneProjection = projectManualSource(ozone155, configFor(ozone155));
  assert.equal(ozoneProjection.timerReady, false);
  assert.ok(ozoneProjection.readiness.blockers.some((reason) => /155.*timing|timing.*155/i.test(reason)));
  assert.equal(ozoneProjection.adaptation.status, 'adapted');
});

test('source grind guidance quantizes calibrated settings and stays honest for unknown grinders', () => {
  const onyx = record('onyx-monarch-wave-185');
  const projection = projectManualSource(onyx, configFor(onyx));
  const ode = manualSourceGrindGuidance(projection.grind, { grinder: 'fellow-ode-gen2' });
  assert.deepEqual({ status: ode.status, setting: ode.setting, settingMicrons: ode.settingMicrons, approximate: ode.approximate }, {
    status: 'approximate', setting: '4.6', settingMicrons: 600, approximate: true,
  });
  assert.equal(ode.grinderName, 'Ode Gen 2');
  const comandante = manualSourceGrindGuidance(projection.grind, { grinder: 'comandante-c40' });
  assert.equal(comandante.setting, '20 clicks');
  assert.equal(comandante.approximate, true);

  const qualitative = manualSourceGrindGuidance({ description: 'Medium grind', microns: null }, { grinder: 'unlisted-grinder' });
  assert.equal(qualitative.status, 'qualitative');
  assert.equal(qualitative.setting, null);
  assert.equal(qualitative.approximate, false);
  const uncalibrated = manualSourceGrindGuidance({ description: 'Medium', microns: 600 }, { grinder: 'unlisted-grinder' });
  assert.equal(uncalibrated.status, 'source-microns-only');
  assert.equal(uncalibrated.setting, null);
  assert.equal(uncalibrated.sourceMicrons, 600);
});

test('Onyx source projection preserves cumulative checkpoints and exact 3:30 finish target', () => {
  const source = record('onyx-monarch-wave-185');
  const projection = projectManualSource(source, configFor(source, { dose: 23, allowDoseAdaptation: true }));
  assert.deepEqual(projection.stages.map((stage) => stage.water.value), [46, 147.2, 202.4, 257.6, 312.8, 368]);
  const display = manualSourceDisplay(projection);
  assert.deepEqual(display.stages.map((stage) => stage.water.value), [46, 147, 202, 258, 313, 368]);
  assert.deepEqual(display.stages.map((stage) => stage.label), [
    'Bloom to 46g',
    'Heavy spiral pour to 147g',
    'Spiral pour to 202g',
    'Spiral pour to 258g',
    'Spiral pour to 313g',
    'Spiral pour to 368g',
  ]);
  assert.deepEqual(display.water, { value: 368, unit: 'g' });
  assert.equal(projection.water.value, projection.stages.at(-1).water.value);
  assert.deepEqual(projection.sourceSnapshot.stages.map((stage) => stage.waterToGrams), [50, 160, 220, 280, 340, 400]);
  assert.deepEqual(projection.sourceSnapshot.finish, { minSeconds: 210, maxSeconds: 210 });
  assert.deepEqual(projection.stages.map((stage) => stage.trigger.seconds), [0, 30, 45, 65, 90, 120]);
});

test('dose adaptation is explicit and never silently restores timer readiness', () => {
  const source = record('kurasu-wave-155-2023');
  assert.throws(
    () => projectManualSource(source, configFor(source, { dose: 13 })),
    (error) => error.code === 'dose-adaptation-not-authorized',
  );
  const projection = projectManualSource(source, configFor(source, { dose: 13, allowDoseAdaptation: true }));
  assert.equal(projection.timerReady, false);
  assert.equal(projection.adaptation.status, 'scaled');
  assert.equal(projection.adaptation.timing, 'requires-explicit-validation');
  assert.deepEqual(projection.water, { value: 185.71, unit: 'g' });
  assert.deepEqual(projection.stages[0].water, { value: 27.86, unit: 'g' });
  assert.equal(validateManualSourceProjection(projection).valid, true);

  const switch03 = record('hario-switch-03-matt-winton-hybrid-24-2022');
  const switchProjection = projectManualSource(switch03, configFor(switch03, { dose: 20, allowDoseAdaptation: true }));
  assert.equal(switchProjection.timerReady, false);
  assert.deepEqual(switchProjection.water, { value: 300, unit: 'mL' });
  assert.equal(switchProjection.stages[0].water.unit, 'g');
  assert.equal(switchProjection.stages[2].water.unit, 'mL');
});

test('dose adaptation keeps original source prose alongside aligned executable stage copy', () => {
  const source = record('kurasu-wave-155-2023');
  const projection = projectManualSource(source, configFor(source, { dose: 13, allowDoseAdaptation: true }));
  assert.deepEqual(projection.sourceSnapshot.stages.map((stage) => stage.label), source.stages.map((stage) => stage.label));
  assert.deepEqual(projection.stages.map((stage) => stage.label), [
    'Pour to 27.86g',
    'Pour aggressively across the bed to 55.71g',
    'Pour to 185.71g in a thin stationary center stream; match drainage and remain below the second-pour coffee line',
  ]);
  assert.deepEqual(projection.sourceExecution.stages.map((stage) => stage.label), projection.stages.map((stage) => stage.label));
  assert.deepEqual(projection.preparation, source.preparation);
  assert.deepEqual(projection.sourceExecution.preparation, source.preparation);
  assert.match(projection.adaptation.disclosure, /water amounts and step wording are adjusted/i);
  assert.doesNotMatch(projection.adaptation.disclosure, /sourceSnapshot|typed fields/i);
  assert.ok(projection.adaptation.changes.some((change) => change.path === 'stages.0.label'));
  assert.equal(projection.adaptation.changes.some((change) => /preparation|aftercare/.test(change.path)), false);
});

test('adapted executable source labels match typed quantities for Foundation Kalita and Switch 03', () => {
  const foundation = projectManualSource(record('foundation-wave-155'), configFor(record('foundation-wave-155'), {
    dose: 13,
    allowDoseAdaptation: true,
  }));
  assert.deepEqual(foundation.stages.map((stage) => [stage.label, stage.water]), [
    ['Pour 26g of water to bloom all grounds', { value: 26, unit: 'g' }],
    ['After a 30-second bloom, gradually pour the remaining water to 211.25g', { value: 211.25, unit: 'g' }],
    ['Finish around the 2:40 total-time target', null],
  ]);
  assert.equal(foundation.sourceSnapshot.stages[0].label, 'Pour 32g of water to bloom all grounds');
  assert.equal(foundation.sourceSnapshot.stages[1].label, 'After a 30-second bloom, gradually pour the remaining water to 260g');

  const switchSource = record('hario-switch-03-instruction-manual-36-2023');
  for (const [dose, water] of [[15, 183.33], [16, 195.56]]) {
    const projection = projectManualSource(switchSource, configFor(switchSource, {
      dose,
      allowDoseAdaptation: true,
    }));
    assert.equal(projection.stages[0].label, `With the switch closed, pour approximately ${water}mL of hot water`);
    assert.deepEqual(projection.stages[0].water, { value: water, unit: 'mL' });
    assert.equal(projection.stages[1].label, `Let it steep for approximately 2 minutes; stir as desired for a stronger brew`);
    assert.deepEqual(projection.stages[1].water, { value: water, unit: 'mL' });
    assert.equal(projection.sourceSnapshot.stages[0].label, 'With the switch closed, pour approximately 440mL of hot water');
  }
});

test('adapted incremental source labels use typed checkpoint deltas and preserve ranges', () => {
  const pulse = record('art-of-brew-wave-155-pulse-2024');
  const projection = projectManualSource(pulse, configFor(pulse, {
    dose: 13,
    allowDoseAdaptation: true,
  }));
  assert.deepEqual(projection.stages.map((stage) => [stage.label, stage.water]), [
    ['0:00–0:30 bloom with 39g', { value: 39, unit: 'g' }],
    ['0:30–0:40 first pour with 39g', { value: 78, unit: 'g' }],
    ['0:50–1:00 pulse 1 with 26g', { value: 104, unit: 'g' }],
    ['1:10–1:20 pulse 2 with 26g', { value: 130, unit: 'g' }],
    ['1:30–1:40 pulse 3 with 26g', { value: 156, unit: 'g' }],
    ['1:50–2:05 final pour with 52g', { value: 208, unit: 'g' }],
  ]);
  assert.deepEqual(projection.sourceSnapshot.stages.map((stage) => stage.label), [
    '0:00–0:30 bloom with 37.5g',
    '0:30–0:40 first pour with 37.5g',
    '0:50–1:00 pulse 1 with 25g',
    '1:10–1:20 pulse 2 with 25g',
    '1:30–1:40 pulse 3 with 25g',
    '1:50–2:05 final pour with 50g',
  ]);

  const ranged = projectManualSource(record('drop-wave-155'), configFor(record('drop-wave-155'), {
    dose: 13,
    allowDoseAdaptation: true,
  }));
  assert.equal(ranged.stages[0].label, 'Wet all grounds with 32.5–40.63g');
  assert.deepEqual(ranged.stages[0].water, { value: { min: 32.5, max: 40.63 }, unit: 'g' });
});

test('ranged source doses stay ranges unless an explicit sourceDoseSelection is supplied', () => {
  const source = structuredClone(record('kurasu-wave-155-2023'));
  source.coffeeGrams = { min: 12, max: 16 };
  const configuration = configFor(source);
  const preserved = projectManualSource(source, configuration);
  assert.deepEqual(preserved.coffeeGrams, { min: 12, max: 16 });
  assert.equal(preserved.adaptation.factor, null);
  assert.equal(preserved.timerReady, false);
  assert.ok(preserved.readiness.blockers.includes('source-dose-range-unresolved'));
  assert.throws(
    () => projectManualSource(source, { ...configuration, dose: 14 }),
    (error) => error.code === 'source-dose-selection-required',
  );
  const selected = projectManualSource(source, { ...configuration, sourceDoseSelection: 14 });
  assert.equal(selected.coffeeGrams, 14);
  assert.equal(selected.adaptation.sourceDoseSelection, 14);
  assert.equal(selected.timerReady, false);
});

test('configuration compatibility refuses size, variant and unresolved hardware transfers', () => {
  const switch03 = record('hario-switch-03-matt-winton-hybrid-24-2022');
  const wrongSize = manualSourceCompatibility(switch03, configFor(switch03, { size: '02' }));
  assert.equal(wrongSize.compatible, false);
  assert.ok(wrongSize.reasons.includes('different-size'));
  assert.throws(
    () => projectManualSource(switch03, configFor(switch03, { size: '02' })),
    (error) => error.code === 'source-configuration-mismatch',
  );

  const immersion = record('kurasu-switch-immersion-10-2022');
  const unresolved03 = manualSourceCompatibility(immersion, configFor(immersion, { size: '03', filter: 'v60-03-paper', material: 'glass' }));
  assert.equal(unresolved03.compatible, false);
  assert.ok(unresolved03.reasons.includes('unverified-size-transfer'));
  assert.ok(unresolved03.reasons.includes('different-filter'));
  assert.ok(unresolved03.reasons.includes('unverified-material-transfer'));

  const partners = record('hario-partners-manufacturer');
  const partners03 = manualSourceCompatibility(partners, configFor(partners, { size: '03', filter: 'v60-03-paper', material: 'glass' }));
  assert.equal(partners03.compatible, false);
  assert.ok(partners03.reasons.includes('unverified-size-transfer'));
  assert.ok(partners03.reasons.includes('unverified-filter-transfer'));
});

test('choice listing separates timer-ready choices from readable references', () => {
  const hot185 = listManualSourceRecords(records, {
    device: 'kalita', size: '185', model: 'Wave', filter: 'wave-185', mode: 'hot',
  });
  assert.deepEqual(hot185.map((source) => source.id), [
    'mameya-wave-185-six-pour-guide',
    'leaves-pinn-wave-185-guide',
    'glitch-origami-wave-185-guide',
    'onyx-monarch-wave-185',
    'onyx-eu-la-soledad-sidra-wave-185',
    'ozone-wave-185-2026',
  ]);

  const hot155WithReferences = listManualSourceRecords(records, {
    device: 'kalita', size: '155', model: 'Wave', filter: 'wave-155', mode: 'hot',
  }, { includeReferenceOnly: true });
  assert.deepEqual(hot155WithReferences.map((source) => source.id), [
    'kurasu-wave-155-2023',
    'vibrant-wave-155',
    'fuglen-wave-155',
    'glitch-origami-wave-155-2026',
    'mameya-kalita-wave-2021',
    'mameya-wave-155-six-pour-guide',
    'leaves-pinn-wave-155-guide',
    'foundation-wave-155',
    'art-of-brew-wave-155-pulse-2024',
    'drop-wave-155',
    'ozone-wave-155-scaled-from-185-2026',
  ]);
  assert.ok(hot155WithReferences.some((source) => source.id === 'vibrant-wave-155'));
  // Mameya's 2021 Kalita card has no pours or times, so it is a reference only.
  assert.equal(records.find((source) => source.id === 'mameya-kalita-wave-2021').admission.status, 'research-only');
  const hot155 = listManualSourceRecords(records, {
    device: 'kalita', size: '155', model: 'Wave', filter: 'wave-155', mode: 'hot',
  });
  assert.deepEqual(hot155.map((source) => source.id), [
    'kurasu-wave-155-2023',
    'fuglen-wave-155',
    'glitch-origami-wave-155-2026',
    'mameya-wave-155-six-pour-guide',
    'leaves-pinn-wave-155-guide',
    'foundation-wave-155',
    'art-of-brew-wave-155-pulse-2024',
  ]);
  const kurasu155 = hot155.find((source) => source.id === 'kurasu-wave-155-2023');
  const foundation155 = hot155.find((source) => source.id === 'foundation-wave-155');
  const artOfBrew155 = hot155.find((source) => source.id === 'art-of-brew-wave-155-pulse-2024');
  assert.notDeepEqual(
    kurasu155.stages.map((stage) => [stage.kind, stage.trigger, stage.waterToGrams]),
    foundation155.stages.map((stage) => [stage.kind, stage.trigger, stage.waterToGrams]),
  );
  assert.deepEqual(artOfBrew155.stages.map((stage) => stage.trigger.seconds), [0, 30, 50, 70, 90, 110]);
  assert.deepEqual(artOfBrew155.stages.map((stage) => stage.waterToGrams), [37.5, 75, 100, 125, 150, 200]);
  assert.notDeepEqual(
    kurasu155.stages.map((stage) => [stage.kind, stage.trigger, stage.waterToGrams]),
    artOfBrew155.stages.map((stage) => [stage.kind, stage.trigger, stage.waterToGrams]),
  );
  assert.equal(kurasu155.source.url.includes('kurasu.kyoto'), true);
  assert.equal(foundation155.source.url.includes('foundationroasters.'), true);
  assert.equal(artOfBrew155.source.url.includes('youtube.com/watch?v=VTlI3SmlYSQ'), true);
  assert.equal(artOfBrew155.temperature, null);
  assert.equal(listManualSourceRecords(records, {
    device: 'v60', variant: 'switch', size: '03', model: 'V60 Switch', filter: 'v60-03-paper', material: 'glass', mode: 'hot',
  }).map((source) => source.id).join(','), 'hario-switch-03-matt-winton-hybrid-24-2022,hario-switch-03-instruction-manual-36-2023,japan-switch-03-hybrid,kasuya-switch-open-bloom-15');
});

test('source clock keeps absolute checkpoints and waits anchored to confirmed events', () => {
  const source = record('kurasu-wave-155-2023');
  const events = { 'first-water': 1_000, 'bloom:complete': 11_000 };
  const before = resolveManualSourceStage(source, 'second', events, 30_000);
  assert.equal(before.status, 'countdown');
  assert.equal(before.dueAtMs, 41_000);
  const atCheckpoint = resolveManualSourceStage(source, 'second', events, 41_000);
  assert.equal(atCheckpoint.status, 'ready');
  const late = resolveManualSourceStage(source, 'second', events, 45_000);
  assert.equal(late.status, 'checkpoint-passed');
  assert.equal(late.dueAtMs, 41_000);

  const once = confirmManualSourceEvent(events, 'second:complete', 50_000);
  assert.equal(once['second:complete'], 50_000);
  const again = confirmManualSourceEvent(once, 'second:complete', 90_000);
  assert.deepEqual(again, once);
  assert.throws(() => confirmManualSourceEvent(once, 'third:complete', 40_000), /chronological/);

  const vibrant = record('vibrant-wave-155');
  const final = resolveManualSourceStage(vibrant, 'last', { 'first-water': 0, 'bloom:complete': 5_000, 'main:complete': 61_000 }, 62_000);
  assert.equal(final.status, 'awaiting-observation');
  assert.match(final.condition, /one inch/i);

  const immersion03 = record('hario-switch-03-instruction-manual-36-2023');
  const immersionEvents = { 'main-pour:complete': 1_000 };
  const steep = resolveManualSourceStage(immersion03, 'steep', immersionEvents, 120_000);
  assert.equal(steep.status, 'countdown');
  assert.equal(steep.dueAtMs, 121_000);
  const steepReady = resolveManualSourceStage(immersion03, 'steep', immersionEvents, 121_000);
  assert.equal(steepReady.status, 'ready');
});

test('Glitch card: exact printed numbers, run on the Kalita Wave 155, yield scales with the dose', () => {
  // The BREW GUIDE card packed with Glitch beans (photographed 2026-12-09):
  // 15.0g, 240g at 86-92C, Origami Dripper S with a Kalita Wave 155 filter;
  // 0:00-0:10 40g, 0:35-0:50 to 140g, 1:20-1:35 to 240g, 2:20-2:30 finish
  // (yield 185-190g).
  const record = byId.get('glitch-origami-wave-155-2026');
  assert.equal(validateManualSourceRecord(record).valid, true);
  assert.equal(record.admission.status, 'ready');
  assert.equal(record.coffeeGrams, 15);
  assert.equal(record.water.brewGrams, 240);
  assert.deepEqual(record.water.yieldGrams, { min: 185, max: 190 });
  assert.deepEqual(record.temperature, { value: { min: 86, max: 92 }, unit: 'C' });
  assert.deepEqual(record.stages.map((stage) => [stage.trigger.seconds, stage.waterToGrams, stage.durationSeconds]),
    [[0, 40, 10], [35, 140, 15], [80, 240, 15], [140, null, null]]);
  assert.deepEqual(record.finish, { minSeconds: 140, maxSeconds: 150, cue: 'clock', movesWithDose: true });
  assert.equal(record.stages.at(-1).kind, 'finish');
  // The finish is on the clock only: Tal's one scale sits under the server and
  // dripper, and weighing the cup is never a step (2026-12-10).
  assert.equal(record.stages.at(-1).label, 'Finish at 2:20–2:30: lift the dripper off on the clock, even if coffee is still on the bed');
  assert.deepEqual(record.editorialChoices.map((choice) => [choice.path, choice.original, choice.value]), [['equipment.model', 'Origami Dripper S', 'Wave']]);

  const configuration = { device: 'kalita', variant: 'wave', size: '155', model: 'Wave', filter: 'wave-155', mode: 'hot' };
  const exact = projectManualSource(record, { ...configuration, dose: 15 });
  assert.equal(exact.timerReady, true);
  assert.equal(validateManualSourceProjection(exact).valid, true);
  assert.equal(exact.stages.at(-1).label, record.stages.at(-1).label);

  // Another dose scales the water and keeps the clock (12g: 192g water).
  const smaller = projectManualSource(record, { ...configuration, dose: 12, allowDoseAdaptation: true });
  assert.equal(smaller.water.value, 192);
  assert.equal(smaller.stages.at(-1).label, record.stages.at(-1).label);

  // The app's dose guide (2026-12-10). At 20g each pour carries a third more
  // water, so it keeps the card's speed and runs longer (133g in 15 s would be
  // about 9 g/s), and Glitch's pull on the clock moves 2 s per gram, since a
  // deeper bed drains slower. Start times stay the card's.
  const app = (dose) => projectManualSourceForApp(record.id, { ...configuration, dose });
  const twenty = app(20);
  assert.equal(twenty.timerReady, true);
  assert.deepEqual(twenty.sourceExecution.stages.map((stage) => [stage.trigger.seconds, stage.durationSeconds]), [[0, 13], [35, 20], [80, 20], [150, null]]);
  assert.deepEqual(twenty.finish, { minSeconds: 150, maxSeconds: 160, cue: 'clock', movesWithDose: true });
  assert.deepEqual(manualSourceDisplay(twenty).stages.map((stage) => stage.label), [
    '0:00–0:13 first pour to 53g. Wet the whole bed in low, small circles. No stir.',
    '0:35–0:55 second pour, 134g, to 187g. Pour in steady circles, staying just inside the paper.',
    '1:20–1:40 third pour, 133g, to 320g. Start with small circles, then pour straight down the center.',
    'Finish at 2:30–2:40: lift the dripper off on the clock, even if coffee is still on the bed',
  ]);
  const twentyRecipe = recipeFromManualSourceProjection(twenty);
  assert.deepEqual(twentyRecipe.guideRangeSeconds, [150, 160]);
  assert.equal(recipeEndsWithPull(twentyRecipe), true, 'the timer says lift the dripper, not finish on drawdown');
  // The recipe sheet says lift, not "confirm the bed has drained", and its
  // note matches what changed.
  const sheet = manualSourceRecipeView(twentyRecipe, { dose: 20 });
  assert.equal(sheet.sourceFinishLabel, 'Lift the dripper off at 2:30–2:40 from first water, even if coffee is still on the bed.');
  assert.match(sheet.reasoning, /pour speed, so the bigger pours run a few seconds longer\. Lift on the clock/);
  assert.doesNotMatch(`${sheet.sourceFinishLabel} ${sheet.reasoning}`, /drained/);
  assert.match(twenty.adaptation.disclosure, /bigger pours keep the source's pour speed/);
  // A smaller dose keeps the pour times and pulls a little earlier.
  for (const [dose, min, max] of [[12.5, 107, 111], [13, 113, 119], [14, 127, 134], [14.5, 133, 142]]) {
    const adjusted = app(dose);
    const recipe = recipeFromManualSourceProjection(adjusted);
    assert.deepEqual(recipe.guideRangeSeconds, [min, max]);
    assert.equal(buildTimerSteps(recipe).at(-1).startSeconds, min);
    assert.equal(timingContextFromRecipe({ recipe }).targetMs, max * 1000);
    assert.match(manualSourceRecipeView(recipe).sourceFinishLabel, /shallow pool/);
  }
  const twelve = app(12);
  assert.deepEqual(twelve.sourceExecution.stages.map((stage) => [stage.trigger.seconds, stage.durationSeconds]), [[0, 10], [35, 15], [80, 15], [110, null]]);
  const smallRecipe = recipeFromManualSourceProjection(twelve);
  const smallSheet = manualSourceRecipeView(smallRecipe);
  assert.match(smallSheet.sourceFinishLabel, /thin layer, just before the grounds show\. Usually around 1:50–1:55/);
  assert.deepEqual(smallRecipe.guideRangeSeconds, [110, 115]);
  assert.match(twelve.sourceExecution.stages.at(-1).label, /1:50–1:55/);
  assert.match(twelve.sourceSnapshot.stages.at(-1).label, /2:20–2:30/);
  const steps = buildTimerSteps(smallRecipe);
  assert.deepEqual(steps.slice(0, 3).map(({ step }) => step.waterTotal), [32, 112, 192]);
  assert.match(steps[2].step.action, /small circles.*straight down the center/);
  assert.equal(activePourCue(smallRecipe, steps[1], 33000, true).name, 'Wait');
  assert.equal(activePourCue(smallRecipe, steps[2], 14999).remainingMs, 1);
  assert.equal(activePourCue(smallRecipe, steps[2], 15000).name, 'Drawdown');
  assert.equal(activePourCue(smallRecipe, steps[2], 12000, true).name, 'Drawdown');
  assert.equal(activePourCue(smallRecipe, steps[2], 17000, false).name, undefined);
  assert.match(activePourCue(smallRecipe, steps[2], 18000, true).action, /thin layer.*15 to 20 seconds after you stop pouring/);
  assert.deepEqual([steps.at(-1).startSeconds, steps.at(-1).durationSeconds], [110, 5]);
  const saved = structuredClone(smallRecipe);
  saved.guideRangeSeconds = [135, 145];
  const old = saved.sourceProjection;
  old.finish = old.sourceExecution.finish = { ...old.finish, minSeconds: 135, maxSeconds: 145 };
  for (const stages of [old.sourceExecution.stages, old.stages]) stages.at(-1).trigger.seconds = 135;
  assert.deepEqual(manualSourceRecipeView(saved).guideRangeSeconds, [110, 115]);
  assert.deepEqual(buildTimerSteps(saved).at(-1), steps.at(-1));
  assert.equal(timingContextFromRecipe({ recipe: saved }).targetMs, 115000);
  assert.equal(old.sourceExecution.stages.at(-1).trigger.seconds, 135);
  // The card's own dose is untouched.
  assert.deepEqual(app(15).finish, record.finish);
  assert.equal(app(15).adaptation.timing, 'source');
  // The card names no grind; the app starts from the V60 Glitch card's
  // estimate, so the grind card shows a setting (Ode Gen 2 at 7), not "Source".
  const withGrind = generateManualSourceTechniqueOption(record.id, {}, { ...configuration, dose: 20, grinder: 'fellow-ode-gen2' }).recipe;
  assert.equal(withGrind.grindSize.setting, '7');
  assert.equal(withGrind.grindSize.sourceExact, false);
  // A card that finishes on the drawdown keeps its window at any dose.
  const kurasu = byId.get('kurasu-wave-155-2023');
  const kurasu18 = projectManualSourceForApp(kurasu.id, { ...configuration, dose: 18 });
  assert.deepEqual(kurasu18.finish, kurasu.finish);
  assert.equal(recipeEndsWithPull(recipeFromManualSourceProjection(kurasu18)), false);
  assert.match(manualSourceRecipeView(recipeFromManualSourceProjection(kurasu18), { dose: 18 }).sourceFinishLabel, /Confirm the bed has drained/);
});
