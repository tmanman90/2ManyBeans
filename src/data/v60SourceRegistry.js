// Machine-readable, human-audited hot V60 02 source registry.
// Numeric fields are starting evidence, not universal guarantees. Adapters
// record when a source recipe is scaled or bounded for the app.
export const V60_SOURCE_REGISTRY_VERSION = 'v60-hot-sources-v4';
export const V60_RULES = Object.freeze({
  'v60-adaptation-bounded-v1': { allowedFields: ['brewer', 'dose', 'ratio', 'temperature', 'grind', 'geometry', 'cadence', 'agitation', 'water', 'bloom', 'guide'], bounds: { dose: [12, 30], ratio: [15, 18.5] }, sourceIds: ['hoffmann-one-cup-v1', 'hoffmann-large-batch-v1', 'kasuya-46-v1', 'rao-two-stage-v1', 'heart-continuous-v1', 'kurasu-controlled-pulses-v1', 'mameya-three-pour-observed-v1', 'leaves-two-kettle-v1'] },
  // Separate app-authored envelope for an explicit ratio preview experiment;
  // normal technique generation remains bounded by the rule above.
  'v60-explicit-ratio-adaptation-v1': { allowedFields: ['ratio', 'water', 'bloom'], bounds: { ratio: [10, 25] }, sourceIds: ['hoffmann-one-cup-v1', 'hoffmann-large-batch-v1', 'kasuya-46-v1', 'rao-two-stage-v1', 'heart-continuous-v1', 'kurasu-controlled-pulses-v1', 'mameya-three-pour-observed-v1', 'leaves-two-kettle-v1'] },
  'v60-dose-scaling-v1': { allowedFields: ['dose', 'water', 'bloom', 'cadence', 'guide'], bounds: { dose: [12, 30] }, sourceIds: ['hoffmann-one-cup-v1', 'hoffmann-large-batch-v1', 'kasuya-46-v1', 'rao-two-stage-v1', 'heart-continuous-v1', 'mameya-three-pour-observed-v1', 'leaves-two-kettle-v1'] },
  'user-configuration': { allowedFields: ['dose', 'grinder'] },
});

export const V60_SOURCES = Object.freeze([
  {
    id: 'hoffmann-one-cup-v1', author: 'James Hoffmann',
    canonicalUrl: 'https://www.youtube.com/watch?v=1oB1oDrDkHM', publication: 'one-cup V60',
    evidenceType: 'primary', status: 'original', brewer: 'V60 02', doseGrams: 15,
    ratio: 16.67, temperatureC: 100, grind: 'medium-fine', guideSeconds: 180, guideRangeSeconds: [165, 210],
    bloomGrams: 50,
    pourTargets: [{ seconds: 45, grams: 100 }, { seconds: 70, grams: 150 }, { seconds: 90, grams: 200 }, { seconds: 110, grams: 250 }],
    geometry: 'center bloom, controlled spiral pulses, keep stream off paper', agitation: 'gentle bloom swirl and one gentle final swirl', executableCadence: true,
  },
  {
    id: 'hoffmann-large-batch-v1', author: 'James Hoffmann / Hario',
    canonicalUrl: 'https://www.hario-usa.com/blogs/recipes-and-more-from-friends/james-hoffmann-uitimate-v60-technique', publication: 'large-batch V60',
    evidenceType: 'primary', status: 'original', brewer: 'V60 02', doseGrams: 30,
    ratio: 500 / 30, temperatureC: 100, grind: 'medium-fine', guideSeconds: 210, bloomGrams: 60,
    pourTargets: [{ seconds: 45, grams: 300 }, { seconds: 75, grams: 500 }],
    geometry: 'center bloom and staged spirals; source does not prohibit filter contact', agitation: 'stir and swirl after the final pour', executableCadence: true,
  },
  {
    id: 'kasuya-46-v1', author: 'Tetsu Kasuya / Hario',
    canonicalUrl: 'https://www.hario-europe.com/blogs/hario-community/v60-ambassadors-tetsu-kasuya', publication: '4:6 method',
    evidenceType: 'primary', status: 'original', brewer: 'V60 02', doseGrams: 20,
    ratio: 15, temperatureC: 92, grind: 'coarse', guideSeconds: 210,
    geometry: 'five centered pulses with restrained spiral', agitation: 'no final swirl', executableCadence: true,
    pourTargets: [{ seconds: 0, grams: 50 }, { seconds: 45, grams: 120 }, { seconds: 90, grams: 180 }, { seconds: 130, grams: 240 }, { seconds: 160, grams: 300 }],
  },
  {
    id: 'rao-two-stage-v1', author: 'Scott Rao / Hario',
    canonicalUrl: 'https://www.hario.co.uk/blogs/hario-ambassadors/hario-v60-recipe-interview-with-hario-ambassador-scott-rao', publication: 'two-stage V60',
    evidenceType: 'primary', status: 'original', brewer: 'V60 02', doseGrams: 20,
    ratio: 330 / 20, temperatureC: 97, grind: null, guideSeconds: 255, guideRangeSeconds: [240, 270], bloomGrams: 60,
    geometry: 'aggressive bloom spin then two gentle spins', agitation: 'aggressive bloom spin and two gentle spins', executableCadence: false,
  },
  {
    id: 'heart-continuous-v1', author: 'Heart Roasters',
    canonicalUrl: 'https://www.heartroasters.com/pages/v60', publication: 'V60 brew guide',
    evidenceType: 'primary', status: 'original', brewer: 'V60 02', doseGrams: 22,
    ratio: 360 / 22, temperatureC: 95, temperatureRangeC: [93, 96], grind: 'medium-fine', guideSeconds: 145, guideRangeSeconds: [140, 150], bloomRangeGrams: [40, 50],
    bloomRestSeconds: 20, pourEndRangeSeconds: [110, 120],
    geometry: 'vigorous bloom stir, slow center pour', agitation: 'vigorous bloom stir and final stir', executableCadence: true,
  },
  {
    id: 'kurasu-controlled-pulses-v1', author: 'Kurasu',
    canonicalUrl: 'https://kurasu.kyoto/blogs/kurasu-journal/kurasu-coffee-brew-guide-2022', publication: 'controlled pulse guide',
    evidenceType: 'primary', status: 'adapted', brewer: 'V60 01', supportedV60_02: false, doseGrams: 14,
    ratio: null, temperatureC: null, grind: null, guideSeconds: 150,
    geometry: 'first and final spoon agitation', agitation: 'spoon agitation', changedFields: ['brewer', 'dose', 'ratio', 'temperature', 'grind', 'cadence'],
  },
  {
    // Observed in person, not a published recipe: Tal filmed two Koffee Mameya
    // (Tokyo) omakase brews on 2026-11-27, and the staff told him the house
    // timing (pours on a 30 s clock; 12g brews in 90 s, 20g in 95 s with 100g
    // pours, water at 90C). Audit notes: docs/data/v60-source-registry.md.
    id: 'mameya-three-pour-observed-v1', author: 'Koffee Mameya, Tokyo',
    canonicalUrl: 'https://koffee-mameya.com/', publication: 'omakase V60 (observed in person 2026-11-27)',
    evidenceType: 'observed', observedAt: '2026-11-27', status: 'original', brewer: 'V60 02', doseGrams: 12,
    // 90C is the house water temperature (Tal, 2026-11-27). It is part of the
    // method, so the bean's usual temperature does not override it.
    ratio: 15, temperatureC: 90, fixedTemperature: true, grind: 'medium-coarse (about 850 microns, estimated from a photo)',
    guideSeconds: 90, guideRangeSeconds: [85, 95], earlyPull: true,
    pourTargets: [{ seconds: 0, grams: 60 }, { seconds: 30, grams: 120 }, { seconds: 60, grams: 180 }], pourSeconds: 10, intervalSeconds: 30,
    staffTotals: [{ doseGrams: 12, waterGrams: 180, totalSeconds: 90 }, { doseGrams: 20, waterGrams: 300, totalSeconds: 95 }],
    geometry: 'spout below the dripper rim, thin stream about 6 g/s; pour 1 holds the center 2-3 s then small circles about once a second, pour 2 small circles throughout, pour 3 circles for about 5 s then holds still in the center; circles about 3 cm across', agitation: 'no stir and no swirl; the dripper is lifted off before it finishes draining', executableCadence: true,
  },
  {
    // Leaves Coffee Roasters' own two-kettle routine (Yasuo Ishii, Japan
    // Brewers Cup 2025), with every pour, gram and temperature shown on screen
    // in Acaia's routine video. Pour path from Tal's two videos at the Leaves
    // bar (2026-11-28): small circles in every pour. Notes:
    // docs/data/leaves-pour-over-observation-2026-11-28.md.
    id: 'leaves-two-kettle-v1', author: 'Leaves Coffee Roasters (Yasuo Ishii), Tokyo',
    canonicalUrl: 'https://www.youtube.com/watch?v=u7h58iudp-0', publication: '2025 Japan Brewers Cup routine (Acaia video), pour path observed at the bar 2026-11-28',
    evidenceType: 'primary', status: 'original',
    // Leaves brews on the Origami Pinn dripper (co-developed with Leaves); the
    // app runs the method on the V60 02.
    brewer: 'V60 02', observedBrewer: 'an Origami Pinn dripper', brewerAdapted: true,
    // 13g to 180g on stage (1:13.8). The app's V60 ratio floor is 1:15, so it
    // brews 12g to the same 180g, Leaves' everyday Pinn ratio.
    doseGrams: 13, ratio: 180 / 13,
    // Two kettles: 95C for the first two pours, 78C for the last.
    temperatureC: 95, fixedTemperature: true, secondKettleC: 78,
    grind: 'medium (Leaves lists 500-800 microns; the app starts at 800 because the V60 drains slower than the Pinn)',
    guideSeconds: 90, guideRangeSeconds: [85, 95], earlyPull: true, beverageGrams: 125,
    pourTargets: [{ seconds: 0, grams: 35 }, { seconds: 25, grams: 100 }, { seconds: 45, grams: 180 }],
    flowGramsPerSecond: 6,
    geometry: 'spout low, just above the dripper rim, thin stream; small circles about 2-3 cm across, a little faster than one a second, in every pour (measured on the bar videos)', agitation: 'no stir and no swirl; the drip is stopped at 125g in the server (about 1:30), before the bed finishes draining', executableCadence: true,
  },
]);

export const V60_TECHNIQUES = Object.freeze({
  smallPulse: { id: 'hoffmann-small-pulses', sourceIds: ['hoffmann-one-cup-v1'], label: 'balanced small-dose pulses' },
  largeBatch: { id: 'hoffmann-large-batch', sourceIds: ['hoffmann-large-batch-v1'], label: 'dedicated large-batch pours' },
  coarse46: { id: 'kasuya-coarse-pulses', sourceIds: ['kasuya-46-v1'], label: 'coarse controlled pulses' },
  twoStage: { id: 'rao-two-stage', sourceIds: ['rao-two-stage-v1'], label: 'high-energy two-stage brewing' },
  gentle: { id: 'gentle-main-pour', sourceIds: ['heart-continuous-v1'], label: 'gentle continuous main pour' },
  controlled: { id: 'kurasu-controlled-pulses', sourceIds: ['kurasu-controlled-pulses-v1'], label: 'controlled low-radius pulses' },
  // Picked automatically for light washed Alo-like beans (isMameyaV60Family in
  // src/lib/v60Adapter.js) and on request for any bean.
  mameya: { id: 'mameya-three-pour', sourceIds: ['mameya-three-pour-observed-v1'], label: 'three gentle spiral pours with an early pull' },
  // On request only: Leaves brews many coffees this way, so no bean family
  // picks it automatically.
  leaves: { id: 'leaves-two-kettle', sourceIds: ['leaves-two-kettle-v1'], label: 'two-kettle circles with an early pull' },
});

export function sourceById(id) { return V60_SOURCES.find((source) => source.id === id) || null; }
export function isKnownV60ParameterSource(id) { return Boolean(sourceById(id) || V60_RULES[id]); }

export function validateV60Registry() {
  const errors = [];
  for (const source of V60_SOURCES) {
    for (const key of ['id', 'author', 'canonicalUrl', 'publication', 'evidenceType', 'brewer', 'geometry', 'agitation']) {
      if (!source[key]) errors.push(`${source.id}:missing-${key}`);
    }
    if (source.supportedV60_02 !== false && source.brewer !== 'V60 02') errors.push(`${source.id}:unsupported-brewer`);
    if (!Number.isFinite(source.doseGrams)) errors.push(`${source.id}:non-finite-dose`);
    if (source.supportedV60_02 !== false && (!Number.isFinite(source.ratio) || !Number.isFinite(source.temperatureC))) errors.push(`${source.id}:non-finite-physical-field`);
    if (!['primary', 'observed'].includes(source.evidenceType)) errors.push(`${source.id}:unknown-evidence-type`);
    if (source.evidenceType === 'observed' && !source.observedAt) errors.push(`${source.id}:observed-without-date`);
  }
  for (const technique of Object.values(V60_TECHNIQUES)) {
    if (!technique.sourceIds.every((id) => sourceById(id))) errors.push(`${technique.id}:missing-source`);
  }
  return { valid: errors.length === 0, errors };
}
