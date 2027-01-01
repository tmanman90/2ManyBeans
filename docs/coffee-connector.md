# Pour coaching and private Coffee access

A saved brew carries its own dose, plan and measured results. A recipe can change later.
Open Tasting, find the brew, and ask Ruphus about that cup. The connector is optional.

## Reading the clock

- **Reached** marks the scale alert. It can trigger just before the target weight. Water can still be pouring.
- **Settled** estimates when the weight leveled off. A scale cannot measure when water leaves the dripper on a combined setup.
- **Lifted** marks a confirmed tap. A timer stop alone cannot establish when someone lifted the dripper.
- A pace tip uses reliable scale readings. Missing data, interruptions and pauses can rule out a tip.
- A repeated pattern needs at least three matching cups. A different dose, brewer size or pouring schedule changes the comparison.

For example, a 1:18 alert and 1:43 lift give 25 seconds. A 1:19 plateau gives about 24 seconds.
A planned 1:34 lift leaves 16 seconds after the alert. None of those intervals measures pour duration.

## Connect only when you want to share real data

The read-only pilot starts disconnected. No connection is needed for coaching in 2manybeans.
An app with a key can read your beans, saved recipes, cup details and linked reviews for up to 30 days.
Grok may share account connectors across bots. A private bot name does not isolate a connected journal.

1. In 2manybeans, open Settings, then Coffee access. Enable AI features if you want to share those records.
2. Name the connection for the receiving account. Create a read-only key and verify your account if prompted.
3. In Grok Bot, use Connect apps, Add a custom connector, Remote HTTPS, then Grok Bot’s computer.
4. Set the server URL to `https://2manybeans.vercel.app/api/coffee-mcp`. In HTTP headers, add `Authorization`.
5. Copy the authorization header from the app. Paste the whole value into that private field. It already includes the Bearer prefix.
6. Leave the key out of chat, screenshots, tickets and bot instructions. Close its one-time display. Revoke and replace a lost key.
7. Verify a known day with two cups. Make sure Grok asks which cup you mean. Check its lift and rating against Tasting.

Use Settings, Coffee access, Revoke to end the grant. Refresh the connector list or reconnect after a key change.
Remove the external connector too. Revocation blocks new reads. It cannot remove already delivered messages.

## What to try

- “Which V60s did I brew yesterday with 15 grams? Use Los Angeles time.”
- “On the later cup, what did I rate it? Was pour three fast or did I just lift late?”
- “Do I keep doing that on this recipe? What should I practice on the next pour?”
- “Compare that brew with my saved card today. Preview the 20 g version without changing anything.”
- “What did Mameya actually say about water left on the bed?”

## Read contract

| Tool | Purpose |
| --- | --- |
| `get_connection` | Check expiry, inputs and supported preview methods before using a cached tool list. |
| `list_coffees` | Find active, sealed or finished coffee. A jar means its current occupant. |
| `list_brews` | Resolve an exact local calendar date with an IANA time zone. Follow every continuation before selecting. |
| `get_brew` | Read one cup, its historical plan, timing evidence, pace, comparable results and linked review when available. |
| `get_saved_recipe` | Check the current hot card separately. |
| `preview_recipe` | Scale a supported saved recipe, generate a default, or request a specific shop method. |
| `shop_guide` | Read the same curated shop guidance as Ruphus. |

Use the exact references returned for this connection. They cannot be transferred between grants.
Hot previews cover V60 02, Switch 03, Kalita Wave 155 and 185, and SD1.
Some methods and doses work on only one brewer. Respect errors on unsupported or customized cards.
A Wave lift can depend on flow. An open valve or finished timer does not count as a lift.
This release has no import, edit, upload, delete or commit tools.

## Operations

The hosted endpoint uses stateless Streamable HTTP POST. It requires the production hostname and a dedicated bearer.
Set the server-only `COFFEE_MCP_OWNERS` to comma-separated SHA-256 hex digests of approved Firebase UIDs.
A missing or empty allowlist disables reads and issuance. Preview hosts require their own `COFFEE_MCP_ORIGIN`.
Production uses the canonical Vercel origin. Keep server policy and grant credentials out of the web build.
Only the signed-in account can issue or revoke its grants. Issuance requires authentication within the last ten minutes.
Each request checks the connection, account and AI consent. Losing access does not remove previously delivered results.
Record handle signatures bind the grant. Continuations bind the filters too. Tool results are bounded to 15 KiB.
The top-level `coffeeConnections` collection belongs to the server. Never grant Firestore client access.
Revoked or expired keys no longer work, independently of database cleanup. Account deletion removes connection documents.

### Verify locally

Use the [local demo emulator setup](qa/2026-12-26-ruphus-live-barista.md) with project `demo-ruphus-counter`.
Run without production credentials. Use Auth on loopback port 59115 and Firestore on 58115.
Install the local Chromium and WebKit browsers for Playwright. Run each command from the repository root.

```sh
node --test scripts/brew-lift.test.mjs scripts/ruphus-journal.test.mjs scripts/ruphus-coffee-reader.test.mjs
node --test scripts/coffee-reader.emulator.mjs
node scripts/coffee-access-browser.mjs
npm test
npm run build
```

On release, verify an anonymous valid JSON-RPC POST receives 401 and a native Settings preflight succeeds.
Check the production web alias and the Capgo production bundle separately. Do not create a personal key for testing.
Use a disposable synthetic host for external client checks. Disconnect and remove it afterwards.

### Roll back

For one connection, revoke it. For the pilot, clear the allowlist and redeploy the canonical server.
Verify refusal with the previous client. Preserve user journals and revoke affected grants before restoring access.
Roll back the web deployment and Capgo channel separately if necessary. Recheck both after rollback.
