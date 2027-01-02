# Make bean autofill traceable and safe to correct

## Findings before the build

The attached card gets Fruit Cake, Colombia and all three tasting notes right. Its artwork says Fillmore. The handwritten R/D looks like 12.16. The year needs confirmation. There is no original model response, so we cannot localize that missed reading to a single step.

[AMO's product page](https://enjoyamo.com/shop/fruit-cake) identifies a 250 g Colombian light blend roasted by Dayglow. Finca La Sirena pairs Castillo with fermentation and osmotic dehydration. Las Margaritas pairs Red Bourbon with honey processing. The [brand FAQ](https://enjoyamo.com/faq) recommends weeks 3 to 6. These facts are test expectations for this edition. Other products and editions must stand on their own evidence.

The previous code supplied Washed and 100 g when information was missing. That could add 15 points to a recommendation. Search omitted tasting notes, lost citations and ignored weight. A late response could replace user edits. The generated image was promoted without review.

Gemini 4 Neon High reviewed the initial research and code excerpts before planning. It rejected automatic approval. Its priorities were removing invented defaults, verifying the product, protecting edits and keeping the extra date view within one scan. It also recommended a small paired-lot summary, separate brand and roaster fields, and an original photo fallback. Adopt these changes. Defer full component editing, additional model calls, rescan credits and automatic background rewrites of old records.

## Implementation order

1. Centralize normalization and merge rules across Scan, Quick Recipe, AI Fill and Learn. Preserve existing values, explicit clears and intervening edits. Reject an outdated product response. Keep community reviews outside bag facts. Unknown grams remain null. Unknown process and roast level stay blank. Audit scoring, display, chat and recipe consumers. Preserve real 100 g and Washed values.
2. Ask for exact date text, label, original photo number and front photo index in one metered scan. Use the device's local calendar. Validate dates independently. Offer yearless or ambiguous dates for confirmation. Reject future, invalid and unrelated dates. Keep missing dates easy to enter. Include a bounded contrast view for small labels. Preserve all original views and keep payloads within the [request limit](https://vercel.com/docs/functions/limitations). [Vision guidance](https://developers.openai.com/api/docs/guides/images-vision) recommends enlarging small text and keeping context.
3. Use distinctive notes in product search. Require [provider grounding](https://ai.google.dev/api/generate-content), matching product identity, and corroboration. Reject conflicting editions, unrelated listings, unsupported fields, multiple pack sizes and all web roast dates. Keep the evidence link and applied fields for review. Never fetch arbitrary model URLs. Show paired components and derive compact summaries. Use explicit drinking windows before profile estimates while honoring user overrides.
4. Keep the real front as the default, even when the back was first. Let users check generated lettering before replacement. [Image generation can distort text](https://developers.openai.com/api/docs/guides/image-generation). Keep the existing model choices, entitlements and charging boundaries. Improve the two incorrect tasting-note icons.
5. Test the actual two files locally with controlled provider responses and verify both photo orders. Include missing evidence, bad metadata, another coffee, conflicting weights, explicit clears, stale answers, month and year rollover, expiration dates, legacy values and interrupted artwork. Run existing suites and production builds. Check the UI at compact and desktop widths. Review the resulting code with Neon.

## Boundaries

No new analytics collection. Keep compact evidence on the bean. Do not log raw photographs, model responses or credentials. Use synthetic fixtures in committed tests. Report simulated responses separately from provider accuracy, simulator behavior and physical-device results. No migration, deployment or changes to the saved Fruit Cake card.

## Resolutions from Neon's second review

Neon conditionally approved the revised plan. Resolve its five conditions as follows.

- Use finite positive gram values for scoring. Keep roaster as the actual roaster and brand as the label. Continue reading legacy roaster strings. Store a validated drinkingWindow in days, distinct from shelfLifeOverride.
- Keep original indices zero based. The low setting controls reasoning effort. Keep original visual detail and label all extra views. Cap encoded requests below 4.5 MB. Inspect contrast output on the real labels.
- Accept provider redirect links with matching source metadata. Require a corroborating note, origin, farm, cultivar or process when the bag provides one. For manual name and roaster only, require direct official product evidence. Keep reviews separate.
- Keep generation opt-in and metered. Hold previews in memory. Persist only on approval. Preserve the original during review.
- Bound scan evidence to the original index, short raw date, label and suggested dates. Limit web evidence to grounded links and applied fields. Reject any date later than local today. Use per-session guards and merge against current state.
