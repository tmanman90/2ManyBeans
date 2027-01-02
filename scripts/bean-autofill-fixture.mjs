// Synthetic responses patterned on the AMO product listing. No user imagery.
export const label = {
  name: 'Fruit Cake', roaster: 'Dayglow', origin: 'Colombia',
  bagNotes: 'Dried Fruit / Candied Orange / Sweet Pastry',
  roastDateEvidence: { label: 'R/D', raw: '12.16', confidence: 'high', photoIndex: 0 },
  frontPhotoIndex: 1,
};
export const listing = {
  productUrl: 'https://enjoyamo.com/shop/fruit-cake',
  ...Object.fromEntries(['name', 'roaster', 'origin', 'bagNotes'].map(k => [k, label[k]])),
  brand: 'AMO', roastLevel: 'light', packSizesGrams: [250],
  components: [
    { farm: 'Finca La Sirena', producer: 'Juan Puerta', region: 'Quindío', variety: 'Castillo', process: 'Fermentation with osmotic dehydration' },
    { farm: 'Las Margaritas', producer: 'Rigoberto & Luis Eduardo Herrera', region: 'Cauca', variety: 'Red Bourbon', process: 'Honey' },
  ],
  guidanceUrl: 'https://enjoyamo.com/faq',
  drinkingWindow: 'weeks 3-6',
};

export function providerResponse(product = listing) {
  const { guidanceUrl, drinkingWindow, ...facts } = product;
  const text = JSON.stringify(product);
  const segment = JSON.stringify(facts).slice(1, -1);
  return {
    text,
    groundingMetadata: {
      groundingChunks: [
        { web: { uri: product.productUrl, title: 'Fruit Cake | AMO' } },
        { web: { uri: guidanceUrl, title: 'FAQ | AMO' } },
      ],
      groundingSupports: [
        { segment: { text: segment }, groundingChunkIndices: [0] },
        { segment: { text: drinkingWindow }, groundingChunkIndices: [1] },
      ],
    },
  };
}
