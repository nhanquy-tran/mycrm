# Tasks

## 1. Tests first (titles start with the requirement ID)

- [x] 1.1 `apps/api/src/capabilities/evidence/evidence-delete.db.test.ts` (real Postgres): EVD-60 to EVD-68. EVD-60 checks the five records tables plus every table in `RECORD_TABLES` from `./index`; EVD-68 covers deal delete and the task/note cascade; EVD-63 checks the actor comes from `app.actor_kind`; EVD-65 includes the non-bypass owner case (role and `alter function ... owner to` inside a rolled-back transaction).

## 2. Database

- [x] 2.1 `packages/db/migrations/NNNN_evidence_delete_cascade.sql` (`NNNN` = next free number on main): `-- owner: evidence`; `evidence_delete_for_record()` as `security definer`, `search_path = ''`, starting with the `pg_catalog.pg_roles` check (`rolsuper or rolbypassrls` for `current_user`) that raises SQLSTATE 42501 if false; revoke from public; `after delete` row triggers on `contacts`, `companies`, `deals`, `tasks` and `notes`, each with a comment that the function is owned by `evidence` while the table is owned by `records`.

## 3. Docs

- [x] 3.1 `docs/platform-notes.md`: one line next to the `accept_invitation` note: `evidence_delete_for_record` needs an owner that bypasses RLS and fails closed (42501) otherwise; hosting gate #30 must keep that. (Listed in NOTES.md under "Docs to update"; the developer cannot edit `docs/`.)

## 4. Finish

- [ ] 4.1 Run `npm run check` and fix all failures.
