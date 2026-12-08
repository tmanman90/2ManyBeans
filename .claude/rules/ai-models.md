---
paths:
  - "src/lib/claude.js"
  - "src/lib/openai.js"
  - "src/lib/gemini.js"
  - "src/lib/professorRuphus.js"
  - "src/lib/aiden.js"
  - "src/lib/coffeeKnowledge.js"
---

# AI Model Architecture

Multi-model system. Each model has a specific role. Do not mix them.

## Model Assignments
Set by the 2026-11-24 blind eval (`docs/plans/2026-11-24-002-ai-after-review-list.md`). `scripts/model-swap-config.test.mjs` pins each call site.
- **Claude Sonnet 5.5** (`src/tabs/ChatTab.jsx` via `/api/claude-stream`, `src/lib/professorRuphus.js` story): general chat and bean stories. Uses prompt caching (system prompt is array with cache_control on static blocks). Haiku 5.5 is the server fallback.
- **GPT-6 Luna, effort low** (`src/lib/claude.js` tasting coach, `src/lib/beanResearch.js`): tasting coach reactions (step-by-step, scaffolded options for a novice taster, never vague open-ended questions) and bean research.
- **GPT-6.1 Terra** (`src/lib/claude.js` recommendations, `src/lib/handbrew.js` effort none, `src/lib/gemini.js` chat search with web search)
- **GPT-6.2 Sol, effort low** (`src/lib/gemini.js` `scanBeanLabel`): bag photo scan
- **GPT-5.4 Mini** (`src/lib/aiden.js`, `src/lib/professorRuphus.js` score extraction): Aiden brew recipes and tasting score extraction
- **Gemini 4 Hydrogen, thinking low** (`src/lib/gemini.js`): web search enrichment (with Reddit) and chat image analysis. Note summaries stay on Gemini 2.5 Flash.
- Every reasoning call sets its effort and a 4000-token cap: reasoning tokens count against the cap and cut replies off otherwise.

## Chat Image Routing
Images in chat go to Gemini 4 Hydrogen for vision analysis first, then the text description is passed to Claude for conversational response.

## Tasting Data Extraction
Tasting chat uses `---EXTRACT---` / `---END---` markers for structured data extraction from conversation.

## Aiden Brew Flow
Two-step GPT-5.4 Mini process with family-first classification:
1. `researchBean()`: enriches with altitude, roast level, cup-structure family, closest reference profiles
2. `generateAidenRecipe()`: generates JSON profile using family baseline defaults + research context
Research failure falls back gracefully.

## Client Retry Pattern
All client helpers use `fetchWithRetry` (2x retries, exponential backoff). Return user-friendly error messages on failure, not raw API errors.
