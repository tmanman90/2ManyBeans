export const MAMEYA_TIP = 'Treat the lift time as a starting point. If you like the cup, keep the recipe even if water sits high. If it tastes too intense, bitter or drying, try a slightly coarser grind with the same pour times.';
export const WAVE_TIP = 'Lift when the steady stream slows to drips. If you like the cup, keep the recipe even if it drains early or late. If it drains slowly and tastes dry, try one step coarser. If it runs fast and tastes sour, try one step finer.';
// The printed GLITCH card gives no grind. Both the V60 adaptation and Wave
// 155 use this home estimate before the bean's grind adjustment.
export const GLITCH_CARD_GRIND_MICRONS = 800;

// The technique comes from the shop. These are app estimates, including
// when quantization lands on the same dial mark as the unadjusted target.
export function waveGrindAdvice(recipe) {
  const projection = recipe?.sourceProjection;
  if (!projection?.sourceId?.startsWith('glitch-origami-wave-')) return null;
  const adaptation = recipe.sourceLineage?.grindAdaptation;
  if (!adaptation || projection.adaptation?.controls?.grindMicrons != null) return null;
  const reasons = new Set(Array.isArray(adaptation.reasonCodes) ? adaptation.reasonCodes : []);
  if (reasons.has('EXPLICIT_FLOW_RISK_GUARD') || reasons.has('LOW_AGITATION_GUIDANCE')) {
    return 'Keep the spout low and the circles small to help the bed drain evenly.';
  }
  if (reasons.has('HIGH_SOLUBILITY_GENTLE_EXTRACTION')) {
    return 'Use a gentle stream and skip the swirl. Taste for fruit and a clean finish.';
  }
  if (adaptation.adjustmentMicrons < 0) return 'This bean gets a slightly finer grind estimate. Taste for sweetness as the cup cools.';
  return null;
}

// Glitch at 10-12g ends on the bed, not on the clock: its barista takes the
// server away with coffee still on the bed, and a thin bed drains at its own
// speed. 15-20 s is what brewers show on a Wave-type filter. On a V60 the only
// source supports a wider 10-40 s. docs/data/glitch-research-2026-12-10.md.
export const GLITCH_BED_CUE = 'Lift when the water is down to a thin layer, just before the grounds show.';
export const GLITCH_BED_CUE_MAX_DOSE = 12;
export const GLITCH_WAVE_LIFT = {
  afterPour: [15, 20],
  cue: `${GLITCH_BED_CUE} Usually 15 to 20 seconds after you stop pouring.`,
};
export const GLITCH_V60_LIFT = {
  afterPour: [10, 40],
  cue: `${GLITCH_BED_CUE} Usually 10 to 40 seconds after pouring, or when it slows to drips.`,
};

const oldMameya = 'If the water drains slowly or the cup tastes bitter or drying, grind slightly coarser. Keep the same pour times.';
const oldWave = 'If it stalls, go coarser before reducing agitation; if it races and tastes thin, make one bounded finer or hotter adjustment.';
const oldYield = '; well under means grind a little coarser next time, more means a little finer.';
export const YIELD_TIP = 'If you like the cup, keep the recipe even outside that range.';

// The app keeps the same grind setting at every dose. Under 12g the thin
// coffee bed can drain fast, so say how to correct it. "Thin or watery, then
// finer" is Kurasu's advice for its 12g V60 recipe; the Kalita use is carried
// over from it. No source gives such advice for the Switch, so it gets none.
export function smallDoseTip(recipe) {
  if (!['v60', 'kalita'].includes(recipe.device) || recipe.variant === 'switch' || !(recipe.coffeeGrams < 12)) return null;
  return `With only ${recipe.coffeeGrams}g of coffee, water can drain fast. If the cup tastes thin or watery, grind slightly finer next time.`;
}

// Update only stock display text. Leave saved snapshots, timings and user notes intact.
export function currentPourOverTips(recipe) {
  const { tips, device, technique } = recipe;
  if (recipe.mode !== 'hot' || recipe.sourceProjection || typeof tips !== 'string') return tips;
  if (device === 'v60' && technique === 'mameya-three-pour' && tips === oldMameya) return MAMEYA_TIP;
  if (device === 'v60' && technique === 'glitch-card' && tips.endsWith(oldYield)) {
    return tips.replace(oldYield, `. ${YIELD_TIP}`);
  }
  if (device === 'kalita' && tips.endsWith(oldWave) && /^Aim for \d+:\d\d to \d+:\d\d\. $/.test(tips.slice(0, -oldWave.length))) {
    return tips.replace(oldWave, WAVE_TIP);
  }
  return tips;
}

export function currentPourOverSteps(recipe) {
  const { steps } = recipe;
  if (recipe.mode !== 'hot' || recipe.device !== 'v60' || recipe.technique !== 'leaves-v60-card' || recipe.sourceProjection) return steps;
  const last = steps.at(-1);
  if (typeof last?.action !== 'string' || !last.action.startsWith('Finish: lift the dripper off the server by ')) return steps;
  const action = last.action.replace(/ If it drained well before \d+:\d\d, grind finer next time; if a lot of water is still on the bed, grind coarser\.$/, '');
  return action && action !== last.action ? [...steps.slice(0, -1), { ...last, action }] : steps;
}
