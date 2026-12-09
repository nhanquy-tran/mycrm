# Tasks

## 1. Tests first (each test title is its scenario title; stub fetch and stub DNS lookup, never the network)

- [x] 1.1 `packages/ai/src/providers/openai-compatible.test.ts`: AIR-20 (request and response mapping), AIR-21 (length, content filter, 500), AIR-22 (Ollama preset without authorization).
- [x] 1.2 `packages/ai/src/providers/endpoint.test.ts`: AIR-25 (`checkEndpoint` refuses http, loopback, private, CGNAT, link-local, metadata and IPv4-mapped addresses and allows them with the flag; the guarded fetch refuses a host that re-resolves to a private address with a stub lookup; the guarded fetch refuses `https://127.0.0.1` and `https://[::1]` without calling the lookup or opening a socket).

## 2. Providers (`packages/ai/src/providers/`)

- [x] 2.1 `openai-compatible.ts`: `createOpenAiCompatibleProvider` and the Ollama preset.
- [x] 2.2 `endpoint.ts`: `checkEndpoint` with `AI_ALLOW_PRIVATE_ENDPOINTS`, and `createGuardedFetch` (literal hosts judged directly, every resolved address judged inside the connection lookup, no redirects, 1 MB body limit), used by the OpenAI-compatible provider.
- [x] 2.3 Export from `packages/ai/src/providers/index.ts`.

## 3. Finish

- [ ] 3.1 `.env.example`: add `AI_ALLOW_PRIVATE_ENDPOINTS=` (name only).
- [x] 3.2 Run `npm run check` and fix all failures.
