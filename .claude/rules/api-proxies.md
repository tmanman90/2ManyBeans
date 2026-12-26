---
paths:
  - "api/**/*.js"
---

# API Proxy Conventions

Four Vercel serverless proxies. Each follows the same pattern:

## Error Handling
- Forward the REAL error status and message from the upstream API. Never return a generic 500.
- Every proxy has `maxRetries: 2` server-side via the SDK.

## Model Fallback Chains
- `/api/claude` and `/api/claude-stream`: `claude-sonnet-5-5` (thinking `between_tools`, effort low; it rejects `disabled`), `claude-haiku-5-5` fallback on 429/529 (thinking `disabled`). Params come only from `buildClaudeParams` in `api/_lib/claudeShared.js`. A refusal with no text streams one plain line (`refusalNotice`).
- `/api/openai`: callers name a GPT-6 model and `reasoningEffort`; `gpt-5.4-mini` fallback on 429/529 (effort dropped). `webSearch: true` uses the Responses API `web_search` tool and returns `sources`. Metered with `aiScans` (free 3) for the bag scan; everything else is Pro.
- `/api/gemini`: `gemini-4-hydrogen` with `thinkingLevel` (thinking tokens count against `maxOutputTokens`, so cap 4000); `gemini-2.5-flash` default for note summaries.
- `/api/product-shot`: OpenAI `images.edit`, `gpt-image-2.6-sunburst`, quality medium.
- `/api/aiden`: pushes brew profiles to Fellow; the recipes themselves come from `/api/openai` on `gpt-5.4-mini`

## Proxy-Specific Options
- OpenAI proxy supports `responseFormat` (json_object), `reasoningEffort`, `webSearch`
- Gemini proxy supports `tools: [{ googleSearch: {} }]` for search grounding and `thinkingLevel`
- Aiden proxy is two-step: researchBean() then generateAidenRecipe()

## Client-Side Retry
All client helpers (`src/lib/claude.js`, `src/lib/openai.js`, etc.) retry 2x with exponential backoff and return user-friendly error messages on failure.

## Plan Check
`/api/plan` is not a proxy: it returns `{ pro, ultra, checkedAt }` for the signed-in user, or 503 when RevenueCat can't answer. The website calls it (through `SubscriptionContext`) only when the saved plan looks lapsed.
