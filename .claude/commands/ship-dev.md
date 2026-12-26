---
description: Ship Coffee Hub to dev-only. Vercel preview URL + Capgo dev channel (only Tal's iPhone).
---

Execute the `deploy-preview` skill from `.claude/skills/deploy-preview.md`.

This is a DEV-ONLY deploy. It will:
1. Build the web bundle and push to Vercel as a preview (no `--prod` flag) → unique preview URL
2. Update the dev server if needed, then send the iOS bundle to the separate 2manybeans Dev app through Capgo (`npm run ship:dev:ios`)

Production users are NOT affected.

Follow the steps in `.claude/skills/deploy-preview.md` exactly. Do NOT bump the version number; use a unique timestamped dev bundle label instead.
