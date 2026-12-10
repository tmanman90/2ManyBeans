// The shop recipes the chat may quote, rendered from the recipe engine so the
// chat and the Brew button always say the same thing. Before this the chat
// wrote "Glitch-style" recipes from general knowledge, with swirls and
// timings that were on no card (2026-12-09).
import { generateV60RecipeForTechnique } from './v60Adapter.js';
import { KALITA_SOURCES } from '../data/manualSources/kalita.js';
import { SD1_SOURCES } from '../data/manualSources/sd1.js';
import { V60_TECHNIQUES, sourceById } from '../data/v60SourceRegistry.js';

const V60_SHOP_RECIPES = [
  ['Koffee Mameya (Tokyo), three-pour V60, from the cards the staff wrote for Tal and his counter videos; Mameya brews delicate light washed coffees this way', 'mameya-three-pour'],
  ['Koffee Mameya, five-pour bean-card method for light roasts (their per-bean cards, 2020-2024)', 'mameya-card-five'],
  ['Koffee Mameya, six-pour bean-card method for medium and dark roasts (their per-bean cards)', 'mameya-card-six'],
  ['Leaves Coffee (Tokyo), their V60 card, packed with every bag', 'leaves-v60-card'],
  ['Glitch Coffee (Tokyo), their own HARIO V60 recipe from their web brew guide', 'glitch-v60-guide'],
  ['Glitch Coffee, their printed Origami card run on a V60 02 (the card is written for an Origami Dripper S with a Kalita Wave 155 filter)', 'glitch-card'],
];

// Each recipe at its card's own dose.
function v60Recipe([label, techniqueId]) {
  const technique = Object.values(V60_TECHNIQUES).find((candidate) => candidate.id === techniqueId);
  const recipe = generateV60RecipeForTechnique(techniqueId, {}, { dose: sourceById(technique.sourceIds[0]).doseGrams });
  const steps = recipe.steps.map((step) => `${step.time} ${step.action}`).join(' ');
  // The shop's own grind words (shops call ~800 microns "medium"), then the
  // app's starting point.
  return `- ${label}: ${recipe.coffeeGrams}g coffee to ${recipe.waterGrams}g water (${recipe.ratio}), ${recipe.waterTemp.celsius}C; grind: ${sourceById(technique.sourceIds[0]).grind}. ${steps}`;
}

function kalitaRecipe(id, label) {
  const record = KALITA_SOURCES.find((source) => source.id === id);
  const value = record.temperature.value;
  const temperature = typeof value === 'object' ? `${value.min}-${value.max}C` : `${value}C`;
  return `- ${label}: ${record.coffeeGrams}g coffee to ${record.water.brewGrams}g water, ${temperature}. ${record.stages.map((stage) => stage.label).join('. ')}.`;
}

const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

// The SD1 records as written: pours on the clock, then the finish.
function sd1Recipe(id, label) {
  const record = SD1_SOURCES.find((source) => source.id === id);
  const pours = record.stages.filter((stage) => stage.kind === 'pour')
    .map((stage) => `${clock(stage.trigger.seconds)} pour to ${stage.waterToGrams}g`).join(', ');
  const finish = record.stages.find((stage) => stage.kind === 'finish');
  const grind = record.grind.description
    ? `${record.grind.description}${record.grind.native ? ` (${record.grind.native.grinder} ${record.grind.native.setting})` : ''}`
    : 'not published (the app starts at about 750 microns)';
  return `- ${label}: ${record.coffeeGrams}g coffee to ${record.water.brewGrams}g water, ${record.temperature.value}C; grind: ${grind}. ${pours}. ${finish.label}.`;
}

export const SHOP_RECIPE_KNOWLEDGE = `SHOP RECIPES (exact, from each shop's own card; the Brew button runs these same recipes):
${V60_SHOP_RECIPES.map(v60Recipe).join('\n')}
${kalitaRecipe('glitch-origami-wave-155-2026', 'Glitch Coffee on a Kalita Wave 155, their card as printed (it takes the card\'s Kalita Wave 155 filter)')}
${sd1Recipe('mameya-sd1-kakeru-10', 'Koffee Mameya (Tokyo) on the Suprima SD1, as brewed at their Kakeru counter (Mameya does not publish pour times; these are THE COFFEESHOP\'s for the same recipe)')}
${sd1Recipe('thecoffeeshop-sd1-10', 'THE COFFEESHOP (Tokyo) on the Suprima SD1, from their 2026-01-20 article')}
Rules for these recipes:
- When the user asks for one of these shops' recipes, or a recipe like or close to theirs, give that recipe with these exact numbers and steps for the brewer they use. Never write a "style" version of your own.
- Add nothing to them. The only stir is the one in Glitch's V60 recipe (stir 5 times after the first pour, as their guide says). No shop swirls, and none lets the dripper drain dry: never add a swirl, a stir, a bloom rest or a "let it drain" step. They lift the dripper at the time shown, even with coffee still on the bed.
- Every step runs on the clock: the user has one scale under the server and dripper, so never ask them to read the coffee in the server during the brew. Weighing the cup afterwards is only an optional tip, never a step.
- Another dose: scale every gram with the dose and keep the pour clock; the recipe ends a few seconds later for a bigger dose (about 2 seconds per extra gram for Glitch and Leaves).
- Which one the app picks: a coffee roasted by Glitch gets Glitch's V60 recipe and one roasted by Leaves gets the Leaves card. A coffee from Koffee Mameya (roaster or "sourced by") gets the three-pour if it is a delicate light washed coffee, the five-pour if it is another light roast, and the six-pour if it is medium or darker. Offer the others as alternatives when the user wants a change.
- Koffee Mameya also brews some coffees, for more body, on a different dripper: the Suprima SD1, a slow, semi-immersion cone (four 40g pours over about 4 minutes, above). The SD1 recipes only work in an SD1: never run them on a V60 or a Kalita, and never run a V60 or Kalita recipe on an SD1. On the SD1 the app picks Koffee Mameya's recipe; THE COFFEESHOP's is the alternative.
- For any other shop, say these are the only shop cards you have; do not invent one.`;
