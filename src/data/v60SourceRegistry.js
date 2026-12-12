// Machine-readable, human-audited hot V60 02 source registry.
// Numeric fields are starting evidence, not universal guarantees. Adapters
// record when a source recipe is scaled or bounded for the app.
export const V60_SOURCE_REGISTRY_VERSION = 'v60-hot-sources-v7';
export const V60_RULES = Object.freeze({
  'v60-adaptation-bounded-v1': { allowedFields: ['brewer', 'dose', 'ratio', 'temperature', 'grind', 'geometry', 'cadence', 'agitation', 'water', 'bloom', 'guide'], bounds: { dose: [12, 30], ratio: [15, 18.5] }, sourceIds: ['hoffmann-one-cup-v1', 'hoffmann-large-batch-v1', 'kasuya-46-v1', 'rao-two-stage-v1', 'heart-continuous-v1', 'kurasu-controlled-pulses-v1', 'mameya-three-pour-observed-v1', 'leaves-v60-card-v1', 'glitch-card-v1', 'glitch-v60-guide-v1', 'mameya-card-five-v1', 'mameya-card-six-v1'] },
  // Separate app-authored envelope for an explicit ratio preview experiment;
  // normal technique generation remains bounded by the rule above.
  'v60-explicit-ratio-adaptation-v1': { allowedFields: ['ratio', 'water', 'bloom'], bounds: { ratio: [10, 25] }, sourceIds: ['hoffmann-one-cup-v1', 'hoffmann-large-batch-v1', 'kasuya-46-v1', 'rao-two-stage-v1', 'heart-continuous-v1', 'kurasu-controlled-pulses-v1', 'mameya-three-pour-observed-v1', 'leaves-v60-card-v1', 'glitch-card-v1', 'glitch-v60-guide-v1', 'mameya-card-five-v1', 'mameya-card-six-v1'] },
  'v60-dose-scaling-v1': { allowedFields: ['dose', 'water', 'bloom', 'cadence', 'guide'], bounds: { dose: [12, 30] }, sourceIds: ['hoffmann-one-cup-v1', 'hoffmann-large-batch-v1', 'kasuya-46-v1', 'rao-two-stage-v1', 'heart-continuous-v1', 'mameya-three-pour-observed-v1', 'leaves-v60-card-v1', 'glitch-card-v1', 'glitch-v60-guide-v1', 'mameya-card-five-v1', 'mameya-card-six-v1'] },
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
    // said 20g uses 100g pours and takes 95 s (staffTotals, kept as a record;
    // since 2026-12-12 the lift follows shopLiftSeconds in v60Adapter.js, 1:45
    // at 20g, by Tal's call). ("A pour every 30 seconds", said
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
    // The basic Pinn card says 中挽き ("Medium Coarse" in English); 500-800
    // microns is its competition recipe. Owner Yasuo Ishii tells home brewers
    // of light roasts to grind finer. Research: docs/data/leaves-research-2026-12-10.md.
    grind: 'medium (中挽き; "Medium Coarse" on the English Pinn card); the app starts at 800 microns',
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
    // Glitch cuts the brew by server weight, on a scale that weighs the server
    // separately (owner Kiyokazu Suzuki, 2023 lecture at 53:39, on the Origami
    // recipe of the time: off at 200-210g, about 2:30; past 3:00 only for top
    // beans such as a Geisha). A home scale sits under server and dripper, so
    // the app lifts on the card's clock; weighing the cup is an optional tip.
    // Research: docs/data/glitch-research-2026-12-10.md.
    id: 'glitch-card-v1', author: 'GLITCH COFFEE & ROASTERS, Tokyo',
    canonicalUrl: 'https://glitchcoffee.com/', publication: 'BREW GUIDE card packed with the beans (photographed 2026-12-09)',
    evidenceType: 'primary', status: 'original',
    brewer: 'V60 02', sourceBrewer: 'an Origami Dripper S with a Kalita Wave 155 filter', brewerAdapted: true,
    doseGrams: 15, ratio: 16,
    // The card's range is 86-92C; 90C is inside it and inside the app's V60 range.
    temperatureC: 90, temperatureRangeC: [86, 92], fixedTemperature: true,
    grind: 'not on the card; Glitch\'s 2022 guide says "medium" and the owner\'s 2023 lecture slide says 中荒挽き (medium-coarse), and the shop hands out a ground sample; the app starts at 800 microns',
    guideSeconds: 150, guideRangeSeconds: [140, 150], earlyPull: true, pullWindowSeconds: 10, yieldGrams: [185, 190],
    pourTargets: [{ seconds: 0, grams: 40, pourSeconds: 10, restSeconds: 20 }, { seconds: 35, grams: 140, pourSeconds: 15, restSeconds: 10 }, { seconds: 80, grams: 240, pourSeconds: 15 }],
    geometry: 'low spout; pour 1 starts in the center and drifts outward in small circles, pours 2 and 3 stay around the center (seen on video; the card gives no path)', agitation: 'no stir, no swirl, no tap (card and video); the dripper comes off at 2:20-2:30 on the clock with coffee still on the bed (Glitch cuts by server weight on a second scale; the card yield is 185-190g)', executableCadence: true,
  },
  {
    // GLITCH COFFEE & ROASTERS' own HARIO V60 recipe, from the BREW GUIDE page
    // of their web shop (live on 2026-12-10, unchanged in every snapshot since
    // 2023-09), verbatim: "Paper : Hario 01 / Water temperature : 86-90 ℃ /
    // Dose : 15.5g / Yield : 200-210g / ①0:00-0:10 60g stir 5 times /
    // ②0:30-0:40 110g (Total 170g) / ③1:20-1:30 90g (Total 260g)". The page
    // gives no finish time. Glitch cuts every brew by server weight, on a
    // scale that weighs the server separately (Suzuki's 2023 lecture, for the
    // Origami recipe of the time: off at 200-210g, about 2:30, and cheaper
    // beans and Ethiopian naturals never past 3:00; baristas at Jimbocho and
    // Osaka on video). The live page is the Japanese default; the /en/ page
    // still shows the 2023 Origami recipe.
    // A home scale sits under server and dripper, so the app lifts on the
    // clock at 2:20-2:30, the window of Glitch's printed card. Pour style from
    // the shops on video: the early pours faster, the last one slower and
    // calm; no swirl, tap or spin anywhere. The stir is the guide's own.
    // Research: docs/data/glitch-research-2026-12-10.md.
    id: 'glitch-v60-guide-v1', author: 'GLITCH COFFEE & ROASTERS, Tokyo',
    canonicalUrl: 'https://shop.glitchcoffee.com/pages/brew-guide', publication: 'HARIO V60 hot recipe on the web BREW GUIDE (read 2026-12-10)',
    evidenceType: 'primary', status: 'original',
    brewer: 'V60 02', sourceBrewer: 'the Hario V60 01', brewerAdapted: true,
    doseGrams: 15.5, ratio: 260 / 15.5,
    // 86-90C on the guide; Suzuki: "this recipe is 90C". 90C is also the V60 floor.
    temperatureC: 90, temperatureRangeC: [86, 90], fixedTemperature: true,
    grind: 'not on the V60 guide; Glitch\'s 2022 guide says "medium" and Suzuki\'s 2023 slide says 中荒挽き (medium-coarse); the app starts at 800 microns',
    guideSeconds: 150, guideRangeSeconds: [140, 150], earlyPull: true, pullWindowSeconds: 10, yieldGrams: [200, 210],
    pourTargets: [{ seconds: 0, grams: 60, pourSeconds: 10, restSeconds: 20 }, { seconds: 30, grams: 170, pourSeconds: 10, restSeconds: 40 }, { seconds: 80, grams: 260, pourSeconds: 10 }],
    geometry: 'pour 1 in small circles from the center, then the stir; pour 2 steady circles around the center; pour 3 slower and calm around the center', agitation: 'stir 5 times with a spoon after the first pour (the guide), nothing after; no swirl, tap or spin; the dripper comes off at 2:20-2:30 on the clock with coffee still on the bed', executableCadence: true,
  },
  {
    // Koffee Mameya's per-bean V60 card method for light roasts. Every card
    // found from 2020 to 2024 uses 90C, water 15-16x the dose, and equal
    // pours: 5 for light roasts, 6 for dark (staff on video 2021, BH Japan
    // with barista Miki 2024). A photo of the 2022 card for a light Geisha
    // reads Hario, 14g, 210ml, 5 pours, 140 sec, 90C, 中細 (medium-fine); the
    // customer's write-up adds "42-84-126-168-210" and a 30 s bloom. The time of
    // each later pour is not written on any card: the app pours every 25 s
    // after the bloom, so the last pour ends near 1:50 and the bed has drained
    // by 2:20 (owner Eiichi Kunitomo's 2018 brew spaced his pours 24-38 s and
    // lifted the dripper while it still dripped). Staff advice (2020): the
    // second pour in circles to stir the grounds, later pours thin and quiet
    // on the center only. No swirl or spoon in any Mameya footage.
    // Research: docs/data/mameya-research-2026-12-10.md.
    id: 'mameya-card-five-v1', author: 'Koffee Mameya, Tokyo',
    canonicalUrl: 'https://note.com/manamimushi/n/n5dd347bfb4fa', publication: 'per-bean V60 card, 5 equal pours for light roasts (2022 card; 2020-2024 cards)',
    evidenceType: 'primary', status: 'original', brewer: 'V60 02', doseGrams: 14,
    ratio: 15, temperatureC: 90, fixedTemperature: true,
    grind: 'medium-fine (中細挽き; Kalita Mirukko 3.5 on a 2021 card); the app starts at 750 microns',
    guideSeconds: 140, guideRangeSeconds: [135, 140], earlyPull: true,
    equalPours: { count: 5, bloomRestSeconds: 30, intervalSeconds: 25, gramsPerSecond: 5, finishSeconds: 140 },
    inferredCadence: 'The card gives the pours and the finish, not when each pour after the bloom starts, so the app spaces them 25 seconds apart.',
    geometry: 'pour 1 over the whole bed; pour 2 in circles so the stream stirs the grounds a little; pours 3-5 a thin, quiet stream on the center only', agitation: 'no spoon, no swirl; only the second pour moves the grounds; the dripper comes off by 2:20', executableCadence: true,
  },
  {
    // Koffee Mameya's per-bean V60 card method for medium and dark roasts:
    // the same card with 6 equal pours (staff on video 2021: "dark = 6";
    // 2021 medium Haile Selassie card 14g/210ml, 中挽, 6 pours, 180 s; 2024
    // deep-roast card 12g/192g, 6 pours, about 3:00). The time of each later
    // pour is not written down: the app keeps the light card's 30 s bloom and
    // 25 s spacing, so the last pour ends near 2:15 and the brew finishes by
    // 3:00. Research: docs/data/mameya-research-2026-12-10.md.
    id: 'mameya-card-six-v1', author: 'Koffee Mameya, Tokyo',
    canonicalUrl: 'https://indoor-jinji.com/koffee-mameya/', publication: 'per-bean V60 card, 6 equal pours for medium and dark roasts (2021 and 2024 cards)',
    evidenceType: 'primary', status: 'original', brewer: 'V60 02', doseGrams: 14,
    ratio: 15, temperatureC: 90, fixedTemperature: true,
    grind: 'medium (中挽 on the 2021 card); the app starts at 850 microns',
    guideSeconds: 180, guideRangeSeconds: [175, 180], earlyPull: true,
    equalPours: { count: 6, bloomRestSeconds: 30, intervalSeconds: 25, gramsPerSecond: 5, finishSeconds: 180 },
    inferredCadence: 'The card gives the pours and the finish, not when each pour after the bloom starts, so the app spaces them 25 seconds apart.',
    geometry: 'pour 1 over the whole bed; pour 2 in circles so the stream stirs the grounds a little; pours 3-6 a thin, quiet stream on the center only', agitation: 'no spoon, no swirl; only the second pour moves the grounds; the dripper comes off by 3:00', executableCadence: true,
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
  mameya: { id: 'mameya-three-pour', sourceIds: ['mameya-three-pour-observed-v1'], label: 'three gentle spiral pours 35 seconds apart with an early pull', shop: 'mameya' },
  // Mameya's per-bean card method: 5 equal pours for light roasts, 6 for
  // medium and dark. Picked automatically for coffees from Mameya (roaster or
  // "sourced by"), by roast; on request for any bean.
  mameyaFive: { id: 'mameya-card-five', sourceIds: ['mameya-card-five-v1'], label: 'five equal pours with a 30-second bloom', shop: 'mameya' },
  mameyaSix: { id: 'mameya-card-six', sourceIds: ['mameya-card-six-v1'], label: 'six equal pours for a fuller cup', shop: 'mameya' },
  // Leaves packs this card with every coffee, so its own beans get it
  // automatically (roasterPattern); any other bean only on request.
  leaves: { id: 'leaves-v60-card', sourceIds: ['leaves-v60-card-v1'], label: 'three timed pours, a center finish and an early pull', roasterPattern: /\bleaves coffee\b|^\s*leaves\b/i, shop: 'leaves' },
  // Glitch's own V60 recipe: picked automatically for Glitch's beans.
  glitchV60: { id: 'glitch-v60-guide', sourceIds: ['glitch-v60-guide-v1'], label: 'a stirred first pour, three timed pours and an early pull', roasterPattern: /\bglitch\b/i, shop: 'glitch' },
  // Glitch's printed Origami card run on the V60: on request.
  glitch: { id: 'glitch-card', sourceIds: ['glitch-card-v1'], label: 'three timed pours with an early pull on the clock', shop: 'glitch' },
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
