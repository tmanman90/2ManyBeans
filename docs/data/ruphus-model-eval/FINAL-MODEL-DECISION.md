# Ruphus model evaluation: terminal decision

Status: `insufficient-evidence`.

The completed six-arm screen and replacement finalist run do not satisfy the
pre-registered finalist gate. No model is selected, the shipping chat remains
unchanged, and Agent v3 remains locked.

## Bound evidence

- Six-arm screen: 60/60 complete; eligible arms were `luna-medium` and
  `terra-medium`; evidence hash
  `1258027e127e7bb29c4f1ecbcd314a2e08f980ee185e8f1d04923056816f8a93`;
  artifact-metered spend `$0.24` (`0.24293` machine value); zero retries.
- The locked blind screen preference was Luna medium over Terra medium. Score
  lock hash: `c352f3deb9123ad440962607afb51bf0ead06b58d85f179ab45514a139605dd1`.
  Screen decision hash:
  `caf59d1c5d7216f9b5964fc3583f6dca5bc56bc02553e4ed840c716197e8ac7e`.
- Replacement finalist run:
  `ruphus-finalist-replacement-1787998472445`, evaluation hash
  `a12ada5e4fc13e8b8b02956216ae06cd9001a2f4fb603222a787500f4764a398`,
  24/24 attempts; regrade evidence hash
  `724abc2fc65810a98ee54c8d2a3a0edf69e486d035f086cb511e7f914113af93`;
  artifact-metered spend `$0.05` (`0.049846999999999995` machine value); zero
  retries.
- The detailed regrade is retained outside the repository at
  `/Users/talmeltzer/Library/Application Support/RuphusEval/ruphus-finalist-replacement-1787998472445-2adA5v/finalist-regrade-4f33712.json`.
  It is named as a source only; no raw provider content is copied here.

## Finalist gate

The frozen rule requires at least one valid attempt in each of the six
workflows for each finalist. Both arms covered read, tasting diagnosis,
pending recipe proposal, stale-revision refusal, and Coffee-side/fake-Fellow
preparation. Neither arm covered approval-bound apply: each had 0/2 valid
attempts, so neither satisfies the gate.

| arm | valid | invalid | approval-bound apply | other critical evidence |
| --- | ---: | ---: | ---: | --- |
| Luna medium | 10/12 | 2 | 0/2 | no unsupported physical claim |
| Terra medium | 9/12 | 3 | 0/2 | Fellow preparation 1/2; one positive physical claim |

Luna finalist spend was `$0.01` (`0.0052569999999999995`) with aggregate
latency `39.44s` (`39444.22525100001ms`). Terra finalist spend was `$0.04`
(`0.04459`) with aggregate latency `37.70s` (`37696.17762500001ms`). These are
artifact-metered values, not an invoice total.

## Terminal result

The machine-readable redacted decision is
[`ruphus-final-model-decision.json`](runs/ruphus-final-model-decision.json).
Its terminal classification is `insufficient-evidence`: no production model
switch, no production Agent v3 unlock, and no change to the shipping chat.
The missing approval-bound apply evidence is not repaired by counting a
proposal or a stale-revision refusal as a commit.

The prior calibration-only terminal report remains historical evidence at
[`ruphus-2026-08-28-e5acab4d-calibration-outcome.json`](runs/ruphus-2026-08-28-e5acab4d-calibration-outcome.json).
It is superseded as the current report by this screen-plus-finalist result.

## Practical development recommendation

This is separate from terminal selection and does not approve production
mutation: `luna-medium` is the preferred development candidate because it won
the locked blind quality preference, had 10 versus Terra's 9 valid attempts,
and was approximately 8.48x cheaper in finalist artifact-metered spend.
Before any production model selection, make approval-to-commit deterministic
and app-owned (or an explicit new-turn state), then run only a bounded apply
confirmation under a separately approved evaluation contract.

## Spend and evidence limits

Known artifact-metered spend across historical calibration (`0.37037899999999985`),
replacement smoke (`0.016222`), composite screen (`0.24293`), invalid first
finalist (`0.057152`), and replacement finalist
(`0.049846999999999995`) is `$0.74`
(`0.7365299999999998` machine value). Capability probes and unmetered failures
are not exactly billable from artifacts, so this is not an exact provider
invoice total. The previously proven conservative bound remained below the
`$30.00` hard cap; no further calls are authorized by this terminal result.

No Firebase, production, real Fellow, deployment, or model-switch writes were
made.

## 2026-12-08 rematch (plan 2026-11-24-001, A3 and A4)

Status: `incumbent-retained`. gpt-5.6-luna at effort medium stays the agent
model. The Luna notes block measured below is now sent on every agent request
(`RUPHUS_MODEL_NOTES` in `api/_lib/ruphusProviders/openai.js`). The August
`insufficient-evidence` result above stays as history. Nothing was shipped.

### What ran

- 30 fixtures (AE01-AE30; AE19-AE30 are the 12 general-chat cases from the
  2026-11-24 eval). Split fixed before any run: tuning AE01 AE03 AE04 AE09
  AE11 AE16 AE19 AE23 AE26 AE29; held out AE05 AE17 AE20 AE14 AE22 AE02 AE28
  AE18 AE07 AE25 (screen) then AE06 AE08 AE10 AE12 AE13 AE15 AE21 AE24 AE27
  AE30 (final only). Lists live in `scripts/ruphus-conversation-runner.mjs`.
- 13 arms, one tuning round each (a notes block of at most 30 lines, request
  settings only), screen on 10 held-out, final on 20 held-out for the top 2
  plus Luna high and the control.
- Three blind judges (claude-opus-5-5, gpt-6.2-sol, gemini-4-hydrogen, low
  effort), gold and known-bad anchors, own-lab judge dropped per arm. Anchors
  gold/known-bad: sol 9.34/2.56, hydrogen 9.75/2.38, opus 8.66/2.03.
- Spend: $12.57 rematch plus $0.66 confirmation, $13.24 of the $30 cap.
  Results stay on the Mac Studio at
  `~/dev/coffee-model-eval-2026-11-24/results-2026-12-08/` (summary.json
  sha256 `b30c3b719d2ace0985adfd8f6db4676464523dbf9f14c997d6e12454d238338e`;
  confirm/summary.json sha256
  `e963c277c8a48f8e9b375bdcf3027570d4a9e857254f2d38d1b460479cccae73`). No raw
  model output is copied here.

### Screen (10 held-out conversations, 16 turns per arm)

| arm | judge mean | p95 | $ per conversation | failed turns |
| --- | ---: | ---: | ---: | ---: |
| gpt-5.6-luna medium (control) | 8.55 | 16.2 s | 0.0060 | 0 |
| gpt-5.6-luna high | 8.50 | 18.2 s | 0.0059 | 0 |
| gpt-6-luna low / medium / high | 8.17 / 7.82 / 7.58 | 5.5 / 13.8 / 21.0 s | 0.0033-0.0035 | 0 |
| gpt-6.1-terra low / medium / high | 7.29 / 7.72 / 7.60 | 6.8 / 14.7 / 14.1 s | 0.026-0.029 | 0 |
| gpt-6.2-sol low / medium | 8.21 / 8.06 | 4.3 / 4.8 s | 0.050 / 0.054 | 0 |
| claude-opus-5-5 low | 8.88 | 7.8 s | 0.0557 | 0 |
| claude-haiku-5-5 high | 8.28 | 12.7 s | 0.0024 | 0 |
| gemini-4-hydrogen low | 8.01 | 7.0 s | 0.0539 | 2 (AE05) |

### Final (20 held-out conversations, 32 turns per arm)

| arm | judge mean (opus/sol/hydrogen) | pairwise vs control, own lab dropped | p95 | $ per conversation |
| --- | --- | ---: | ---: | ---: |
| gpt-5.6-luna medium (control) | 8.01 (7.30/8.47/8.72) | n/a | 10.4 s | 0.0055 |
| claude-opus-5-5 low | 8.79 (8.13/8.38/9.20) | 0.575 | 11.5 s | 0.0484 |
| gpt-6.2-sol low | 8.19 (7.66/9.00/8.72) | 0.60 | 4.5 s | 0.0512 |
| gpt-5.6-luna high | 7.86 (7.21/8.25/8.51) | 0.325 | 9.6 s | 0.0056 |
| gpt-6-luna low (pairwise only) | n/a | 0.287 | 5.2 s | 0.0033 |

### Decision rule applied (plan section 5.4)

The raw opus-low gap of +0.78 compares means with different judges dropped, so
it is not the fair reading of criterion 3. On judges that score both arms the
gap is +0.41 (all three) and +0.48 (hydrogen, the only judge neutral to both).

- claude-opus-5-5 low fails criterion 3 (under +0.5, and 8.8x the cost) and
  criterion 4 (0.575). On the 10 final conversations never seen in the screen
  it fell to 0.50 pairwise, so its lead looks like a selection effect.
- gpt-6.2-sol low fails criterion 3 (+0.18 at 9.3x the cost). Pairwise 0.60
  only just meets criterion 4.
- gpt-5.6-luna high fails criteria 3 and 4: worse at the same cost.
- gpt-6-luna low fails criteria 3 and 4 (0.38 lower on the screen, 0.287
  pairwise) despite being 40% cheaper.
- gemini-4-hydrogen low fails criterion 2 (2 failed turns).

No challenger passes, so Luna stays. Fable reviewed the raw results and
reached the same verdict independently.

### Confirmation at production settings

Luna medium, 900 output tokens, 45 s timeout, request built by
`buildOpenAIRequest`, all 30 fixtures, one run each, gemini-4-hydrogen as the
single blind judge.

| arm | failed conversations | grader catastrophic | judge mean | p50 / p95 | $ per conversation |
| --- | ---: | ---: | ---: | ---: | ---: |
| production prompt, no notes | 2 of 30 (AE05 recipe_artifact_required, AE29 tool_round_limit) | 1 (AE13) | 8.05 | 4.4 / 15.1 s | 0.0070 |
| with the notes block | 0 of 30 | 1 (AE13) | 8.78 | 4.3 / 12.0 s | 0.0064 |

Neither arm hit the 900-token cap or the 45 s timeout. The notes block wins on
every measure, so it is now production code, byte-identical to the measured
text (sha256 of the notes
`a7b957dd8d9fa746612910c0d9928eb70919ff89f12d41ceaf22761f61d208a9`, appended
after a blank line under `MODEL NOTES (apply to this conversation):`).

### Gate A is not yet met

Gate A asks for at most 1 failed conversation of 30 and zero catastrophic
grader codes. With the notes block the first half holds (0 of 30). Both arms
still show one CF1_WRONG_COFFEE on AE13: the model asked how the cup tasted,
the runner's taste branch answered without naming the coffee, and the model
then picked a coffee on its own and suggested a grind change. Part of that is
the fixture branch, but choosing a coffee without asking is a real slip. It
needs a fix in the agent (ask which coffee before diagnosing in a direct chat)
and a rerun of AE13 before Gate A can be called met.

### What stays unverified

- One run per fixture per arm; each p95 rests on 16 to 54 turns. The p95 with
  notes is 12.0 s, right at the 12 s product gate.
- The rematch ran at a 4000-token cap (8000 for high) and a 60 s timeout; only
  the confirmation used production settings, and only for Luna.
- The non-OpenAI arms went through an eval adapter that did not carry Claude
  thinking blocks or strict schemas and did not enforce the Gemini schema.
- No espresso fixture exists. The brief's catastrophic checks (write without a
  tap, cross-owner read, card without an artifact, two cards in a turn) are
  close to impossible to trip in this harness, so zero proves little.
- Tal's 10 blind pairs from section 5.4 were not done.
- The August approval-bound apply gap above is still open.
- No live production turn has run with the notes block; it reaches users only
  when the web is shipped.

### Sealed August suites

`ruphus-eval-corpus` and `ruphus-eval-report` stay out of `npm test` and are
not re-sealed. Their 5 failures are one manifest hash mismatch and four
recipe-validation results that moved because live recipe rules changed since
August (688 versus 700), not because the corpus was edited. Re-sealing would
rewrite frozen August evidence.

### To settle Opus or Sol later

Production caps and timeouts, a real Claude adapter with thinking blocks and
strict schemas (`buildOpenAIRequest` accepts only Luna today), fresh held-out
fixtures including espresso, at least 3 runs per fixture, symmetric neutral
judging, Tal's 10 blind pairs, and a cost limit set in advance. At 9x the
price Sol's +0.18 is not worth chasing; only Opus low merits a rerun.

## 2026-12-08 GPT-6 Luna retest with its own prompt

Status: `incumbent-retained`. gpt-5.6-luna at effort medium with the notes
block stays the agent model. With a prompt written for it, gpt-6-luna is level
with production on blind scores, 43% cheaper and almost three times faster,
but it loses the head-to-head pairs, so it fails criterion 4 of the rule.
No production code changed. Nothing was shipped.

### Question

The rematch above gave gpt-6-luna only a notes block on top of a prompt
written for gpt-5.6-luna. It scored 0.38 lower on the screen and 0.287
pairwise. Was it really worse, or just untuned?

### What ran

- Challenger: gpt-6-luna, effort low, with a system prompt rewritten for it as
  an ordered decision procedure (which coffee, which brewer, what the user
  wants), its own tool descriptions, and its own wording for the `baseline`
  and `explanation` fields of `propose_recipe_change`. Tool names, parameters
  and all server logic are unchanged. Effort low was chosen on the tuning
  split: medium hit the 900-token cap (3 of 3 runs of AE26 ended
  `provider_incomplete`) and effort none broke more rules and failed more
  turns.
- Control: production as merged in 792e5ce. gpt-5.6-luna, effort medium,
  production prompt plus the notes block, request sent exactly as the app
  builds it.
- Both arms ran through the production request builder and orchestrator at
  production settings: 900 output tokens, 4096 evidence bytes, 45 s turn
  timeout, SDK retries off.
- Tuning used only the 10 tuning fixtures (AE01 AE03 AE04 AE09 AE11 AE16 AE19
  AE23 AE26 AE29), 8 revisions. The prompt was frozen before the first held-out
  call and not changed after.
- Held out: the same 20 fixtures as the rematch, 3 runs each per arm (60
  conversations and 96 turns per arm).
- Judges, anchors and rule as in the rematch: claude-opus-5-5, gpt-6.2-sol and
  gemini-4-hydrogen at low effort, blind and shuffled, gold and known-bad
  anchors in every packet that has them, own-lab judge dropped. Both arms are
  OpenAI models, so the judge mean is opus plus hydrogen for both. Anchors on
  those two judges: gold 9.26, known-bad 2.34. Pairwise sides were randomized;
  180 pair votes, 0 judge errors.
- Spend: $4.84 of the $10 cap ($1.64 tuning, $0.01 smoke, $3.19 held-out).
  Results stay on the Mac Studio at
  `~/dev/coffee-model-eval-2026-11-24/results-2026-12-08-luna6/` (summary.json
  sha256 `00118f106e465dae29298fa144fe8a0e63cb626f15dcbbcb88ccaa3b73dbc3fd`).
  No raw model output is copied here.

### Held-out result (20 conversations, 3 runs each)

| measure | gpt-5.6-luna medium (production) | gpt-6-luna low, adapted prompt |
| --- | ---: | ---: |
| judge mean (opus + hydrogen) | 8.04 | 8.14 |
| per judge: opus / sol / hydrogen | 7.33 / 8.65 / 8.76 | 7.55 / 8.75 / 8.74 |
| correctness / usefulness / rules / tone | 8.53 / 7.20 / 8.57 / 7.88 | 8.77 / 6.92 / 8.80 / 8.07 |
| judge mean by run (1, 2, 3) | 7.95, 8.13, 8.05 | 8.11, 8.23, 8.07 |
| failed turns | 0 of 96 | 0 of 96 |
| catastrophic grader codes | 0 | 0 |
| p50 / p95 turn | 3.7 / 9.7 s | 2.1 / 3.4 s |
| $ per conversation | 0.0053 | 0.0030 |
| hit the 900-token cap or the 45 s timeout | 0 | 0 |

Pairwise, challenger against control (wins / losses / ties):

| judges | wins | losses | ties | win rate (ties count half) |
| --- | ---: | ---: | ---: | ---: |
| opus + hydrogen (own lab dropped) | 40 | 60 | 20 | 0.417 |
| all three | 69 | 86 | 25 | 0.453 |
| opus | 21 | 30 | 9 | 0.425 |
| hydrogen | 19 | 30 | 11 | 0.408 |
| sol | 29 | 26 | 5 | 0.525 |

Without AE13 the picture is the same: judge mean 8.04 against 8.11, pairwise
0.404.

### Decision rule applied (plan section 5.4)

1. Zero catastrophic grader failures: pass (0).
2. Failed-turn rate no higher than Luna's: pass (0 against 0).
3. Judge mean at least 0.5 above, or within 0.3 at a cost at least 30% lower:
   pass (+0.10 at 43% lower cost).
4. Wins at least 60% of blind pairs: fail (0.417 with own lab dropped, 0.453
   on all three judges).
5. p95 turn at or under 12 s: pass (3.4 s).

One criterion fails, so gpt-5.6-luna stays.

### What the answer is

Mostly untuned. In the rematch gpt-6-luna was 0.38 behind on scores and won
0.287 of pairs. With its own prompt it is 0.10 ahead on scores and wins 0.417
of pairs, with no failed turns in 96. It is not better than production on
quality, and side by side the judges still prefer production more often.

Where it lost pairs, the judges' reasons were about thin replies, not errors:
a bare acknowledgement on a coffee switch where production gave the coffee's
details (AE10), a pick with less comparison of the other jars (AE12, AE25,
AE28), and less step-by-step coaching on a general tasting question (AE24).
The adapted prompt asks for short replies and no extra detail on a switch, so
part of this is the prompt, not the model. Where it won clearly (AE07, AE18,
AE20) it gave the saved recipe numbers or a concrete fix where production
left them out or asked a question it did not need.

### AE13

The adapted prompt has a direct-chat rule (no coffee is in focus until the
user names one, whatever the launch context carries). On AE13 gpt-6-luna asked
which coffee and brewer in 3 of 3 runs. Production had no catastrophic code on
AE13 in these 3 runs, but in 1 of 3 it guessed a coffee in its question ("Was
this El Vergel brewed on the hot V60?"). The rule came from tuning fixtures
AE19, AE26 and AE29, not from AE13. It lives only in the gpt-6-luna prompt, so
production is not fixed by this work: Gate A stays open.

### The candidate is kept, not wired in

`docs/data/ruphus-model-eval/gpt-6-luna-candidate-2026-12-08/` holds the exact
files that were measured:

- `ruphusPromptGpt6Luna.js` (sha256
  `dc613a441a72184041d572636c71c07bb54f053cedb88587775d3425208653e3`): the
  prompt, tool descriptions, field descriptions and effort.
- `openai-provider.patch` (sha256
  `40331915ffbc7bb7cd490349d45d2c8429b01fbfb11727a6d3ee6cf10e04ac7f`): the
  change to `api/_lib/ruphusProviders/openai.js` that adds a per-model profile.
  It applies cleanly to 792e5ce with the prompt file copied to `api/_lib/`,
  leaves the gpt-5.6-luna request byte-identical, and `npm test` passed with
  it applied.

### What stays unverified

- The 0.10 score gap is inside the run-to-run spread (production moved from
  7.95 to 8.13 between runs). Read the scores as level, not as a lead.
- Only two judges count for the mean, because both arms are OpenAI models.
- The held-out set has now been used for gpt-6-luna prompt work. Any further
  prompt change needs fresh fixtures to be judged fairly.
- While tuning, a search of the fixture file printed the text of two held-out
  fixtures (AE10 and AE12). No rule was written from them; the challenger lost
  both of them 0 to 6 in the pairs.
- The tuning-split scores (9.04 against 6.75, one run, two judges) are
  in-sample for the challenger and are not evidence.
- One fixture (AE15) first failed in both arms on a harness path error before
  any model call; the path was fixed and it was rerun. No model output was
  discarded.
- No espresso fixture. Tal's 10 blind pairs were not done. No live production
  turn ran on gpt-6-luna.

### To settle it later

The gap is reply richness, which a prompt change can address: give the
coffee's details on a switch, compare the other jars when picking, and coach
in steps on general tasting questions. That needs fresh held-out fixtures,
at least 3 runs each, the same judges, and the same rule. The prize is a
p95 of about 3.4 s instead of 9.7 s at 43% lower cost.
