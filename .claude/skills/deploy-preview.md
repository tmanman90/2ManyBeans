---
name: deploy-preview
description: Deploy Coffee Hub to a preview/dev-only channel — Vercel preview URL (web) + Capgo dev channel (iOS). Use when user says /deploy-preview, "deploy preview", "deploy to dev", "push to dev channel", "test deploy", "preview deploy". This does NOT affect production users.
user_invocable: true
---

# Deploy Coffee Hub to Dev

Deploy to dev-only channels so Tal can test new features without touching production users.

## Steps

Run from the project directory `/Users/talmeltzer/Documents/VIBE CODING/Coffee-App-Build`:

### 1. Build and deploy web preview (Vercel)
```bash
cd "/Users/talmeltzer/Documents/VIBE CODING/Coffee-App-Build" && npm run build && npx vercel 2>&1
```
(Note: no `--prod` flag — this creates a preview URL, not production.)
If Vercel refuses the upload for having over 15,000 files (`.worktrees/` and untracked research count), deploy a clean `git archive <commit>` export with `.vercel/project.json` copied in (lessons.md, "Vercel deploy file limit").

Report the preview URL back to Tal. He can open it on his phone's Safari.

### 2. Build and push iOS OTA to the DEV APP (Capgo)
The dev app is a SEPARATE app from production: "2manybeans Dev", `com.talmeltzer.coffeehub.dev`, its own Capgo app and `dev` channel. Nothing sent there can reach `com.talmeltzer.coffeehub`. It takes Capgo updates from TestFlight build 46 on (2026-11-22). Only native changes (a plugin, `Info.plist`, Swift, `capacitor.config.ts`) need a new Dev TestFlight build.

**a. Dev server.** The dev app calls `https://twomanybeans-swaps-api.vercel.app` (Vercel project `twomanybeans-swaps-dev`), not production. If `api/` or anything it imports from `src/` changed since that server was last deployed, update it first, or new app code talks to an old server. Check its age with `npx vercel inspect twomanybeans-swaps-api.vercel.app`. Write down the deployment URL it shows: that is the rollback.
1. `git archive` the commit into an empty folder, with `.vercel/project.json` set to that project (ids in `docs/plans/2026-11-25-001-agent-sealed-shelf-handoff.md`).
2. `npx vercel deploy --yes` there. Never `--prod`.
3. `POST /api/openai` on the new URL with `Authorization: Bearer x.y.z` must answer `401 {"error":"Invalid or expired token"}`. An HTML page means it is still building. A 500 means stop.
4. `npx vercel alias set <new-url> twomanybeans-swaps-api.vercel.app --scope tmanman90s-projects`

**b. App bundle.** From a clean checkout of the commit, linked to `twomanybeans-swaps-dev` as above, so the Firebase values match the dev server:
```bash
npx vercel env pull .vercel/dev-build-values --environment=preview --yes && grep -E '^VITE_[A-Z0-9_]+=' .vercel/dev-build-values > .vercel/dev-vite-values && set -a && . .vercel/dev-vite-values && set +a && rm -f .vercel/dev-build-values .vercel/dev-vite-values && export VITE_RUPHUS_API_BASE=https://twomanybeans-swaps-api.vercel.app && rm -rf dist && npm run ship:dev:ios
```
Never replace `ship:dev:ios` with a raw Capgo upload. It locks the app ID and channel, names the bundle, stops on a failed build or a native mismatch, and checks the channel at the end. Never point the app at a `2manybeans` preview: those sit behind Vercel login, and a different backend breaks sign-in (lessons.md, "Dev backend auth").

The phone downloads the bundle while the dev app is open and switches to it when the app goes to the background: open it, wait about 30 seconds, go to the Home Screen, open it again.

### 3. Summary
After both complete, report:
- Web preview: <preview URL from Vercel>
- iOS: OTA bundle pushed to Capgo `dev` channel
- Reminder: Only the 2manybeans Dev app pulls this bundle. Production users are unaffected.

### Error handling
- If Vercel deploy fails, still attempt Capgo push (and vice versa)
- If Capgo upload fails with auth error, remind user to check `~/.capgo` API key
- Report any failures clearly

### Options
- If user says "deploy-preview web only" or "vercel only", skip step 2
- If user says "deploy-preview ios only" or "capgo only", skip step 1
- Do NOT bump the version number for dev deploys (keeps production version clean)
