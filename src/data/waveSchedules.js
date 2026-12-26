// Two different Origami S recipes. GLITCH specified starts, weights and the
// stopping cue at 20g. The midpoint and Wave pour speeds are app decisions.
export const GLITCH_FOUR_POUR_MIN_DOSE = (15 + 20) / 2;
export const GLITCH_ORIGAMI_20 = {
  dose: 20,
  targets: [50, 140, 230, 320],
  starts: [0, 30, 60, 90],
  lift: 'Watch the flow below the dripper. Lift when the stream turns into drops and the gaps between them start to grow.',
  taste: 'Lift a little earlier for a lighter cup or let it drip longer for more body.',
};
const WAVE_SHOP_SOURCES = {
  glitch: { '155': 'glitch-origami-wave-155-2026', '185': 'glitch-origami-wave-185-guide' },
  mameya: { '155': 'mameya-wave-155-six-pour-guide', '185': 'mameya-wave-185-six-pour-guide' },
};

export function shopForWaveSource(id) {
  return Object.keys(WAVE_SHOP_SOURCES).find(shop => Object.values(WAVE_SHOP_SOURCES[shop]).includes(id)) || null;
}

export function waveSourceForShop(shop, size) {
  return WAVE_SHOP_SOURCES[shop]?.[size] || null;
}

export const MAMEYA_WAVE_155 = {
  dose: 12.5,
  targets: [33, 66, 99, 132, 165, 200],
  starts: [0, 30, 60, 90, 120, 150],
  finish: 'Let the last pour drain fully. Then lift the dripper.',
};

// Round cumulative readings only, never repeatedly add a rounded pour.
// Keep the precise final mass for the saved recipe and round it for the scale.
export function wavePourStages(method, water) {
  const glitch = method === 'glitch-four';
  const source = glitch ? GLITCH_ORIGAMI_20 : MAMEYA_WAVE_155;
  const total = source.targets.at(-1);
  const targets = source.targets.map((target, i) => {
    if (i === source.targets.length - 1) return water;
    if (water === total) return target;
    return Math.round(water * (glitch ? target / total : (i + 1) / source.targets.length));
  });
  const durations = targets.map((target, i) => {
    const grams = Math.round(target) - (targets[i - 1] || 0);
    const rate = glitch ? (i === 0 ? 4 : 6) : 3;
    return Math.round(grams / rate);
  });
  // Larger pulses need longer to pour. Keep a steady cadence and at least
  // 15s (GLITCH) or 12s (Mameya) between pours, including custom ratios.
  const interval = Math.max(30, Math.max(...durations) + (glitch ? 15 : 12));
  return targets.map((waterToGrams, i) => {
    const cue = i === 0 ? 'Wet the whole bed evenly.' : 'Keep a gentle, steady stream.';
    return {
      id: glitch ? ['first', 'second', 'third', 'fourth'][i] : `pour-${i + 1}`,
      kind: 'pour',
      label: `Pour to ${waterToGrams}g.${glitch ? '' : ' ' + cue}`,
      trigger: { type: 'elapsed', seconds: source.starts[i] + i * (interval - 30) },
      waterToGrams, durationSeconds: durations[i],
      geometry: glitch ? null : cue, agitation: null, valve: null,
    };
  });
}
