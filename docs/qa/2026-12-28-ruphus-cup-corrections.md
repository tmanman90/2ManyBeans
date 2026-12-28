# Ruphus cup corrections and app controls

## The failure to replay

1. Record two Wave 155 brews of the same coffee. Plan Ode 8 for the older cup. Leave the actual grind empty.
2. Open Tasting, then Brews. Select the older cup and tap Chat with Ruphus.
3. Send “I ended up brewwing that one with a 7.2 grind size can u update in the log”.
4. Reopen the receipt. Expect Used 7.2 and Planned 8, the original pour chart and the original finish time. The other cup and saved recipe stay unchanged.
5. Tap Undo grind change and reopen the cup. The empty field returns. Repeat the correction.
6. Send “Update the recipe too.” Review the change from 8 to 7.2. Only Save recipe should apply it. Undo the recipe change and check that history still says 7.2.
7. From a new chat, look up yesterday’s brew. Ask to log a review for that one. Check the cup ID and original brew date.

## What chat can do

A direct correction needs a verifiable target, an explicit instruction and write access. A button only offers the next action.

| Request | Result |
| --- | --- |
| Record the grind actually used | Apply the correction to the specific cup. Show the receipt and a short-lived Undo action. |
| Several cups match | Choose a result or open the exact brew. No automatic write to the most recent one. |
| Update a log and its recipe together | Show the planned, logged and saved values for confirmation. Keep the option to change only the log. |
| Copy a logged grind into the saved recipe | Check the actual setting again. Use the saved recipe as the starting point. Ask for confirmation. |
| Log a quick or full review | Keep the original session and local brew date. Preserve a newer grind correction while a review is in progress. |
| Correct a review | Update a rating or note on the linked review. Protect a later edit against a stale Undo request. |
| Compare a previous cup or dial in tomorrow | Separate the plan, measured water, reported grind, timing and tasting notes. An unknown actual setting stays unknown. |

The previous correction must still be the last exchange in this thread. Undo expires after 45 minutes. A changed record invalidates the old action.

### 28 available buttons

| Area | Destinations |
| --- | --- |
| App | Rotation, Inventory, Archive, Tasting, Settings, brewing equipment |
| New coffee | Add a coffee, scan a bag, quick recipe |
| Coffee | View coffee, edit coffee |
| Bags | Choose an empty jar, return to inventory, restore, finish, freeze, thaw |
| Journal | Brew history, reviews, view brew, record grind, brew again |
| Tasting | Start guided tasting, log a tasting, view review, edit review |
| Brewing | Open saved recipe, open timer |

The server resolves identifiers against the account. The app checks the destination before it opens. Older clients do not receive unsupported buttons. The existing pilot access rules still apply.

Changing a bag takes a confirmation. The jar picker checks availability again before writing. Simultaneous moves from separate devices are outside this guarantee.

Payment, account access, deletion, camera permission, hardware connections and machine starts remain in the app. Chat does not silently make those decisions. Timed pour measurements remain historical evidence.

## Verification

Use the [isolated replay setup](2026-12-26-ruphus-live-barista.md) and the [brew journal checks](2026-12-27-ruphus-brew-journal.md). Keep one spend ledger for paid runs. Use synthetic coffee data and separate Auth and Firestore emulators.

- Run `npm test`, `npm run build` and `node scripts/verify-wizard.mjs`. Run `npm run test:ruphus` after server changes.
- Run `node scripts/ruphus-barista-live.mjs --all`. Set `RUPHUS_AXE_PATH` to a local axe-core browser script for the accessibility checks.
- The targeted cases include `correctgrind`, `selectgrind`, `journalundo`, `editreplay`, `lookupreview`, `stalegrindreview`, `reusegrind`, `reuseclassic`, `reuseswitch`, `reusewave185` and the `uicontrol` cases.
- The full replay plus targeted reruns covered 164 scenarios. Count each scenario once using its latest result. Of those, 122 used the live GPT-6 Luna model. Explicit corrections can bypass the model.
- 42 browser flows completed. The 91 sampled screens had no flagged axe violations or interactive targets under 44 CSS pixels in the tested scopes. These checks cannot certify accessibility.
- The live replay caught a false claim that a button had already opened a screen. It also caught a proposal using the logged grind as its starting value. Both paths passed after fixes.
- A separate iPhone 17 Pro simulator ran the older-cup correction, View brew and Undo path. The simulator used an isolated local fixture and an initializer workaround in a disposable RevenueCat checkout.
- No change to the native project is needed for these controls. Physical Bluetooth, the software keyboard on a real phone and OTA installation on a personal device were outside this check.

## Design assessment

| Comparison | Grade | Reason |
| --- | --- | --- |
| [Filtru journal](https://filtru.coffee/coffee-journal-app/) | A- | A brew appears without a review. Search and filters keep the older cup reachable. |
| [Beanconqueror workflow](https://beanconqueror.com/blog/customize-your-workflow/) | B+ | Brew again carries the corrected grind. Beanconqueror offers finer control over which fields repeat. |
| [Apple buttons](https://developer.apple.com/design/human-interface-guidelines/buttons) | A- | The measured buttons meet the 44 CSS pixel check. The save action remains visible when the review scrolls. |
| 2manybeans | A- | Tasting keeps Brews and Reviews together. Receipts reuse the existing typography, colors, sheets and chart. |

LEAVES guidance stays separate from the timer. For their own coffee use the bag card. For other roasters use 1:15 to 1:16 for light roasts and about 1:12 for medium-dark or darker. The message gave no pour schedule.
