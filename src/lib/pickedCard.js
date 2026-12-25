import { createRecipePreview } from './ruphus/recipePreview.js';
import { pickedCardAtSourceDose } from './v60Adapter.js';

// The brew sheet's dose stepper for a V60 card someone picked. It gives the
// same recipe as the Ruphus preview, so the card reads the same in both. Null
// when the recipe is not a picked card, or someone changed its pours.
export function resizePickedCard(recipe, dose, { grinder = recipe?.grinder } = {}) {
  const configuration = grinder ? { grinder } : {};
  const card = pickedCardAtSourceDose(recipe, configuration);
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
