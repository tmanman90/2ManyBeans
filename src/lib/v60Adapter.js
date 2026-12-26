import { descriptorForMicrons, grinderSettingToMicrons, quantizeGrinderSetting, GRINDER_MICRON_SCALES } from './brewMethods.js';
import { brewRoastBand } from './recipeEvidence.js';
import { GLITCH_BED_CUE, GLITCH_BED_CUE_MAX_DOSE, GLITCH_V60_LIFT, MAMEYA_TIP, YIELD_TIP } from './pourOverCoaching.js';
import { buildTimerSteps, isInstantLift, validTimerEnd } from './brewTimerSteps.js';
import { V60_DOSE_BOUNDS } from '../data/v60Configuration.js';
import { V60_SOURCE_REGISTRY_VERSION, V60_RULES, V60_SOURCES, V60_TECHNIQUES, sourceById, isKnownV60ParameterSource } from '../data/v60SourceRegistry.js';

export const V60_ENGINE_VERSION = 'v60-hot-engine-v3';
export const V60_RULES_VERSION = 'v60-hot-rules-v18-one-card-time';
export const V60_CONFIGURATION_KEY = 'v60:02:standard-paper';
export const V60_PHASE_CONTRACT_VERSION = 1;
export const V60_ADAPTATION_RULE_ID = 'v60-adaptation-bounded-v1';
export const V60_SCALING_RULE_ID = 'v60-dose-scaling-v1';
export const V60_REVIEWED_RATIO_BOUNDS = Object.freeze([...(V60_RULES[V60_ADAPTATION_RULE_ID]?.bounds?.ratio || [15, 18.5])]);
export const V60_EXPLICIT_RATIO_RULE_ID = 'v60-explicit-ratio-adaptation-v1';
export const V60_EXPLICIT_RATIO_BOUNDS = Object.freeze([...(V60_RULES[V60_EXPLICIT_RATIO_RULE_ID]?.bounds?.ratio || [10, 25])]);
// 90C is allowed because Koffee Mameya's house V60 runs at 90C.
export const V60_REVIEWED_TEMPERATURE_BOUNDS = Object.freeze([90, 100]);
const { minDose: MIN_DOSE, maxDose: MAX_DOSE } = V60_DOSE_BOUNDS;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const timeLabel = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const round = (value) => Math.round(value);
const roundToFive = (value) => Math.round(value / 5) * 5;

// Default for the earlier shop cards. Calibrated home schedules below
// replace this general rule for the three-pour V60 methods.
function shopLiftSeconds({ cardLift, cardDose, cardLastPourEnd, dose, lastPourEnd }) {
  const cardDrain = Math.max(0, cardLift - cardLastPourEnd);
  const drain = cardDrain * Math.min(1, dose / cardDose);
  return Math.max(roundToFive(cardLift + (dose - cardDose) * 2), Math.ceil((lastPourEnd + drain) / 5) * 5);
}
const displayRatio = (value) => Math.round(value * 100) / 100;

export function normalizeV60Configuration(config = {}) {
  const requestedDose = Number(config.dose);
  const dose = Number.isFinite(requestedDose) ? requestedDose : 15;
  if (dose < MIN_DOSE || dose > MAX_DOSE) throw new Error(`V60 02 dose must be between ${MIN_DOSE}g and ${MAX_DOSE}g`);
  return {
    dose,
    grinder: config.grinder || 'fellow-ode-gen2',
    configurationKey: V60_CONFIGURATION_KEY,
    doseProfile: dose <= 18 ? 'small-10-18' : dose <= 24 ? 'medium-19-24' : 'large-25-30',
  };
}

function intentValue(intent, key, fallback = null) {
  return intent && intent[key] != null ? intent[key] : fallback;
}

function sourceRecipesFor(evidence) {
  const recipes = evidence?.sourceInsights?.brewRecipes;
  if (!Array.isArray(recipes)) return [];
  return recipes.filter((recipe) => recipe.mode === 'hot'
    && String(recipe.device).toLowerCase() === 'v60'
    && (!recipe.configuration || /v60\s*02|v60:02:standard-paper/i.test(String(recipe.configuration)))
    && !/reddit\.com/i.test(recipe.canonicalUrl || ''));
}

function executableSourceRecipe(recipe) {
  if (!recipe || recipe.status !== 'original' || !Number.isFinite(recipe.guideSeconds)
    || !Number.isFinite(recipe.temperatureC) || !Number.isFinite(recipe.ratio)
    || !recipe.grind || !recipe.geometry || !recipe.cadence || !recipe.agitation) return null;
  if (!/v60\s*02|v60:02:standard-paper/i.test(String(recipe.configuration || ''))) return null;
  // Same floor as every V60 recipe: Japanese roaster cards often say 90C.
  if (recipe.temperatureC < V60_REVIEWED_TEMPERATURE_BOUNDS[0] || recipe.temperatureC > 100) return null;
  if (!Array.isArray(recipe.steps) || recipe.steps.length < 2 || recipe.steps[0].timeSeconds !== 0) return null;
  let lastTime = -1; let lastWater = -1;
  for (const step of recipe.steps) {
    if (!Number.isFinite(step.timeSeconds) || !Number.isFinite(step.waterTotal)
      || step.timeSeconds <= lastTime || step.waterTotal <= 0 || step.waterTotal < lastWater) return null;
    lastTime = step.timeSeconds; lastWater = step.waterTotal;
  }
  const expectedWater = round(recipe.doseGrams * recipe.ratio);
  return recipe.steps.at(-1).waterTotal === expectedWater && recipe.guideSeconds > lastTime ? recipe : null;
}

// The app's hot Classic preference. A process or missing research should
// never disqualify a light roast. Keep transitional roasts separate.
function isLightRoast(roast) {
  return brewRoastBand(roast) === 'light' && !/medium/i.test(roast);
}

export function isMameyaV60Family(intent = {}) {
  return isLightRoast(intentValue(intent, 'softPriors', {})?.roast);
}

export function roasterCardTechnique(roaster) {
  const name = String(roaster || '');
  return name ? Object.values(V60_TECHNIQUES).find((technique) => technique.roasterPattern?.test(name)) || null : null;
}

// Koffee Mameya sells other roasters' coffees, so its beans are recognised by
// the roaster or the "sourced by" field. Prefer the recent three-pour
// cards. When the user specifically chose V60 for a fuller roast, keep
// the six-pour card on that brewer. The SD1 has a separate recipe.
// Not 豆屋 ("bean shop"), a generic word. A bare "Mameya" counts only in
// "sourced by", where it can only be the shop.
const MAMEYA_PATTERN = /(?:koffee|coffee)[\s-]*mameya|mameya[\s-]*kakeru|コーヒー\s*マメヤ|マメヤ\s*カケル/i;
export function isMameyaCoffee(evidence = null) {
  return MAMEYA_PATTERN.test(String(evidence?.roaster || ''))
    || MAMEYA_PATTERN.test(String(evidence?.sourcedBy || ''))
    || /^\s*(?:mameya|マメヤ)\s*$/i.test(String(evidence?.sourcedBy || ''));
}

export function mameyaTechniqueFor(intent = {}) {
  const roast = brewRoastBand(intentValue(intent, 'softPriors', {})?.roast);
  return roast === 'medium' || roast === 'dark'
    ? { ...V60_TECHNIQUES.mameyaSix, reasonCode: 'MAMEYA_OWN_COFFEE_SIX_POUR' }
    : { ...V60_TECHNIQUES.mameya, reasonCode: 'MAMEYA_OWN_COFFEE_THREE_POUR' };
}

// A rules or registry bump rebuilds every saved V60 recipe, which throws away
// a grind the user tuned or a change the agent applied. These methods have
// not changed since the versions below (production ran registry v4 / rules
// v7), so a saved recipe from them is still exactly what the app would make
// and is kept. Shop coffees (Glitch, Leaves, Mameya) always rebuild to get
// their own recipe, and so does a scanned roaster recipe.
const V60_CARRY_OVER = Object.freeze({
  engine: 'v60-hot-engine-v3',
  rules: new Set(['v60-hot-rules-v7-mameya-light-washed', 'v60-hot-rules-v8-card-timings', 'v60-hot-rules-v9-roaster-cards', 'v60-hot-rules-v10-shop-cards']),
  registries: new Set(['v60-hot-sources-v4', 'v60-hot-sources-v5', 'v60-hot-sources-v6']),
  techniques: new Set(['hoffmann-small-pulses', 'hoffmann-large-batch', 'kasuya-coarse-pulses', 'rao-two-stage', 'gentle-main-pour', 'kurasu-controlled-pulses']),
});
export function v60RecipeCarriesOver(recipe, evidence = null, bean = null) {
  const personalized = bean?.recipeProvenance?.v60_hot;
  const selected = ['apply', 'promote'].includes(personalized?.source) && !!personalized.revisionId
    && personalized.revisionId === bean.activeRevisionIds?.v60_hot;
  // Refresh only old automatic defaults. Explicit experiments, edited
  // recipes, and shop cards retain their own technique and dial-in.
  if (V60_CARRY_OVER.techniques.has(recipe?.technique) && !selected
    && !recipe.recipePreview && !recipe.sourceProjection
    && !recipe.reasonCodes?.includes('EXPLICIT_TECHNIQUE_SELECTION')
    && isLightRoast(bean?.roastLevel || bean?.beanResearch?.roastLevel)
    && !sourceRecipesFor(evidence).length && !roasterCardTechnique(evidence?.roaster)) return false;
  // v16 and v17 changed only how a small Glitch V60 recipe ends, and v18 only
  // Mameya's six-pour finish at 12g. A shop card someone picked is not rebuilt:
  // that would swap it for the app's own choice.
  if (!selected && !(isTimedShopCard(recipe) && isPickedV60Recipe(recipe)) && (endsOnBed(recipe?.technique, recipe?.coffeeGrams)
    || (recipe?.technique === 'mameya-card-six' && recipe.coffeeGrams === 12))) return false;
  if (recipe?.engineVersion === V60_ENGINE_VERSION
      && ['v60-hot-rules-v11-lift-drain', 'v60-hot-rules-v12-leaves-flow', 'v60-hot-rules-v13-shop-dose', 'v60-hot-rules-v14-mameya', 'v60-hot-rules-v15-light-roast', 'v60-hot-rules-v16-bed-cue', 'v60-hot-rules-v17-card-bed-cue'].includes(recipe.rulesVersion)
      && recipe.sourceRegistryVersion === V60_SOURCE_REGISTRY_VERSION) {
    return ['v60-hot-rules-v14-mameya', 'v60-hot-rules-v15-light-roast', 'v60-hot-rules-v16-bed-cue', 'v60-hot-rules-v17-card-bed-cue'].includes(recipe.rulesVersion)
      || (recipe.rulesVersion === 'v60-hot-rules-v13-shop-dose' && recipe.technique !== 'mameya-three-pour')
      || !isTunedV60Technique(recipe.technique)
      || selected;
  }
  return Boolean(recipe)
    && recipe.engineVersion === V60_CARRY_OVER.engine
    && V60_CARRY_OVER.rules.has(recipe.rulesVersion)
    && V60_CARRY_OVER.registries.has(recipe.sourceRegistryVersion)
    && V60_CARRY_OVER.techniques.has(recipe.technique)
    && !roasterCardTechnique(evidence?.roaster)
    && !isMameyaCoffee(evidence)
    && !sourceRecipesFor(evidence).length;
}

export function selectV60Technique(intent = {}, configuration = {}, evidence = null) {
  const config = normalizeV60Configuration(configuration);
  const structuredRecipes = sourceRecipesFor(evidence);
  const exact = structuredRecipes.map(executableSourceRecipe).find((recipe) => recipe && config.dose === recipe.doseGrams) || null;
  const structured = structuredRecipes[0] || null;
  if (exact) return { ...V60_TECHNIQUES.smallPulse, id: 'direct-roaster-v60', sourceIds: [exact.id], sourceRecipe: exact, reasonCode: 'EXACT_STRUCTURED_SOURCE' };
  if (structured) return { ...V60_TECHNIQUES.smallPulse, structuredSource: structured, reasonCode: 'PARTIAL_STRUCTURED_SOURCE_ADAPTED' };
  // A roaster that packs one recipe card with every coffee (Leaves, Glitch)
  // gets that card for its own beans, at any dose.
  const roasterCard = roasterCardTechnique(evidence?.roaster);
  if (roasterCard) return { ...roasterCard, reasonCode: 'ROASTER_OWN_CARD' };
  if (isMameyaCoffee(evidence)) return mameyaTechniqueFor(intent);
  if (isMameyaV60Family(intent)) return { ...V60_TECHNIQUES.mameya, reasonCode: 'LIGHT_ROAST_MAMEYA_PROFILE' };
  const finesRisk = intentValue(intent, 'finesRisk', 'unknown');
  const energy = intentValue(intent, 'energyTendency', 'conservative');
  const cupDirection = intentValue(intent, 'cupDirection', {});
  if (config.dose >= 25) return { ...V60_TECHNIQUES.largeBatch, reasonCode: 'LARGE_DOSE_DEDICATED_PROFILE' };
  if (finesRisk === 'high') return { ...V60_TECHNIQUES.gentle, reasonCode: 'HIGH_FINES_LOW_AGITATION' };
  if (intentValue(intent, 'techniquePreference') === 'bloom-led-pulse') return { ...V60_TECHNIQUES.coarse46, reasonCode: 'COARSE_PULSE_SOLUBILITY_PROFILE' };
  if (energy === 'higher' && finesRisk !== 'high') return { ...V60_TECHNIQUES.twoStage, reasonCode: 'HIGH_ENERGY_LOW_FINES_PROFILE' };
  if (intentValue(intent, 'techniquePreference') === 'center-to-spiral-pulse') return { ...V60_TECHNIQUES.smallPulse, reasonCode: 'CENTER_SPIRAL_PULSE_PROFILE' };
  if ((cupDirection?.body === 'supported' && intentValue(intent, 'softPriors', {})?.process !== 'fruit-processed') || intentValue(intent, 'desiredStrength') === 'stronger') return { ...V60_TECHNIQUES.controlled, reasonCode: 'FULLER_CONTROLLED_PULSE_PROFILE' };
  if (energy === 'lower' || intentValue(intent, 'techniquePreference') === 'low-agitation-center') return { ...V60_TECHNIQUES.gentle, reasonCode: 'LOW_ENERGY_GENTLE_PROFILE' };
  return { ...V60_TECHNIQUES.smallPulse, reasonCode: 'BALANCED_SMALL_DOSE_PROFILE' };
}

export function v60TechniqueGrindBaselineMicrons(techniqueOrId) {
  const id = typeof techniqueOrId === 'string' ? techniqueOrId : techniqueOrId?.id;
  return id === 'hoffmann-large-batch' ? 760
    : id === 'kasuya-coarse-pulses' ? 850
      // Mameya: the cards say medium to medium-fine, a photo of the grounds
      // read about 850. Leaves: its basic card says medium (中挽き), which
      // shops use for about 800 microns.
      : id === 'mameya-three-pour' || id === 'leaves-v60-card' ? 800
      // Glitch names no grind for these; its 2022 guide says medium, the
      // owner's 2023 slide medium-coarse, and its sample bags read medium.
      : id === 'glitch-card' || id === 'glitch-v60-guide' ? 800
      // Mameya's cards: 中細挽き (medium-fine) for light, 中挽 (medium) for dark.
      : id === 'mameya-card-five' ? 750
      : id === 'mameya-card-six' ? 850
      : id === 'rao-two-stage' ? 610
        : id === 'gentle-main-pour' ? 720 : 660;
}

export function v60GrindAdjustmentMicrons(intent = {}) {
  return clamp(Number(intentValue(intent, 'grindAdjustmentMicrons', 0)) || 0, -45, 45);
}

function grindFor(grinder, technique, intent, override = null) {
  if (override && typeof override === 'object') {
    return {
      ...structuredClone(override),
      sourceExact: false,
      overrideApplied: true,
      grinderSpecific: override.grinderSpecific ?? Boolean(grinder),
    };
  }
  const targetMicrons = clamp(v60TechniqueGrindBaselineMicrons(technique), 380, 1050)
    + v60GrindAdjustmentMicrons(intent);
  const scale = GRINDER_MICRON_SCALES[grinder];
  if (!scale) {
    return {
      setting: null, microns: round(targetMicrons), micronRange: [round(targetMicrons - 35), round(targetMicrons + 35)],
      description: descriptorForMicrons(targetMicrons), grinderSpecific: false,
    };
  }
  const raw = clamp((targetMicrons - scale.base) / scale.perStep + 1, 1, 40);
  const setting = quantizeGrinderSetting(raw, grinder);
  const microns = grinderSettingToMicrons(setting, grinder);
  return { setting: String(setting), microns, description: descriptorForMicrons(microns), grinderSpecific: true };
}

// A shop card that gives each pour a start time and a window (Glitch). Grams
// scale with the water; each pour keeps the card's flow, so a bigger pour runs
// longer, and it starts later only when the one before it needs the time (at
// least restSeconds after it ends). The lift follows shopLiftSeconds.
function timedCardSchedule(source, dose, water) {
  const targets = source.pourTargets;
  const last = targets.at(-1);
  const pours = [];
  targets.forEach((target, index) => {
    const previous = pours[index - 1];
    const previousTarget = targets[index - 1];
    const total = index === targets.length - 1 ? water : round((water * target.grams) / last.grams);
    const amount = total - (previous?.total || 0);
    const length = Math.max(target.pourSeconds, round((amount * target.pourSeconds) / (target.grams - (previousTarget?.grams || 0))));
    const start = previous ? Math.max(target.seconds, ceilToFive(previous.end + previousTarget.restSeconds)) : 0;
    pours.push({ start, end: start + length, total, amount });
  });
  const pullStart = shopLiftSeconds({
    cardLift: source.guideRangeSeconds[0], cardDose: source.doseGrams, cardLastPourEnd: last.seconds + last.pourSeconds,
    dose, lastPourEnd: pours.at(-1).end,
  });
  return { pours, pullStart };
}

function isTunedV60Technique(id) {
  return ['glitch-v60-guide', 'leaves-v60-card', 'mameya-three-pour'].includes(id);
}

// Both Glitch recipes at 10-12g end when the bed says so, not on the clock. For
// the card that is our inference: Glitch times it for an Origami and Wave 155.
export const endsOnBed = (technique, dose) => ['glitch-v60-guide', 'glitch-card'].includes(technique) && dose <= GLITCH_BED_CUE_MAX_DOSE;
const bedPour = { liftAfterPourSeconds: GLITCH_V60_LIFT.afterPour[0], drawdownAction: GLITCH_V60_LIFT.cue };
const bedLift = (pourEnd, water) => [pourEnd + GLITCH_V60_LIFT.afterPour[0], water, GLITCH_V60_LIFT.cue, 'Lift the dripper', {
  pullWindowSeconds: GLITCH_V60_LIFT.afterPour[1] - GLITCH_V60_LIFT.afterPour[0], liftCue: GLITCH_BED_CUE }];

// Interpolate between the roaster's reference dose and the 20g home brew.
// Beyond 20g keep the calibrated flow and let the pour durations grow.
function homeWeight(source, dose) {
  return clamp((dose - source.doseGrams) / (20 - source.doseGrams), 0, 1);
}
const interpolate = (from, to, weight) => from + (to - from) * weight;
const pourLength = (amount, rate) => Math.max(3, round(amount / rate));
const ceilToFive = (seconds) => Math.ceil(seconds / 5) * 5;
function homeLift(water, target, cue) {
  return [target, water, `Aim to finish at ${timeLabel(target)}. Lift between ${timeLabel(target - 5)} and ${timeLabel(target + 5)} ${cue}`, 'Lift the dripper', { pullWindowSeconds: 0 }];
}

// Mameya gave two reference brews. Between them change the stream, not
// the 10s pour duration. Above 20g allow longer pours at about 10g/s
// and keep 20s after the last pour. Other doses are home adaptations.
function mameyaShape(source, dose, water, home = false) {
  const [card, large] = source.staffTotals;
  const first = round(water / 3);
  const second = round(water * 2 / 3);
  const interval = source.intervalSeconds;
  const maxRate = large.waterGrams / 3 / source.pourSeconds;
  const pourSeconds = home ? 17 : Math.max(source.pourSeconds, Math.ceil(first / maxRate));
  const rate = round(10 * first / pourSeconds) / 10;
  const weight = clamp((dose - card.doseGrams) / (large.doseGrams - card.doseGrams), 0, 1);
  const lift = home ? 125 : round(interpolate(card.totalSeconds, large.totalSeconds, weight))
    + pourSeconds - source.pourSeconds;
  const drawdownAction = 'Lift while water still covers the grounds. Do not wait for the bed to dry.';
  return [
    [0, first, `Pour ${first}g over about ${pourSeconds} seconds (about ${rate}g per second). Keep the spout low. Hold the stream in the center for the first 2 to 3 seconds, then pour small circles, about one per second and about 3 cm across. Stay off the paper. Do not stir or swirl.`, 'First pour', { pourSeconds }],
    [interval, second, `Pour to ${second}g total over about ${pourSeconds} seconds. Keep the spout low and pour small circles the whole way, about one per second.`, 'Second pour', { pourSeconds }],
    [interval * 2, water, `Pour to ${water}g total over about ${pourSeconds} seconds. Use small circles for the first half (one spiral out and back), then hold the spout still in the center.`, 'Third pour', { pourSeconds, drawdownAction }],
    [lift, water, `Finish around ${timeLabel(lift)}. Lift the dripper even if water remains above the grounds.`, 'Lift the dripper', { pullWindowSeconds: 0 }],
  ];
}

const brewStep = ([timeSeconds, waterTotal, action, name, pour]) => ({ timeSeconds, time: timeLabel(timeSeconds), waterTotal, action, name, phase: 'brew', ...pour });

// Fingerprint the retired stock card only. A customized draft must not
// silently lose its pours when a newer client resizes it.
export function matchesPreviousMameyaSchedule(recipe) {
  if (recipe.rulesVersion !== 'v60-hot-rules-v13-shop-dose'
    || recipe.technique !== 'mameya-three-pour' || !usesShopDoseSchedule(recipe)) return false;
  const source = sourceById('mameya-three-pour-observed-v1');
  const dose = recipe.coffeeGrams;
  const water = recipe.waterGrams;
  if (water !== round(dose * 15)) return false;
  const [first, second, third] = [round(water / 3), round((water * 2) / 3), water];
  const flowGramsPerSecond = source.pourTargets[0].grams / source.pourSeconds;
  const interval = source.intervalSeconds;
  const pourSeconds = Math.min(interval - 5, Math.max(source.pourSeconds, round(first / flowGramsPerSecond)));
  const totalSeconds = roundToFive(interpolate(source.guideSeconds, 125, homeWeight(source, dose)) + 2 * Math.max(0, dose - 20));
  const pullAt = totalSeconds - 5;
  const expected = [
    [0, first, `Pour ${first}g over about ${pourSeconds} seconds with the spout low, below the dripper rim, and a thin, slow stream (about ${round(flowGramsPerSecond)}g per second). Hold the stream in the center for the first 2 to 3 seconds, then pour small circles, about one per second and about 3 cm across, staying well off the paper. Do not stir or swirl.`, 'First pour', { pourSeconds }],
    [interval, second, `Pour to ${second}g total over about ${pourSeconds} seconds: small circles the whole way at the same pace, about one per second, spout low and stream thin.`, 'Second pour', { pourSeconds }],
    [interval * 2, third, `Pour the last third to ${third}g total over about ${pourSeconds} seconds: small circles for the first half (one spiral out and back), then hold the spout still in the center for the rest. Then leave it alone.`, 'Third pour', { pourSeconds, drawdownAction: 'Lift while water still covers the grounds. Do not wait for the bed to dry.' }],
    dose > source.doseGrams ? homeLift(water, totalSeconds, 'while water still covers the grounds.') : [pullAt, third, `Finish: lift the dripper off the server by ${timeLabel(pullAt + 5)}, even though coffee is still on the bed. This keeps the thin, bitter last drips out of the cup.`, 'Lift the dripper'],
  ].map(brewStep);
  return recipe.steps?.length === expected.length && recipe.guideTargetSeconds === totalSeconds
    && expected.every((step, index) => {
      const actual = recipe.steps[index];
      return actual && [...Object.keys(step), 'pourSeconds', 'pullWindowSeconds', 'drawdownAction']
        .every(key => actual[key] === step[key]);
    });
}

// One-brew comparison only. Keep the selected bean's grind and temperature.
export function mameyaHomeVariation(recipe) {
  if (!usesShopDoseSchedule(recipe) || recipe.technique !== 'mameya-three-pour'
    || recipe.coffeeGrams !== 20 || recipe.waterGrams !== 300 || recipe.guideTargetSeconds !== 100) return null;
  const steps = mameyaShape(sourceById('mameya-three-pour-observed-v1'), 20, 300, true).map(brewStep);
  const guide = steps.at(-1).timeSeconds;
  const lineage = recipe.sourceLineage;
  return {
    ...recipe, steps, totalBrewTime: timeLabel(guide), totalBrewTimeSeconds: guide, guideTargetSeconds: guide,
    guideRangeSeconds: [guide - 5, guide + 5], timingProfile: 'v60:hot:mameya-three-pour:home',
    reasoning: 'For this brew, take about 17 seconds per pour and lift around 2:05.',
    sourceLineage: { ...lineage, status: 'adapted', adaptation: 'Home variation for this brew only. Mameya recommends a 1:40 lift at 20 g.',
      changedFields: [...new Set([...(lineage.changedFields || []), 'cadence', 'guide'])],
      parameterSources: { ...lineage.parameterSources, cadence: V60_ADAPTATION_RULE_ID, guide: V60_ADAPTATION_RULE_ID } },
  };
}

function techniqueShape(technique, dose, water, source, intent = {}) {
  const bloom = round(dose * 3);
  if (technique.id === 'direct-roaster-v60' && technique.sourceRecipe?.steps?.length) {
    return technique.sourceRecipe.steps.map((step) => [step.timeSeconds, step.waterTotal, step.action, step.name]);
  }
  if (technique.id === 'hoffmann-large-batch') return [
    [0, round(dose * 2), `Bloom with ${round(dose * 2)}g, then swirl until every ground is wet. Let it rest until 0:45.`, 'Bloom'],
    [45, round(water * 0.6), `Pour in a broad spiral to ${round(water * 0.6)}g by 1:15. Pouring near the filter is fine for this method.`, 'First pour', { pourSeconds: 30 }],
    [75, water, `Continue pouring a little more slowly to ${water}g by 1:45.`, 'Final pour', { pourSeconds: 30 }],
    [105, water, 'Stir once clockwise and once counterclockwise, let the brewer drain briefly, then give it one gentle swirl.', 'Settle & draw down'],
  ];
  if (technique.id === 'kasuya-coarse-pulses' && source.id === 'kasuya-46-v1' && dose === source.doseGrams
    && water === round(source.doseGrams * source.ratio) && Array.isArray(source.pourTargets)) return source.pourTargets.map((target, index) => [target.seconds, target.grams, index === 0
    ? `Pour ${target.grams}g starting in the center, then in small circles outward, staying off the paper. Let it drain until 0:45. Do not swirl.`
    : index === source.pourTargets.length - 1
      ? `Pour the final pulse to ${target.grams}g total in the same small circles from the center, then let it drain without swirling.`
      : `Pour a pulse to ${target.grams}g total in small circles from the center over about 10 seconds, then let it drain.`, index === 0 ? 'First pour' : index === source.pourTargets.length - 1 ? 'Final pour' : `Pour ${index + 1}`,
    index > 0 && index < source.pourTargets.length - 1 ? { pourSeconds: 10 } : undefined]);
  if (technique.id === 'kasuya-coarse-pulses') return [
    [0, round(water / 6), `Pour ${round(water / 6)}g starting in the center, then in small circles outward over about 10 seconds, staying off the paper. Let it drain. Do not swirl.`, 'First pour', { pourSeconds: 10 }],
    [45, round(water * 0.4), `Pour a pulse to ${round(water * 0.4)}g total in small circles from the center over about 10 seconds, then let it drain.`, 'Second pour', { pourSeconds: 10 }],
    [90, round(water * 0.6), `Pour gently in the same small circles to ${round(water * 0.6)}g total over about 10 seconds.`, 'Third pour', { pourSeconds: 10 }],
    [130, round(water * 0.8), `Pour gently in the same small circles to ${round(water * 0.8)}g total over about 10 seconds.`, 'Fourth pour', { pourSeconds: 10 }],
    [160, water, `Pour the final pulse to ${water}g total in the same small circles, then let it drain without swirling.`, 'Final pour'],
  ];
  if (technique.id === 'mameya-three-pour') return mameyaShape(source, dose, water);
  if (technique.id === 'leaves-v60-card') {
    // Keep the 13g card intact. On larger doses, ease the two quick pours
    // so the spiral can finish before the center pour starts.
    const [first, middle, last] = source.pourTargets;
    const adapted = dose > source.doseGrams;
    const weight = homeWeight(source, dose);
    const rate = (target, home) => round(10 * interpolate(target.gramsPerSecond, home, weight)) / 10;
    const firstRate = rate(first, 5.1);
    const middleRate = rate(middle, 9);
    const lastRate = rate(last, 8);
    const grams = (target) => round((water * target.grams) / last.grams);
    const bloom = grams(first);
    const second = grams(middle);
    const bloomSeconds = pourLength(bloom, firstRate);
    const secondStart = Math.max(middle.seconds, ceilToFive(bloomSeconds + 15));
    const secondSeconds = pourLength(second - bloom, middleRate);
    const lastStart = Math.max(last.seconds, secondStart + secondSeconds + round(interpolate(8, 13, weight)));
    const lastSeconds = pourLength(water - second, lastRate);
    const pullBy = adapted ? Math.max(ceilToFive(lastStart + lastSeconds + 50), roundToFive(source.guideSeconds + 5 * weight + 2 * Math.max(0, dose - 20))) : shopLiftSeconds({
      cardLift: source.guideSeconds, cardDose: source.doseGrams, cardLastPourEnd: last.seconds + pourLength(last.grams - middle.grams, last.gramsPerSecond),
      dose, lastPourEnd: lastStart + lastSeconds,
    });
    return [
      [0, bloom, `Pour ${bloom}g over about ${bloomSeconds} seconds (about ${firstRate}g per second), drawing ${adapted ? 'controlled, even spirals' : 'an even spiral'} over the whole bed. Do not stir or swirl.`, 'First pour', { gramsPerSecond: firstRate, pourSeconds: bloomSeconds }],
      [secondStart, second, adapted
        ? `Pour to ${second}g total over about ${secondSeconds} seconds in the same spiral (about ${middleRate}g per second). Pause until ${timeLabel(lastStart)}.`
        : `Pour to ${second}g total over about ${secondSeconds} seconds: a faster stream (about ${middleRate}g per second) in the same spiral.`, 'Second pour', { gramsPerSecond: middleRate, pourSeconds: secondSeconds }],
      [lastStart, water, `Pour to ${water}g total over about ${lastSeconds} seconds (about ${lastRate}g per second), holding the stream in the center. Then leave it alone.`, 'Last pour (center)', {
        gramsPerSecond: lastRate, pourSeconds: lastSeconds, waitForPour: true,
        ...(adapted ? { drawdownAction: 'Watch for the outer ring of grounds to appear while a shallow pool still covers the center.' } : {}),
      }],
      adapted
        ? homeLift(water, pullBy, 'as the outer ring of grounds appears and a shallow pool still covers the center.')
        : [pullBy - 5, water, `Finish: lift the dripper off the server by ${timeLabel(pullBy)}, even if coffee is still on the bed. Leaves lifts the dripper before it drains, to keep the cup clear.`, 'Lift the dripper'],
    ];
  }
  if (technique.id === 'glitch-v60-guide') {
    const [first, middle, last] = source.pourTargets;
    const weight = homeWeight(source, dose);
    const bloom = round(water * first.grams / last.grams);
    const second = round(water * middle.grams / last.grams);
    const firstSeconds = pourLength(bloom, interpolate(6, 5.9, weight));
    const secondSeconds = pourLength(second - bloom, interpolate(11, 9.5, weight));
    const lastSeconds = pourLength(water - second, interpolate(9, 7.7, weight));
    const secondStart = Math.max(middle.seconds, firstSeconds + round(interpolate(first.restSeconds, 22, weight)));
    // The long second rest ran dry at home. Shorten it as we approach the tested 20g brew.
    const rest = interpolate(middle.restSeconds, 25, weight) * Math.min(1, dose / source.doseGrams);
    const lastStart = secondStart + secondSeconds + round(rest);
    const lastEnd = lastStart + lastSeconds;
    // At 20g the tested lift is 20 seconds after the last pour. Below the
    // guide's dose keep its 15 seconds, so no lift cue crowds the last pour.
    const onBed = endsOnBed(technique.id, dose);
    const lift = dose < source.doseGrams ? ceilToFive(lastEnd + 15) : roundToFive(lastEnd + dose);
    return [
      [0, bloom, `Pour ${bloom}g by ${timeLabel(firstSeconds)} in small circles from the center to wet the whole bed. Then stir 5 times with a spoon.`, 'First pour & stir', { pourSeconds: firstSeconds }],
      [secondStart, second, `Pour ${second - bloom}g, to ${second}g total, by ${timeLabel(secondStart + secondSeconds)} in stronger, steady circles around the center. No more stirring.`, 'Second pour', { pourSeconds: secondSeconds }],
      [lastStart, water, `Pour the last ${water - second}g, to ${water}g total, by ${timeLabel(lastEnd)}. Lower the spout and use slower, smaller circles around the center. Do not swirl.`, 'Third pour', { pourSeconds: lastSeconds,
        ...(onBed ? bedPour
          : { drawdownAction: 'Lift while a shallow pool still covers the grounds. Lift sooner if the bed is about to drain.' }) }],
      onBed
        ? bedLift(lastEnd, water)
        : homeLift(water, lift, 'while a shallow pool still covers the grounds.'),
    ];
  }
  if (technique.id === 'glitch-card') {
    const { pours, pullStart } = timedCardSchedule(source, dose, water);
    const [first, second, third] = pours;
    const pullEnd = timeLabel(pullStart + source.pullWindowSeconds);
    const onBed = endsOnBed(technique.id, dose);
    return [
      [0, first.total, `Pour ${first.total}g by ${timeLabel(first.end)} with the spout low: start in the center and drift outward in small circles so every ground is wet. Do not stir or swirl.`, 'First pour', { pourSeconds: first.end - first.start }],
      [second.start, second.total, `Pour ${second.amount}g, to ${second.total}g total, by ${timeLabel(second.end)}, in small circles kept around the center.`, 'Second pour', { pourSeconds: second.end - second.start }],
      [third.start, water, `Pour the last ${third.amount}g, to ${water}g total, by ${timeLabel(third.end)}, in small circles kept around the center. Then leave it alone.`, 'Third pour', { pourSeconds: third.end - third.start, ...(onBed && bedPour) }],
      onBed ? bedLift(third.end, water) : [pullStart, water, `Finish between ${timeLabel(pullStart)} and ${pullEnd}: lift the dripper off the server, even if coffee is still on the bed. Glitch stops the brew before it drains, for a clean, sweet cup.`, 'Lift the dripper'],
    ];
  }
  if (technique.id === 'mameya-card-five' || technique.id === 'mameya-card-six') {
    // Our two older V60 reconstructions use equal pours and start with a
    // 30 s bloom. A bigger dose keeps the pour count and clock with bigger
    // pours, and finishes later by shopLiftSeconds (five pours at 20g: 2:30).
    const plan = source.equalPours;
    const totals = Array.from({ length: plan.count }, (_, index) => index === plan.count - 1 ? water : round((water * (index + 1)) / plan.count));
    const pourLength = Math.max(5, round(totals[0] / plan.gramsPerSecond));
    const startOf = (index) => index === 0 ? 0 : plan.bloomRestSeconds + (index - 1) * plan.intervalSeconds;
    const lastEnd = startOf(plan.count - 1) + pourLength;
    const cardPourLength = Math.max(5, round(round((source.doseGrams * source.ratio) / plan.count) / plan.gramsPerSecond));
    const finishBy = source.finishAtDose?.[dose]?.seconds ?? shopLiftSeconds({
      cardLift: plan.finishSeconds, cardDose: source.doseGrams, cardLastPourEnd: startOf(plan.count - 1) + cardPourLength,
      dose, lastPourEnd: lastEnd,
    });
    const steps = totals.map((total, index) => [startOf(index), total, index === 0
      ? `Pour ${total}g over the whole bed so every ground is wet, then let it bloom until ${timeLabel(plan.bloomRestSeconds)}. Do not stir or swirl.`
      : index === 1
        ? `Pour to ${total}g total over about ${pourLength} seconds, in circles across the bed so the stream stirs the grounds a little.`
        : `Pour to ${total}g total over about ${pourLength} seconds: a thin, quiet stream on the center only, so the bed stays still.${index === plan.count - 1 ? ' Then leave it alone.' : ''}`,
    index === 0 ? 'Bloom' : index === plan.count - 1 ? 'Last pour' : `Pour ${index + 1}`, { pourSeconds: pourLength }]);
    return [...steps, [finishBy - 5, water, `Finish by ${timeLabel(finishBy)}: lift the dripper off the server, even if it is still dripping.`, 'Lift the dripper']];
  }
  if (technique.id === 'rao-two-stage') return [
    [0, source.bloomGrams || bloom, `Bloom with ${source.bloomGrams || bloom}g and immediately spin the brewer firmly to wet the entire bed.`, 'Bloom & spin'],
    [40, round(water * (200 / 330)), `Pour low and steadily in a center-to-outward spiral to ${round(water * (200 / 330))}g, then give one very gentle spin. Wait until the slurry is about 70% drained.`, 'First pour'],
    [100, water, `When the slurry is about 70% drained, pour to ${water}g with the same low, steady spiral. Finish with one very gentle spin.`, 'Final pour'],
  ];
  if (technique.id === 'gentle-main-pour') {
    const bloomWater = clamp(bloom, source.bloomRangeGrams?.[0] || bloom, source.bloomRangeGrams?.[1] || bloom);
    const sourceBloom = round(((source.bloomRangeGrams?.[0] || bloomWater) + (source.bloomRangeGrams?.[1] || bloomWater)) / 2);
    const sourcePourEnd = round(((source.pourEndRangeSeconds?.[0] || 110) + (source.pourEndRangeSeconds?.[1] || 120)) / 2);
    const sourceMainWater = round(source.doseGrams * source.ratio) - sourceBloom;
    const mainPourSeconds = roundToFive((water - bloomWater) / (sourceMainWater / (sourcePourEnd - (source.bloomRestSeconds || 20))));
    const mainPourStart = intent.finesRisk === 'high' ? 30 : (source.bloomRestSeconds || 20);
    const mainPourEnd = Math.max(mainPourStart + 45, mainPourStart + mainPourSeconds);
    return [
      [0, bloomWater, intent.finesRisk === 'high'
        ? `Bloom with ${bloomWater}g from the center. Wet every ground gently without stirring, then rest until ${timeLabel(mainPourStart)}.`
        : `Bloom with ${bloomWater}g from the center. Stir vigorously until every ground is wet, then rest until ${timeLabel(mainPourStart)}.`, 'Bloom'],
      [mainPourStart, water, `Begin one slow, continuous center pour. Keep the water line low and reach ${water}g around ${timeLabel(mainPourEnd)}.`, 'Continuous pour', { pourSeconds: mainPourEnd - mainPourStart }],
      [mainPourEnd, water, intent.finesRisk === 'high'
        ? 'Stop pouring and let the bed draw down without stirring.'
        : 'Stop pouring, stir once around the edge to wash down any high grounds, then let the bed draw down.', 'Draw down'],
    ];
  }
  if (technique.id === 'kurasu-controlled-pulses') return [
    [0, bloom, `Bloom with ${bloom}g over 10 seconds, then move a teaspoon back and forth through the bed 2–3 times.`, 'Bloom & stir', { pourSeconds: 10 }],
    [40, round(water * 0.5), `Pour more firmly in a small center circle to ${round(water * 0.5)}g total over about 10 seconds.`, 'Second pour', { pourSeconds: 10 }],
    [70, round(water * 0.75), `Pour gently in a small center circle to ${round(water * 0.75)}g total over about 10 seconds.`, 'Third pour', { pourSeconds: 10 }],
    [100, water, `Finish gently at ${water}g, then glide the spoon once around the surface to level the bed.`, 'Final pour & stir'],
  ];
  return [
    [0, round(water * 0.2), `Bloom with ${round(water * 0.2)}g from the center. Wet the entire bed, then gently swirl at 0:10 and rest until 0:45.`, 'Bloom & swirl'],
    [45, round(water * 0.4), `Pour in a controlled spiral to ${round(water * 0.4)}g by 1:00, keeping the stream low and off the paper.`, 'Pour 1', { pourSeconds: 15 }],
    [60, round(water * 0.4), 'Pause until 1:10.', 'Rest'],
    [70, round(water * 0.6), `Pour in the same controlled spiral to ${round(water * 0.6)}g by 1:20.`, 'Pour 2', { pourSeconds: 10 }],
    [80, round(water * 0.6), 'Pause until 1:30.', 'Rest'],
    [90, round(water * 0.8), `Pour in the same controlled spiral to ${round(water * 0.8)}g by 1:40.`, 'Pour 3', { pourSeconds: 10 }],
    [100, round(water * 0.8), 'Pause until 1:50.', 'Rest'],
    [110, water, `Pour in the same controlled spiral to ${water}g by 2:00.`, 'Final pour', { pourSeconds: 10 }],
    [120, water, 'Give the brewer one gentle swirl to level the bed, then let it draw down.', 'Swirl & draw down'],
  ];
}

// Optional, never a step: a shop that cuts by server weight (Glitch) also
// gives a reference yield. The cup determines whether to adjust.
function yieldTip(source, waterGrams) {
  if (!Array.isArray(source.yieldGrams) || !Array.isArray(source.pourTargets)) return '';
  const sourceWater = source.pourTargets.at(-1).grams;
  const [low, high] = source.yieldGrams.map((grams) => round((waterGrams * grams) / sourceWater));
  return ` Optional: if you are curious, weigh the coffee in your cup once. Glitch aims for about ${low}-${high}g. ${YIELD_TIP}`;
}

function reasonForTechnique(technique, config, guide) {
  switch (technique.reasonCode) {
    case 'EXACT_STRUCTURED_SOURCE': return 'This coffee includes a complete roaster recipe, so the app follows that published V60 02 method directly.';
    case 'PARTIAL_STRUCTURED_SOURCE_ADAPTED': return 'The roaster supplied useful V60 guidance but not a complete timed recipe, so the app keeps those details inside a tested V60 02 profile.';
    case 'LARGE_DOSE_DEDICATED_PROFILE': return technique.explicitSelection
      ? 'The selected family uses the dedicated large-batch cadence so the deeper bed stays evenly saturated.'
      : `${config.dose}g needs the dedicated large-batch cadence so the deeper bed stays evenly saturated.`;
    case 'HIGH_FINES_LOW_AGITATION': return 'This coffee is likely to produce more fines, so one gentle main pour limits agitation and helps prevent stalling.';
    case 'COARSE_PULSE_SOLUBILITY_PROFILE': return 'This coffee benefits from a coarser grind and separated pulses that build sweetness without excessive agitation.';
    case 'HIGH_ENERGY_LOW_FINES_PROFILE': return 'This coffee can handle more brewing energy, so two staged pours and controlled spins support an even extraction.';
    case 'CENTER_SPIRAL_PULSE_PROFILE': return 'This coffee suits small, controlled spiral pulses that balance clarity and sweetness.';
    case 'FULLER_CONTROLLED_PULSE_PROFILE': return 'This coffee benefits from controlled pulses that support body while keeping the pour repeatable.';
    case 'LIGHT_ROAST_MAMEYA_PROFILE': return 'Koffee Mameya Three-Pour is the app’s light roast V60 default. Start each pour 35 seconds apart and lift before the bed drains.';
    case 'GLITCH_CARD_PROFILE': return 'Glitch’s printed Origami recipe adapted to the V60. Use three gentle pours without stirring. Lift before the bed drains for a clean finish.';
    case 'GLITCH_V60_GUIDE_PROFILE':
    case 'ROASTER_OWN_CARD': return technique.id === 'glitch-v60-guide'
      ? 'Glitch’s V60 guide starts with five spoon strokes to wet the bed. Pour twice more, then lift before it drains.'
      : 'This coffee is from Leaves. Use their V60 guide with a quick second spiral and a steady center finish.';
    case 'MAMEYA_OWN_COFFEE_THREE_POUR': return 'This coffee is from Koffee Mameya. Start with three gentle V60 pours 35 seconds apart and lift early for a clean, light cup.';
    case 'MAMEYA_CARD_LIGHT_PROFILE': return `Try the five equal pours reported by a Mameya customer. On this V60 adaptation, lift by ${timeLabel(guide)}.`;
    case 'MAMEYA_OWN_COFFEE_SIX_POUR':
    case 'MAMEYA_CARD_DARK_PROFILE': return `${technique.reasonCode === 'MAMEYA_OWN_COFFEE_SIX_POUR' ? 'This coffee is from Koffee Mameya. ' : ''}For medium and darker roasts, try six equal pours for a fuller cup. On this V60 adaptation, lift by ${timeLabel(guide)}.`;
    case 'LEAVES_V60_CARD_PROFILE': return `Leaves’ V60 guide uses three quick pours. Finish in the center without stirring, then lift by ${timeLabel(guide)} for clarity.`;
    case 'MAMEYA_EARLY_PULL_PROFILE': return 'Koffee Mameya style: three gentle spiral pours 35 seconds apart with no stirring, and the dripper comes off early for a clean, light cup.';
    case 'LOW_ENERGY_GENTLE_PROFILE': return 'This coffee suits a calm continuous pour that keeps the slurry stable and extraction even.';
    default: return 'This coffee suits a balanced small-dose pulse pattern for clarity, sweetness, and repeatability.';
  }
}

// Explicit experiments use the same source-backed family explanations as the
// automatic selector. The explicit-selection marker is kept separately so a
// reviewed family cannot inherit the current recipe's default rationale.
const EXPLICIT_REASON_CODES = Object.freeze({
  'hoffmann-small-pulses': 'CENTER_SPIRAL_PULSE_PROFILE',
  'hoffmann-large-batch': 'LARGE_DOSE_DEDICATED_PROFILE',
  'kasuya-coarse-pulses': 'COARSE_PULSE_SOLUBILITY_PROFILE',
  'gentle-main-pour': 'LOW_ENERGY_GENTLE_PROFILE',
  'mameya-three-pour': 'MAMEYA_EARLY_PULL_PROFILE',
  'leaves-v60-card': 'LEAVES_V60_CARD_PROFILE',
  'glitch-card': 'GLITCH_CARD_PROFILE',
  'glitch-v60-guide': 'GLITCH_V60_GUIDE_PROFILE',
  'mameya-card-five': 'MAMEYA_CARD_LIGHT_PROFILE',
  'mameya-card-six': 'MAMEYA_CARD_DARK_PROFILE',
});

function buildRecipe(intent, config, technique, { fallback = false, preserveIntentOverrides = false } = {}) {
  const source = technique.sourceRecipe || sourceById(technique.sourceIds[0]) || V60_SOURCES[0];
  const requestedRatioValue = intentValue(intent, 'targetRatio', null);
  const requestedRatio = requestedRatioValue == null ? null : Number(requestedRatioValue);
  const ratio = clamp(preserveIntentOverrides && Number.isFinite(requestedRatio)
    ? requestedRatio
    : Number(source.ratio) || requestedRatio || 16.5, 15, 18.5);
  const waterGrams = round(config.dose * ratio);
  const requestedTemperatureValue = intentValue(intent, 'targetTemperatureC', null);
  const requestedTemperature = requestedTemperatureValue == null ? null : Number(requestedTemperatureValue);
  // A method with a fixed house temperature (Mameya 90C, Leaves 92C) keeps it
  // whatever temperature the bean's research suggests.
  const temperature = source.fixedTemperature === true && Number.isFinite(source.temperatureC)
    ? clamp(source.temperatureC, V60_REVIEWED_TEMPERATURE_BOUNDS[0], 100)
    : technique.sourceRecipe && !preserveIntentOverrides
    ? clamp(source.temperatureC, V60_REVIEWED_TEMPERATURE_BOUNDS[0], 100)
    : clamp(preserveIntentOverrides && Number.isFinite(requestedTemperature)
      ? requestedTemperature
      : Number(intentValue(intent, 'targetTemperatureC', source.temperatureC || 96)) || 96, 92, 100);
  const shape = techniqueShape(technique, config.dose, waterGrams, source, intent);
  const finalAt = shape.at(-1)[0];
  const prepSteps = [
    { action: 'Rinse and preheat the V60 02 filter and server; discard rinse water.', phase: 'prep' },
    { action: `Add ${config.dose}g coffee, settle, and level the bed.`, phase: 'prep' },
  ];
  const steps = shape.map(brewStep);
  const onBed = endsOnBed(technique.id, config.dose);
  const tunedLift = isTunedV60Technique(technique.id) && (onBed || isInstantLift(steps.at(-1)));
  const glitchGuide = technique.id === 'glitch-v60-guide';
  const sourceIds = technique.sourceRecipe ? [technique.sourceRecipe.id] : technique.structuredSource ? [technique.structuredSource.id, ...technique.sourceIds] : technique.sourceIds;
  const sourceSupportsV60 = source.supportedV60_02 !== false && !technique.structuredSource;
  const parameterRule = sourceSupportsV60 ? sourceIds[0] : V60_ADAPTATION_RULE_ID;
  const mameya = technique.id === 'mameya-three-pour';
  const reference = mameya && source.staffTotals.find(point => point.doseGrams === config.dose && point.waterGrams === waterGrams);
  const exactSourceDose = sourceSupportsV60 && (config.dose === source.doseGrams || !!reference);
  const scaled = sourceSupportsV60 && !exactSourceDose;
  const adaptedTechnique = technique.id === 'gentle-main-pour' && intent.finesRisk === 'high';
  // Only the two specific historical references we reconstruct lack starts.
  const cadenceInferred = typeof source.inferredCadence === 'string';
  const sourceCadenceExact = technique.sourceRecipe ? true : source.executableCadence === true && !cadenceInferred;
  const temperatureAdapted = Number.isFinite(source.temperatureC) && temperature !== source.temperatureC;
  // Distinguish an assumed temperature from a documented one.
  const temperatureAssumed = (source.assumedFields || []).includes('temperature');
  // A source can be written for another dripper (Leaves: the V60 01).
  const brewerAdapted = source.brewerAdapted === true;
  const ratioAdapted = Number.isFinite(source.ratio) && ratio !== source.ratio;
  const grindOverride = preserveIntentOverrides
    ? (config.grindSize || intentValue(intent, 'grindSize', null) || intentValue(intent, 'reviewedGrindSize', null) || intentValue(intent, 'grindOverride', null))
    : null;
  const grindAdapted = Boolean(grindOverride && typeof grindOverride === 'object');
  const exactSourceProfile = exactSourceDose && sourceCadenceExact && !adaptedTechnique && !temperatureAdapted && !ratioAdapted && !grindAdapted;
  const cadenceGuide = source.earlyPull === true;
  const sourceGuide = round(reference?.totalSeconds || source.guideSeconds || 210);
  const doseGuideAdjustment = round((config.dose - (Number(source.doseGrams) || config.dose)) * 2);
  const contactGuideAdjustment = clamp(round(Number(intentValue(intent, 'contactTimeAdjustmentSeconds', 0)) || 0), -15, 15);
  // Early-pull methods end on the clock at the pull step, not at drawdown.
  const guide = cadenceGuide
    ? finalAt + (steps.at(-1).pullWindowSeconds ?? source.pullWindowSeconds ?? 5)
    : exactSourceProfile
    ? sourceGuide
    : clamp(sourceGuide + doseGuideAdjustment + contactGuideAdjustment, Math.max(120, finalAt + 30), 360);
  const guideAdapted = glitchGuide || guide !== sourceGuide;
  const guideRangeShift = guide - sourceGuide;
  const rawGuideRange = Array.isArray(source.guideRangeSeconds)
    ? source.guideRangeSeconds.map((seconds) => seconds + guideRangeShift)
    : [Math.max(guide - 30, finalAt + 30), guide + 30];
  const minimumGuideSpread = exactSourceProfile ? 0 : 20;
  // An early-pull method keeps its source window, moved with the pull time.
  const guideRange = cadenceGuide ? source.guideRangeSeconds.map((seconds) => seconds + guide - sourceGuide) : [
    Math.max(finalAt + 15, Math.floor(Math.min(rawGuideRange[0], guide - minimumGuideSpread) / 5) * 5),
    Math.ceil(Math.max(rawGuideRange[1], guide + minimumGuideSpread) / 5) * 5,
  ];
  const scalingFields = scaled ? ['dose', 'water', 'bloom', 'cadence', 'guide'] : [];
  const cadenceFields = cadenceInferred ? ['cadence', 'brewer', 'geometry', 'agitation', 'guide'] : !sourceCadenceExact ? ['cadence'] : [];
  const status = !sourceSupportsV60 || adaptedTechnique || ratioAdapted || grindAdapted || temperatureAssumed || brewerAdapted || (exactSourceDose && (!sourceCadenceExact || temperatureAdapted || guideAdapted))
    ? 'adapted'
    : exactSourceDose ? 'original' : 'scaled';
  const adaptation = technique.sourceRecipe
    ? 'Follows the complete V60 02 recipe supplied by the roaster.'
    : technique.structuredSource
      ? 'Keeps the roaster’s available guidance inside a complete, tested V60 02 method.'
      : sourceSupportsV60
        ? `${source.evidenceType === 'observed' ? 'Observed method' : 'Published method'}: ${source.author} — ${source.publication}${exactSourceDose ? '' : `, scaled to ${config.dose}g`}${temperatureAdapted ? ' with a bean-specific temperature adjustment' : ''}${ratioAdapted ? ' with the reviewed ratio' : ''}${grindAdapted ? ' with the reviewed grind' : ''}.${temperatureAssumed && !temperatureAdapted ? ` Kettle temperature was not recorded, so the app uses ${temperature}°C.` : ''}${brewerAdapted ? ` Written for ${source.sourceBrewer}; the app runs it on the V60 02.` : ''}${cadenceInferred ? ` ${source.inferredCadence}` : ''}${onBed ? ' The card gives a clock time for 15g on that dripper. At this dose on a V60 the app lifts by the water level instead, which is the app’s inference.' : ''}`
        : `Adapted from ${source.author}’s V60 01 guide for V60 02 and ${config.dose}g.`;
  const lineage = {
    method: 'v60', mode: 'hot', configurationKey: V60_CONFIGURATION_KEY, technique: technique.id, structuredSource: Boolean(technique.sourceRecipe),
    ...(technique.sourceRecipe ? { canonicalUrls: [technique.sourceRecipe.canonicalUrl] } : {}),
    sourceIds, sourceRegistryVersion: V60_SOURCE_REGISTRY_VERSION, status,
    adaptation: cadenceInferred
      ? `${source.inferredCadence}${scaled ? ` Scaled to ${config.dose}g.` : ''}`
      : glitchGuide
      ? 'Adapted from Glitch’s 15.5 g V60 01 guide, including five stirs. The pour paths and timed lift are home adjustments for the V60 02.'
      : mameya && tunedLift
        ? config.dose === source.doseGrams && reference ? adaptation : reference
          ? 'Koffee Mameya confirmed the 20 g V60 02 timing. The temperature and pour path come from the cards and counter videos.'
          : 'The app adapts Mameya’s 12 g and 20 g V60 02 recipes to this brew.'
      : tunedLift ? `Adapted from Leaves’ V60 01 card at ${source.doseGrams} g. The ${config.dose} g V60 02 pour timing and lift window are home adjustments.` : adaptation,
    changedFields: [...new Set([...scalingFields, ...cadenceFields, glitchGuide && 'geometry', !cadenceInferred && !scaled && guideAdapted && 'guide', (temperatureAdapted || temperatureAssumed) && 'temperature', ratioAdapted && 'ratio', grindAdapted && 'grind', (!sourceSupportsV60 || brewerAdapted) && 'brewer', !sourceSupportsV60 && 'dose', !sourceSupportsV60 && 'ratio', !sourceSupportsV60 && 'temperature', (!sourceSupportsV60 || !source.grind) && 'grind', !sourceSupportsV60 && 'geometry', !sourceSupportsV60 && 'cadence', !sourceSupportsV60 && 'agitation', adaptedTechnique && 'agitation'].filter(Boolean))],
    parameterSources: { ratio: ratioAdapted || !sourceSupportsV60 ? V60_ADAPTATION_RULE_ID : sourceIds[0], dose: exactSourceDose ? sourceIds[0] : 'user-configuration', temperature: temperatureAdapted || temperatureAssumed || !sourceSupportsV60 ? V60_ADAPTATION_RULE_ID : sourceIds[0], grind: grindAdapted || !sourceSupportsV60 || !source.grind ? V60_ADAPTATION_RULE_ID : sourceIds[0], geometry: glitchGuide || cadenceInferred ? V60_ADAPTATION_RULE_ID : sourceSupportsV60 ? sourceIds[0] : parameterRule, agitation: cadenceInferred || adaptedTechnique || !sourceSupportsV60 ? V60_ADAPTATION_RULE_ID : sourceIds[0], water: scaled ? V60_SCALING_RULE_ID : (sourceSupportsV60 ? sourceIds[0] : parameterRule), bloom: !sourceSupportsV60 ? V60_ADAPTATION_RULE_ID : scaled || !sourceCadenceExact ? V60_SCALING_RULE_ID : sourceIds[0], cadence: cadenceInferred || !sourceSupportsV60 ? V60_ADAPTATION_RULE_ID : scaled || !sourceCadenceExact ? V60_SCALING_RULE_ID : sourceIds[0], guide: cadenceInferred ? V60_ADAPTATION_RULE_ID : scaled ? V60_SCALING_RULE_ID : guideAdapted ? V60_ADAPTATION_RULE_ID : (sourceSupportsV60 ? sourceIds[0] : parameterRule) },
  };
  return {
    method: 'pour-over', device: 'v60', mode: 'hot', isIced: false, configurationKey: V60_CONFIGURATION_KEY,
    v60Size: '02', doseProfile: config.doseProfile, coffeeGrams: config.dose, waterGrams, ratio: `1:${isTunedV60Technique(technique.id) && !ratioAdapted ? round(ratio * 10) / 10 : displayRatio(ratio)}`,
    waterTemp: { celsius: temperature, fahrenheit: Math.round(temperature * 9 / 5 + 32) }, grindSize: technique.sourceRecipe && !grindAdapted
      ? { setting: null, microns: null, description: source.grind, grinderSpecific: false, sourceExact: true }
      : grindFor(config.grinder, technique, intent, grindOverride),
    technique: technique.id, techniqueLabel: mameya ? 'Koffee Mameya Three-Pour' : technique.label, techniqueInstruction: technique.id === 'direct-roaster-v60' ? `${source.geometry || 'Source cadence'}; ${source.agitation || 'source agitation'}.` : `${technique.label}: center start, low stream, keep water off the paper walls.`,
    prepSteps, steps, postBrewSteps: [], totalBrewTimeSeconds: guide, totalBrewTime: timeLabel(guide), guideTargetSeconds: guide,
    guideRangeSeconds: onBed ? [finalAt, guide] : tunedLift ? [guide - 5, guide + 5] : guideRange, timerReady: true, phaseContractVersion: V60_PHASE_CONTRACT_VERSION,
    candidate: true, doseTimingPolicy: 'generated-dose-v60-v3', engineVersion: V60_ENGINE_VERSION, rulesVersion: V60_RULES_VERSION,
    sourceRegistryVersion: V60_SOURCE_REGISTRY_VERSION, sourceLineage: lineage, timingProfile: `v60:hot:${technique.id}`,
    reasonCodes: [...(intent.reasonCodes || []), technique.reasonCode, technique.explicitSelection && 'EXPLICIT_TECHNIQUE_SELECTION', fallback && 'V60_CONSERVATIVE_BASELINE'].filter(Boolean),
    fallback: Boolean(fallback), generationStatus: fallback ? 'fallback' : 'candidate',
    reasoning: mameya && tunedLift
      ? `Start the three equal pours 35 seconds apart. Take about ${steps[0].pourSeconds} seconds per pour. Finish in the center and lift around ${timeLabel(guide)}.`
      : glitchGuide
      ? `Glitch’s V60 guide calls for five spoon strokes after the first pour. Start the last pour at ${steps[2].time}${onBed ? '. A small bed drains at its own speed, so let the water level decide when to lift' : ` and aim to lift at ${timeLabel(guide)}`}.`
      : tunedLift && technique.id === 'leaves-v60-card'
        ? `This ${config.dose} g adaptation of Leaves’ V60 card gives the bed ${steps[2].timeSeconds - steps[1].timeSeconds - steps[1].pourSeconds} seconds to settle after the second spiral. Start the center pour at ${steps[2].time}. Aim to lift at ${timeLabel(guide)}.`
        : reasonForTechnique(technique, config, guide),
    tips: mameya && tunedLift
      ? MAMEYA_TIP
      : onBed
      ? 'If you like the cup, keep the recipe even if your time differs. Swirl the server gently before serving.'
      : tunedLift
      ? `${steps[2].drawdownAction} Swirl the server gently before serving.`
      : cadenceGuide
      ? `Lift the dripper on time even if it is still dripping. After brewing, give the server (not the dripper) a gentle swirl before you pour your cup: the first drips are much stronger than the last. If the cup tastes good, keep the recipe. If it tastes sour and drained fast, try one step finer next time.${yieldTip(source, waterGrams)}`
      : 'Finish when the steady stream slows to occasional drips. Save the actual drawdown; taste decides what to change next time.',
    title: 'V60 02 recipe for this bean',
  };
}

export function validateV60Candidate(recipe) {
  const errors = [];
  if (!recipe || recipe.device !== 'v60' || recipe.mode !== 'hot' || recipe.isIced) errors.push('wrong-mode-or-device');
  if (recipe?.configurationKey !== V60_CONFIGURATION_KEY || recipe?.v60Size !== '02') errors.push('invalid-configuration');
  if (!Number.isFinite(recipe?.coffeeGrams) || recipe.coffeeGrams < MIN_DOSE || recipe.coffeeGrams > MAX_DOSE) errors.push('invalid-dose');
  if (!Number.isFinite(recipe?.waterGrams) || recipe.waterGrams <= 0 || !Number.isFinite(recipe?.waterTemp?.celsius)
    || recipe.waterTemp.celsius < V60_REVIEWED_TEMPERATURE_BOUNDS[0] || recipe.waterTemp.celsius > 100) errors.push('invalid-physical-values');
  if (!recipe?.sourceLineage?.sourceRegistryVersion || !recipe?.sourceLineage?.parameterSources) errors.push('missing-provenance');
  for (const [field, sourceId] of Object.entries(recipe?.sourceLineage?.parameterSources || {})) {
    const structuredAllowed = recipe?.sourceLineage?.structuredSource === true && recipe.sourceLineage.canonicalUrls?.every((url) => url && !/reddit\.com/i.test(url));
    if (structuredAllowed && sourceId !== recipe.sourceLineage.sourceIds?.[0]) errors.push(`embedded-source-mismatch:${field}`);
    if (!isKnownV60ParameterSource(sourceId) && !structuredAllowed) errors.push(`unknown-parameter-source:${field}`);
    const rule = V60_RULES[sourceId];
    if (!structuredAllowed && rule && !rule.allowedFields.includes(field)) errors.push(`rule-field-mismatch:${field}`);
    if (!structuredAllowed && rule?.sourceIds?.length && !recipe.sourceLineage.sourceIds?.some((id) => rule.sourceIds.includes(id))) errors.push(`rule-source-mismatch:${field}`);
  }
  if (recipe?.sourceLineage?.status === 'original' && recipe.sourceLineage.changedFields?.length) errors.push('original-has-changed-fields');
  if (recipe?.sourceLineage?.status !== 'original' && !recipe?.sourceLineage?.changedFields?.length) errors.push('adaptation-missing-changed-fields');
  if (!Array.isArray(recipe?.prepSteps) || !recipe.prepSteps.length) errors.push('missing-prep');
  let lastWater = -1; let lastTime = -1;
  if (!Array.isArray(recipe?.steps) || !recipe.steps.length) errors.push('missing-steps');
  for (const step of recipe?.steps || []) {
    if (!Number.isFinite(step.timeSeconds) || step.timeSeconds <= lastTime) errors.push('invalid-timer-sequence');
    if (!Number.isFinite(step.waterTotal) || step.waterTotal <= 0 || step.waterTotal < lastWater || !step.action || !/bloom|center|spiral|pulse|pour|swirl|spin|stir|drain|rest|pause|finish|wait/i.test(step.action)) errors.push('invalid-step-copy-or-water');
    lastTime = step.timeSeconds; lastWater = step.waterTotal;
  }
  if (lastWater !== recipe?.waterGrams) errors.push('final-water-mismatch');
  if (!validTimerEnd(recipe?.steps?.at(-1), recipe?.guideTargetSeconds)) errors.push('invalid-guide');
  if (!Array.isArray(recipe?.guideRangeSeconds) || recipe.guideRangeSeconds.length !== 2
    || !recipe.guideRangeSeconds.every(Number.isFinite)
    || recipe.guideRangeSeconds[0] > recipe.guideTargetSeconds || recipe.guideTargetSeconds > recipe.guideRangeSeconds[1]) errors.push('invalid-guide-range');
  if (!recipe?.technique || !Object.values(V60_TECHNIQUES).some((technique) => technique.id === recipe.technique) && recipe.technique !== 'direct-roaster-v60') errors.push('closed-technique-failure');
  return { valid: errors.length === 0, errors };
}

export function generateV60Recipe(intent = {}, configuration = {}, evidence = null) {
  const config = normalizeV60Configuration(configuration);
  const technique = selectV60Technique(intent, config, evidence);
  const recipe = buildRecipe(intent, config, technique);
  const validation = validateV60Candidate(recipe);
  if (!validation.valid) throw new Error(`V60 candidate contract failed: ${validation.errors.join(', ')}`);
  return recipe;
}

function explicitConfiguration(configuration = {}) {
  const brewer = configuration.brewer ?? configuration.device ?? configuration.method;
  const size = configuration.v60Size ?? configuration.size;
  if (brewer != null && !/v60/i.test(String(brewer))) {
    throw new Error('Explicit V60 technique requires a hot V60 brewer');
  }
  if (size != null && String(size) !== '02') {
    throw new Error('Explicit V60 technique requires V60 02');
  }
  if (configuration.configurationKey != null && configuration.configurationKey !== V60_CONFIGURATION_KEY) {
    throw new Error('Explicit V60 technique requires V60 02 standard paper configuration');
  }
  const normalized = normalizeV60Configuration(configuration);
  if (configuration.grindSize && typeof configuration.grindSize === 'object') normalized.grindSize = structuredClone(configuration.grindSize);
  return normalized;
}

function validateExplicitIntent(intent = {}) {
  const ratioValue = intentValue(intent, 'targetRatio', null);
  if (ratioValue != null) {
    const ratio = Number(ratioValue);
    const bounds = V60_REVIEWED_RATIO_BOUNDS;
    if (!Number.isFinite(ratio) || ratio < bounds[0] || ratio > bounds[1]) {
      throw Object.assign(new Error(`Explicit V60 reviewed ratio must be between ${bounds[0]} and ${bounds[1]}`), { code: 'invalid_ratio_preview', bounds: { ratio: [...bounds] } });
    }
  }
  const temperatureValue = intentValue(intent, 'targetTemperatureC', null);
  if (temperatureValue != null) {
    const temperature = Number(temperatureValue);
    if (!Number.isFinite(temperature) || temperature < V60_REVIEWED_TEMPERATURE_BOUNDS[0] || temperature > V60_REVIEWED_TEMPERATURE_BOUNDS[1]) {
      throw Object.assign(new Error(`Explicit V60 reviewed temperature must be between ${V60_REVIEWED_TEMPERATURE_BOUNDS[0]}C and ${V60_REVIEWED_TEMPERATURE_BOUNDS[1]}C`), { code: 'invalid_temperature_preview', bounds: { temperatureC: [...V60_REVIEWED_TEMPERATURE_BOUNDS] } });
    }
  }
}

function ratioNumber(value) {
  if (Number.isFinite(Number(value))) return Number(value);
  const match = String(value || '').match(/(?:1\s*[:/]\s*)?([0-9]+(?:\.[0-9]+)?)/);
  return match ? Number(match[1]) : null;
}

function scaleRatioSteps(steps, targetWater, sourceWater, shopSchedule) {
  if (!Array.isArray(steps) || !steps.length || !Number.isFinite(sourceWater) || sourceWater <= 0) return [];
  const factor = targetWater / sourceWater;
  let previous = 0;
  return steps.map((step, index) => {
    const originalWater = Number(step?.waterTotal);
    if (!Number.isFinite(originalWater)) return structuredClone(step);
    const scaledWater = index === steps.length - 1
      ? targetWater
      : Math.max(previous, Math.round(originalWater * factor));
    const originalPour = originalWater - (steps[index - 1]?.waterTotal ?? 0);
    const pour = scaledWater - previous;
    previous = scaledWater;
    const rate = shopSchedule && step.pourSeconds && pour > 0 ? round(10 * pour / step.pourSeconds) / 10 : null;
    const action = typeof step.action === 'string'
      ? step.action.replace(/(?<![\w.])(\d+(?:\.\d+)?)\s*(grams?|g)\b( per second)?/gi, (match, amount, unit, perSecond) => {
        if (perSecond) return rate ? `${rate}${unit}${perSecond}` : match;
        if (Number(amount) === originalWater) return `${scaledWater}${unit}`;
        return shopSchedule && Number(amount) === originalPour ? `${pour}${unit}` : match;
      })
      : step.action;
    return { ...structuredClone(step), waterTotal: scaledWater, ...(rate ? { gramsPerSecond: rate } : {}), ...(action !== undefined ? { action } : {}) };
  });
}

/**
 * Scale one verified executable V60 source to an explicitly requested ratio.
 * This is separate from normal technique generation: source ratio bounds stay
 * 15–18.5, while this app-authored preview experiment uses 10–25 and records
 * the changed cumulative water schedule.
 */
export function createV60RatioExperiment(recipe, requestedRatio) {
  const ratio = ratioNumber(requestedRatio);
  if (!Number.isFinite(ratio) || ratio < V60_EXPLICIT_RATIO_BOUNDS[0] || ratio > V60_EXPLICIT_RATIO_BOUNDS[1]) {
    throw Object.assign(new Error(`Explicit V60 ratio experiment must be between ${V60_EXPLICIT_RATIO_BOUNDS[0]} and ${V60_EXPLICIT_RATIO_BOUNDS[1]}`), { code: 'invalid_ratio_experiment', bounds: { ratio: [...V60_EXPLICIT_RATIO_BOUNDS] } });
  }
  const sourceId = recipe?.sourceLineage?.sourceIds?.[0];
  const source = sourceById(sourceId);
  const baseRatio = ratioNumber(recipe?.ratio);
  if (!source || recipe?.sourceLineage?.method !== 'v60' || recipe?.sourceLineage?.mode !== 'hot'
    || recipe?.configurationKey !== V60_CONFIGURATION_KEY || recipe?.v60Size !== '02'
    || !Number.isFinite(recipe?.coffeeGrams) || !Number.isFinite(recipe?.waterGrams)
    || !Array.isArray(recipe?.steps) || !recipe.steps.length
    || recipe.sourceLineage?.sourceRegistryVersion == null
    || (recipe.sourceLineage?.status === 'original'
      && (!Number.isFinite(baseRatio) || Math.abs(baseRatio - Number(source.ratio)) > 0.051
        || recipe.sourceLineage?.parameterSources?.ratio !== sourceId))) {
    throw Object.assign(new Error('The selected V60 source cannot safely support an explicit ratio experiment.'), { code: 'ratio_experiment_unsupported' });
  }
  const targetWater = Math.round(recipe.coffeeGrams * ratio);
  const steps = scaleRatioSteps(recipe.steps, targetWater, recipe.waterGrams, usesShopDoseSchedule(recipe));
  if (!steps.length || steps.at(-1).waterTotal !== targetWater
    || steps.some((step, index) => index > 0 && Number(step.waterTotal) < Number(steps[index - 1].waterTotal))) {
    throw Object.assign(new Error('The V60 source schedule could not be scaled monotonically.'), { code: 'ratio_experiment_invalid_schedule' });
  }
  const sourceLineage = structuredClone(recipe.sourceLineage);
  sourceLineage.status = 'adapted';
  sourceLineage.adaptationRuleId = V60_EXPLICIT_RATIO_RULE_ID;
  sourceLineage.adaptationRuleVersion = V60_EXPLICIT_RATIO_RULE_ID;
  sourceLineage.changedFields = [...new Set([...(sourceLineage.changedFields || []), 'ratio', 'water', 'bloom'])];
  sourceLineage.parameterSources = {
    ...(sourceLineage.parameterSources || {}),
    ratio: V60_EXPLICIT_RATIO_RULE_ID,
    water: V60_EXPLICIT_RATIO_RULE_ID,
    bloom: V60_EXPLICIT_RATIO_RULE_ID,
  };
  sourceLineage.adaptation = `${sourceLineage.adaptation || `Published method: ${source.author} — ${source.publication}.`} App-authored explicit ratio experiment at 1:${ratio}; cumulative source pours are scaled in place.`;
  return {
    ...structuredClone(recipe),
    waterGrams: targetWater,
    ratio: `1:${ratio}`,
    steps,
    sourceLineage,
  };
}

function explicitTechnique(techniqueId) {
  const technique = Object.values(V60_TECHNIQUES).find((candidate) => candidate.id === techniqueId
    || candidate.sourceIds.includes(techniqueId));
  if (!technique) throw new Error(`Unknown or unsupported V60 technique family: ${String(techniqueId)}`);
  const source = sourceById(technique.sourceIds[0]);
  if (!source || source.supportedV60_02 === false || source.status !== 'original' || source.executableCadence !== true
    || !Number.isFinite(source.ratio) || !Number.isFinite(source.temperatureC) || !Number.isFinite(source.guideSeconds)
    || !source.grind || !source.geometry || !source.agitation) {
    throw new Error(`V60 technique family ${techniqueId} is not an executable registry option`);
  }
  return {
    ...technique,
    sourceIds: [source.id],
    reasonCode: EXPLICIT_REASON_CODES[technique.id] || 'EXPLICIT_TECHNIQUE_SELECTION',
    explicitSelection: true,
  };
}

/**
 * Generate one registry-backed V60 family without consulting the automatic
 * intent selector. This is the authority boundary for technique experiments.
 */
export function generateV60RecipeForTechnique(techniqueId, intent = {}, configuration = {}, _evidence = null) {
  if (techniqueId && typeof techniqueId === 'object') {
    const request = techniqueId;
    techniqueId = request.familyId || request.techniqueId || request.sourceId || request.id;
    intent = request.intent || {};
    configuration = request.configuration || {};
  }
  validateExplicitIntent(intent);
  const config = explicitConfiguration(configuration);
  const technique = explicitTechnique(techniqueId);
  const recipe = buildRecipe(intent, config, technique, { preserveIntentOverrides: true });
  const validation = validateV60Candidate(recipe);
  if (!validation.valid) throw new Error(`Explicit V60 technique contract failed: ${validation.errors.join(', ')}`);
  if (!buildTimerSteps(recipe)) throw new Error('Explicit V60 technique contract failed: invalid timer schedule');
  return recipe;
}

export const generateV60TechniqueRecipe = generateV60RecipeForTechnique;

export function usesShopDoseSchedule(recipe) {
  return recipe?.device === 'v60' && recipe.mode === 'hot' && !recipe.isIced
    && (recipe.variant || 'classic') === 'classic' && !recipe.sourceProjection
    && isTunedV60Technique(recipe.technique) && recipe.sourceLineage?.technique === recipe.technique
    && !!recipe.sourceLineage.sourceIds?.[0];
}

// Keep the chosen method and grinder. A rounded display ratio must never
// become the input to the next resize.
export function resizeShopV60(recipe, dose, configuration = {}, intent = {}) {
  const lineage = recipe.sourceLineage;
  const explicitRatio = lineage.adaptationRuleId === V60_EXPLICIT_RATIO_RULE_ID;
  const nextIntent = { ...intent };
  delete nextIntent.targetRatio;
  if (!explicitRatio && lineage.parameterSources?.ratio !== lineage.sourceIds?.[0]) {
    nextIntent.targetRatio = ratioNumber(recipe.ratio);
  }
  const grinder = configuration.grinder || recipe.grinder;
  const grindSize = grinder && recipe.grinder && grinder !== recipe.grinder ? null : recipe.grindSize;
  const resized = generateV60RecipeForTechnique(recipe.technique, nextIntent, { ...configuration, grinder, dose, grindSize });
  return explicitRatio ? createV60RatioExperiment(resized, recipe.ratio) : resized;
}

// A V60 card a person chose, not one the app matched to the coffee.
export function isPickedV60Recipe(recipe) {
  return recipe?.device === 'v60' && recipe.mode === 'hot' && !recipe.isIced
    && (recipe.variant || 'classic') === 'classic' && !recipe.sourceProjection
    && recipe.reasonCodes?.includes('EXPLICIT_TECHNIQUE_SELECTION')
    && recipe.sourceLineage?.technique === recipe.technique && !!recipe.sourceLineage?.sourceIds?.[0];
}

const sameSchedule = (left, right) => left?.length === right?.length && left.every((step, index) => (
  step.timeSeconds === right[index].timeSeconds && step.name === right[index].name
  && Math.abs(step.waterTotal / left.at(-1).waterTotal - right[index].waterTotal / right.at(-1).waterTotal) <= 0.015));

// Shop cards that end on the clock and give times for one or two doses only.
// Tal chose on 2026-12-25: the grind stays, a bigger brew runs 2s per gram
// longer (shopLiftSeconds), and a dose shows one time everywhere.
const TIMED_SHOP_CARDS = new Set(['glitch-card', 'mameya-card-five', 'mameya-card-six']);
export function isTimedShopCard(recipe) {
  return recipe?.device === 'v60' && recipe.mode === 'hot' && !recipe.isIced
    && (recipe.variant || 'classic') === 'classic' && !recipe.sourceProjection
    && TIMED_SHOP_CARDS.has(recipe.technique)
    && recipe.sourceLineage?.technique === recipe.technique && !!recipe.sourceLineage?.sourceIds?.[0];
}

// The dose the card was written for, when no source times the dose on screen.
export function estimatedFinishFrom(recipe) {
  if (!isTimedShopCard(recipe) || endsOnBed(recipe.technique, recipe.coffeeGrams)) return null;
  const source = sourceById(recipe.sourceLineage.sourceIds[0]);
  return !source || recipe.coffeeGrams === source.doseGrams || source.finishAtDose?.[recipe.coffeeGrams] ? null : source.doseGrams;
}

// The card back at the dose its author wrote it for, with the saved
// ratio, grind and temperature. Every resize starts here, so a dose shows the
// same times whichever doses came before it. Null when someone changed the
// pours: those are theirs, not the card's.
export function cardAtSourceDose(recipe, configuration = {}) {
  if (!isPickedV60Recipe(recipe) && !isTimedShopCard(recipe)) return null;
  const source = sourceById(recipe.sourceLineage.sourceIds[0]);
  // A rounded display ratio (1:16.67) is still the card's own ratio.
  if (recipe.sourceLineage.adaptationRuleId !== V60_EXPLICIT_RATIO_RULE_ID && Math.abs(ratioNumber(recipe.ratio) - source?.ratio) <= 0.051) {
    recipe = { ...recipe, sourceLineage: { ...recipe.sourceLineage, parameterSources: { ...recipe.sourceLineage.parameterSources, ratio: source.id } } };
  }
  try {
    const card = resizeV60Card(recipe, source.doseGrams, configuration);
    return sameSchedule(recipe.steps, card.steps) || sameSchedule(recipe.steps, resizeV60Card(recipe, recipe.coffeeGrams, configuration).steps) ? card : null;
  } catch {
    return null;
  }
}

// resizeShopV60 for a card, keeping its temperature. Only a grind that
// differs from the card's own counts as a change to it.
export function resizeV60Card(recipe, dose, configuration = {}, intent = {}) {
  const kept = { ...(Number.isFinite(recipe.waterTemp?.celsius) ? { targetTemperatureC: recipe.waterTemp.celsius } : {}), ...intent };
  const own = resizeShopV60({ ...recipe, grindSize: null }, dose, configuration, kept);
  const tuned = recipe.grindSize && String(recipe.grindSize.setting) !== String(own.grindSize?.setting);
  return tuned ? resizeShopV60(recipe, dose, configuration, kept) : own;
}

export function generateV60Fallback(configuration = {}, reason = 'candidate-failed') {
  const config = normalizeV60Configuration(configuration);
  const recipe = buildRecipe({}, config, { ...V60_TECHNIQUES.smallPulse, reasonCode: 'V60_CONSERVATIVE_BASELINE' }, { fallback: true });
  recipe.fallbackReason = reason;
  const validation = validateV60Candidate(recipe);
  if (!validation.valid) throw new Error(`V60 fallback contract failed: ${validation.errors.join(', ')}`);
  return recipe;
}
