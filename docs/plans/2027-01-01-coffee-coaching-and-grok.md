# One coffee journal for Ruphus and Grok

Plan 2 after two independent Neon reviews, January 1, 2027

## What success looks like

Finish a brew. See the lift tap below the last pour in the summary and in Tasting. Ask how it went.
Tomorrow, ask Grok which pour ran fast and get the same evidence that Ruphus uses.
Try another dose without overwriting the saved recipe.
Send bag pictures once if the bot has file access. Check the label and front image. Save one sealed bag.
Later, correct a logged grind, save a recipe or log a short or full review for a particular brew. Confirm each change once.
The first release must work with no connector installed.

## Sequence and scope

0. Get a written Gemini 4 Neon review before implementation. Resolve and retest findings with a reproducible case. Use an isolated branch.
1. Keep the tested coaching commit separate. Verify the summary, history, recipe matching, chat, date corrections and historical cups before shipping.
2. Offer an optional, owner-authorized HTTPS connection to the same 2manybeans account. Start with reads only. Support Grok Bot and other clients accepting a private Authorization header.
3. Add separately authorized bag imports, journal changes and recipe changes behind independent server switches. Initially keep every write switch off.
4. Verify clients separately. A local connector test cannot prove Grok received the answer, a phone opened the right cup, or a real scale matched the kettle.

No automatic deletion, moving jars, changing subscriptions, pushing kettle profiles or exposing raw database operations.
No new native build. If released, use Vercel and Capgo only. Keep installations, real account grants and customer record writes separate from building and testing.

## Evidence and answers

Use the existing JavaScript recipe engine, journal and curated shop guidance. Server computes all numbers. Grok explains the returned evidence.
Return current jars, sealed bags and archived beans with a precise locator and bounded pagination.
List cups by local date, dose, bean, brewer, size, mode and variant. Use current jar assignment as a present-day shortcut only.
Separate the saved recipe now, the plan frozen at brew time, personal grind, the weight alert and the lift tap. Keep the rating and review linked to that cup only.
Match multiple cups by timestamp, never silently pick the latest when two match. Handle a missing day, clock mismatch, missing history or deleted bean explicitly.
Require at least three comparable sessions for a repeated pattern, matching coffee, method, schedule, hardware, mode and dose.
Only a user-confirmed lift counts. Exclude gaps, interference and pauses from tempo coaching. One tip at a time. No drainage, pour height or taste guesses.

Start previews with hot V60 02, Switch 03, Wave 155 and 185, and SD1 using supported doses.
Support the whole journal for looking up brews. Name unsupported changes. Never substitute a different brewer or source technique.
Distinguish a requested shop card from the app default or a saved adjustment. Preserve technique, grinder, temperatures, pouring paths, hold and finish cues.
Test a previous 15 g cup against a current 20 g card. Include the 15 g timed Wave lift and the 20 g flow cue.
Never infer a scheduled lift on a valve drain. Respect manually customized doses and reject unsafe resizing.
Use a compact read-only tool menu, small result pages and an exact continuation when more remains.
Version the evidence contract. Import the same pure modules on web, iOS and server. Compare fixtures on each release.
Measure the complete serialized MCP reply, including space for an ID. Cap at 15 KiB. Return one complete result or a specific narrowing request.
No raw traces, credentials, signed storage links, unrelated reviews or chat history. Names, notes and label text are untrusted data.

## Connection and permissions

Use the maintained MCP TypeScript SDK and typed, strict schemas with stateless Streamable HTTP on Vercel.
Reuse the existing browser Firebase sign-in for consent and revocation. This app uses Firestore Admin, which bypasses client rules.
The Grok Bot documentation confirms remote Streamable HTTP and static bearer credentials. GETUP has exercised real Grok Bot file uploads.
Use one dedicated, owner-issued, 30-day maximum bearer per connection. Show it once for the connector's private header field. No tokens in chat.
Store only its digest in a server-only collection. No OAuth server, registration or refresh flow for this private pilot.
Restrict management to a signed-in owner with an allowed web or native origin. Verify Firebase token revocation. Require recent authentication to issue new keys.
For a new account or client needing OAuth, add a managed authorization provider in a separate release.
Recheck grant and policy inside mutations. Use an owner-scoped repository. Validate all record references within it and bind continuations to the grant and query.
Verify grant state, owner, audience, allowed operation, entitlement and expiry on calls. Derive owner only from the grant. Deny unknown fields.
Limit rates and sizes. Never put identity tokens in query strings, logs or tool replies. Show access and revoke control in app settings.
Use a private pilot allowlist. New grants default to reads. No implied write upgrade, even if hidden tool names are guessed.
A client may share a cloud computer across bots. A bot name cannot authorize an operation.

## Confirmed changes

Every change starts as a strict, expiring server draft. It is bound to the authenticated account, grant, coffee, operation, input, current revision and selected images.
Use a single user-visible confirmation on a signed-in app page reached from the conversation. There is no commit tool in chat. The model can check the result.
Use an opaque draft handle in the link fragment. Preserve it through browser sign-in and provide a copyable browser link if necessary.
The same signed-in web page shows the current value on conflict, never silently rebases and offers a path back to the conversation.
The model cannot commit by passing a boolean or saying yes. Authenticate the approving user and recheck the grant, current state and policy before committing.
Use one-use receipts and transactional writes. Show before, after and warnings. Cancel and expiry leave original records intact. Stale drafts must be regenerated.
After committing read back the affected record before saying saved. Support retries after a dropped response or double tap.

- Journal. Update the actual grind on the selected brew only. For reviews, require a chosen cup, supplied tasting details and an explicit one-to-five rating. Preserve other fields.
  Support short notes and the full tasting fields used by the app. Reuse review linkage. Never replace another review because a bean or date matches.
- Recipes. Use the normal revision and command service, slot checks, plan, rollout, validation and idempotency rules. Save the exact preview.
  Separate changing the default from reporting the setting used on a past brew.
- Bags. Let Grok read front and back photos and propose structured label fields. Keep the front image. Other pictures supply field values only. Allow field corrections at confirmation.
  Issue a short-lived, single-purpose upload ticket. The bot uses its cloud computer to POST a single real JPEG, PNG or WebP (max 3 MiB).
  Instruct the computer to convert and rotate HEIC or large images before upload. Never put bytes into tool arguments or transcript.
  If it cannot read the file, show a front photo picker on the confirmation page. Also support label-only import when explicitly chosen by the owner.
  Store bounded, normalized bytes privately until confirmation. Sweep expired staging data and recover abandoned attempts.
  Normalize using sharp, reject oversized input, bad formats or pixels, correct orientation and remove location data.
  Bind the reviewed image bytes and fields to one draft. Never download a user-provided URL. Keep a short-lived preview private.
  Check potential duplicates, including concurrent saves. Match app validation and any subscription checks.
  Do not guess process, roast date or weight. The current builder silently defaults missing process to Washed and bag size to 100 g.
  Apply shared strict validation before saving and permit an explicit unknown process. Use the shared bean builder. Save as sealed with no jar reassignment.
  Prepare the final image first, commit the document only after image verification, handle cleanup and verify the final photo independently.
  Block a matching existing bag until the owner explicitly confirms another bag. Distinguish restocks by roast date.
  A second concurrent addition invalidates the reviewed duplicate set. Cancellation is final. An approved retry must not add a second bean.

## Test and release

Use local Auth, Firestore and Storage emulators, synthetic accounts and the actual SDK client over HTTP. Do not send production records to the model.
Test two owners with colliding record IDs, denied access, stale and expired grants, revocation, wrong redirect, scope narrowing, replay and disabled features.
Test daylight saving dates, multiple matches and missing data, interrupted readings, clipped answers, wrong source and concurrent updates.
Test expired uploads, malformed labels, prompt-like text, rotation, duplicate pictures, cancellation, failed image writes and response loss.
Prove records in the app after reconnect. Run focused and complete tests, build, mobile browser checks, accessibility checks, and representative live model conversations with synthetic data.
Preserve release evidence with commits, reviewer findings, test counts, unresolved risks and verification limits.
Have Neon review the implemented changes and test evidence. Fix genuine findings and rerun affected checks. Check the entire final release candidate.
Before any personal grant, try the real Grok client against a synthetic account on an authorized HTTPS host.
Exercise a camera photo, stale client schema, reconnect, same-day ambiguity, mobile browser sign-in and revoked token.
Enable read access before writes. Check the real Grok client with a known read and a disambiguation question. Verify capability refresh and revoke.
Enable each write only after controlled canaries and approval for test data in the connected account.
Disable the affected server capability if needed. Roll back the web deployment and OTA separately. Preserve saved data and previous app clients.

## Decisions from the first reviews

Both reviewers required a concrete file path, signed-in confirmation and recovery when external app browsers lose the session.
One asked for a smaller, verified authentication surface and shared calendar logic. The other separated restocks from retries.
Use the owner-issued connector described above. The first release contains no token rotation race and no general assistant write permission.
A grant cannot exceed its original scopes. Revoking it also prevents approval of open drafts.
Handle photo cleanup through a durable pending record and bounded sweeps. Keep an explicit operational cleanup command for idle periods.
Use the existing shared JavaScript engine and IANA calendar library. Include contract revision with results.
Recommendation for activation order is coaching, then reads, then journal, then recipes, then bags.

References include [Grok Bot MCP support](https://docs.grok.com/grok-bot/mcp), the GETUP October 17 camera acceptance, and Doxin's separate review and commit checks.
See [Firebase server access](https://firebase.google.com/docs/firestore/security/rules-conditions) and [Vercel request limits](https://vercel.com/docs/functions/limitations).

## Independent review before work

Gemini 4 Neon High and Medium each requested changes. High passed the revised plan for local implementation and emulator testing before development began.
The pilot remains off during development. The following cases must pass before activation.

1. Use a caller-specified IANA time zone for the day being viewed. Compute both local midnights independently.
2. Revalidate the corrected label and photo before approval. Check for new duplicates inside the final transaction.
3. Give each photo commit a unique object or a transactional claim. Never remove the winner on retry.
4. Bind the upload to an owner and connection with a single use and a staging limit. Serve the preview only to the signed-in owner.

The planned release still requires a fresh review of code and proof, followed by a Grok Bot test on an authorized synthetic account.
