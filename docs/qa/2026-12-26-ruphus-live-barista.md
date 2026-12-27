# Ruphus live brewing replay

The replay uses questions from the Japan brewing conversations. It runs real GPT-6 Luna requests through the app's handlers. Firebase Authentication and Firestore run locally under a demo project with the repository rules. Names, beans, tasting notes and recipe history are test fixtures.

## What passed

75 cases passed their latest checks across the initial sweep and focused reruns. These counts include the latest attempt per case. They do not represent 75 independent model conversations or one clean run.

| Check | Result |
| --- | --- |
| 64 handler scenarios | 102 turns, including 11 direct app responses |
| 11 browser scenarios | 13 chat requests, including two direct app responses |
| Live model calls across those scenarios | 178 GPT-6 Luna responses, all with curated context and no web tool |
| Shop guidance | 66 requests included the detailed brewer coaching block |
| Recipe actions | 30 saves, 27 successful undos and five one-time brews |
| Repeat submissions | 27 handler actions returned the same receipt on retry |
| Concurrent edit | One expected 409 left the newer recipe intact |
| Recovery | Two interrupted chat histories recovered the saved card and Undo in a clean browser |

Across 91 direct turns that used the model, the median response took 4.44 seconds. The 95th percentile was 8.14 seconds. The slowest took 9.33 seconds. These times measure completed local handler requests, including the model and test readback. They exclude browser startup and do not predict iPhone latency.

Including development retries and failed checks, the ledger recorded 978 requests at an estimated $1.98. The estimate uses the app’s token rates. The invoice may differ.

The first comparison quoted a printed range. A later answer gave the right numbers but omitted the shop names. The final comparison named both methods and gave 90°C for both. A separate question distinguished the 86–92°C printed range from the recommended kettle setting. A request for 91°C changed only the Wave card. Saving, retrying and undoing it succeeded.

Manual review caught a different failure. The coach suggested 21 g with 320 g water, then offered 20 g with 304 g water. Both recipes passed the initial strength check. The replay now compares the card with the advice. A tool test rejects the mismatched card, accepts the original pair and lets the user override it.

## What the replay caught

| Case | What to check |
| --- | --- |
| Open a V60 from Rotation after chatting about yesterday's Kalita | The request carries the current bean, slot and revision. The reply uses that V60. |
| Correct an older Mameya card | “I said three pours, not five” selects three. At 20 g it gives 100, 200 and 300 g, then a lift around 1:40. |
| Change the dose without saving | The 15 g V60 draft gives 75, 150 and 225 g. The app's 1:34 guide is an adaptation. The saved 20 g recipe stays available. |
| Change a Wave 185 between 15 and 20 g | The smaller recipe has three pours and a timed lift. The larger one has four pours and a flow cue. The displayed dose, stored dose and timer agree. |
| Edit an open draft again | Compare the stored serving with the original saved read. Reject a concurrent change, even if it matches the draft dose. |
| Report waiting until almost 2:00, then reply that it was sweet and expressive | Repeat the actual lift. Keep the 1:40 shop guide as a starting point. |
| Accept a strength change for a flat cup | Verify both agreed weights. The live retry kept 20 g, changed 320 g to 300 g, saved the new pours and restored the old card on Undo. |
| Report a dry bed or a drying taste | Ask which one if unclear. A fast, delicious cup can stay as brewed. |
| Repeat a completed 15 g V60 trial | Both cups finish at 1:26. Try one click finer for the sour cup. Repeat the sweet cup. Keep the trial separate from the saved 20 g card. |
| Ask for the PHILOCOFFEA recommendation | Use Kasuya's 2025 Hybrid. Distinguish the one-kettle video adaptation, Open Bloom and the older God/Devil reference. |
| Scale a Switch 03 to 23.3 g | Use 350 g of water. Cool to 80°C for the last pour and steep for 24 seconds after finishing it. |
| Request a Switch 02 when the saved V60 is classic | Explain the hardware limit. Never label the saved classic a Switch or create a substitute. |
| Reopen after an interrupted save | Restore the earlier transcript after the recipe commits. Open a clean browser profile. Verify the saved recipe and Undo against the matching revision. |

The navigation test opens Archive without sending a question. After a recipe read, “Log this cup” opens guided tasting for jar 2 with Kalita selected. It leaves the form unsaved.

Opening Classic V60 in Rotation can fill a missing iced recipe in the background. The browser checks the hot revision separately. Undo checks the restored source recipe, not an identical transcript or revision history.

## Evidence boundaries

The test inspects outbound model requests and the resulting cards and writes. It requires `store: false`, GPT-6 Luna, the curated coffee block and function tools only. Browser traffic is limited to the local app, handlers and emulators. The checks cover the agent path. Older chat has a separate, visible web search flow.

The app selects handbook passages from `src/lib/coffeeKnowledge.js`. Brewer notes carry shop confirmations and home adjustments. Authenticated reads supply saved recipes, completed brews and linked feedback. A model can still draw on general training. There is no live inbox lookup.

The replay checks more than plausible answers. It compares saved schedules, repeats command IDs, verifies revision ownership and checks the other jar and brewer. Browser tests compile the app with the production variant and Capacitor web settings. They substitute emulator settings, a test sign-in and a synthetic pilot ID. Chromium displays the React screens at 390 by 844. These runs do not test hosted authentication, production writes, physical scales or a native iPhone.

## Run locally

Use Node 24, a Java runtime compatible with the Firestore emulator and a separate shell with managed OpenAI access. The replay is opt-in and makes paid requests. Keep the same ledger for retries. Run one process at a time. The guard limits the ledger to an estimated $2 and 1,000 requests. An unpriced response keeps its reservation.

From the repo root, install dependencies and start disposable emulators. The verified run used Firebase CLI 16.0.1 and Playwright 1.59.1.

```sh
npm ci
npx playwright install chromium
QA_DIR="$(mktemp -d)"
cp firestore.rules "$QA_DIR/"
cat > "$QA_DIR/firebase.json" <<'JSON'
{
  "emulators": {
    "auth": { "host": "127.0.0.1", "port": 59115 },
    "firestore": { "host": "127.0.0.1", "port": 58115 },
    "hub": { "host": "127.0.0.1", "port": 55115 },
    "logging": { "host": "127.0.0.1", "port": 55116 },
    "ui": { "enabled": false },
    "singleProjectMode": true
  },
  "firestore": { "rules": "firestore.rules" }
}
JSON
(cd "$QA_DIR" && npx --yes firebase-tools@16.0.1 emulators:start --only auth,firestore --project demo-ruphus-counter)
```

In a second shell, run from the same checkout. Supply `OPENAI_API_KEY` through the environment. Do not supply production Firebase credentials, Vercel environment settings or a custom API host.

```sh
export GCLOUD_PROJECT=demo-ruphus-counter
export FIRESTORE_EMULATOR_HOST=127.0.0.1:58115
export FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:59115
export RUPHUS_AGENT_EVIDENCE_BYTES=4096 RUPHUS_AGENT_MAX_OUTPUT_TOKENS=4000
export RUPHUS_LIVE_LIMIT_USD=2
export RUPHUS_LIVE_LEDGER="$(mktemp -d)/ledger.json"
node scripts/ruphus-barista-live.mjs --all
```

Replace `--all` with case names such as `cup sweetcup focus scale uiflat uiswitch` to narrow the replay. Inspect the answers, selected evidence, functions, resulting cards and stored schedules. A zero exit code alone cannot establish coaching quality. Stop the emulators after the run and remove the disposable files. Keep credentials and raw logs out of Git.
