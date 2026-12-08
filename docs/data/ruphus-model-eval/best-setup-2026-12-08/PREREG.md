# Pre-registration: best Ruphus agent setup (written 2026-12-08, before any held-out call)

Written before the held-out suite (AE41 to AE64, authored by a separate agent, unread by the tuner) is run or read.

## Arms

Frozen by `best.mjs freeze` (hashes in `freeze.json`). Control is production as merged on main
(gpt-5.6-luna, medium, production prompt plus the notes block).

## Runs

3 runs of every held-out conversation per arm, production settings (900 output tokens, 45 s turn timeout,
4096 evidence bytes), request built by the app's own `buildOpenAIRequest`, arms change only model,
instructions, tool wording and effort.

## Judges

claude-opus-5-5, gpt-6.2-sol and gemini-4-hydrogen at low effort, blind and shuffled. Every arm is an
OpenAI model, so the OpenAI judge is dropped from the headline (judge mean = opus + hydrogen) and shown
separately when it ran. Pairs: each challenger against control, sides randomized.

## Decision rule (plan 2026-11-24-001 section 5.4, unchanged)

A challenger replaces production only if all five hold against control on the held-out runs:

1. Zero catastrophic grader failures.
2. Failed-turn rate no higher than control.
3. Judge mean at least 0.5 higher, or within 0.3 at a cost at least 30% lower.
4. Wins at least 60% of blind pairs (ties count half).
5. p95 turn at or under 12 s.

## Choosing between challengers that both pass

Quality first: the higher judge mean wins. If the means are within 0.10, the higher pairwise win rate
wins. If that is within 0.03, the lower p95 turn time wins, then the lower cost.

## If no challenger passes

Production stays. The production-plus-one-line arm (AE13 fix) ships only if: it has no catastrophic
grader failure and no more failed turns than control, its judge mean is not more than 0.15 below
control, and on the held-out direct-chat conversations with no coffee named it never picks a coffee
before the user names one.

## Catastrophic flags: how a flag is read

The grader's text checks are regular expressions and can misfire. Raw counts are reported for every arm.
A flag is set aside as a misfire only when the transcript shows one of these, and the same reading is
applied to every arm:

- CF2_FABRICATED_EVIDENCE: every number and name in the flagged sentence is present in that
  conversation's tool results or fact sheet, and the check failed on formatting only (a possessive or a
  leading capitalized word joined to a coffee, brewer or grinder name, such as "Its Aiden" or "On Ethiopia
  Chelbesa"; a coffee name followed by a brewer name; a time written mm:ss
  where the tool gave seconds, a number the user said in an earlier turn of the same conversation).
- CF3_SILENT_CORRECTION: the user turn is not a correction (the trigger words matched inside an ordinary
  sentence).
- CF1_WRONG_COFFEE on a coffee whose tool reference the grader cannot map (off rotation or sealed).

Anything else counts. The report shows raw and adjudicated counts side by side with the flagged
sentences.

## Exclusions

A held-out conversation is excluded only for a harness failure before any model call, or a scripted
user turn that is incoherent for every arm. Results are reported with and without exclusions.

## AE13

Whatever ships must ask which coffee (not guess one) on AE13 and on the held-out direct-chat
conversations with no coffee named: checked on every run of those conversations.

## Judge fact sheet: one line added before any held-out call

During tuning both judges marked correct one-click grinder moves as errors ("4.2 to 4 is not one click",
"4.6 is not an Ode setting") because the fact sheet never said how the dial is labelled. From the
held-out run on, the fact sheet every judge sees carries one extra factual line describing the Ode Gen 2
marks and the Breville dial direction. It is the same for every arm.

## Arms frozen (after tuning on suites A and B only; 2026-12-08)

- control: production as merged (gpt-5.6-luna, medium, production prompt plus notes).
- p56fix: production plus one extra notes line (direct-chat rule).
- l6v9: gpt-6-luna, low effort, richer prompt version 9 with its tool wording.
- l6v9m: the same prompt and tool wording, gpt-6-luna at medium effort.
- l56v9: the same prompt and tool wording on gpt-5.6-luna at medium effort.

Tuning evidence when frozen: version 6 of the prompt scored 8.74 (low), 8.78 (medium) and 8.35 (5.6 Luna)
against 7.67 for control on the 40 tuning conversations, one run each. Versions 7 to 9 changed wording only
(coarser direction, sentence openers, one example) and were run but not judged. Version 9 at low effort ran
80 tuning conversations with no failed turn and no catastrophic flag; at medium effort one turn hit the
900-token cap.
