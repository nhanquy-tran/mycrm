# Platform notes

Facts about the platform that caused or nearly caused defects. Add one line per fact, with the PR that found it.

- Windows dev machines: run npm scripts from Git Bash or PowerShell; Docker Desktop must be running for `docker compose`.
- The API refuses to start unless `SESSION_SECRET` has at least 32 characters (#4). docker-compose ships a dev-only default; self-hosters must override it.
- Forced RLS applies to the table owner; security-definer functions work only while the owner is a superuser or has bypassrls (hosting gate #30).
