## Docs to update (after merge; builds cannot edit `docs/`)

- `docs/platform-notes.md`: `- import_purge_expired() (#294) is a security-definer function like evidence_delete_for_record: its owner must bypass RLS (forced RLS); it checks rolsuper or rolbypassrls and raises 42501 otherwise. Hosting gate #30 must keep that owner able to bypass RLS.`
- `docs/decisions/README.md`: add the row `| [0013](0013-import-preview-retention.md) | Import preview rows are kept 24 hours, then purged | proposed |`.
