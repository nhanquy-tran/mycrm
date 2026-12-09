# Notes: us-1302-other-providers

## Summary

- `packages/ai/src/providers/openai-compatible.ts`: `createOpenAiCompatibleProvider` and `createOllamaProvider` (preset `http://localhost:11434/v1`, id `ollama`, no key). Maps request and response per the design; `length`, `content_filter`, non-2xx, bad bodies throw `ProviderError`; cost is `null`. A `ProviderError` from the fetch (such as `endpoint_not_allowed`) is passed through.
- `packages/ai/src/providers/endpoint.ts`: `checkEndpoint` and `createGuardedFetch` (node `https`/`http`, address rule applied to literal hosts before any socket and to every address in the connection `lookup`, no redirects, 1 MB body limit).
- Exports added to `providers/index.ts`.
- Verified by `openai-compatible.test.ts` (AIR-20, 21, 22) and `endpoint.test.ts` (AIR-25); `npm run check` and `npm run build` pass.

## Incomplete

- Task 3.1 (`.env.example`: add the line `AI_ALLOW_PRIVATE_ENDPOINTS=`) is not done: developers cannot edit `.env*` (write was denied). Someone with access must add it. Task 3.1 is left unticked.

## Test concerns

None.

## Docs to update

None.
