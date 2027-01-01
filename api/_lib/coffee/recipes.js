import { waveSourceForShop } from '../../../src/data/waveSchedules.js';
import { generateV60Recipe, generateV60RecipeForTechnique } from '../../../src/lib/v60Adapter.js';
import { generateKasuyaSwitch, switchBeanConfiguration } from '../../../src/lib/v60SwitchAdapter.js';
import { generateKalitaHotForBean } from '../../../src/lib/kalitaGeneration.js';
import { generateSd1Recipe } from '../../../src/lib/sd1Generation.js';
import { normalizeRecipeEvidence } from '../../../src/lib/recipeEvidence.js';
import { buildExtractionIntent } from '../../../src/lib/extractionIntent.js';
import { buildTimerSteps, liftsOnBed, pullWindowSeconds } from '../../../src/lib/brewTimerSteps.js';
import { plannedPourSeconds, recipePlan, recipeWithGrind } from '../../../src/lib/brewJournal.js';
import { manualSourceRecipeView } from '../../../src/lib/manualSourceRecipeView.js';
import { clockLabel, generateManualSourceTechniqueOption } from '../../../src/lib/ruphus/techniqueOptions.js';
import { createRecipePreview } from '../../../src/lib/ruphus/recipePreview.js';
import { resolveRecipeSource } from '../../../src/lib/ruphus/recipeSourceState.js';
import { validateExecutableRecipe } from '../../../src/lib/ruphus/legacyRecipeResolver.js';
import { MAMEYA_FEEDBACK, POUR_OVER_FEEDBACK, SHOP_COACHING, SWITCH_FEEDBACK, WAVE_FEEDBACK } from '../../../src/lib/ruphus/shopCoaching.js';
import { canonicalHash } from '../../../src/lib/ruphus/contracts.js';
import { fail, toData } from './access.js';
import { readCoffee } from './journal.js';

const classic = { mameya: 'mameya-three-pour', glitch: 'glitch-v60-guide', leaves: 'leaves-v60-card' };
export const hotBrewers = ['v60', 'switch', 'kalita-155', 'kalita-185', 'sd1'];
export const methods = ['default', 'saved', 'mameya', 'glitch', 'leaves', 'kasuya'];
export const guideTopics = ['pouring', 'mameya', 'glitch', 'leaves', 'switch', 'wave', 'sd1'];
const slots = { 'kalita-155': 'kalita_hot', 'kalita-185': 'kalita_hot', v60: 'v60_hot', switch: 'v60_hot', sd1: 'sd1_hot' };

export function guidance(topic) {
  const notes = { pouring: POUR_OVER_FEEDBACK, switch: SWITCH_FEEDBACK, wave: WAVE_FEEDBACK };
  const related = SHOP_COACHING.split('\n').filter(x => new RegExp('\\b' + topic + '\\b', 'i').test(x));
  return { topic, basis: '2manybeans shop notes. Use preview_recipe for the exact dose and clock.',
    notes: notes[topic] || [...new Set(topic === 'mameya' ? [MAMEYA_FEEDBACK, ...related] : related)].join('\n') };
}

const waveSize = r => r.kalitaSize || r.sourceProjection?.sourceConfiguration?.size;
function model(r) {
  if (r.device === 'kalita') return 'kalita-' + waveSize(r);
  if (r.device === 'v60' && (r.variant || r.v60Variant) === 'switch') return 'switch';
  return r.device;
}

export function card(recipe, bean, basis) {
  const brewer = model(recipe);
  if (!hotBrewers.includes(brewer) || recipe.isIced || recipe.mode === 'iced' ||
      !validateExecutableRecipe(recipe, slots[brewer]).valid) fail('unsupported_recipe');
  const dose = recipe.coffeeGrams;
  const shown = recipe.sourceProjection ? manualSourceRecipeView(recipe, { dose, roastLevel: bean.roastLevel }) : recipe;
  const steps = buildTimerSteps(recipe);
  if (!steps?.length) fail('no_verified_schedule');
  const liftGuideSec = liftsOnBed(steps) ? null : pullWindowSeconds(recipe);
  return toData({ basis, name: String(bean.name || '').slice(0, 100), brewer, dose,
    technique: recipe.technique || recipe.sourceProjection?.sourceId,
    plan: recipePlan(shown), temperatureRange: shown.sourceTemperatureRange,
    origin: shown.sourceLineage?.adaptation || shown.sourceAttribution || shown.whyThisTechnique,
    liftGuideSec,
    liftClock: liftGuideSec ? [...new Set(liftGuideSec.map(clockLabel))].join(' to ') : null,
    finish: shown.sourceFinishLabel || steps.at(-1).step.action,
    stages: steps.map(entry => ({ startClock: clockLabel(entry.startSeconds), startSec: entry.startSeconds, targetG: entry.step.waterTotal,
      pourSec: plannedPourSeconds(recipe, entry), afterPourSec: entry.step.liftAfterPourSeconds, instruction: entry.step.action })),
    ...(brewer === 'switch' ? { clock: 'Planned times. Follow the saved valve and steep instructions after the last pour.' } : {}),
  });
}

// Switch and classic share a slot. The two Wave sizes also share a slot.
// Never return the other device as though it matched the one requested.
export function currentSlot(bean, brewer) {
  const slotKey = slots[brewer];
  const source = resolveRecipeSource(bean, slotKey);
  if (!source.ok) fail('saved_recipe_invalid');
  const recipe = source.recipe;
  const revision = bean.activeRevisionIds?.[slotKey] || null;
  return { slotKey, recipe, revision, fingerprint: canonicalHash([slotKey, revision, recipe]) };
}

function savedRecipe(bean, brewer) {
  const { recipe } = currentSlot(bean, brewer);
  if (!recipe) fail('no_saved_recipe', 404);
  const actual = model(recipe);
  if (!hotBrewers.includes(actual)) fail('saved_brewer_unknown');
  if (actual !== brewer) fail('different_saved_brewer', 409, { savedBrewer: actual });
  // Older projections can carry the size only in their source. Promote
  // that exact value before invoking the app's strict resize validator.
  return recipe.device === 'kalita' && !recipe.kalitaSize ? { ...recipe, kalitaSize: waveSize(recipe) } : recipe;
}

function resize(r, dose, grinder) {
  if (dose === r.coffeeGrams) return r;
  const result = createRecipePreview({ recipe: r, dose, configuration: { grinder, size: waveSize(r) }, allowIced: false });
  if (result.coffeeGrams !== dose || model(result) !== model(r)) fail('incompatible_dose_or_brewer');
  if (r.technique && r.technique !== result.technique) fail('method_changed');
  return result;
}

export async function saved(ctx, { coffee, brewer }) {
  const bean = await readCoffee(ctx, coffee);
  const r = savedRecipe(bean, brewer);
  try {
    const current = resize(r, r.userCoffeeGrams ?? r.coffeeGrams, r.grinder || ctx.grinder);
    if (model(current) !== brewer) fail('different_saved_brewer');
    return card(current, bean, 'Saved now. Past cups have their own plans.');
  } catch { fail('cannot_replay_saved_recipe'); }
}

function generate(bean, { brewer, method, dose }, grinder) {
  const evidence = normalizeRecipeEvidence(bean, bean.beanResearch || null);
  const intent = buildExtractionIntent(evidence);
  const configuration = { dose, grinder };
  if (method === 'saved') return resize(savedRecipe(bean, brewer), dose, grinder);
  if (brewer === 'v60') {
    if (method === 'default') return generateV60Recipe(intent, configuration, evidence);
    if (classic[method]) return generateV60RecipeForTechnique(classic[method], {}, configuration);
  }
  if (brewer === 'switch' && ['default', 'kasuya'].includes(method)) {
    return generateKasuyaSwitch(intent, switchBeanConfiguration(configuration, evidence));
  }
  if (brewer === 'sd1' && ['default', 'mameya'].includes(method)) return generateSd1Recipe({ intent, ...configuration });
  if (brewer.startsWith('kalita-')) {
    const size = brewer.slice(-3);
    if (method === 'leaves') return generateManualSourceTechniqueOption('leaves-pinn-wave-' + size + '-guide', intent,
      { ...configuration, device: 'kalita', size, mode: 'hot' }).recipe;
    const selectedSourceId = waveSourceForShop(method, size);
    if (method === 'default' || selectedSourceId) return generateKalitaHotForBean({
      intent, evidence, selectedSourceId, configuration: { ...configuration, size },
    });
  }
  fail('unsupported_method_for_brewer');
}

export async function preview(ctx, input) {
  const bean = await readCoffee(ctx, input.coffee);
  const { brewer, dose, grind } = input;
  try {
    const base = generate(bean, input, ctx.grinder);
    const recipe = toData({ ...base, grinder: base.grinder || ctx.grinder });
    if (recipe.coffeeGrams !== dose || model(recipe) !== brewer) fail('incompatible_dose_or_brewer');
    if (recipe.userCoffeeGrams != null) recipe.userCoffeeGrams = dose;
    const after = grind ? recipeWithGrind(recipe, grind, recipe.grinder) : recipe;
    const summary = card(after, bean, 'Preview only');
    return { bean, after, summary, previewId: canonicalHash(summary) };
  } catch (e) {
    if (e.coffeeError) throw e;
    fail('cannot_build_exact_recipe', 400, { check: 'Check size, dose and grinder. A customized schedule may not support a resize.' });
  }
}
