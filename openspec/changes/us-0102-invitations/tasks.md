# Tasks

## 1. Tests first (each test title starts with its requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/workspaces/invitations.test.ts` (routes with injected store and fake Google, as in #3's tests): `WSP-40 member cannot invite and unknown roles are rejected`, `WSP-41 a used link is refused`, `WSP-42 expired or revoked link is refused like an unknown one`, `WSP-42 a malformed invite parameter is refused before Google`, `WSP-43 forwarded link is refused for another email`, `WSP-46 accept fails and the invitation stays pending` (callback part: `unavailable`, no cookie).
- [ ] 1.2 `apps/api/src/capabilities/workspaces/invitations.db.test.ts` (real Postgres as `mycrm_app`, same skip rule and seeding as #2's `rls.test.ts`; these prove the checks inside `accept_invitation`, which a fake store cannot): `WSP-40 admin creates an invitation and only the hash is stored`, `WSP-41 a new person accepts and gets the invited role`, `WSP-41 a used link is refused` (function level: second call raises, one membership), `WSP-42 expired or revoked link is refused like an unknown one` (function level), `WSP-43 forwarded link is refused for another email` (function level: raises, invitation still pending, no user created), `WSP-44 re-inviting revokes the earlier link`, `WSP-44 two concurrent invitations leave one pending`, `WSP-45 another workspace cannot see or change invitations`, `WSP-45 no workspace set sees no invitations`, `WSP-46 accept fails and the invitation stays pending` (database part).
- [ ] 1.3 Add an `invitations` fixture to the fixture map in `packages/db/src/isolation.db.test.ts` (#8).

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_invitations.sql` (next free number on main at build time): table (`invited_by` and `accepted_by` `on delete set null`), partial unique index, forced RLS and policies, column grants, `accept_invitation` (security definer, `search_path = ''`, `#variable_conflict use_column` and every column qualified, execute for `mycrm_app` only; design). Check it with `node .factory/core/packs/node-postgres/rls-check.mjs packages/db/migrations`.

## 3. API (`apps/api/src/capabilities/workspaces/`)

- [ ] 3.1 Invite token and HMAC (`"invite:"` label).
- [ ] 3.2 Routes `POST /invitations`, `GET /invitations`, `DELETE /invitations/:id` with `requireRole('admin')`.
- [ ] 3.3 `google.ts`: start accepts `invite` into the oauth cookie; callback calls `accept_invitation` when present and maps its errors (design, Changes to earlier code).
- [ ] 3.4 `InvitationView` in `packages/shared/src/index.ts`.

## 4. Finish

- [ ] 4.1 Run `npm run check` and `npm run build`; fix every failure.
