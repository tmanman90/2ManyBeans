// Original-source transcriptions for the Suprima SD1. Both shops brew 10g to
// 160g in four 40g pours. Steps run on the clock: one scale sits under the
// server and dripper, so no step asks to read the server or weigh the cup.
const SD1_EQUIPMENT = Object.freeze({ brewer: 'sd1', size: null, model: 'Suprima Dripper One', filter: 'conical-02-paper', material: 'polycarbonate' });
const HOT_WATER = Object.freeze({ brewGrams: 160, bypassGrams: 0, iceGrams: 0, servingIceGrams: null, yieldGrams: null, icePlacement: null });

export const SD1_SOURCES = [
  {
    id: 'mameya-sd1-kakeru-10', revision: 1, title: 'Koffee Mameya SD1 four-pour', author: 'Koffee Mameya Kakeru, Tokyo',
    source: {
      url: 'https://www.youtube.com/watch?v=VAwRE7P_gl4',
      publishedAt: null, accessedAt: '2026-12-10', verification: 'primary-video',
      locator: 'Koffee Mameya Kakeru video: captions 9:40-9:55 (10g coffee, 160g water, four pours of 40g, 90°C); a second barista says it needs "over 4 minutes"; the papers are lifted out about 4:05-4:15 after first water',
      relatedUrls: ['https://www.thecoffeeshop.jp/magazine/coffeetool/the-coffee-dripper-you-should-buy-now/'],
    },
    equipment: { ...SD1_EQUIPMENT },
    mode: 'hot', coffeeGrams: 10,
    water: { ...HOT_WATER },
    temperature: { value: 90, unit: 'C' },
    grind: { description: null, microns: null, native: null },
    applicability: { roasts: [], beans: [], notes: 'Koffee Mameya brews this at the Kakeru counter; no roast or process rule is stated.' },
    editorialChoices: [
      { path: 'stages.1-3.trigger', original: null, value: 'Pours start at 0:55, 1:30 and 2:15 from first water', reason: 'Koffee Mameya does not publish its pour start times. These are THE COFFEESHOP\'s times for the identical 10g, 160g, four-by-40g SD1 recipe.' },
      { path: 'stages.4.trigger', original: 'Papers lifted out about 4:05-4:15 after first water', value: 'Lift the paper filter out at 4:05', reason: 'The video shows the papers coming out about 4:05-4:15 after first water; the app uses the start of that window.' },
    ],
    clock: { origin: 'first-water' },
    stages: [
      { id: 'first', kind: 'pour', label: 'Pour 40g', trigger: { type: 'elapsed', seconds: 0 }, waterToGrams: 40, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'second', kind: 'pour', label: 'Pour 40g; total 80g', trigger: { type: 'elapsed', seconds: 55 }, waterToGrams: 80, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'third', kind: 'pour', label: 'Pour 40g; total 120g', trigger: { type: 'elapsed', seconds: 90 }, waterToGrams: 120, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'fourth', kind: 'pour', label: 'Pour 40g; total 160g', trigger: { type: 'elapsed', seconds: 135 }, waterToGrams: 160, geometry: null, agitation: null, valve: null, durationSeconds: null },
      { id: 'lift', kind: 'finish', label: 'Lift the paper filter out at about 4:05', trigger: { type: 'elapsed', seconds: 245 }, waterToGrams: null, geometry: null, agitation: null, valve: null, durationSeconds: null },
    ],
    // Mameya ends by lifting the paper out on the clock (cue 'clock'), so the
    // timer says lift, not drawdown. No source times it at other doses, so the
    // window stays put (no movesWithDose).
    finish: { minSeconds: 240, maxSeconds: 255, cue: 'clock' },
    unknowns: [
      'Koffee Mameya does not publish its pour start times or grind; the pour times come from THE COFFEESHOP\'s identical recipe.',
      'No pour path is named, and no stir or swirl is described.',
      'Pour duration is not stated.',
    ],
    admission: { status: 'ready', blockers: [] },
  },
  {
    id: 'thecoffeeshop-sd1-10', revision: 1, title: 'THE COFFEESHOP SD1 four-pour', author: 'THE COFFEESHOP, Tokyo',
    source: {
      url: 'https://www.thecoffeeshop.jp/magazine/coffeetool/the-coffee-dripper-you-should-buy-now/',
      publishedAt: '2026-01-20', accessedAt: '2026-12-10', verification: 'primary-text',
      locator: 'The coffee dripper you should buy now; SD1 recipe: 10g, medium-fine (Option-O P64 4.5), 160g at 92°C; pours of 40g at 0:00-0:10, 0:55-1:05, 1:30-1:40, 2:15-2:25; finish 3:50-4:00',
    },
    equipment: { ...SD1_EQUIPMENT },
    mode: 'hot', coffeeGrams: 10,
    water: { ...HOT_WATER },
    temperature: { value: 92, unit: 'C' },
    grind: { description: 'Medium-fine', microns: null, native: { grinder: 'Option-O P64', setting: '4.5' } },
    applicability: { roasts: [], beans: [], notes: 'Published as THE COFFEESHOP\'s SD1 recipe; no roast or process rule is stated.' },
    clock: { origin: 'first-water' },
    stages: [
      { id: 'first', kind: 'pour', label: 'Pour 40g', trigger: { type: 'elapsed', seconds: 0 }, waterToGrams: 40, geometry: null, agitation: null, valve: null, durationSeconds: 10 },
      { id: 'second', kind: 'pour', label: 'Pour 40g; total 80g', trigger: { type: 'elapsed', seconds: 55 }, waterToGrams: 80, geometry: null, agitation: null, valve: null, durationSeconds: 10 },
      { id: 'third', kind: 'pour', label: 'Pour 40g; total 120g', trigger: { type: 'elapsed', seconds: 90 }, waterToGrams: 120, geometry: null, agitation: null, valve: null, durationSeconds: 10 },
      { id: 'fourth', kind: 'pour', label: 'Pour 40g; total 160g', trigger: { type: 'elapsed', seconds: 135 }, waterToGrams: 160, geometry: null, agitation: null, valve: null, durationSeconds: 10 },
      { id: 'finish', kind: 'finish', label: 'Finish at 3:50-4:00', trigger: { type: 'elapsed', seconds: 230 }, waterToGrams: null, geometry: null, agitation: null, valve: null, durationSeconds: null },
    ],
    finish: { minSeconds: 230, maxSeconds: 240 },
    unknowns: [
      'The article gives a 3:50-4:00 finish without saying whether the dripper is lifted off or drains fully.',
      'No pour path is named, and no stir or swirl is described.',
      'The grind is given as an Option-O P64 setting; its equivalence on another grinder is unknown.',
    ],
    admission: { status: 'ready', blockers: [] },
  },
];
