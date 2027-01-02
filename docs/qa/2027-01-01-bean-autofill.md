# Bean autofill verification, January 1, 2027

The [plan](../plans/2027-01-01-bean-autofill.md) covers one scan, optional product research, date review, manual corrections and photo approval.
This build is local to `codex/bean-autofill-evidence`, based on `d17dde05`.
No saved cards were changed. No user photographs are in the patch.

## Fruit Cake

The original card showed Fillmore artwork, Washed and 100 g.
The prior code could supply the last two values when evidence was missing.
The original service response is unavailable, so the exact failure during that scan remains unknown.

- The handwritten R/D appears to say 12.16. The stamp omits a year.
  With a local date of January 1, 2027, the app suggests December 16, 2026.
  The user can accept, enter another date or leave it blank.
- The [AMO listing](https://enjoyamo.com/shop/fruit-cake) gives a 250 g light Colombian blend roasted by Dayglow.
  It confirms dried fruit, candied orange and sweet pastry.
  Its first panel pairs Finca La Sirena, Castillo and fermentation with osmotic dehydration.
  Its second pairs Las Margaritas, Red Bourbon and honey processing.
- The [AMO FAQ](https://enjoyamo.com/faq) recommends weeks 3 through 6. That makes day 16 a resting day.
  Only use this range when the search supplies relevant evidence. Respect the user's shelf-life override.
- Packaging controls the user's weight. [Archers](https://archerscoffee.com/collections/pour-over-coffees/products/ethiopia-elora-station-natural-cold-ferment-archers-ep) lists 100 g, 200 g and 1 kg options.
  [Ditta Artigianale](https://dittaartigianale.com/products/guatemala-finca-catalan-de-las-mercedes-pacamara?variant=51838308352329) illustrates why a current 250 g listing cannot replace a recorded 100 g package.
  Five existing reference records retained their recorded values. This checks field handling after transcription.

## Review by Gemini 4 Neon High

Neon reviewed the evidence before planning. It then reviewed the plan, the first implementation and the fixes.
It flagged missing values affecting scores, image size and order, source redirects, mixed varieties, delayed edits, credits and photo replacement.
We added checks for those cases. A single shared cultivar cannot establish a blend match.
A partial variety match requires the same number of panels and two corroborated tasting notes.
A single legacy process can match a listed blend when two notes agree.
Unverifiable fields remain blank. Permitted matches keep the source and the fields added.

In a separate blind read of just the two contrast views, Neon reported 12.16 with medium uncertainty.
It identified Fruit Cake, the three notes, Castillo and Red Bourbon. It could not verify weight, year or roaster.
That comparison tested legibility. The app uses a different scan model.

## Local results

| Check | Result |
| --- | --- |
| `npm test` | 1,259 reported tests passed, zero failed or skipped. All chained checks exited successfully. |
| `npm run test:bean-autofill` | 41 included above. Covers date parsing, evidence, edits, credits, generated images and browser flows. |
| Actual two package files | All 14 browser cases passed in a separate run with controlled service responses. |
| `node scripts/verify-onboarding.mjs` | 14 of 14 passed with local test settings. |
| `npm run build` and `npm run build:ios` | Passed. The existing large bundle warning remains. |
| Native development launch | Stable Xcode 26.4.1 built and launched an isolated dev app on an iPhone 17 Pro simulator running iOS 26.4. It reached sign-in. |
| Two Firestore emulator clients | Passed a separate test of the app’s save and update code against the repository rules. |
| Simulator component checks | Passed date review, front photo and card, and two-lot stat sheet in an offline Capacitor build. |
| ESLint on changed app and API code | Passed. |
| `npm run lint` | Four errors and two warnings in unchanged files. |
| `git diff --check` | Passed. |

The first complete run timed out on celebration sheets. That check passed on its own and in two later full runs.
The final run verified the same 36 implementation and test files before and after execution.
The default beta toolchain failed on the existing RevenueCat dependency. The stable toolchain ran separately without changing the system selection.

The remaining lint errors are in `src/components/paywall/usePaywallOfferings.js` at lines 71, 87 and 103 and `src/lib/paywallFlag.js` at line 14.
Warnings remain in `src/components/paywall/usePaywallPurchase.js` at line 98 and `src/hooks/useBrewTimerAlerts.js` at line 7.
All four files match the base commit.

## What the photo runs prove

The browser read both full source files through the picker and real compression code. Each scan prepared both originals and two contrast views.
Chromium at 390 pixels used the back first and prepared 546,425 bytes.
WebKit at 320 pixels used the front first and prepared 1,029,709 bytes.
Both stayed within the encoded request limit. Both displayed the correct photo number and saved the front.
The 1280-pixel editor retained manual edits and explicit clears.
The browser intercepted service calls before any scan, search, photo upload, account write or charge.
Free scans stopped at the package. Explicit AI Fill used a separate metered request. Pro scans could look up the product automatically.

The simulator loaded compressed copies of those photos through the real components with controlled data and programmatic input.
The full dev app used test settings and stopped at sign-in.
Neither test measures live provider accuracy, a physical camera, authenticated storage or actual credit balances.

## Reproduce the browser checks

Run `npm run test:bean-autofill` with dependencies and Playwright Chromium installed. The standard run uses repository assets.
For private photos, put `2-Photo-2.jpg` and `3-Photo-3.jpg` in a local folder outside Git.
Create a separate private folder for screenshots, then run the following from the project root.

```sh
BEAN_QA_PHOTOS=/path/to/photos \
BEAN_QA_OUTPUT=/path/to/screenshots \
BEAN_QA_WEBKIT=/path/to/pw_run.sh \
node --test scripts/bean-autofill-flow.test.mjs
```

Omit `BEAN_QA_WEBKIT` to use Chromium at both widths.
Only set `BEAN_QA_VIEWS` to an existing private folder when the four JPEG views are needed.
The scan and search replies are synthetic. Changing the photos alone does not change those replies.

## Reproduce the two-client check

Start a dedicated local Firestore emulator for `demo-autofill-qa` using `firestore.rules` from the repository.
The run used emulator 1.23.0 and a temporary Java 25 runtime. Set the port to the one printed by the emulator.

```sh
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node --test scripts/bean-autofill.emulator.mjs
```

Two independent Chromium sessions used the Firestore SDK and `useAppData` with a simulated identity.
The second session changed a weight and explicitly cleared it in separate trials. Both actions blocked stale writes.
A corrected roast date survived a successful transaction that added weight, both varieties, sources and days 21 to 42.
Renaming and deleting the coffee each blocked a late result.
The check used synthetic package and listing data. It did not connect to a real account.

## Before release

Make the preview API available before clients that request it. Retain support for previous clients.
Run a signed-in staging scan with a test account and compare the raw stamp, photo number, product citation and both lots.
Check stored values after reopening on another device. Confirm that a late search preserves a manual date and an explicit clear.
Check free and Pro balances before and after scanning, manual AI Fill and preview cancellation.
Confirm the real photo survives a rejected preview. Test a missing date, multiple package sizes and a different holiday edition.
Use a physical iPhone for the camera and photo picker. No remote services or releases were changed here.
