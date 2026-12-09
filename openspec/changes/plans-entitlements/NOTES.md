# Notes

PR body: `Story: US-1501`, `Spec: plans-entitlements`. The feature map row for F-15 is updated by the completion review.

## Docs to update
- `docs/platform-notes.md`: "`npm run plan:set -- <workspace-uuid> <plan>` connects as the `DATABASE_URL` owner role, so the audit trigger records the change as `system`; `mycrm_app` cannot update `workspaces.plan`."
