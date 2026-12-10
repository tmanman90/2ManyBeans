// Machine-readable, human-audited hot V60 02 source registry.
// Numeric fields are starting evidence, not universal guarantees. Adapters
// record when a source recipe is scaled or bounded for the app.
export const V60_SOURCE_REGISTRY_VERSION = 'v60-hot-sources-v6';
export const V60_RULES = Object.freeze({
  'v60-adaptation-bounded-v1': { allowedFields: ['brewer', 'dose', 'ratio', 'temperature', 'grind', 'geometry', 'cadence', 'agitation', 'water', 'bloom', 'guide'], bounds: { dose: [12, 30], ratio: [15, 18.5] }, sourceIds: ['hoffmann-one-cup-v1', 'hoffmann-large-batch-v1', 'kasuya-46-v1', 'rao-two-stage-v1', 'heart-continuous-v1', 'kurasu-controlled-pulses-v1', 'mameya-three-pour-observed-v1', 'leaves-v60-card-v1', 'glitch-card-v1'] },
  // Separate app-authored envelope for an explicit ratio preview experiment;
  // normal technique generation remains bounded by the rule above.
  'v60-explicit-ratio-adaptation-v1': { allowedFields: ['ratio', 'water', 'bloom'], bounds: { ratio: [10, 25] }, sourceIds: ['hoffmann-one-cup-v1', 'hoffmann-large-batch-v1', 'kasuya-46-v1', 'rao-two-stage-v1', 'heart-continuous-v1', 'kurasu-controlled-pulses-v1', 'mameya-three-pour-observed-v1', 'leaves-v60-card-v1', 'glitch-card-v1'] },
  'v60-dose-scaling-v1': { allowedFields: ['dose', 'water', 'bloom', 'cadence', 'guide'], bounds: { dose: [12, 30] }, sourceIds: ['hoffmann-one-cup-v1', 'hoffmann-large-batch-v1', 'kasuya-46-v1', 'rao-two-stage-v1', 'heart-continuous-v1', 'mameya-three-pour-observed-v1', 'leaves-v60-card-v1', 'glitch-card-v1'] },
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
    // Koffee Mameya (Tokyo) omakase V60, 2026-11-27. Two recipe cards the
    // staff wrote for Tal agree: 12g to 180ml (1:15), 90C, "60ml x3 / 35sec",
    // 90 s total, grind "medium" on one and "medium fine" on the other. His two
    // counter videos show the same clock (pours at 0:00, 0:35 and 1:10) and the
    // dripper lifted at about 1:30 with coffee still on the bed. The staff also
    // said 20g uses 100g pours and takes 95 s. ("A pour every 30 seconds", said
    // out loud, was rounded: the cards and both videos say 35.) Audit notes:
    // docs/data/mameya-v60-observation-2026-11-27.md.
    id: 'mameya-three-pour-observed-v1', author: 'Koffee Mameya, Tokyo',
    canonicalUrl: 'https://koffee-mameya.com/', publication: 'omakase V60 recipe cards and counter videos (2026-11-27)',
    evidenceType: 'observed', observedAt: '2026-11-27', status: 'original', brewer: 'V60 02', doseGrams: 12,
    // 90C is the house water temperature, on both cards. It is part of the
    // method, so the bean's usual temperature does not override it.
    ratio: 15, temperatureC: 90, fixedTemperature: true, grind: 'medium to medium-fine (the two cards); about 800 microns',
    guideSeconds: 90, guideRangeSeconds: [85, 95], earlyPull: true,
    pourTargets: [{ seconds: 0, grams: 60 }, { seconds: 35, grams: 120 }, { seconds: 70, grams: 180 }], pourSeconds: 10, intervalSeconds: 35,
    staffTotals: [{ doseGrams: 12, waterGrams: 180, totalSeconds: 90 }, { doseGrams: 20, waterGrams: 300, totalSeconds: 95 }],
    geometry: 'spout below the dripper rim, thin stream about 6 g/s; pour 1 holds the center 2-3 s then small circles about once a second, pour 2 small circles throughout, pour 3 circles for about 5 s then holds still in the center; circles about 3 cm across', agitation: 'no stir and no swirl; the dripper is lifted off before it finishes draining', executableCadence: true,
  },
  {
    // Leaves Coffee Roasters' own V60 card, packed with every bag until mid
    // 2026 ("All beans come with the same card", reprinted by emgoto): Hario
    // V60 01, 13g to 200g (1:15.4), 92C, 1:30-2:00 total. 0:00 pour 30g at
    // 7.5 g/s in an even spiral; 0:30 add 100g at 15 g/s (130g); 0:45 add 70g
    // at 10 g/s in the center (200g). The card on Tal's bag (Dec 2026) is the
    // same three pours on the Origami Pinn at 90C and slower flows, and says to
    // remove the dripper around 1:30, before it fully drains. The Pinn drains
    // faster than a V60 (28 mm hole), so the app keeps the V60 card and its
    // 2:00 limit, and takes the early pull from the Pinn card. Notes:
    // docs/data/leaves-pour-over-observation-2026-11-28.md.
    id: 'leaves-v60-card-v1', author: 'Leaves Coffee Roasters, Tokyo',
    canonicalUrl: 'https://www.emgoto.com/leaves-coffee/', publication: 'V60 recipe card packed with every bag (reprinted 2026-06-25), with the early pull from the current Origami Pinn card',
    evidenceType: 'primary', status: 'original',
    brewer: 'V60 02', sourceBrewer: 'the Hario V60 01', brewerAdapted: true,
    doseGrams: 13, ratio: 200 / 13,
    // 92C on the V60 card (90C on the Pinn card). Part of the method.
    temperatureC: 92, fixedTemperature: true,
    grind: 'medium (Leaves lists 500-800 microns for the Pinn; the app starts at 800 because the V60 drains slower)',
    guideSeconds: 120, guideRangeSeconds: [90, 120], earlyPull: true,
    pourTargets: [{ seconds: 0, grams: 30, gramsPerSecond: 7.5 }, { seconds: 30, grams: 130, gramsPerSecond: 15 }, { seconds: 45, grams: 200, gramsPerSecond: 10 }],
    geometry: 'pour 1 draws an even spiral over the bed, pour 2 the same spiral at a faster flow, pour 3 held in the center', agitation: 'no stir and no swirl; the dripper comes off by 2:00 even if coffee is still on the bed', executableCadence: true,
  },
  {
    // GLITCH COFFEE & ROASTERS (Tokyo): the BREW GUIDE card packed with their
    // beans (Tal's photo, 2026-12-09), verbatim: water 240g / 86-92C, dose
    // 15.0g, Origami Dripper S, Kalita Wave Filter 155; 0:00-0:10 1st pour
    // 40g; 0:35-0:50 2nd pour 140g (100g); 1:20-1:35 3rd pour 240g (100g);
    // 2:20-2:30 finish (yield 185-190g). The same card runs in its own dripper
    // as the Kalita Wave 155 source in src/data/manualSources/kalita.js; this
    // entry runs it on the V60 02 for a V60 brewer. The card gives no grind
    // and no pour path; the path is from a continuous video of a Glitch
    // (Ginza) barista brewing on the Origami (Precision Coffee Lab,
    // youtube.com/watch?v=8E7SULYChmE, 2:43-4:26): low spout, pour 1 from the
    // center drifting outward, pours 2 and 3 kept around the center, no swirl,
    // stir or tap, pours at about 0:00, 0:30 and 1:30 from first water.
    id: 'glitch-card-v1', author: 'GLITCH COFFEE & ROASTERS, Tokyo',
    canonicalUrl: 'https://glitchcoffee.com/', publication: 'BREW GUIDE card packed with the beans (photographed 2026-12-09)',
    evidenceType: 'primary', status: 'original',
    brewer: 'V60 02', sourceBrewer: 'an Origami Dripper S with a Kalita Wave 155 filter', brewerAdapted: true,
    doseGrams: 15, ratio: 16,
    // The card's range is 86-92C; 90C is inside it and inside the app's V60 range.
    temperatureC: 90, temperatureRangeC: [86, 92], fixedTemperature: true,
    grind: 'not on the card; the app starts at 700 microns, a little finer than the flat-bottom Origami needs',
    guideSeconds: 150, guideRangeSeconds: [140, 150], earlyPull: true, pullWindowSeconds: 10, yieldGrams: [185, 190],
    pourTargets: [{ seconds: 0, grams: 40, pourSeconds: 10 }, { seconds: 35, grams: 140, pourSeconds: 15 }, { seconds: 80, grams: 240, pourSeconds: 15 }],
    geometry: 'low spout; pour 1 starts in the center and drifts outward in small circles, pours 2 and 3 stay around the center (seen on video; the card gives no path)', agitation: 'no stir, no swirl, no tap (card and video); the dripper comes off at 2:20-2:30 on the clock with coffee still on the bed; the cup should weigh 185-190g (Glitch reads it on a scale under the server alone)', executableCadence: true,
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
  mameya: { id: 'mameya-three-pour', sourceIds: ['mameya-three-pour-observed-v1'], label: 'three gentle spiral pours 35 seconds apart with an early pull' },
  // Leaves packs this card with every coffee, so its own beans get it
  // automatically (roasterPattern); any other bean only on request.
  leaves: { id: 'leaves-v60-card', sourceIds: ['leaves-v60-card-v1'], label: 'three timed pours, a center finish and an early pull', roasterPattern: /\bleaves coffee\b|^\s*leaves\b/i },
  // Picked automatically for Glitch's own beans (roasterPattern) and on request.
  glitch: { id: 'glitch-card', sourceIds: ['glitch-card-v1'], label: 'three timed pours with a yield-based early pull', roasterPattern: /\bglitch\b/i },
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
