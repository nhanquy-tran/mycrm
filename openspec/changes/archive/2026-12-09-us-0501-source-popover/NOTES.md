# Notes: us-0501-source-popover

## Summary

- `GET /evidence/value` (`evidence/routes.ts`, mounted in `app.ts`) returns the newest ledger row as `FieldEvidenceView` (no `sourceId`), `no-store`; 400 on a bad query, 503 on store failure. Verified by EVD-50..52 (fake store) and EVD-53 (database).
- `createEvidenceApi` in `api.ts` maps statuses to ok/error results, never throws (EVD-58).
- `SourcePopover` shows a "Why?" button beside each listed field on the contact and company detail views. It loads on click, shows evidence only when the ledger value equals the displayed value, renders the quote as plain text, offers Retry in the alert, and closes on Escape or a second click (EVD-54..57).
- Contact detail now lists First name and Last name rows, and company detail a Name row, so those fields have a button.

## Docs to update

- None.
