import { kalitaGrindBaselineMicrons } from '../kalitaConfiguration.js';
import { GLITCH_FOUR_POUR_MIN_DOSE, GLITCH_ORIGAMI_20, MAMEYA_WAVE_155, wavePourStages } from '../waveSchedules.js';

// The 2024 comparison identifies the Wave, ratio, temperature and pour count.
// Keep our timer separate from both that experiment and the 2021 card.
function mameyaWaveGuide(size, dose) {
  const water = dose * 16;
  const cues = [
    'Wet the entire bed in a low spiral',
    'Use small circles to wet any dry patches',
    'Keep a thin stream inside the coffee bed',
    'Keep the stream low and steady',
    'Pour gently near the center',
    'Finish in the center, then let the bed drain',
  ];
  return {
    id: `mameya-wave-${size}-six-pour-guide`, revision: 1,
    title: `Mameya Wave ${size} six-pour adaptation`, author: 'Professor Ruphus',
    source: {
      url: 'https://note.com/bhjapan/n/n86969d29f31b', publishedAt: '2024-10-09', accessedAt: '2026-12-12',
      verification: 'primary-text', locator: 'Barista Hustle Japan with Koffee Mameya, dark washed Kenya on Kalita Wave. 12g coffee, 192g water, 90°C, six pours.',
    },
    equipment: { brewer: 'kalita', size, model: 'Wave', filter: `wave-${size}`, material: null },
    mode: 'hot', coffeeGrams: dose,
    water: { brewGrams: water, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null },
    temperature: { value: 90, unit: 'C' },
    grind: { description: null, microns: null, native: null },
    applicability: { roasts: ['dark'], beans: ['Kenya washed'], notes: 'The Wave gave the dark Kenya a richer mouthfeel in the comparison. Treat other coffees as experiments.' },
    editorialChoices: [
      { path: 'equipment.size', original: null, value: size, reason: 'The comparison names the Wave without a size.' },
      ...(dose === 12 ? [] : [{ path: 'coffeeGrams', original: 12, value: dose, reason: 'Scale the 1:16 ratio to the larger Wave.' }]),
      { path: 'stages', original: null, value: 'Six equal pours every 30 seconds', reason: 'Professor Ruphus supplies the split, pour path and clock.' },
      { path: 'finish', original: null, value: 'Drain after pour six', reason: 'The comparison gives no finish time or lift cue.' },
    ],
    appGrindMicrons: kalitaGrindBaselineMicrons(size), equalPourCount: cues.length,
    guideNote: 'Mameya used six pours at 90°C and 1:16 for a fuller cup on a dark Kenyan coffee. Professor Ruphus estimated the split, timing, grind and pour path.',
    coaching: {
      introduction: `Here’s my adaptation of Mameya’s six pours for your Wave ${size}.`,
      technique: 'I’d use the small pours for a fuller cup. Wet the whole bed first, then keep the last two pours low and close to the center. Let it drain.',
    },
    clock: { origin: 'first-water' },
    preparation: [`Rinse the Wave ${size} paper, empty the server and level the bed.`],
    stages: cues.map((cue, index) => {
      const waterToGrams = Math.round(water * (index + 1) / cues.length);
      return {
        id: `pour-${index + 1}`, kind: 'pour', label: `Pour to ${waterToGrams}g. ${cue}.`,
        trigger: { type: 'elapsed', seconds: index * 30 }, waterToGrams,
        geometry: cue, agitation: null, valve: null, durationSeconds: Math.round(water / 6 / 5),
      };
    }),
    finish: { minSeconds: 180, maxSeconds: size === '155' ? 210 : 240,
      guidance: 'Watch how far the water falls between pours. If it still sits high and the finish tastes dry, try one step coarser next time.' },
    unknowns: ['Wave size, grind, individual weights, timing, pour path and finish were unpublished.'],
    admission: { status: 'ready', blockers: [] },
  };
}

function leavesWaveGuide(size) {
  // The Pinn has one wide outlet. Keep its proportions and center finish,
  // with more space between pours on a larger, three-hole Wave.
  const dose = size === '155' ? 13 : 20;
  const water = Math.round(dose * 200 / 13);
  const first = Math.round(water * 0.15);
  const second = Math.round(water * 0.65);
  const lastStart = dose === 13 ? 45 : 50;
  const lift = dose === 13 ? 90 : 105;
  return {
    showPourDuration: true,
    id: `leaves-pinn-wave-${size}-guide`, revision: 1, title: `Leaves Pinn adapted to Wave ${size}`, author: 'Professor Ruphus',
    source: {
      url: 'https://origami-kai.com/blogs/special-feature/origami-leaves-coffee-roasters',
      publishedAt: null, accessedAt: '2026-12-12', verification: 'primary-text',
      locator: 'Printed Leaves Origami Pinn card, 13g to 200g, 90°C. The linked manufacturer page describes the brewer and 90-second design.',
    },
    equipment: { brewer: 'kalita', size, model: 'Wave', filter: `wave-${size}`, material: null },
    mode: 'hot', coffeeGrams: dose,
    water: { brewGrams: water, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null },
    temperature: { value: 90, unit: 'C' }, grind: { description: null, microns: null, native: null },
    applicability: { roasts: ['light'], beans: [], notes: 'Try for a light, clear cup with an early lift.' },
    editorialChoices: [
      { path: 'equipment.model', original: 'Origami Pinn', value: 'Wave', reason: 'Transfer the pour pattern to a flat bed and three outlets.' },
      { path: 'coffeeGrams', original: 13, value: dose, reason: 'Keep the printed proportions at the starting dose for this size.' },
    ],
    appGrindMicrons: kalitaGrindBaselineMicrons(size),
    guideNote: 'The Pinn card uses 13g to 200g at 90°C. Professor Ruphus adapted the grind, pour path and lift for the Wave.',
    coaching: {
      introduction: `Here’s the Leaves Pinn method adapted to your Wave ${size}.`,
      technique: 'Use a low spiral to wet the flat bed. Pour faster in the middle, then hold the stream still in the center. Lift on the clock.',
    },
    clock: { origin: 'first-water' },
    preparation: [`Rinse the Wave ${size} paper and empty the server. Level the grounds.`],
    stages: [
      { id: 'wet', kind: 'pour', label: `Wet the whole bed in a low spiral to ${first}g`, trigger: { type: 'elapsed', seconds: 0 }, waterToGrams: first, durationSeconds: Math.round(first / 5), geometry: 'spiral', agitation: null, valve: null },
      { id: 'main', kind: 'pour', label: `Pour faster in small circles to ${second}g, staying off the paper`, trigger: { type: 'elapsed', seconds: 30 }, waterToGrams: second, durationSeconds: Math.round((second - first) / 10), geometry: 'circles', agitation: null, valve: null },
      { id: 'center', kind: 'pour', label: `Pour steadily in the center to ${water}g. No swirl.`, trigger: { type: 'elapsed', seconds: lastStart }, waterToGrams: water, durationSeconds: Math.round((water - second) / 7), geometry: 'center', agitation: null, valve: null },
      { id: 'lift', kind: 'finish', label: 'Lift the dripper now, even if the bed is still wet.', trigger: { type: 'elapsed', seconds: lift }, waterToGrams: null, geometry: null, agitation: null, valve: null },
    ],
    finish: { minSeconds: lift, maxSeconds: lift, cue: 'clock', movesWithDose: true,
      guidance: 'If the cup is thin and the bed still flooded at lift, try a coarser grind next time to speed the drain.' },
    unknowns: ['The original card gives no Wave grind or drain time.'],
    admission: { status: 'ready', blockers: [] },
  };
}

const glitch155 = {
  // GLITCH COFFEE & ROASTERS (Tokyo): the printed BREW GUIDE card packed with
  // their beans, photographed by Tal on 2026-12-09. The card is written for
  // an Origami Dripper S with a Kalita Wave 155 filter. An earlier version on
  // Glitch's Instagram (reprinted by Tokyo Cafe Gallery) had 86-90C, pours
  // ending at 0:45 and 1:25, and a 190g yield.
  id: 'glitch-origami-wave-155-2026', revision: 1, title: 'Glitch Coffee Origami × Kalita Wave 155', author: 'GLITCH COFFEE & ROASTERS',
  source: {
    url: 'https://glitchcoffee.com/', publishedAt: null, accessedAt: '2026-12-09', verification: 'primary-text',
    locator: 'Printed BREW GUIDE card packed with the beans: What you need; Brew guide 0:00 to 2:30 (photographed 2026-12-09)',
    relatedUrls: ['https://tokyocafegallery.com/glitch-%E3%83%AC%E3%82%B7%E3%83%94/'],
  },
  equipment: { brewer: 'kalita', size: '155', model: 'Wave', filter: 'wave-155', material: null },
  mode: 'hot', coffeeGrams: 15,
  water: { brewGrams: 240, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: { min: 185, max: 190 }, icePlacement: null },
  temperature: { value: { min: 86, max: 92 }, unit: 'C' },
  grind: { description: null, microns: null, native: null },
  applicability: { roasts: ['light'], beans: [], notes: 'Glitch packs this card with its light-roast beans; the card names no roast or process.' },
  editorialChoices: [
    { path: 'equipment.model', original: 'Origami Dripper S', value: 'Wave', reason: 'The Wave 155 takes the same paper as the printed Origami recipe. Check how quickly the bed drains.' },
  ],
  clock: { origin: 'first-water' },
  preparation: ['Rinse the Kalita Wave 155 filter and warm the server; discard the rinse water. Level the coffee bed.'],
  stages: [
    { id: 'first', kind: 'pour', label: '0:00–0:10 first pour to 40g', trigger: { type: 'elapsed', seconds: 0 }, waterToGrams: 40, geometry: null, agitation: null, valve: null, durationSeconds: 10 },
    { id: 'second', kind: 'pour', label: '0:35–0:50 second pour, 100g, to 140g', trigger: { type: 'elapsed', seconds: 35 }, waterToGrams: 140, geometry: null, agitation: null, valve: null, durationSeconds: 15 },
    { id: 'third', kind: 'pour', label: '1:20–1:35 third pour, 100g, to 240g', trigger: { type: 'elapsed', seconds: 80 }, waterToGrams: 240, geometry: null, agitation: null, valve: null, durationSeconds: 15 },
    { id: 'finish', kind: 'finish', label: 'Finish at 2:20–2:30: lift the dripper off on the clock, even if coffee is still on the bed', trigger: { type: 'elapsed', seconds: 140 }, waterToGrams: null, geometry: null, agitation: null, valve: null, durationSeconds: null },
  ],
  // Glitch lifts the dripper on the clock while coffee is still on the bed
  // (cue 'clock'), so at another dose the app moves the pull with the bed
  // depth (movesWithDose; see applyManualSourceDosePolicy).
  finish: { minSeconds: 140, maxSeconds: 150, cue: 'clock', movesWithDose: true },
  unknowns: ['The card gives no grind, pour path or agitation.', 'Glitch cuts the brew by server weight, on a scale that weighs the server separately (yield 185–190g on this card). With one scale under the server and dripper the reading stays at the water poured, so the app lifts the dripper on the card\'s clock, at 2:20–2:30.', 'The card is written for the Origami Dripper S; no measured drain comparison with a Kalita Wave dripper was found.'],
  admission: { status: 'ready', blockers: [] },

  guideNote: 'Glitch used an Origami S with Wave 155 paper. Professor Ruphus adapted the printed recipe to a three-hole Wave.',
  coaching: {
    introduction: 'Here’s Glitch’s printed Origami recipe adapted to your Wave.',
    technique: 'Wet the flat bed evenly. Pour low in small circles, then lift on the clock. Skip the spoon stir.',
  },
};

// Keep the prior records available by explicit revision for saved cards and
// pending proposals. Only the current guides appear in the technique picker.
const glitch185 = {
  ...glitch155,
  id: 'glitch-origami-wave-185-guide', title: 'Glitch Origami adapted to Wave 185', author: 'Professor Ruphus',
  equipment: { ...glitch155.equipment, size: '185', filter: 'wave-185' },
  preparation: ['Rinse the Wave 185 paper and warm the server. Empty the server and level the bed.'],
  editorialChoices: [
    { path: 'equipment.model', original: 'Origami Dripper S', value: 'Wave', reason: 'Transfer the card’s pour sequence and lift to the Wave 185.' },
    { path: 'equipment.filter', original: 'wave-155', value: 'wave-185', reason: 'Use the larger paper for the Wave 185. Check drainage at lift.' },
  ],
  appGrindMicrons: kalitaGrindBaselineMicrons('185'),
};

export const PREVIOUS_WAVE_SOURCES = [
  glitch155, glitch185, mameyaWaveGuide('155', 12), mameyaWaveGuide('185', 20),
];

function mameyaLesson(size) {
  const filmed = size === '155';
  const dose = filmed ? MAMEYA_WAVE_155.dose : 20;
  const water = dose * 16;
  const guideNote = 'Takamasa Miki of Koffee Mameya Kakeru supervised this dark roast lesson on a Wave 155. '
    + 'It uses 12.5g, 200g of water and a medium-fine grind. Pour at about 3g/s and drain fully. '
    + (filmed ? 'Professor Ruphus estimates the grinder setting.' : 'Professor Ruphus adapted the pours and grind for the Wave 185.');
  return {
    id: `mameya-wave-${size}-six-pour-guide`, revision: 2,
    title: `Mameya Wave ${size} six-pour ${filmed ? 'lesson' : 'adaptation'}`, author: 'Professor Ruphus',
    source: {
      url: 'https://www.youtube.com/watch?v=u5h4KQaQCEE&t=39s', publishedAt: null, accessedAt: '2026-12-26',
      verification: 'primary-video', locator: 'Coffee Music Mode, Japanese dark roast lesson. Rani demonstrates six pours on a Wave 155 under Takamasa Miki’s supervision.',
      relatedUrls: ['https://note.com/bhjapan/n/n86969d29f31b'],
    },
    equipment: { brewer: 'kalita', size, model: 'Wave', filter: `wave-${size}`, material: null },
    mode: 'hot', coffeeGrams: dose,
    water: { brewGrams: water, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null },
    temperature: { value: 90, unit: 'C' },
    grind: { description: 'medium-fine (中細挽き)', microns: null, native: null },
    applicability: { roasts: ['dark'], beans: [], notes: 'Try this for a fuller cup with a darker roast.' },
    editorialChoices: [
      { path: 'stages', original: 'About 3g/s', value: 'Rounded pour durations', reason: 'Use whole seconds for the timer.' },
      ...(filmed ? [] : [
        { path: 'equipment.size', original: '155', value: size, reason: 'Use the larger Wave and matching paper.' },
        { path: 'coffeeGrams', original: MAMEYA_WAVE_155.dose, value: dose, reason: 'Keep 1:16 and divide the water into six pours.' },
      ]),
    ],
    appGrindMicrons: kalitaGrindBaselineMicrons(size),
    waveSchedule: 'mameya-six', referenceDose: MAMEYA_WAVE_155.dose, showPourDuration: true, guideNote,
    coaching: {
      introduction: `Here’s my adaptation of Mameya’s six pours for your Wave ${size}.`,
      technique: 'Wet the whole bed with the first pour. Keep all six pours gentle, about 3g/s. Let the last one drain fully.',
    },
    clock: { origin: 'first-water' },
    preparation: [`Rinse the Wave ${size} paper, empty the server and level the bed.`],
    stages: wavePourStages('mameya-six', water),
    finish: null, drainCue: { hint: 'Let it drain fully', instruction: MAMEYA_WAVE_155.finish },
    unknowns: ['No exact drain time, grinder dial setting or larger dose was demonstrated.'],
    admission: { status: 'ready', blockers: [] },
  };
}

const WAVE_COMPARISON = 'https://www.youtube.com/watch?v=SoqkhJC2k_k&t=570s';

// Select one of the two Origami S anchors before projecting the dose. The
// same technique stays selected when the user crosses the midpoint in either
// direction. Each snapshot records only the source used for that brew.
export function glitchWaveForDose(record, dose) {
  const base = record.equipment.size === '155' ? glitch155 : glitch185;
  if (dose < GLITCH_FOUR_POUR_MIN_DOSE) return {
    ...base, revision: 2,
    source: { ...base.source, relatedUrls: [...base.source.relatedUrls, WAVE_COMPARISON] },
    unknowns: [
      ...base.unknowns.slice(0, 2),
      'A glass Wave and an Origami with Wave paper finished together in one test with a different recipe. Check the flow on your brewer.',
    ],
  };
  const { dose: coffeeGrams, targets, lift, taste } = GLITCH_ORIGAMI_20;
  const brewGrams = targets.at(-1);
  return {
    ...base, revision: 2, coffeeGrams,
    source: {
      url: 'https://glitchcoffee.com/', publishedAt: null, accessedAt: '2026-12-26', verification: 'primary-text',
      locator: 'GLITCH COFFEE & ROASTERS, direct reply about 20g on the Origami S, 26 December 2026. Temperature range from the separate 15g printed card.',
      relatedUrls: [WAVE_COMPARISON],
    },
    water: { ...base.water, brewGrams, yieldGrams: null },
    waveSchedule: 'glitch-four', showPourDuration: true,
    stages: wavePourStages('glitch-four', brewGrams),
    finish: null, drainCue: { hint: 'Lift as the drops spread out', instruction: lift, guidance: taste },
    editorialChoices: [
      { path: 'equipment.model', original: 'Origami Dripper S', value: 'Wave', reason: 'Use the GLITCH starts and weights. Watch the flow under the three outlets.' },
      { path: 'equipment.filter', original: null, value: base.equipment.filter, reason: 'Use the paper that fits the Wave. The 20g reply did not specify a filter.' },
      { path: 'stages', original: 'Four starts and targets', value: 'Estimated pour durations', reason: 'GLITCH gave no flow rate. Use a slower wetting pour and three steady pours.' },
      { path: 'temperature', original: null, value: base.temperature, reason: 'Carry over the printed 15g range.' },
    ],
    guideNote: 'GLITCH recommends four pours at 20g on the Origami S. Lift as the drops spread out. '
      + 'The Wave pour speeds and paths are home estimates. Temperature comes from the 15g card.',
    coaching: {
      introduction: `Here’s GLITCH’s four-pour Origami S recipe adapted to your Wave ${base.equipment.size}.`,
      technique: `Wet the whole bed, pour twice in circles and finish gently in the center. ${lift}`,
    },
    unknowns: ['The 20g reply gives no grind, temperature, filter, yield, pour duration, exact path or lift time.'],
  };
}

export const KALITA_SOURCES = [
  {
    id: 'kurasu-wave-155-2023', revision: 1, title: 'Kurasu Wave 155', author: 'Kurasu',
    source: { url: 'https://kurasu.kyoto/blogs/kurasu-journal/how-to-brew-with-kalita-wave-2023', publishedAt: '2023-03-13', accessedAt: '2026-09-07', verification: 'primary-text', locator: 'What you need; Recipe; Step by step; Tips 1–5' },
    equipment: { brewer: 'kalita', size: '155', model: 'Wave', filter: 'wave-155', material: null },
    mode: 'hot', coffeeGrams: 14,
    water: { brewGrams: 200, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null },
    temperature: { value: 92, unit: 'C' },
    grind: { description: 'Coarse', microns: null, native: null },
    applicability: { roasts: ['light'], beans: ['Guatemala Mauricio Rosales'], notes: 'Featured coffee; no process-wide recommendation.' },
    clock: { origin: 'first-water' },
    preparation: ['Support filter pleats while rinsing, first centrally and then around the waves.'],
    stages: [
      { id: 'bloom', kind: 'pour', label: 'Pour to 30g', trigger: { type: 'elapsed', seconds: 0 }, waterToGrams: 30, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'second', kind: 'pour', label: 'Pour aggressively across the bed to 60g', trigger: { type: 'elapsed', seconds: 40 }, waterToGrams: 60, geometry: 'Across the coffee bed', agitation: 'Aggressive pouring', valve: null, durationSeconds: null },
      { id: 'last', kind: 'pour', label: 'Pour to 200g in a thin stationary center stream; match drainage and remain below the second-pour coffee line', trigger: { type: 'elapsed', seconds: 70 }, waterToGrams: 200, geometry: 'Stationary center stream', agitation: null, valve: null, durationSeconds: null },
    ],
    finish: { minSeconds: 125, maxSeconds: 135 },
    unknowns: ['Written bloom geometry and pour durations are unspecified; video geometry has not been verified.', 'Doubling is mentioned, but resulting brewer size and timing are unspecified.'],
    admission: { status: 'ready', blockers: [] },
  },
  {
    id: 'vibrant-wave-155', revision: 1, title: 'Vibrant Wave 155', author: 'Vibrant Coffee Roasters',
    source: { url: 'https://www.vibrantcoffeeroasters.com/kalitawave155', publishedAt: null, accessedAt: '2026-09-07', verification: 'primary-text', locator: 'What You’ll Need; steps 1–6; Quick Tip' },
    equipment: { brewer: 'kalita', size: '155', model: 'Wave', filter: 'wave-155', material: null },
    mode: 'hot', coffeeGrams: 15,
    water: { brewGrams: 250, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null },
    temperature: { value: { min: 210, max: 211 }, unit: 'F' },
    grind: { description: 'Medium-fine, like table salt', microns: null, native: null },
    applicability: { roasts: [], beans: [], notes: 'Specialty-grade coffee; adjust grind by taste, not total time.' },
    clock: { origin: 'first-water' },
    preparation: ['Rinse filter and preheat vessel; discard rinse water. Level grounds.'],
    stages: [
      { id: 'bloom', kind: 'pour', label: 'Quickly wet all grounds to 45g', trigger: { type: 'elapsed', seconds: 0 }, waterToGrams: 45, geometry: 'Spiral or zig-zag across the grounds', agitation: 'Vigorous pouring; optional gentle spoon excavation to break dry clumps', valve: null, durationSeconds: null },
      { id: 'main', kind: 'pour', label: 'Pour to 150g by 1:01, about 5g/s', trigger: { type: 'elapsed', seconds: 40 }, waterToGrams: 150, geometry: 'Circles or spirals', agitation: null, valve: null, durationSeconds: 21 },
      { id: 'last', kind: 'pour', label: 'Pour to 250g at about 4–5g/s', trigger: { type: 'condition', condition: 'About one inch of water remains above the slurry', afterStage: 'main' }, waterToGrams: 250, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'swirl', kind: 'agitate', label: 'Gently swirl the brewer to settle grounds and wash them down', trigger: { type: 'manual' }, waterToGrams: null, geometry: null, agitation: 'Gentle brewer swirl', valve: null, durationSeconds: null },
    ],
    finish: null,
    unknowns: ['No fixed drawdown target; last-pour geometry is not restated.'],
    admission: { status: 'ready', blockers: [] },
  },
  {
    id: 'fuglen-wave-155', revision: 1, title: 'Fuglen Kalita Wave 155', author: 'Fuglen Korea',
    source: { url: 'https://fuglen.cafe24.com/sub/brew.html/brew.html', publishedAt: null, accessedAt: '2026-09-10', verification: 'primary-text', locator: 'BREW GUIDE; KALITA WAVE 155; steps 1–6' },
    equipment: { brewer: 'kalita', size: '155', model: 'Wave', filter: 'wave-155', material: null },
    mode: 'hot', coffeeGrams: 15,
    water: { brewGrams: 250, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null },
    temperature: { value: 92, unit: 'C' },
    grind: { description: null, microns: null, native: null },
    applicability: { roasts: [], beans: [], notes: 'The guide does not specify a roast or bean class.' },
    clock: { origin: 'first-water' },
    preparation: ['Add the coffee to the Kalita Wave 155 dripper.'],
    stages: [
      { id: 'bloom', kind: 'pour', label: 'Pour to 40g at 0:00, then wait until 0:40', trigger: { type: 'elapsed', seconds: 0 }, waterToGrams: 40, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'second', kind: 'pour', label: 'At 0:50, pour to 80g', trigger: { type: 'elapsed', seconds: 50 }, waterToGrams: 80, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'final', kind: 'pour', label: 'At 1:00, pour in one center stream to 250g', trigger: { type: 'elapsed', seconds: 60 }, waterToGrams: 250, geometry: 'Center stream', agitation: null, valve: null, durationSeconds: null },
      { id: 'finish', kind: 'finish', label: 'Finish extraction between 2:00 and 2:30', trigger: { type: 'condition', condition: 'Extraction has finished between 2:00 and 2:30', afterStage: 'final' }, waterToGrams: null, geometry: null, agitation: null, valve: null, durationSeconds: null },
    ],
    finish: { minSeconds: 120, maxSeconds: 150 },
    unknowns: ['The guide names the Kalita Wave 155 but does not separately name the filter paper model; the native Wave 155 filter pairing is verified in manufacturer context.', 'No grind description, pour duration or beverage yield is specified.', 'The source gives a 2:00–2:30 extraction range, not a single finish timestamp.'],
    manufacturerContext: {
      url: 'https://kalitausa.com/products/kalita-wave-155-filter-100ct',
      locator: 'Kalita USA product details; Kalita Wave 155 filter compatibility',
      verified: ['Kalita Wave 155 filter is for use with a Kalita Wave 155 dripper', 'Wave 155 is a 1–2 cup format'],
    },
    admission: { status: 'ready', blockers: [] },
  },
  glitchWaveForDose(glitch155, 15),
  {
    // Koffee Mameya (Tokyo) on the Kalita Wave, before the shop moved its slow
    // brews to the Suprima SD1 (2024). A December 2021 card, photographed by a
    // customer at Omotesando (Harajuku) where Kalita Wave drippers were in use
    // that day, reads "14 / 210 / 170 / 90 / 中挽" (14g, 210ml, 170 s, 90C, medium).
    // The card names no dripper, no pour count and no pour times; Mameya used
    // the Kalita Wave for its darker coffees (2019 and 2024 reports) and the
    // V60 for lighter ones. Reference only: the app does not invent the pours.
    // Research: docs/data/mameya-research-2026-12-10.md.
    id: 'mameya-kalita-wave-2021', revision: 1, title: 'Koffee Mameya Shumava (2021, brewer unknown)', author: 'Koffee Mameya',
    source: {
      url: 'https://useacc.com/2021/12/12/koffee-mameya-harajuku-report/', publishedAt: '2021-12-12', accessedAt: '2026-12-10', verification: 'primary-text',
      locator: 'Photo of the handwritten Mameya card in the report, verbatim: "BREWING RECIPE / Drip / 豆量 14 / お湯の量 210 / 抽出時間 170 / お湯の温度 90 / 挽き目 中挽" (Costa Rica Shumava, Bontain Coffee); the same report shows stainless Kalita Wave drippers at the counter',
      relatedUrls: ['https://kazuhicoffeelab.com/coffee-tour/326/', 'https://note.com/bhjapan/n/n86969d29f31b'],
    },
    equipment: { brewer: 'kalita', size: '155', model: 'Wave', filter: 'wave-155', material: null },
    mode: 'hot', coffeeGrams: 14,
    water: { brewGrams: 210, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null },
    temperature: { value: 90, unit: 'C' },
    grind: { description: 'medium (中挽)', microns: null, native: null },
    applicability: { roasts: [], beans: ['Shumava'], notes: 'The card identifies neither the brewer nor the roast.' },
    editorialChoices: [
      { path: 'equipment.size', original: null, value: '155', reason: 'The card names no dripper size; 14g sits in the Wave 155 range.' },
    ],
    clock: { origin: null },
    preparation: ['Rinse the Kalita Wave filter and warm the server; discard the rinse water.'],
    stages: [
      { id: 'pours', kind: 'pour', label: 'Pour to 210g; the card gives no pour count or pour times', trigger: { type: 'manual' }, waterToGrams: 210, geometry: null, agitation: null, valve: null, durationSeconds: null },
    ],
    finish: { minSeconds: 170, maxSeconds: 170 },
    unknowns: ['The card names no dripper; the Kalita Wave link comes from the drippers in use at the counter that day.', 'No pour count, pour times, bloom or pour path.', 'Wave 155 or 185 is not stated.'],
    admission: { status: 'research-only', blockers: ['The Shumava card gives no dripper, pour count or pour times. The separate Wave lesson has a timer.'] },
  },
  mameyaLesson('155'),
  mameyaLesson('185'),
  leavesWaveGuide('155'),
  leavesWaveGuide('185'),
  glitchWaveForDose(glitch185, 20),
  {
    id: 'foundation-wave-155', revision: 1, title: 'Foundation Coffee Roasters Kalita Wave 155', author: 'Foundation Coffee Roasters / Tom Saxon',
    source: { url: 'https://www.foundationroasters.co.uk/brew-guides/blog-post-title-one-tdwes', publishedAt: null, accessedAt: '2026-09-10', verification: 'primary-text', locator: 'How to brew Kalita wave; Equipment; Method steps 1–6; FAQs on filters and size' },
    equipment: { brewer: 'kalita', size: '155', model: 'Wave', filter: 'wave-155', material: null },
    mode: 'hot', coffeeGrams: 16,
    water: { brewGrams: 260, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null },
    temperature: { value: 94, unit: 'C' },
    grind: { description: 'Medium grind', microns: null, native: 'Raw sugar or ground rock salt' },
    applicability: { roasts: [], beans: [], notes: 'The roaster presents this as a starting method and notes that coffee origin, process, roast and age can change the result.' },
    clock: { origin: 'first-water' },
    preparation: ['Rinse the paper filter with hot water to remove papery taste and preheat the server; empty the rinse water before adding grounds.', 'Tip the coffee grounds into the pre-soaked filter, tare the scale, and start the timer.'],
    stages: [
      { id: 'bloom', kind: 'pour', label: 'Pour 32g of water to bloom all grounds', trigger: { type: 'elapsed', seconds: 0 }, waterToGrams: 32, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'main', kind: 'pour', label: 'After a 30-second bloom, gradually pour the remaining water to 260g', trigger: { type: 'elapsed', seconds: 30 }, waterToGrams: 260, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'finish', kind: 'finish', label: 'Finish around the 2:40 total-time target', trigger: { type: 'condition', condition: 'Brew has finished draining around the 2:40 total-time target', afterStage: 'main' }, waterToGrams: null, geometry: null, agitation: null, valve: null, durationSeconds: null },
    ],
    finish: { minSeconds: 160, maxSeconds: 160 },
    unknowns: ['The source gives one gradual main-pour step but does not specify whether the stream is uninterrupted, its geometry or its pour duration.', 'The 2:40 figure is an aim and the roaster directs grind changes when drainage finishes earlier or later; no narrower finish range is claimed.', 'The guide identifies the 155 brewer and stocks 155 filters but does not specify a filter brand beyond Kalita Wave compatibility.'],
    manufacturerContext: {
      url: 'https://kalitausa.com/products/kalita-wave-155-filter-100ct',
      locator: 'Kalita USA product details; Kalita Wave 155 filter compatibility',
      verified: ['Kalita Wave 155 filter is for use with a Kalita Wave 155 dripper', 'Wave 155 is a 1–2 cup format'],
    },
    admission: { status: 'ready', blockers: [] },
  },
  {
    id: 'art-of-brew-wave-155-pulse-2024', revision: 1, title: 'Art of Brew Kalita Wave 155 Pulse Recipe', author: 'Art of Brew',
    source: { url: 'https://www.youtube.com/watch?v=VTlI3SmlYSQ', publishedAt: '2024-07-09', accessedAt: '2026-09-10', verification: 'primary-video-description', locator: 'Video description; Brewing Method; Coffee; grinder; filter; total brew weight' },
    equipment: { brewer: 'kalita', size: '155', model: 'Wave', filter: 'wave-155', material: 'stainless steel' },
    mode: 'hot', coffeeGrams: 12.5,
    water: { brewGrams: 200, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null },
    temperature: null,
    grind: { description: 'Medium', microns: null, native: { grinder: '1ZPresso K-Plus', setting: '70 clicks' } },
    applicability: { roasts: ['dark'], beans: [], notes: 'The author says this pulse recipe is suited for darker roast coffee; no bean-specific recommendation is assigned.' },
    clock: { origin: 'first-water' },
    preparation: ['Use the Kalita 155 paper filter named by the source; the video title identifies a stainless-steel Kalita Wave 155.'],
    stages: [
      { id: 'bloom', kind: 'pour', label: '0:00–0:30 bloom with 37.5g', trigger: { type: 'elapsed', seconds: 0 }, waterToGrams: 37.5, geometry: null, agitation: null, valve: null, durationSeconds: 30 },
      { id: 'first-pour', kind: 'pour', label: '0:30–0:40 first pour with 37.5g', trigger: { type: 'elapsed', seconds: 30 }, waterToGrams: 75, geometry: null, agitation: null, valve: null, durationSeconds: 10 },
      { id: 'pulse-1', kind: 'pour', label: '0:50–1:00 pulse 1 with 25g', trigger: { type: 'elapsed', seconds: 50 }, waterToGrams: 100, geometry: null, agitation: null, valve: null, durationSeconds: 10 },
      { id: 'pulse-2', kind: 'pour', label: '1:10–1:20 pulse 2 with 25g', trigger: { type: 'elapsed', seconds: 70 }, waterToGrams: 125, geometry: null, agitation: null, valve: null, durationSeconds: 10 },
      { id: 'pulse-3', kind: 'pour', label: '1:30–1:40 pulse 3 with 25g', trigger: { type: 'elapsed', seconds: 90 }, waterToGrams: 150, geometry: null, agitation: null, valve: null, durationSeconds: 10 },
      { id: 'final-pour', kind: 'pour', label: '1:50–2:05 final pour with 50g', trigger: { type: 'elapsed', seconds: 110 }, waterToGrams: 200, geometry: null, agitation: null, valve: null, durationSeconds: 15 },
    ],
    finish: null,
    unknowns: ['The source prints water temperature as 88° without stating whether the unit is C or F; temperature remains unknown.', 'The video description lists per-phase water additions totaling 200g; cumulative waterToGrams checkpoints are mechanically summed for the monotonic source contract.', 'The final pour ends at 2:05, but the source does not publish a drain-finish endpoint; no drawdown time is invented.', 'The source names the Kalita Wave 155 and Kalita 155 filters but does not publish pour geometry beyond the named pulse phases.'],
    manufacturerContext: {
      url: 'https://kalitausa.com/products/kalita-wave-155-filter-100ct',
      locator: 'Kalita USA product details; Kalita Wave 155 filter compatibility',
      verified: ['Kalita Wave 155 filter is for use with a Kalita Wave 155 dripper', 'Wave 155 is a 1–2 cup format'],
    },
    admission: { status: 'ready', blockers: [] },
  },
  {
    id: 'drop-wave-155', revision: 1, title: 'Drop Coffee Wave 155', author: 'Drop Coffee',
    source: { url: 'https://www.dropcoffee.com/pages/this-is-how-we-brew-kalita-wave', publishedAt: null, accessedAt: '2026-09-07', verification: 'primary-text', locator: 'Small Kalita filter 155; More tips' },
    equipment: { brewer: 'kalita', size: '155', model: 'Wave', filter: 'wave-155', material: null },
    mode: 'hot', coffeeGrams: 16,
    water: { brewGrams: 260, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null },
    temperature: { value: { min: 92, max: 96 }, unit: 'C' },
    grind: { description: null, microns: null, native: null },
    applicability: { roasts: [], beans: [], notes: 'No roast or bean class is assigned by the recipe.' },
    clock: { origin: null },
    preparation: ['Rinse and preheat filter. During brewing, include all grounds, avoid filter sides and keep the bed wet.'],
    stages: [
      { id: 'bloom', kind: 'pour', label: 'Wet all grounds with 40–50g', trigger: { type: 'manual' }, waterToGrams: { min: 40, max: 50 }, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'second', kind: 'pour', label: 'After a 20–30s rest, when bubbling stops, pour to 100g', trigger: { type: 'condition', condition: 'Bubbling has stopped after a 20–30s rest', afterStage: 'bloom' }, waterToGrams: 100, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'third', kind: 'pour', label: 'Pour to 150g', trigger: { type: 'elapsed', seconds: 60 }, waterToGrams: 150, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'fourth', kind: 'pour', label: 'Pour to 200g', trigger: { type: 'elapsed', seconds: 90 }, waterToGrams: 200, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'last', kind: 'pour', label: 'Pour to 260g', trigger: { type: 'elapsed', seconds: 120 }, waterToGrams: 260, geometry: null, agitation: null, valve: null, durationSeconds: null },
    ],
    finish: { minSeconds: 165, maxSeconds: 180 },
    unknowns: ['Clock origin and grind are unspecified.'],
    admission: { status: 'research-only', blockers: ['Resolve clock origin before scheduling later pours.'] },
  },
  {
    id: 'drop-wave-185', revision: 1, title: 'Drop Coffee Wave 185', author: 'Drop Coffee',
    source: { url: 'https://www.dropcoffee.com/pages/this-is-how-we-brew-kalita-wave', publishedAt: null, accessedAt: '2026-09-07', verification: 'primary-text', locator: 'Big Kalita filter 185; More tips' },
    equipment: { brewer: 'kalita', size: '185', model: 'Wave', filter: 'wave-185', material: null },
    mode: 'hot', coffeeGrams: 30,
    water: { brewGrams: 500, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null },
    temperature: { value: { min: 92, max: 96 }, unit: 'C' },
    grind: { description: null, microns: null, native: null },
    applicability: { roasts: [], beans: [], notes: 'No roast or bean class is assigned by the recipe.' },
    clock: { origin: null },
    preparation: ['Rinse and preheat filter. During brewing, include all grounds, avoid filter sides and keep the bed wet.'],
    stages: [
      { id: 'bloom', kind: 'pour', label: 'Wet all grounds with 70–80g', trigger: { type: 'manual' }, waterToGrams: { min: 70, max: 80 }, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'second', kind: 'pour', label: 'After a 20–30s rest, when bubbling stops, pour to 200g', trigger: { type: 'condition', condition: 'Bubbling has stopped after a 20–30s rest', afterStage: 'bloom' }, waterToGrams: 200, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'third', kind: 'pour', label: 'Pour to 300g', trigger: { type: 'elapsed', seconds: 60 }, waterToGrams: 300, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'fourth', kind: 'pour', label: 'Pour to 400g', trigger: { type: 'elapsed', seconds: 90 }, waterToGrams: 400, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'last', kind: 'pour', label: 'Pour to 500g', trigger: { type: 'elapsed', seconds: 120 }, waterToGrams: 500, geometry: null, agitation: null, valve: null, durationSeconds: null },
    ],
    finish: { minSeconds: 225, maxSeconds: 240 },
    unknowns: ['Clock origin and grind are unspecified.'],
    admission: { status: 'research-only', blockers: ['Resolve clock origin before scheduling later pours.'] },
  },
  {
    id: 'onyx-monarch-wave-185', revision: 1, title: 'Onyx Monarch Wave 185', author: 'Onyx Coffee Lab',
    source: { url: 'https://onyxcoffeelab.com/products/monarch?variant=31861823176802', publishedAt: null, accessedAt: '2026-09-07', verification: 'primary-text', locator: 'Extraction Guides: Filter English; Overview, Recipe and interactive timer; Abstract' },
    equipment: { brewer: 'kalita', size: '185', model: 'Wave', filter: 'wave-185', material: null },
    mode: 'hot', coffeeGrams: 25,
    water: { brewGrams: 400, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null },
    temperature: { value: 200, unit: 'F' },
    grind: { description: null, microns: 600, native: null },
    applicability: { roasts: ['dark'], beans: ['Onyx Monarch'], notes: 'Named developed blend; not a recommendation for every dark roast.' },
    clock: { origin: 'first-water' },
    stages: [
      { id: 'bloom', kind: 'pour', label: 'Bloom to 50g', trigger: { type: 'elapsed', seconds: 0 }, waterToGrams: 50, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'second', kind: 'pour', label: 'Heavy spiral pour to 160g', trigger: { type: 'elapsed', seconds: 30 }, waterToGrams: 160, geometry: 'Spiral', agitation: 'Heavy spiral pour', valve: null, durationSeconds: null },
      { id: 'third', kind: 'pour', label: 'Spiral pour to 220g', trigger: { type: 'elapsed', seconds: 45 }, waterToGrams: 220, geometry: 'Spiral', agitation: null, valve: null, durationSeconds: null },
      { id: 'fourth', kind: 'pour', label: 'Spiral pour to 280g', trigger: { type: 'elapsed', seconds: 65 }, waterToGrams: 280, geometry: 'Spiral', agitation: null, valve: null, durationSeconds: null },
      { id: 'fifth', kind: 'pour', label: 'Spiral pour to 340g', trigger: { type: 'elapsed', seconds: 90 }, waterToGrams: 340, geometry: 'Spiral', agitation: null, valve: null, durationSeconds: null },
      { id: 'last', kind: 'pour', label: 'Spiral pour to 400g', trigger: { type: 'elapsed', seconds: 120 }, waterToGrams: 400, geometry: 'Spiral', agitation: null, valve: null, durationSeconds: null },
    ],
    finish: { minSeconds: 210, maxSeconds: 210 },
    unknowns: ['Bloom geometry and pour durations are unspecified.', 'Source micron measurement protocol and equivalence to other grinders are unknown.'],
    admission: { status: 'ready', blockers: [] },
  },
  {
    id: 'onyx-eu-la-soledad-sidra-wave-185', revision: 1, title: 'Onyx Ecuador La Soledad Sidra Wave 185', author: 'Onyx Coffee Lab EU',
    source: { url: 'https://onyxcoffeelab.eu/pages/brew-guides', publishedAt: null, accessedAt: '2026-09-07', verification: 'primary-text', locator: 'Archive: EU: Ecuador La Soledad Sidra; filter Overview, Grind and Recipe' },
    equipment: { brewer: 'kalita', size: '185', model: 'Wave', filter: 'wave-185', material: null },
    mode: 'hot', coffeeGrams: 20,
    water: { brewGrams: 310, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null },
    temperature: { value: 208, unit: 'F' },
    grind: { description: null, microns: 750, native: null },
    applicability: { roasts: ['ultra-light'], beans: ['EU: Ecuador La Soledad Sidra'], notes: 'Archived washed Ecuador coffee; broader bean matching requires separate evidence.' },
    clock: { origin: 'first-water' },
    stages: [
      { id: 'bloom', kind: 'pour', label: 'Bloom to 60g', trigger: { type: 'elapsed', seconds: 0 }, waterToGrams: 60, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'second', kind: 'pour', label: 'Spiral to center, reaching 160g', trigger: { type: 'elapsed', seconds: 45 }, waterToGrams: 160, geometry: 'Spiral to center', agitation: null, valve: null, durationSeconds: null },
      { id: 'last', kind: 'pour', label: 'Center to spiral, reaching 310g', trigger: { type: 'elapsed', seconds: 90 }, waterToGrams: 310, geometry: 'Center to spiral', agitation: null, valve: null, durationSeconds: null },
    ],
    finish: { minSeconds: 165, maxSeconds: 165 },
    unknowns: ['Bloom geometry and pour durations are unspecified.', 'Source micron measurement protocol and equivalence to other grinders are unknown.'],
    admission: { status: 'ready', blockers: [] },
  },
  {
    id: 'kurasu-wave-iced-2024', revision: 1, title: 'Kurasu Wave Iced Coffee', author: 'Kurasu / Runatsu',
    source: { url: 'https://kurasu.kyoto/blogs/recipe/new-kalita-wave-iced-coffee-recipe', publishedAt: '2024-11-18', accessedAt: '2026-09-07', verification: 'primary-text', locator: 'Recipe; Steps 1–5; Recipe Summary; any-version statement' },
    equipment: { brewer: 'kalita', size: 'any', supportedSizes: ['155', '185'], supportedFiltersBySize: { '155': ['wave-155'], '185': ['wave-185'] }, model: 'Wave', filter: 'wave', material: null },
    mode: 'iced', coffeeGrams: 16,
    water: { brewGrams: 150, bypassGrams: 0, iceGrams: 140, servingIceGrams: null, yieldGrams: null, icePlacement: 'after-brew' },
    temperature: { value: 90, unit: 'C' },
    grind: { description: 'Medium-coarse', microns: null, native: { grinder: 'FELLOW Ode', setting: '8.2', generation: null } },
    applicability: { roasts: ['light'], beans: [], notes: 'Recommends light-roast single origin; explicitly any Wave version.' },
    clock: { origin: 'first-water' },
    preparation: ['Rinse filter and discard rinse water before adding grounds.'],
    stages: [
      { id: 'bloom', kind: 'pour', label: 'Slowly pour to 50g', trigger: { type: 'elapsed', seconds: 0 }, waterToGrams: 50, geometry: 'Circles around center; avoid spirals', agitation: null, valve: null, durationSeconds: null },
      { id: 'second', kind: 'pour', label: 'Slowly pour to 100g', trigger: { type: 'elapsed', seconds: 30 }, waterToGrams: 100, geometry: 'Circles around center; avoid spirals', agitation: null, valve: null, durationSeconds: null },
      { id: 'last', kind: 'pour', label: 'Slowly pour to 150g', trigger: { type: 'elapsed', seconds: 60 }, waterToGrams: 150, geometry: 'Circles around center; avoid spirals', agitation: null, valve: null, durationSeconds: null },
    ],
    aftercare: ['After complete drainage, add 140g ice to a glass; pour coffee over it and stir until cold.'],
    finish: { minSeconds: 97, maxSeconds: 100 },
    unknowns: ['Ode generation and pour durations are unspecified.', 'Wait wording is ambiguous; explicit stage starts are 0:00, 0:30 and 1:00.', 'Complete ice melt is not required; beverage yield is unspecified.'],
    admission: { status: 'ready', blockers: [] },
  },
  {
    id: 'yamatoya-wave-155-iced-2024', revision: 2, title: 'Yamatoya Wave 155 Iced Coffee', author: 'Yamatoya / deepresso editorial team',
    source: { url: 'https://deepresso.yamato-ya.jp/2024/08/5946/', publishedAt: '2024-08-07', accessedAt: '2026-09-07', verification: 'primary-text', locator: 'Recipe table; equipment; sections 1–4, 6–7; featured Fruit Basket coffee' },
    equipment: { brewer: 'kalita', size: '155', model: 'Wave', filter: 'wave', material: null },
    mode: 'iced', coffeeGrams: 20,
    water: { brewGrams: 180, bypassGrams: 0, iceGrams: 80, servingIceGrams: null, yieldGrams: null, icePlacement: 'server' },
    temperature: null,
    grind: { description: 'Medium-fine', microns: null, native: null },
    applicability: { roasts: [], beans: ['Yamatoya Fruit Basket'], notes: 'Featured Brazilian yeast-fermented coffee; no universal process routing.' },
    clock: { origin: 'after-bloom-pour' },
    preparation: ['Level grounds and put 80g ice in the server.'],
    stages: [
      { id: 'bloom', kind: 'pour', label: 'Pour to 30g, then start the timer', trigger: { type: 'manual' }, waterToGrams: 30, geometry: 'Thin slow stream, coin-sized center circle, about 3–5cm above grounds', agitation: null, valve: null, durationSeconds: null },
      { id: 'second', kind: 'pour', label: 'Slowly pour to 100g', trigger: { type: 'after', event: 'bloom:complete', seconds: 30 }, waterToGrams: 100, geometry: 'Thin slow center circle', agitation: null, valve: null, durationSeconds: null },
      { id: 'last', kind: 'pour', label: 'Slowly pour to 180g; aim to finish pouring near source-clock 1:30', trigger: { type: 'after', event: 'second:complete', seconds: 30 }, waterToGrams: 180, geometry: 'Thin slow center circle', agitation: null, valve: null, durationSeconds: null },
    ],
    aftercare: ['After drainage, remove dripper and stir in figure eights until recipe ice melts completely; serve over fresh ice.'],
    finish: null,
    unknowns: ['Temperature and final drainage time are unspecified. The guide leaves kettle temperature unspecified rather than assigning an author temperature.', 'Prepared kettle water is 240ml; cumulative poured water is 180g.'],
    admission: { status: 'ready', blockers: [] },
  },
  {
    id: 'espresso-parts-wave-style-185-iced-2024', revision: 1, title: 'Espresso Parts Wave Style 185 Iced Coffee', author: 'Espresso Parts',
    source: { url: 'https://www.espressoparts.com/blogs/news/kalita-wave-iced-coffee-tutorial', publishedAt: '2024-06-27', accessedAt: '2026-09-07', verification: 'primary-text', locator: 'How to Brew with Kalita Wave Style #185; steps 1–9' },
    equipment: { brewer: 'kalita', size: '185', model: 'Wave Style', filter: 'wave-185', material: null },
    mode: 'iced', coffeeGrams: 20,
    water: { brewGrams: 160, bypassGrams: 0, iceGrams: 160, servingIceGrams: null, yieldGrams: null, icePlacement: 'server' },
    temperature: { value: { min: 195, max: 205 }, unit: 'F' },
    grind: { description: 'Medium, like sea salt', microns: null, native: null },
    applicability: { roasts: [], beans: [], notes: 'Author invites ratio experiments by coffee, grinder and taste.' },
    clock: { origin: null },
    preparation: ['Rinse filter, preheat and discard rinse water; add ice to server and level grounds.'],
    stages: [
      { id: 'bloom', kind: 'pour', label: 'Saturate with roughly 60g; allow about 30s for bloom', trigger: { type: 'manual' }, waterToGrams: 60, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'main', kind: 'pour', label: 'After the bloom, gently pour continuously to 160g', trigger: { type: 'manual' }, waterToGrams: 160, geometry: 'Controlled circles', agitation: null, valve: null, durationSeconds: null },
    ],
    aftercare: ['Let coffee drain, discard filter, and serve over fresh ice.'],
    finish: { minSeconds: 90, maxSeconds: 120 },
    unknowns: ['Bloom-clock origin is unspecified.', 'Fahrenheit is contextual; source prints 195–205 degrees without a unit.', 'No complete-melt requirement or separate swirl instruction.'],
    admission: { status: 'research-only', blockers: ['Resolve bloom and total-time clock origins before timed execution.'] },
  },
  {
    id: 'little-waves-185-iced-25', revision: 1, title: 'Little Waves iced Wave 185 · 25g example', author: 'Little Waves Coffee Roasters',
    source: { url: 'https://littlewaves.coffee/products/iced-coffee-brew-guide', publishedAt: null, accessedAt: '2026-09-07', verification: 'primary-text', locator: 'Recommended Brewing Parameters; steps 1–10. App example selects 225g water at 1:9 from the published formulas.' },
    equipment: { brewer: 'kalita', size: '185', model: 'Wave', filter: 'wave-185', material: 'stainless steel' },
    mode: 'iced', coffeeGrams: 25,
    water: { brewGrams: 225, bypassGrams: 0, iceGrams: 100, servingIceGrams: null, yieldGrams: null, icePlacement: 'server' },
    temperature: { value: 205, unit: 'F' }, grind: { description: 'Table-salt texture; the page calls it medium and medium-coarse.', microns: null, native: null },
    applicability: { roasts: [], beans: [], notes: 'Recipe offers 225–350g brewing water, 1:8–1:9 grounds-to-poured-water ratio and 100–150g ice. This app example selects 225g, 1:9 and 100g ice.' },
    clock: { origin: 'first-water' },
    editorialChoices: [
      { path: 'coffeeGrams', original: 'Poured water divided by 8–9', value: 25, reason: 'App example: 225g divided by 9.' },
      { path: 'water.brewGrams', original: '225–350g', value: 225, reason: 'App selects the lower published batch size.' },
      { path: 'water.iceGrams', original: '100–150g', value: 100, reason: 'App selects the lower published ice amount.' },
      { path: 'stages.1.waterToGrams', original: 'Two-thirds of total water; separate 350g example incorrectly says 250g', value: 150, reason: 'App follows the written two-thirds formula at 225g, not the inconsistent numeric example.' },
    ],
    preparation: ['Use a sufficiently large server; put 100g ice in it. Fit the Wave 185 paper and level the coffee.'],
    stages: [
      { id: 'bloom', kind: 'pour', label: 'Start the timer and pour to 50g.', trigger: { type: 'elapsed', seconds: 0 }, waterToGrams: 50, geometry: 'Slow small concentric circles at the center, about four inches above the grounds', agitation: null, valve: null, durationSeconds: null },
      { id: 'second', kind: 'pour', label: 'Use the same pouring motion to reach 150g.', trigger: { type: 'elapsed', seconds: 45 }, waterToGrams: 150, geometry: 'Slow small concentric circles at the center', agitation: null, valve: null, durationSeconds: null },
      { id: 'last', kind: 'pour', label: 'Wash grounds down from the filter rim, return to centered circles and reach 225g.', trigger: { type: 'elapsed', seconds: 120 }, waterToGrams: 225, geometry: 'Filter-rim rinse followed by centered circles', agitation: null, valve: null, durationSeconds: null },
    ],
    finish: { minSeconds: 150, maxSeconds: 180 },
    aftercare: ['Swirl the finished coffee with the recipe ice. Serve over fresh ice and stir three times.'],
    unknowns: ['This is an explicitly chosen example of a source formula, not a fixed 25g batch published verbatim.', 'The source two-thirds instruction conflicts with its separate 250g/350g example; the app choice is disclosed.', 'An ending troubleshooting ratio of 1:15–1:16 conflicts with the brewing ratios and is not applied.', 'Most ice is expected to melt; full melt and beverage yield are not prescribed.'],
    admission: { status: 'ready', blockers: [] },
  },
  {
    id: 'ozone-wave-185-2026', revision: 1, title: 'Ozone Kalita Wave 185', author: 'Ozone Coffee Roasters',
    source: { url: 'https://ozonecoffee.co.uk/pages/kalita-wave-brew-guide', publishedAt: null, accessedAt: '2026-09-10', verification: 'primary-text', locator: 'How to Use a Kalita Wave; Basic Recipe; Brewing Instructions 1–9; 155/185 FAQ' },
    equipment: { brewer: 'kalita', size: '185', model: 'Wave', filter: 'wave-185', material: null },
    mode: 'hot', coffeeGrams: 25,
    water: { brewGrams: 400, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null },
    temperature: { value: 93, unit: 'C' },
    grind: { description: 'Medium filter grind', microns: null, native: null },
    applicability: { roasts: [], beans: [], notes: 'The guide describes the Wave as suitable for light to medium roasts and reliable across most roast levels; this is not a bean-specific recommendation.' },
    clock: { origin: 'first-water' },
    preparation: ['Rinse the 185 filter and warm the vessel; discard rinse water. Level the coffee bed.'],
    stages: [
      { id: 'bloom', kind: 'pour', label: 'Start the timer and pour gently to 50g; leave to bloom for 30 seconds', trigger: { type: 'elapsed', seconds: 0 }, waterToGrams: 50, geometry: 'Gently and evenly over the grounds', agitation: null, valve: null, durationSeconds: null },
      { id: 'first', kind: 'pour', label: 'Pour slowly in three concentric circles to 160g', trigger: { type: 'elapsed', seconds: 30 }, waterToGrams: 160, geometry: 'Three concentric circles, starting at the centre and moving outwards', agitation: null, valve: null, durationSeconds: null },
      { id: 'second', kind: 'pour', label: 'Add 60g using the same circular pour motion, to 220g', trigger: { type: 'elapsed', seconds: 45 }, waterToGrams: 220, geometry: 'Same circular pour motion', agitation: null, valve: null, durationSeconds: null },
      { id: 'third', kind: 'pour', label: 'Add 60g using the same circular pour motion, to 280g', trigger: { type: 'elapsed', seconds: 60 }, waterToGrams: 280, geometry: 'Same circular pour motion', agitation: null, valve: null, durationSeconds: null },
      { id: 'fourth', kind: 'pour', label: 'Add 60g using the same circular pour motion, to 340g', trigger: { type: 'elapsed', seconds: 75 }, waterToGrams: 340, geometry: 'Same circular pour motion', agitation: null, valve: null, durationSeconds: null },
      { id: 'last', kind: 'pour', label: 'Add the remaining 60g using the same circular pour motion, to 400g', trigger: { type: 'elapsed', seconds: 105 }, waterToGrams: 400, geometry: 'Same circular pour motion', agitation: null, valve: null, durationSeconds: null },
    ],
    finish: { minSeconds: 180, maxSeconds: 180 },
    unknowns: ['The source gives an approximate three-minute total; final drainage is not assigned a fixed endpoint.', 'The source gives pour geometry and checkpoints but not individual pour durations.', 'The source says to scale the recipe proportionally for a 155 (around 15g/240g) but does not publish 155-specific timing or capacity validation.'],
    admission: { status: 'ready', blockers: [] },
  },
  {
    id: 'ozone-wave-155-scaled-from-185-2026', revision: 1, title: 'Ozone Kalita Wave 155 (explicit proportional starting point)', author: 'Ozone Coffee Roasters',
    source: { url: 'https://ozonecoffee.co.uk/pages/kalita-wave-brew-guide', publishedAt: null, accessedAt: '2026-09-10', verification: 'primary-text', locator: 'How to Use a Kalita Wave; Basic Recipe; Brewing Instructions 1–9; 155/185 FAQ' },
    equipment: { brewer: 'kalita', size: '155', model: 'Wave', filter: 'wave-155', material: null },
    mode: 'hot', coffeeGrams: 15,
    water: { brewGrams: 240, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null },
    temperature: { value: 93, unit: 'C' },
    grind: { description: 'Medium filter grind', microns: null, native: null },
    applicability: { roasts: [], beans: [], notes: 'The author FAQ suggests approximately 15g coffee to 240g water as a proportional 155 starting point; it is not a separately published 155 schedule.' },
    editorialChoices: [
      { path: 'equipment.size', original: '185', value: '155', reason: 'Author FAQ explicitly suggests the smaller Wave as a proportional 155 version.' },
      { path: 'coffeeGrams', original: 25, value: 15, reason: 'Author FAQ says around 15g for the proportional 155 starting point.' },
      { path: 'water.brewGrams', original: 400, value: 240, reason: 'Author FAQ says around 240g for the proportional 155 starting point.' },
      { path: 'stages.*.trigger', original: '185 checkpoints', value: 'not transferred', reason: 'The source does not publish 155 timing; this record remains reference-only until a 155 clock is independently verified.' },
    ],
    preparation: ['Use a 155 Wave filter, rinse and warm the vessel; discard rinse water. Level the coffee bed.'],
    clock: { origin: null },
    stages: [
      { id: 'bloom', kind: 'pour', label: 'Pour gently to 30g; the source does not specify a 155 timing anchor', trigger: { type: 'manual' }, waterToGrams: 30, geometry: 'Gently and evenly over the grounds', agitation: null, valve: null, durationSeconds: null },
      { id: 'first', kind: 'pour', label: 'Pour to 96g after the source-appropriate bloom observation', trigger: { type: 'condition', condition: 'A 155-specific timing and bloom completion cue is verified', afterStage: 'bloom' }, waterToGrams: 96, geometry: 'Three concentric circles are transferred only as a labeled adaptation', agitation: null, valve: null, durationSeconds: null },
      { id: 'second', kind: 'pour', label: 'Add 36g to 132g after the source-appropriate interval', trigger: { type: 'condition', condition: 'A 155-specific timing cue is verified', afterStage: 'first' }, waterToGrams: 132, geometry: 'Same circular pour motion is transferred only as a labeled adaptation', agitation: null, valve: null, durationSeconds: null },
      { id: 'third', kind: 'pour', label: 'Add 36g to 168g after the source-appropriate interval', trigger: { type: 'condition', condition: 'A 155-specific timing cue is verified', afterStage: 'second' }, waterToGrams: 168, geometry: 'Same circular pour motion is transferred only as a labeled adaptation', agitation: null, valve: null, durationSeconds: null },
      { id: 'fourth', kind: 'pour', label: 'Add 36g to 204g after the source-appropriate interval', trigger: { type: 'condition', condition: 'A 155-specific timing cue is verified', afterStage: 'third' }, waterToGrams: 204, geometry: 'Same circular pour motion is transferred only as a labeled adaptation', agitation: null, valve: null, durationSeconds: null },
      { id: 'last', kind: 'pour', label: 'Add the remaining 36g to 240g after the source-appropriate interval', trigger: { type: 'condition', condition: 'A 155-specific timing cue is verified', afterStage: 'fourth' }, waterToGrams: 240, geometry: 'Same circular pour motion is transferred only as a labeled adaptation', agitation: null, valve: null, durationSeconds: null },
    ],
    finish: null,
    guidedTimingBlockers: ['Ozone explicitly suggests 15g/240g for a 155 but does not publish 155 timing; the 185 checkpoints are not silently transferred.'],
    unknowns: ['The 155 quantity is an author-suggested proportional starting point, not a separately published 155 recipe.', 'The source gives no 155-specific timer anchors, pour durations or drawdown endpoint.', 'The proportional 155 version needs independent 155 phase-capacity and timing validation before guided execution.'],
    admission: { status: 'research-only', blockers: ['Verify 155-specific timing and capacity before executable admission.'] },
  },
];
