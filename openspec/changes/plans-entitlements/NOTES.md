# Notes

PR body: `Story: US-1501`, `Spec: plans-entitlements`. The feature map row for F-15 is updated by the completion review.

## Docs to update
- `docs/platform-notes.md`: "`npm run plan:set -- <workspace-uuid> <plan>` connects as the `DATABASE_URL` owner role, so the audit trigger records the change as `system`; `mycrm_app` cannot update `workspaces.plan`. `workspaces` and `audit_events` force RLS, so the update and its audit row work only while the owner role is superuser or has bypassrls (hosting gate #30); otherwise it prints 'workspace not found' and exits 1."
