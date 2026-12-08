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
