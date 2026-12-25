import { createRecipePreview } from './ruphus/recipePreview.js';
import { cardAtSourceDose } from './v60Adapter.js';

// The brew sheet's dose stepper for a V60 card someone picked, or a shop
// card the app chose. It gives the same recipe as the Ruphus preview, so the
// card reads the same in both. Null when the recipe is neither, or someone changed its pours.
export function resizePickedCard(recipe, dose, { grinder = recipe?.grinder } = {}) {
  const configuration = grinder ? { grinder } : {};
  const card = cardAtSourceDose(recipe, configuration);
  if (!card) return null;
  const resized = createRecipePreview({ recipe: card, dose, configuration });
  // Preview bookkeeping describes one Ruphus proposal, not a saved recipe.
  delete resized.recipePreview;
  delete resized.ratioIntent;
  return {
    ...resized,
    techniqueLabel: recipe.techniqueLabel || resized.techniqueLabel,
    ...(recipe.waterTemp ? { waterTemp: structuredClone(recipe.waterTemp) } : {}),
  };
}
