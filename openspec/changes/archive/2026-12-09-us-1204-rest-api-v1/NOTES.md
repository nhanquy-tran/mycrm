# Summary

- `records/contacts.ts` holds the contact/company list, get and insert logic the records routes already used; the routes now call it, and `index.ts` exports `listContacts`, `getContact`, `createContact`, `recordFailure`. A person session records person edits; an agent writer records none.
- `decisions/proposal-list.ts`: `listProposals` (reads the caller's role first; viewers or non-members get `forbidden`) and `parseProposalQuery`; the inbox route uses both (it clamps limits, v1 is strict).
- `agent-surface/v1.ts`: `apiV1Routes` (bearer auth, per-token limiter, `admit` then query in one workspace transaction), `createRateLimiter`, `openApiDocument`. Mounted in `app.ts` and `main.ts`; `roles.ts` lets `/api/v1` and `/api/v1/*` skip the session check.
- `apps/api/vitest.config.ts` excludes `v1-kit.test.ts` (a shared helper with no suite, like the other `*-kit.test.ts` files).
- Verified: `npm run check` (787 tests, including AGT-20..28 against Postgres) and `npm run build` pass. I could not run `pack-gates.sh` or `module-check.mjs` (not allowed in this step); the new code imports other capabilities only through their `index.ts`.

## Not done

- `.env.example`: add the line `API_RATE_LIMIT_PER_MINUTE=` (name only). Developers cannot edit `.env*`, so this is left for a person. The variable is optional (default 120), so `docker-compose.yml` needs no change.

# Docs to update

- `docs/platform-notes.md`: add "`/api/v1/*` skips the session middleware and authenticates with agent tokens in its own router; a new v1 route must sit behind that middleware and be added to `openApiDocument`."
- `docs/platform-notes.md`: add "The `/api/v1` rate limit is per process and in memory; revisit before running more than one api instance."
- `docs/platform-notes.md`, next to the rate-limit note: "Bearer authentication runs before the per-token limiter, so invalid secrets are not rate limited and each costs one database lookup; add an unauthenticated limit before exposing the API publicly."
