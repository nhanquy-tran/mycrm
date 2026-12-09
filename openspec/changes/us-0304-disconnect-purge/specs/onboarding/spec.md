## MODIFIED Requirements

### Requirement: ONB-07 Connections are listed without secrets and disconnect deletes the token
`GET /connections` SHALL list only the session user's connections without any token or ciphertext. `DELETE /connections/google?confirm=true` SHALL delete the row and the account's synced data in one transaction (CAP-41), then revoke the token at Google best effort; a failed revoke or an undecryptable token MUST NOT undo the delete. `DELETE /connections/google` without `confirm=true` MUST answer 400 `confirmation_required`. The connection routes SHALL be served by the running API.

#### Scenario: ONB-07 list hides tokens and disconnect deletes even if revoke fails
- **GIVEN** user U connected with sync rows, and a stub revoke endpoint answering 500
- **WHEN** U lists connections and then disconnects with `confirm=true`
- **THEN** the list has one item with provider, account email, scopes, status and connected time and no token field, the delete answers 200 with `revoked` false, and no connection row and none of the account's sync rows remain for U

#### Scenario: ONB-07 the connection routes answer through createApp with the connections deps
- **GIVEN** an app built by `createApp` with the `workspaces` deps and the `connections` deps that `main.ts` passes, and a signed-in member of workspace A with no connection
- **WHEN** the member sends `GET /connections`
- **THEN** the response is 200 with an empty list, and an app built without the `connections` deps answers 404
