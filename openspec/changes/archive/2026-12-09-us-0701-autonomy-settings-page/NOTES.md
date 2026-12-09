# Notes

- Docs to update: none.
- Order: build after #166 is merged; DEC-06 here widens the #166 GET role gate to every workspace member.
- Summary: `GET /settings/autonomy` now needs role `viewer` (DEC-06); web adds `createAutonomyApi` (DEC-10), `AutonomyPage` (DEC-11 to DEC-16), the `/settings/autonomy` route and "Autonomy" header link (DEC-17). Each scenario is verified by the test carrying its ID. `choose` also guards read-only, locked and in-flight cases, since disabled radios still fire in jsdom.
- Archive after #166: the MODIFIED DEC-06 needs `openspec/specs/decisions/spec.md`, which the #166 archive creates.
