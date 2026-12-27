# Brew journal and Ruphus review checks

## The cup to replay

Use a synthetic 774 Ethiopia Sky Project Pearl on the Kalita Wave 155. The 15 g recipe calls for 240 g and Ode 8. The test scale reaches 41 g at 0:10, 143 g at 0:54 and 241 g at 1:37. Finish at 2:10.

1. Finish with no tasting. Open Tasting, then Brews. Find the cup by coffee, brewer and date. Open the same cup from the bean.
2. Check the graph, targets and measurements. Correct the grind to 7.6 for this cup. Close and reopen. The original target stays at 8.
3. Choose Brew again. Check that the repeat uses 7.6 with a fresh timer identity. Check the option to update the saved recipe separately.
4. Open Chat with Ruphus from the finished timer or history. Ask about this cup after six other brews. Keep the exact session and grinder correction.
5. Ask for advice, then explicitly log a short review. Verify the linked entry from Brews and Reviews. Repeat the request after a lost response.
6. Start a full review, finish the questions, then edit the result. Check the stored review and brew link. Exercise manual and guided tasting separately.
7. Open a fresh conversation with a second cup. Ask what changed. Distinguish a reported grind from a planned setting and compare the same brewer.
8. Simulate an interrupted timer save. Verify that a retry produces one record. Exercise 100 brews, legacy records, ownership, stale edits and deletion.

A missing scale trace stays missing. Older records can come from a bean's retained timer history or a completed Ruphus trial. Neither can reconstruct measurements that were never saved.

## Reproduce

Run `npm test`, `npm run build` and `node scripts/verify-wizard.mjs`. The wizard check runs separately.

Use the [isolated replay setup](2026-12-26-ruphus-live-barista.md) for paid model checks. Use the current Firestore rules, a disposable demo project and one spend ledger. Run `node scripts/ruphus-barista-live.mjs --all`. Focused cases include `uibean uifailbrew uijournalchat uifullreview uiguided uimanual tomorrow revisit`. Inspect the responses and stored data. Explicit logging can run directly without a model call.

The replay exercised GPT-6 Luna through local handlers. Browser checks used isolated Chromium and WebKit profiles. A simulated Pearl supplied the scale data. No personal account records or physical Bluetooth scale were used.

## Results

The full replay and focused reruns covered 131 scenarios. That includes 26 browser scenarios. Two extra report names identify follow-up turns. A test initially matched 12:10 PM when looking for a 2:10 duration. The corrected test selects the exact duration cell. All 15 journal browser scenarios passed together after that correction.

The latest passing results include 298 recorded GPT-6 Luna calls. A fresh conversation identified the prior 241 g pour and reported Ode 7.6. It recognized today’s brew finished nine seconds faster. It left today’s actual grind and water unknown. A browser replay saved a 15 g / 225 g recipe and checked both earlier cups.

Automated checks covered 61 distinct Chromium screen states across 62 scans. They found no remaining violations under the selected axe rule tags or measured touch targets below 44 CSS pixels. When a dialog was open, the scan covered the dialog. These checks do not certify accessibility.

## Design review

| Reference | Grade | Evidence and remaining gaps |
| --- | --- | --- |
| [Filtru](https://filtru.coffee/coffee-journal-app/), [BeanConqueror](https://beanconqueror.com/blog/customize-your-workflow/), [BeanBook](https://apps.apple.com/us/app/beanbook-coffee-journal/id6499280064) and [CofyCat](https://apps.apple.com/us/app/cofycat-coffee-recipes-logs/id6751729402) | A- | Find a brew without rating it, review the pours, correct a setting and repeat it. Side-by-side chart comparison could make small differences easier to see. |
| [Apple buttons](https://developer.apple.com/design/human-interface-guidelines/buttons), [segmented controls](https://developer.apple.com/design/human-interface-guidelines/segmented-controls) and [accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility) | B+ | Selected screens passed automated contrast and target checks. Tested compact viewports and the largest iPhone Simulator text setting. Journal text scales up to twice its default size. Pour measurements stack when space runs out. Physical VoiceOver remains unverified. |
| 2manybeans and local design guidance | A- | Brews and Reviews share Tasting. Existing type, warm palette and chart keep the experience familiar. Brew names wrap. Long roaster names can truncate in the tasting picker. |

The grades reflect public product examples and direct inspection of our app. They are design judgments. We did not install the comparison apps.

The iOS Simulator shell used local demo services. A temporary RevenueCat dependency edit in disposable build output let that shell compile. No native changes are part of the release. The simulator does not prove physical hardware behavior or an over-the-air installation.
