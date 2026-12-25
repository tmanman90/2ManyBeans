import assert from 'node:assert/strict';
import { currentPourOverTips } from '../src/lib/pourOverCoaching.js';
import { generateV60Recipe, generateV60RecipeForTechnique, roasterCardTechnique, validateV60Candidate } from '../src/lib/v60Adapter.js';
import { buildExtractionIntent } from '../src/lib/extractionIntent.js';
import { normalizeRecipeEvidence } from '../src/lib/recipeEvidence.js';
import { buildTimerSteps } from '../src/lib/brewTimerSteps.js';
import { getV60TechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';
import { SHOP_RECIPE_KNOWLEDGE } from '../src/lib/shopRecipeKnowledge.js';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

// Glitch's BREW GUIDE card (2026-12-09): 15g, 240g, 86-92C; 0:00-0:10 40g,
// 0:35-0:50 to 140g, 1:20-1:35 to 240g, 2:20-2:30 finish at 185-190g. Tal
// asked the chat for "a recipe close to Glitch's" on his V60 and got a
// made-up version with swirls, a 0:40 / 1:15 clock and a full drain.
const exact = generateV60RecipeForTechnique('glitch-card', {}, { dose: 15, grinder: 'fellow-ode-gen2' });
assert.equal(validateV60Candidate(exact).valid, true, validateV60Candidate(exact).errors.join(', '));
assert.deepEqual(exact.steps.map((step) => step.timeSeconds), [0, 35, 80, 140]);
assert.deepEqual(exact.steps.map((step) => step.waterTotal), [40, 140, 240, 240]);
assert.equal(exact.ratio, '1:16');
assert.equal(exact.waterTemp.celsius, 90, 'inside the card\'s 86-92C');
assert.equal(generateV60RecipeForTechnique('glitch-card', { targetTemperatureC: 96 }, { dose: 15 }).waterTemp.celsius, 90);
assert.match(exact.steps[0].action, /^Pour 40g by 0:10/);
assert.match(exact.steps[1].action, /^Pour 100g, to 140g total, by 0:50/);
assert.match(exact.steps[2].action, /^Pour the last 100g, to 240g total, by 1:35/);
// Pour path from a Glitch barista on video (the card gives none): low spout,
// pour 1 from the center drifting outward, pours 2 and 3 around the center.
assert.match(exact.steps[0].action, /spout low: start in the center and drift outward in small circles/);
assert.match(exact.steps[1].action, /small circles kept around the center/);
assert.match(exact.steps[2].action, /small circles kept around the center/);
assert.equal(exact.steps[3].action, 'Finish between 2:20 and 2:30: lift the dripper off the server, even if coffee is still on the bed. Glitch stops the brew before it drains, for a clean, sweet cup.');
// Tal's one scale sits under the server and dripper: no step asks him to read
// or weigh the coffee (2026-12-10). The yield is an optional tip only.
assert.ok(exact.steps.every((step) => !/weigh|server holds|on the scale/i.test(step.action)), 'no step needs a scale reading');
assert.match(exact.tips, /Optional: .*weigh the coffee in your cup once\. Glitch aims for about 185-190g/);
assert.equal(exact.guideTargetSeconds, 150);
assert.deepEqual(exact.guideRangeSeconds, [140, 150]);
assert.ok(exact.steps.every((step) => !/\b(?:swirl the|gentle swirl|give .* swirl|stir once|let it drain)\b/i.test(step.action)), 'no swirl, no stir, no full drain');
assert.doesNotMatch(exact.tips, /occasional drips/i);
assert.equal(exact.grindSize.microns, 806, 'Glitch: medium to medium-coarse, ~800 microns');
assert.equal(buildTimerSteps(exact).length, 4);
assert.deepEqual(exact.sourceLineage.changedFields, ['brewer']);
assert.match(exact.sourceLineage.adaptation, /Written for an Origami Dripper S with a Kalita Wave 155 filter; the app runs it on the V60 02\.$/);

// Bigger doses: grams and the server yield scale, each pour keeps the card's
// flow (so it runs longer), and the pull window moves 2 s per gram.
const twenty = generateV60RecipeForTechnique('glitch-card', {}, { dose: 20 });
assert.deepEqual(twenty.steps.map((step) => step.timeSeconds), [0, 35, 80, 150]);
assert.deepEqual(twenty.steps.map((step) => step.waterTotal), [53, 187, 320, 320]);
assert.match(twenty.steps[3].action, /^Finish between 2:30 and 2:40: lift the dripper off/);
assert.match(twenty.tips, /about 247-253g/);
assert.match(twenty.tips, /keep the recipe even outside that range/);
const oldYieldTip = twenty.tips.split('253g.')[0] + '253g; well under means grind a little coarser next time, more means a little finer.';
assert.equal(currentPourOverTips({ ...twenty, tips: oldYieldTip }), twenty.tips);
assert.match(generateV60RecipeForTechnique('glitch-card', {}, { dose: 13 }).steps[3].action, /^Finish between 2:15 and 2:25/);
// At 10-12g the bed decides, which the card does not say.
const twelve = generateV60RecipeForTechnique('glitch-card', {}, { dose: 12 });
assert.match(twelve.steps[3].action, /thin layer/);
assert.match(twelve.sourceLineage.adaptation, /the app’s inference/);
assert.doesNotMatch(exact.sourceLineage.adaptation, /inference/);
assert.equal(validateV60Candidate(twelve).valid, true);
for (const dose of [13, 15, 18, 20, 24, 30]) {
  const recipe = generateV60RecipeForTechnique('glitch-card', {}, { dose });
  assert.equal(validateV60Candidate(recipe).valid, true, `${dose}g`);
  const [, second, last, pull] = recipe.steps;
  const endOf = (step) => { const [m, s] = step.action.match(/by (\d+):(\d+)/).slice(1).map(Number); return m * 60 + s; };
  assert.ok(second.timeSeconds - endOf(recipe.steps[0]) >= 20, `${dose}g rests after the first pour`);
  assert.ok(last.timeSeconds - endOf(second) >= 10, `${dose}g rests after the second pour`);
  assert.ok(pull.timeSeconds - endOf(last) >= 40, `${dose}g drains before the pull`);
  assert.equal(recipe.guideTargetSeconds, pull.timeSeconds + 10);
}

// A roaster that packs one card with every coffee gets that card for its own
// beans; everyone else keeps their usual recipe.
const technique = (roaster) => {
  const bean = { name: 'La Loma', roaster, origin: 'Colombia', process: 'Natural', roastLevel: 'light' };
  return generateV60Recipe(buildExtractionIntent(bean, null), { dose: 15 }, normalizeRecipeEvidence(bean, null)).technique;
};
// Glitch's beans get Glitch's own V60 recipe (their web brew guide); the
// printed Origami card stays available on request.
assert.equal(technique('GLITCH COFFEE & ROASTERS'), 'glitch-v60-guide');
assert.equal(technique('Glitch Coffee'), 'glitch-v60-guide');
assert.equal(technique('Leaves Coffee Roasters'), 'leaves-v60-card');
assert.equal(technique('LEAVES COFFEE'), 'leaves-v60-card');
assert.ok(!['glitch-card', 'glitch-v60-guide'].includes(technique('Onyx Coffee Lab')));
assert.notEqual(technique('Green Leaves Tea Co'), 'leaves-v60-card');
assert.equal(roasterCardTechnique(''), null);
// A complete roaster V60 recipe scanned onto the bean still wins (the exact
// source), and a 90C card now runs as written instead of being refused.
const scanned = { name: 'La Loma', roaster: 'Glitch', sourceInsights: { brewRecipes: [{ id: 'bag-v60', mode: 'hot', device: 'v60', configuration: 'V60 02', status: 'original', author: 'Glitch', canonicalUrl: 'https://glitchcoffee.com/', doseGrams: 15, ratio: 16, temperatureC: 90, grind: 'medium', geometry: 'center', cadence: '35s', agitation: 'none', guideSeconds: 150, steps: [{ timeSeconds: 0, waterTotal: 40, action: 'Pour 40g.' }, { timeSeconds: 35, waterTotal: 240, action: 'Pour to 240g.' }] }] } };
const scannedRecipe = generateV60Recipe(buildExtractionIntent(scanned, null), { dose: 15 }, normalizeRecipeEvidence(scanned, null));
assert.equal(scannedRecipe.technique, 'direct-roaster-v60');
assert.equal(scannedRecipe.waterTemp.celsius, 90);

const option = getV60TechniqueOption('glitch-card');
assert.equal(option.name, 'Glitch Coffee Origami Card');
assert.ok(option.differences.some((line) => /2:20-2:30 on the clock, even with coffee still on the bed\. At 10-12g on a V60 the app lifts at a thin layer of water instead; that is the app's inference, not on the card\.$/.test(line)));

// Glitch's own V60 recipe, verbatim from its web brew guide (2026-12-10):
// Hario 01, 86-90C, 15.5g, 0:00-0:10 60g stir 5 times, 0:30-0:40 to 170g,
// 1:20-1:30 to 260g, yield 200-210g.
const guide = generateV60RecipeForTechnique('glitch-v60-guide', {}, { dose: 15.5, grinder: 'fellow-ode-gen2' });
assert.equal(validateV60Candidate(guide).valid, true);
assert.deepEqual(guide.steps.map((step) => [step.timeSeconds, step.waterTotal]), [[0, 60], [30, 170], [80, 260], [105, 260]]);
assert.equal(guide.waterGrams, 260);
assert.equal(guide.waterTemp.celsius, 90);
assert.equal(guide.steps[0].action, 'Pour 60g by 0:10 in small circles from the center to wet the whole bed. Then stir 5 times with a spoon.');
assert.match(guide.steps[1].action, /^Pour 110g, to 170g total, by 0:40 in stronger, steady circles .*No more stirring\.$/);
assert.match(guide.steps[2].action, /^Pour the last 90g, to 260g total, by 1:30.*slower, smaller circles/);
assert.match(guide.steps[3].action, /^Aim to finish at 1:45.*shallow pool/);
assert.ok(guide.steps.every((step) => !/swirl the|gentle swirl|weigh|server holds/i.test(step.action)));
assert.doesNotMatch(guide.tips, /weigh|yield/i);
assert.deepEqual(guide.sourceLineage.changedFields, ['geometry', 'guide', 'brewer']);
assert.match(guide.sourceLineage.adaptation, /pour paths and timed lift are home adjustments for the V60 02\.$/);
assert.equal(getV60TechniqueOption('glitch-v60-guide').name, 'Glitch Coffee V60 Guide');
// A smaller bed gets a shorter pause after pour two.
assert.deepEqual(generateV60RecipeForTechnique('glitch-v60-guide', {}, { dose: 15 }).steps.map((step) => [step.timeSeconds, step.waterTotal]), [[0, 58], [30, 165], [79, 252], [105, 252]]);

// The chat quotes the engine's own recipes, with the no-swirl rule, so its
// cards and the Brew button say the same thing.
const cardDoses = { 'mameya-three-pour': 12, 'mameya-card-five': 14, 'mameya-card-six': 14, 'leaves-v60-card': 13, 'glitch-v60-guide': 15.5, 'glitch-card': 15 };
for (const id of Object.keys(cardDoses)) {
  const card = generateV60RecipeForTechnique(id, {}, { dose: cardDoses[id] });
  for (const step of card.steps) assert.ok(SHOP_RECIPE_KNOWLEDGE.includes(`${step.time} ${step.action}`), `${id} ${step.time}`);
}
assert.match(SHOP_RECIPE_KNOWLEDGE, /0:00–0:10 first pour to 40g\. 0:35–0:50 second pour, 100g, to 140g\. 1:20–1:35 third pour, 100g, to 240g\. Finish at 2:20–2:30/);
assert.match(SHOP_RECIPE_KNOWLEDGE, /never add a swirl, a stir, a bloom rest or a "let it drain" step/);
assert.match(SHOP_RECIPE_KNOWLEDGE, /The only stir is the one in Glitch's V60 recipe/);
assert.match(SHOP_RECIPE_KNOWLEDGE, /Weighing the cup afterwards is only an optional tip, never a step/);
assert.match(SHOP_RECIPE_KNOWLEDGE, /Never write a "style" version/);
// claude.js uses Vite-style imports, so bundle it the way the app does.
const bundled = await build({ entryPoints: [fileURLToPath(new URL('../src/lib/claude.js', import.meta.url))], bundle: true, write: false, format: 'esm', platform: 'browser', define: { 'import.meta.env': '{}' }, logLevel: 'error' });
const { buildChatContext } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const [staticBlock] = buildChatContext([], [], { brewMethod: 'aiden' }, 'Tal');
assert.ok(JSON.stringify(staticBlock).includes(JSON.stringify(SHOP_RECIPE_KNOWLEDGE).slice(1, -1)), 'the chat prompt carries the complete shop recipes and adaptation notes');

console.log('v60 Glitch technique passed');
