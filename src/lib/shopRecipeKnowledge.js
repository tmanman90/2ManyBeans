// The shop recipes the chat may quote, rendered from the recipe engine so the
// chat and the Brew button always say the same thing. Before this the chat
// wrote "Glitch-style" recipes from general knowledge, with swirls and
// timings that were on no card (2026-12-09).
import { generateV60RecipeForTechnique } from './v60Adapter.js';
import { KALITA_SOURCES } from '../data/manualSources/kalita.js';
import { V60_TECHNIQUES, sourceById } from '../data/v60SourceRegistry.js';

const V60_SHOP_RECIPES = [
  ['Koffee Mameya (Tokyo), V60 02, from the staff\'s handwritten cards; the app picks it for light, washed, delicate coffees', 'mameya-three-pour'],
  ['Leaves Coffee (Tokyo), their V60 card, packed with every bag', 'leaves-v60-card'],
  ['Glitch Coffee (Tokyo), their brew card run on a V60 02 (the card is written for an Origami Dripper S with a Kalita Wave 155 filter)', 'glitch-card'],
];

// Each recipe at its card's own dose.
function v60Recipe([label, techniqueId]) {
  const technique = Object.values(V60_TECHNIQUES).find((candidate) => candidate.id === techniqueId);
  const recipe = generateV60RecipeForTechnique(techniqueId, {}, { dose: sourceById(technique.sourceIds[0]).doseGrams });
  const steps = recipe.steps.map((step) => `${step.time} ${step.action}`).join(' ');
  return `- ${label}: ${recipe.coffeeGrams}g coffee to ${recipe.waterGrams}g water (${recipe.ratio}), ${recipe.waterTemp.celsius}C, grind about ${recipe.grindSize.microns} microns (${recipe.grindSize.description}). ${steps}`;
}

function kalitaRecipe(id, label) {
  const record = KALITA_SOURCES.find((source) => source.id === id);
  const [low, high] = [record.temperature.value.min, record.temperature.value.max];
  return `- ${label}: ${record.coffeeGrams}g coffee to ${record.water.brewGrams}g water, ${low}-${high}C. ${record.stages.map((stage) => stage.label).join('. ')}.`;
}

export const SHOP_RECIPE_KNOWLEDGE = `SHOP RECIPES (exact, from each shop's own card; the Brew button runs these same recipes):
${V60_SHOP_RECIPES.map(v60Recipe).join('\n')}
${kalitaRecipe('glitch-origami-wave-155-2026', 'Glitch Coffee on a Kalita Wave 155, their card as printed (it takes the card\'s Kalita Wave 155 filter)')}
Rules for these recipes:
- When the user asks for one of these shops' recipes, or a recipe like or close to theirs, give that recipe with these exact numbers and steps for the brewer they use. Never write a "style" version of your own.
- None of these shops stirs or swirls, and none lets the dripper drain dry. Never add a swirl, a stir, a bloom rest or a "let it drain" step to them. They lift the dripper at the time shown, even with coffee still on the bed.
- Another dose: scale every gram (and Glitch's server yield) with the dose, keep the pour clock, and lift the dripper about 2 seconds later per extra gram.
- A coffee roasted by Leaves or Glitch gets its roaster's own card on the V60 automatically.
- For any other shop, say these are the only shop cards you have; do not invent one.`;
