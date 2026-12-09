# Docs to update

- `docs/platform-notes.md`: add "`/api/v1/*` skips the session middleware and authenticates with agent tokens in its own router; a new v1 route must sit behind that middleware and be added to `openApiDocument`."
- `docs/platform-notes.md`: add "The `/api/v1` rate limit is per process and in memory; revisit before running more than one api instance."
