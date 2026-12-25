export const MAMEYA_TIP = 'Treat the lift time as a starting point. If you like the cup, keep the recipe even if water sits high. If it tastes too intense, bitter or drying, try a slightly coarser grind with the same pour times.';
export const WAVE_TIP = 'Lift when the steady stream slows to drips. If you like the cup, keep the recipe even if it drains early or late. If it drains slowly and tastes dry, try one step coarser. If it runs fast and tastes sour, try one step finer.';

const oldMameya = 'If the water drains slowly or the cup tastes bitter or drying, grind slightly coarser. Keep the same pour times.';
const oldWave = 'If it stalls, go coarser before reducing agitation; if it races and tastes thin, make one bounded finer or hotter adjustment.';
const oldYield = '; well under means grind a little coarser next time, more means a little finer.';
export const YIELD_TIP = 'If you like the cup, keep the recipe even outside that range.';

// The app keeps the same grind setting at every dose. Under 12g the thin
// coffee bed can drain fast, so say how to correct it. The Switch's valve
// sets its contact time, so its lever is the steep, as in its recipe tips.
export function smallDoseTip(recipe) {
  if (!['v60', 'kalita'].includes(recipe.device) || !(recipe.coffeeGrams < 12)) return null;
  if (recipe.sourceProjection?.sourceSnapshot?.timedAtSourceDoseOnly) return null; // it only repeats its author
  if (recipe.variant === 'switch') {
    return `With only ${recipe.coffeeGrams}g of coffee, the open pours can drain fast and the cup can taste thin. If it does, keep this grind and leave the valve closed about 10 seconds longer.`;
  }
  return `With only ${recipe.coffeeGrams}g of coffee, water can drain fast and the cup can taste thin. Try grinding slightly finer than shown.`;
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
