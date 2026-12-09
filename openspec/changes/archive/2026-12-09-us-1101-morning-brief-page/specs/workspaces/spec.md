## MODIFIED Requirements

### Requirement: WSP-33 Header shows workspace, person and role
For a signed-in person the shell SHALL show a header with the workspace name, their display name (or email when it is null) and their role label, and the home section at `/` SHALL be the morning brief (BRF-10).

#### Scenario: WSP-33 a signed-in user sees the workspace name, their name and role in the header
- **GIVEN** `me()` resolves with workspace `Acme`, display name null, email `ana@acme.test` and role `viewer`
- **WHEN** `Root` renders at `/`
- **THEN** the header shows `Acme`, `ana@acme.test` and `Viewer`, and the home section shows the brief heading "Today"
- Test: `apps/web/src/Root.test.tsx`
