# Coffee Hub

Personal specialty coffee inventory + tasting tracker. PWA hosted on Vercel with Firebase backend.

## Project-Specific Notes
- **CLAUDE.md**: Update when project structure, conventions, or tech stack change
- **lessons.md**: Add a bullet after any painful debugging session or gotcha, then follow the sort rule in `~/Dropbox/Claude Code Work Hub/coding/README.md` (a lesson that would bite another app also gets a Hub index line and a check of that app)
- **CODING_STANDARDS.md**: the shared standard for all of Tal's apps (a copy of the Hub page; edit the Hub page, not the copy)
- **Shared skills**: `xcodebuildmcp-cli` lives once in the Hub (`.claude/user-scope/skills/`) and loads in every session; this repo no longer carries a copy. (`rip-it` was retired 2026-11-14; `/loop-prompt` and `/sol-review` cover unattended builds and review.)
- **PRD.md**: Update only when feature specs actually change
- Don't update MDs for routine changes. Keep files concise.

## Tech Stack
- React 19 + Vite + Capacitor 8 (iOS native app)
- Multi-model AI architecture (models from the 2026-11-24 blind eval, `docs/plans/2026-11-24-002-ai-after-review-list.md`):
  - Anthropic Claude Sonnet 5.5 — general chat and Professor Ruphus bean stories; Haiku 5.5 — Claude 429/529 fallback
  - OpenAI GPT-6.2 Sol — bean photo scanning; GPT-6.1 Terra — chat web search, recommendations, hand-brew recipes; GPT-6 Luna — tasting coach, bean research
  - OpenAI GPT-5.4 Mini — Aiden brew recipes, tasting score extraction, OpenAI fallback; GPT-6 Luna, effort medium, own prompt (`api/_lib/ruphusPromptGpt6Luna.js`) — Ruphus agent (owner-only; GPT-5.6 Luna kept as the rollback profile)
  - Product Shot uses U²-Net for the outline. Studio relights the photographed package or places one matching sticker on a blank pouch. All lettering comes from the photo. See [Studio QA](docs/qa/2027-01-01-studio-product-shot.md).
  - Google Gemini 4 Hydrogen — web search enrichment (with Reddit), chat image analysis; Gemini 2.5 Flash — note summaries
- Firebase Auth (Google sign-in) + Firestore (real-time sync)
- PWA with service worker for web, Capacitor for iOS native
- Native plugins: Camera, Haptics, StatusBar, Keyboard, SplashScreen

## Project Structure
```
api/
  aiden.js              # Fellow Aiden profile push proxy
  claude.js             # Anthropic proxy (Sonnet 5.5 → Haiku 5.5 fallback)
  plan.js               # The user's plan, asked from RevenueCat (the website has no SDK)
  gemini.js             # Google proxy (Gemini 4 Hydrogen + search grounding)
  openai.js             # OpenAI proxy (GPT-6 family, Responses API web search, metered bag scan → GPT-5.4 Mini fallback)
docs/
  prds/                 # Feature PRDs (planning docs)
  data/                 # Data files, analysis results
  plans/                # Implementation plans
src/
  main.jsx              # Entry, Firebase init, auth gate
  App.jsx               # Tab shell
  firebase.js           # Firebase config
  hooks/useAuth.js      # Auth state
  hooks/useAppData.js   # Firestore CRUD (beans + tastings)
  tabs/                 # RotationTab, InventoryTab, TastingTab, ChatTab, ArchiveTab
  components/           # StarRating, AddBeanForm, Badge, SlotPicker, AidenModal, ProfessorRuphusSlideUp, SpiderChart
  lib/peakStatus.js     # Peak window calculations
  lib/roasterProfiles.js
  lib/recommendations.js
  lib/claude.js         # Claude API helpers — tasting coach + chat (client-side retry + friendly errors)
  lib/gemini.js         # Gemini API helpers — bean scanning + web search enrichment + image description
  lib/openai.js         # OpenAI API helpers — client-side retry + friendly errors
  lib/professorRuphus.js # Professor Ruphus story generation (GPT-5.4) + tasting score conversion (GPT-5.4 Mini)
  lib/aiden.js          # Aiden brew profile (GPT-5.4): researchBean() + generateAidenRecipe() + pushToAiden()
  lib/brewLiveActivity.js # Brew timer Live Activity + step notifications (native: ios/App/App/BrewActivityPlugin.swift, ios/App/BrewActivityWidget/)
  styles/theme.js       # Color palette
```

## Assets
- All images go in `public/images/` — nav icons, illustrations, jar art, etc.
- App icons (favicon, PWA) go in `public/` — `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`, `favicon.ico`
- Never save generated images to other directories. Move them to the correct location immediately.

## Key Conventions
- All dates are ISO strings (`"2026-02-21"`)
- Bean statuses: `ACTIVE` | `SEALED` | `FINISHED`
- Jar slots are 1, 2, or 3 (numbered storage jars for active beans)
- Recipe slots (`aiden`, `v60_hot`, `v60_iced`, `kalita_hot`, `kalita_iced`, `espresso`, `sd1_hot`) live in one registry, `src/lib/brewSlots.js`, shared by src and api. Its helpers throw on an unknown slot or brewer; never fall back to V60 (`scripts/ruphus-v60-fallback-guard.test.mjs`). Chemex, AeroPress and French press have no slot (`SLOTLESS_DEVICES`): their recipes save straight to the bean, never through the recipe command
- Recipes store Celsius. Every screen shows temperatures and recipe text through `useTemperature()` (`src/lib/temperatureUnit.js`): the Settings choice `preferences.temperatureUnit`, or the phone's region until one is made. Never print `°C` directly
- Paid features are gated with `await requirePlan({ feature, promote })` from `src/hooks/usePaywall.jsx`, never a bare `!hasPro`: `hasPro` is also false while the plan is loading. Plan rules live in `src/lib/planStatus.js`
- Suprima SD1 (`sd1`, hot only) runs only from its source records (`src/data/manualSources/sd1.js`, default Koffee Mameya) via `src/lib/sd1Generation.js`: no adapter, no LLM, never mirrored into the flat `handBrewRecipe` field, timing not learned yet
- Roaster profiles auto-detected by fuzzy name match, fallback to default specialty light profile
- Add Bean flow: multi-photo gallery (1-3) → Gemini vision scan → search grounding enrichment → review. Alt path: manual entry → AI Fill triggers same research.
- Bean data model includes enriched fields: altitude, region, farm, roastLevel, cupScore, brewingRec, sourcedBy (all optional, filled by scan + research)
- The user (Tal) is a novice taster — all AI tasting interactions must use step-by-step coaching with scaffolded options, never vague open-ended questions
- Onboarding is a 13-screen flow in `src/components/onboarding/` (OnboardingFlow state machine + screens/R01..R13b). Gate 5 in `main.jsx` mounts it via a single lazy chunk. User answers live on `profile.onboardingAnswers` (Firestore field, additive), with `completedVia` ∈ {paywall|maybe_later|skipped_paywall} and `postCompleteAction` ∈ {scan|manual_add|none}. Live prefs still live on `profile.preferences` — never duplicated. Terminal commit is a single atomic `setDoc(merge:true)` via `completeOnboarding(answers)` or `createProfile` for fresh users
- See `.claude/rules/` for path-scoped details on API proxies, AI model routing, and iOS layout

## Reference Files
- **`PRD.md`** — Full product spec: data model, all features, Firebase schema, architecture, UI/design details
- **`coffee-app.jsx`** — Working React prototype with all features implemented (reference implementation for all UI and logic)
- **`docs/prds/`** — Feature PRDs (historical planning docs for individual features)

## Environment Variables
```
VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID,
VITE_FIREBASE_STORAGE_BUCKET, VITE_FIREBASE_MESSAGING_SENDER_ID, VITE_FIREBASE_APP_ID,
ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY,
FELLOW_EMAIL, FELLOW_PASSWORD
```

## Deploy
- **Web**: Vercel from GitHub. `vercel` CLI to deploy. PWA via manifest.json + service worker.
- **iOS**: `npm run cap:sync` builds for native, `npm run cap:open` opens Xcode. `ios/` is gitignored (regenerated by cap sync).

## Build Commands
- `npm run build` — web build (with PWA service worker)
- `npm run build:ios` — native build (no service worker, sets `CAPACITOR_BUILD=true`)
- `npm run cap:sync` — build + sync to Capacitor iOS project
- `npm run cap:open` — open iOS project in Xcode

## Testing
- **iOS QA**: `/ios-qa` -- autonomous build-test-fix loop (Karpathy autoresearch pattern). Builds Capacitor app, launches simulator, screenshots all 5 tabs, scores against binary checklist. Auto-fixes and commits on improvement, reverts on regression. Escalates after 5 failed attempts.
- **iOS Screenshot**: `/ios-screenshot` -- passive screenshot of all 5 tabs, no code changes. Use for pre-deploy verification.
- **Browser Test**: `/test-browser` -- Playwright web testing on localhost
- After completing any /ce:work task that touches files in `src/tabs/`, `src/components/`, `src/App.jsx`, or `styles/`: offer `/ios-qa` before moving to the next task
- Results log: `.claude/ios-qa-log.md` (appended each run, compounds over time)

## iOS & Platform
- iOS layout rules, safe areas, and platform branching: auto-loaded from `.claude/rules/ios-layout.md` when editing UI files
- Full reference: `.claude/skills/ios-design.md`
- Auth: `signInWithPopup` on web, `@codetrix-studio/capacitor-google-auth` + `signInWithCredential` on native
- Firestore: `persistentMultipleTabManager` on web, `persistentSingleTabManager` on native
- Brew timer Live Activity: local plugin `BrewActivity` (registered in `MyViewController`) + `BrewActivityWidget` extension (iOS 16.2+). Native only, needs a new binary; JS no-ops when the plugin is missing

## Claude Project threads

Rules for a thread started by the 2ManyBeans Claude Project (the rest is in `docs/claude-project/INSTRUCTIONS.md`).

- **Tal's word arrives through the coordinator.** Tal talks only to the Claude Project coordinator and never types in threads. A coordinator relay that says Tal asked for or approved an action and its target is Tal's approval of that action: do it, and never ask him to repeat it in the thread. Stop only for the ask-first cases in the project instructions.
