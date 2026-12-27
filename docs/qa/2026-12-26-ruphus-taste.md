# How Ruphus follows a tasting conversation

## What changed

A recipe records the plan. The brewer or a completed brew tells us what happened. A good cup is a reason to repeat it, even if the timer said otherwise. Ask a question only when the answer changes the recommendation.

- Distinguish a light mouthfeel from weak flavor and a short finish. When someone is unsure, suggest something they can notice on the next sip.
- Clarify an ambiguous dry finish. A dry bed describes drainage. A rough feeling after swallowing describes texture.
- Weigh conflicting observations before moving the grinder. Check flow and agitation for a sour start followed by dryness.
- Remember the brewer's corrections. They can reverse a physical click without guessing a number from their saved recipe.
- Let the brewer ask why before accepting. In a hand brew chat a short acceptance prepares a draft with the agreed change. The app requires a separate Save or Brew once action.

## Same questions before and after

The baseline was main at `6edd7d5f`. The comparison uses live GPT-6 Luna with medium reasoning on both sides. The same 15 scripts produced 36 pairs of replies. Each conversation built its own history.

| Measure | Before | After |
| --- | ---: | ---: |
| Median words across 29 pairs of advice and information replies | 53 | 37 |
| Median words across 14 follow-ups within those replies | 56 | 38.5 |
| Replies giving weights in grams, including requested numbers | 26 | 5 |
| Replies containing “Want me to prepare” | 7 | 0 |
| Replies repeating weights after a positive tasting answer in five conversations | 5 | 0 |
| Median words across 7 separate pairs of app draft summaries | 46 | 18 |

Counts use whitespace-separated words and the final reply shown by the handler. A draft summary comes from the app after validation, even if the model chose the change. Check whether shorter answers still resolve the question. These measurements describe the sample. They do not predict how every reply will read.

On the first full comparison, the median was 36 words. Six replies quoted grams and none used the stock offer. The table uses the latest complete run for each conversation, including targeted retests. In that group 28 of 29 replies got shorter. The exception was a Switch question about both valve timing and cooling.

Two completed 15 g trials finished at 1:26. For the sweet, expressive one, Ruphus recommended repeating the cup. For the sharply sour one, he proposed going from Ode 7 to 6.6. The draft and saved trial kept 15 g, 225 g water and the three pours. A separate conversation inserted “Why would that help?” before accepting the same grinder change.

On the Wave the brewer liked the fruit at 320 g and the body at 310 g. After “Ya do that” the draft kept the proposed 315 g. The saved targets were 49, 138, 226 and 315 g. Undo restored the previous recipe.

## Broader check

The broad replay covered 95 distinct cases. Three checks failed on reversing a grinder step, clarifying a dry finish and attributing the small Wave pour instructions. A duplicated case ID had also run one conversation twice. The script now rejects duplicate IDs. We tested both conversations separately and added three more cases.

A focused 31-case run found three further misses. Ruphus confused grounds with mouthfeel, repeated a superseded lift time and rejected a grind change that echoed the completed dose. The ambiguous dry question took another iteration. A manual read also caught a Switch reply that put valve closure on both sides of the final pour. We tightened checks for that sequence and for interpreting comparisons between two cups.

Each case passed its latest checks across these runs. This is a record of development and retesting. It does not measure first-attempt reliability. The checks cover specific facts, actions and conversation patterns. They cannot grade every nuance.

After the paired replay we removed a remaining card offer instruction in the proposal tool description. A fresh two-turn test on that final wording used four GPT-6 Luna calls. The first reply suggested one click finer for persistent sourness with fast flow. The brewer then asked how to tell if they had gone too far given their favorite jasmine aroma. Ruphus answered, “If the jasmine stays vivid and the sourness softens without a bitter or drying finish, you haven’t gone too far.” He explained when to reverse the click. Neither turn offered or created a card.

The latest checks cover 89 handler cases and 11 Chromium flows. The handler cases include 27 saves, 24 verified restores, 4 one-time trials and a rejected stale write. The 3 first saves had no earlier revision to restore. The tests replayed each Save and Brew once request to check for duplicate writes. Checks covered the target jar, the other brewer and the schedule. The browser also exercised seven saves, seven undos and starting a timer for a one-time brew.

In an isolated copy, the GPT-5.6 Luna rollback profile passed the sharp first sip, grind explanation and water midpoint conversations. All 14 calls included the curated notes. The two saves and restores passed. GPT-6 Luna remains the default.

Local demo accounts and emulated Firebase Authentication and Firestore held the test coffees and tasting notes. Live requests used the curated coffee block, function tools only and `store: false`. The model can still use general training knowledge. Checking a supplied source for each shop claim matters. No production accounts or physical grinders, scales or iPhones were used for the replay.

## Repeat the check

Use the [live replay setup](2026-12-26-ruphus-live-barista.md#run-locally) with one spending ledger across attempts. These commands make paid calls. Run a single process at a time.

```sh
node scripts/ruphus-barista-live.mjs sharp delicate lift split flat tradeoff reason learn aftertaste grind wet hybrid swap cup sweetcup
node scripts/ruphus-barista-live.mjs unmarked finishCorrection delayed edge chalk threeCups lostfruit recant holdoff switched aroma
```

Run `npm run test:ruphus` for the local regression suite. Inspect the actual answers as well as the assertion results. Record a miss even when a later retry passes.
