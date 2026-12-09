# ADR-0007: One AI router for every model call

Status: accepted (2026-12-09)

## Decision
- Every model call goes through `ai.run(task, input)`. Tasks are declared once with a model tier (small, mid, large), output schema, egress description and autonomy class.
- Providers: Anthropic, any OpenAI-compatible endpoint (OpenAI, Mistral, OpenRouter), and Ollama for local models. A fake provider with recorded fixtures for tests.
- Defaults: Claude Haiku 5.5 for classify and extract, Sonnet 5.5 for synthesis; batch for backfills; prompt caching on.
- The router meters cost per workspace, enforces the monthly cap (steps down a tier at 80%, stops non-essential tasks at 100%) and writes an egress log row per call.
- A lint rule forbids importing a provider SDK outside the router.
- Egress log rows keep task, provider, model, data classes, tokens and cost, never content; they are kept 13 months.
