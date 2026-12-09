# Design: single-workspace mode

Builds on #2 (`workspaces`, `workspace_members`, `mycrm_app`), #3 (`sign_in_with_identity`, callback error codes), #5 (sign-in page message map) and #6 (invitation links, accepted through `accept_invitation`, which never creates a workspace).

## Decisions a builder could get wrong

- `MYCRM_MODE` is read once in `main.ts` and passed to the app as a dependency, so tests set it without touching `process.env`. An unknown value throws before `serve`.
- The API sets `select set_config('app.mode', $1, true)` in the same app-role transaction, right before `sign_in_with_identity`.
- **Unset mode fails closed.** The function's first statement reads `current_setting('app.mode', true)`; when it is null, empty or not `single` or `multi`, it raises `using errcode = 'P0001', message = 'mode_not_set'` before any read or write, for members and new identities alike. A caller that forgets the mode, such as a later sign-in provider (#18) or a test helper, gets an error, never open sign-ups (CLAUDE.md rule 7).
- Exactly one TypeScript function calls `sign_in_with_identity`: `signInWithIdentity(client, mode, identity)` with `mode` a required parameter, which runs the `set_config` and then the function. The callback of #3 is changed to use it; no other code calls the SQL function. A later sign-in provider (#18) must call this wrapper, so it cannot forget the mode.
- Migration: `create or replace function public.sign_in_with_identity(p_provider text, p_subject text, p_email text, p_name text)` with the same signature and return type as #3, keeping `security definer`, `set search_path = ''` and its grants. A signature change would need `drop function`, which is destructive SQL; do not change it. New body: first the mode check above; then, when the identity's user has a membership, return as before. When a workspace would be created and `current_setting('app.mode', true) = 'single'`: `perform pg_advisory_xact_lock(hashtextextended('mycrm:single-workspace', 0))`, then if any row exists in `public.workspaces`, `raise exception using errcode = 'P0001', message = 'signups_closed'`; otherwise create the workspace and the `admin` membership as #3 does.
- The callback maps that exception to `/sign-in?error=signups_closed`; the exception rolls back the transaction, so no user, identity or workspace is left behind and no session is created.
- Invitation sign-ins call `accept_invitation` (#6), not this function, so they work in both modes.
- Migration number: `NNNN_single_workspace_mode.sql`, where NNNN is the next free number on main at build time; the pack's migration check requires it to be above main. The body must start from the `sign_in_with_identity` that is on main at build time (from #3), so it keeps every rule of #3.
- Docker Compose: `MYCRM_MODE: ${MYCRM_MODE:-single}` on the api service.

## Changes to earlier code

- #3 `google.ts` callback step 5: calls `signInWithIdentity(client, mode, ...)` instead of the SQL function directly, maps `signups_closed` to `/sign-in?error=signups_closed` and `mode_not_set` to `/sign-in?error=unavailable`; every other step stays as it is. The invitation branch from #6 is not touched.
- #3's database tests that call `sign_in_with_identity` directly (WSP-15 to WSP-18) set the mode first, through `signInWithIdentity(client, "multi", ...)` or `select set_config('app.mode', 'multi', true)` in the same transaction. Only the setup changes; no assertion is removed or relaxed. Any other suite on main at build time that calls the function directly (for example #10's WSP-80 first sign-in) gets the same setup line in this change; a suite that lands later sets the mode itself.
- `apps/api/src/app.ts` and `apps/api/src/main.ts`: `main.ts` reads the mode with `readMode(process.env)` before `serve` and passes `mode` in the `workspaces` deps; `createApp` takes it as an optional dep defaulting to `multi`, so existing tests that build the app stay valid.
- #5 `SignInPage.tsx`: one entry added to the message map. #25 also adds entries (`invite_invalid`, `invite_email_mismatch`); either change can land first, and the one that lands second adds its entries to the map on main.

## Access

- Read: `sign_in_with_identity` (security definer) checks whether any workspace exists; `mycrm_app` gains no read.
- Write: unchanged from #3; the function only refuses one more case.
- Filter: none; "any workspace on this server" is the point in `single` mode.
- Volume: one `exists` query per new sign-up.
- Access columns: none added; the first user's `admin` membership is set by the function, as in #3.

## Wiring

- Forms: none new. The sign-in page message map of #5 gains `signups_closed`.
- Navigation: a refused sign-in redirects to `/sign-in?error=signups_closed`; a first sign-up goes to `/` as in #3.

## Data model

No new table or column. The migration replaces the body of `sign_in_with_identity` (same signature, grants and `security definer`). Existing rows are untouched; a server already holding several workspaces that switches to `single` keeps them and simply closes new sign-ups.

## Contracts

- New callback error code `signups_closed` (sign-in page message from #5's map).
- New environment variable `MYCRM_MODE` (`single | multi`), named in `.env.example`.

## Failure modes

- Unknown `MYCRM_MODE`: the API does not start.
- Database error during the check: the transaction rolls back and the callback answers `unavailable` as in #3; nothing is created.
- `app.mode` not set by a caller: the function raises `mode_not_set` and nothing is created (WSP-76); the callback maps it to `unavailable`. The API always sets it, which the WSP-73 callback test proves.

## Alternatives

- Checking "any workspace exists" in the API before calling the function: needs a read across workspaces that `mycrm_app` cannot do under RLS, and a separate race guard.
- A new function parameter: changes the signature, which needs a destructive `drop function`.

## ADR impact

Follows ADR-0001 (one product, hosted and self-hosted from the same code, Docker Compose). No new ADR.
