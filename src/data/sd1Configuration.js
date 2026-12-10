// Suprima Instruments "Suprima Dripper One" (SD1), designed by Hiro Lesmana,
// made by Suji (Indonesia): a polycarbonate cone for standard conical 02 paper
// filters, one central outlet, a nearly flat interior with three narrow
// channels (slow, semi-immersion). Maker spec (suji.co.id):
// "Brew capacity : 1-4 cups / 12-22 grams". Hot only.
export const SD1_CONFIGURATION = Object.freeze({
  key: 'sd1',
  model: 'Suprima Dripper One',
  filter: 'conical-02-paper',
  material: 'polycarbonate',
  // Koffee Mameya's 10g recipe up to the maker's 22g capacity.
  minDose: 10,
  maxDose: 22,
  defaultDose: 10,
  defaultSourceId: 'mameya-sd1-kakeru-10',
  // App estimate, not a source value: shops call ~800 microns "medium";
  // medium-fine is one notch finer.
  grindBaselineMicrons: 750,
  grindBaselineLabel: 'SD1 medium-fine app estimate',
  // Both sources' words for the grind; shown instead of the app's micron band.
  grindDescription: 'Medium-fine',
});
