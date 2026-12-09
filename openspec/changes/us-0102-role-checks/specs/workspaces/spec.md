## Purpose

Workspaces keep each company's data separate: tenancy tables, row-level security, the per-request workspace context, sign-in and sessions.

## ADDED Requirements

### Requirement: WSP-50 Viewers are read-only on every API route
The API SHALL run the session and role check on every route not on the public allowlist. By default `GET`, `HEAD` and `OPTIONS` MUST need at least `viewer` and every other method MUST need at least `member`, without the route declaring anything.

#### Scenario: WSP-50 viewer write is refused before the handler runs
- **GIVEN** a viewer with a valid session and a `POST` route that declares no role
- **WHEN** the viewer calls it
- **THEN** the response is 403 and the handler did not run

#### Scenario: WSP-50 viewer can read
- **GIVEN** a viewer with a valid session and a `GET` route that declares no role
- **WHEN** the viewer calls it
- **THEN** the response is 200 and the handler sees role `viewer` and the session's workspace

### Requirement: WSP-51 Routes can require a higher role
Roles SHALL be ordered `admin` > `member` > `viewer`. A route MAY require a higher role than its method default and MUST NOT lower it; declaring a lower role MUST fail when the app is created.

#### Scenario: WSP-51 admin route admits admins only
- **GIVEN** a `POST` route with `requireRole('admin')`
- **WHEN** an admin, a member and a viewer call it
- **THEN** the admin gets 200, the member and the viewer get 403

#### Scenario: WSP-51 declaring a role below the default fails at app creation
- **GIVEN** a `DELETE` route declared with `requireRole('viewer')`
- **WHEN** the app is created
- **THEN** creation throws an error that names the route

### Requirement: WSP-52 The role is read from the database on each request
The role check MUST use the role from the session lookup of the current request, never a value stored in the cookie.

#### Scenario: WSP-52 a demoted member loses write access on the next request
- **GIVEN** a member with a valid session whose membership is changed to `viewer` in the database
- **WHEN** they send a `POST` with the same cookie
- **THEN** the response is 403

### Requirement: WSP-53 Role checks fail closed
A role value outside `admin`, `member` and `viewer` MUST be refused with 403, and a request to an unlisted route without a session MUST be refused with 401. The handler MUST NOT run in either case.

#### Scenario: WSP-53 unknown role is refused
- **GIVEN** a session context whose role is `owner`
- **WHEN** it calls a `GET` route
- **THEN** the response is 403 and the handler did not run

#### Scenario: WSP-53 a new route without a session gets 401
- **GIVEN** a `GET /widgets` route added without any middleware of its own
- **WHEN** it is called without a session cookie
- **THEN** the response is 401 and the handler did not run

### Requirement: WSP-54 The public allowlist is explicit
Only routes on the public allowlist SHALL skip the session and role check, each listed as an exact method and path.

#### Scenario: WSP-54 the allowlist holds exactly the reviewed routes
- **GIVEN** the exported public allowlist
- **WHEN** the test reads it
- **THEN** it is exactly `GET /healthz`, `GET /readyz`, `GET /auth/google/start`, `GET /auth/google/callback` and `POST /auth/sign-out`
