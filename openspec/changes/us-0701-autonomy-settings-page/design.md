# Design

## Decisions

- One page, one component: `AutonomyPage` in `apps/web/src/AutonomyPage.tsx`, given the session role and an `AutonomyApi`, like the audit page. Rows come from the GET answer (all eight classes in fixed order); the page never fills in defaults itself, so what it shows is what admission uses.
- Labels: classes Read, Internal write, Create records, Merge, Move stage, External send, Delete, Settings; levels Suggest, Do and tell me, Do silently, Off. A row whose `source` is `default` shows "Default" next to it. An unknown class from a newer API shows its raw name.
- Each row is a radio group (`fieldset` with a `legend` naming the class), so it is keyboard and screen-reader usable without new styles.
- Admin change: on select the row's radios are disabled and the PUT is sent; on 200 the row shows the returned level and source and "Saved"; on any failure the row goes back to the previous level and shows an alert in the row. Only one PUT per row is in flight; other rows stay usable.
- Failure messages: 400 `exceeds_plan` "External sends need approval on the free plan."; 403 "Only admins can change autonomy levels."; anything else, including a network error, "Couldn't save. Please try again."
- Read-only comes from the session role (the `role` of the me answer); the API's 403 on PUT is the real gate, so a role changed mid-session still cannot write (it shows the 403 message and reverts).
- Locked levels: for `external_send` the Do and tell me and Do silently radios are always disabled and labelled "Locked on the free plan", for every role, matching the #166 cap (route, table check and admission).
- Load: a GET failure (any non-200, a body without a `settings` array, or a network error) shows "We can't load autonomy settings right now." with Retry and no radios; the page never shows defaults in place of a failed load.
- API: the #166 GET route's role gate becomes "any workspace member"; PUT keeps admin-only. The route still runs in the workspace transaction, so a member reads only their own workspace's rows.
- Docs to update: none.

## Wiring

- Forms: each class row is a radio group; choosing a level (admins only) calls the client's update (PUT `/api/settings/autonomy` with `{ actionClass, level }`); success shows the new level and "Saved" in that row; failure reverts the row and shows the message above in a `.alert` in that row.
- Navigation: `/settings/autonomy` is a new route in `Root.tsx` inside the signed-in shell; the header in `WorkspaceHeader.tsx` gets an "Autonomy" link for every role, after Connections. Styling uses `.page`, `.table`, `.muted`, `.alert` and `.button` from `styles.css`.

## Access

- Read: every member of the workspace (admin, member, viewer) through `GET /settings/autonomy`; the #166 RLS select policy limits rows to the session's workspace.
- Write: admins only through `PUT /settings/autonomy` (unchanged from #166); the API refuses what the page disables.
- Filter: the workspace comes from the session (`app.workspace_id`); the page sends no workspace id.
- Volume: at most eight rows; no read passes 1000 rows.
- Access columns: none new. The role that decides read-only comes from `workspace_members`, which only admins change (workspaces capability).

## Data model

None. No table, column or migration; the page reads and writes `autonomy_settings` only through the #166 API.

## Contracts

- Uses the #166 shared types (action class, level and setting view in `packages/shared`); adds none.
- `GET /settings/autonomy`: same answer `{ settings }`; the status for a member or viewer changes from 403 to 200. No other client relies on that 403.
- Web client in `api.ts`: `createAutonomyApi(fetchFn)` returns `AutonomyApi` with `list()` answering ok with the settings or error, and `update(actionClass, level)` answering ok with the setting view, or error with reason `exceeds_plan`, `forbidden` or `failed`.
- No extension or device API.

## Failure modes

- GET fails: the load error with Retry; no radios, so nothing can be changed from stale or default data.
- PUT fails (400, 403, 503, network): the row reverts to the last saved level and explains; nothing is shown as saved unless the API answered 200.
- Two quick clicks on one row: the row is disabled while its PUT is in flight, so only one PUT is sent; concurrent PUTs from two admins end with the last write (#166 upsert), and a reload shows it.

## Alternatives

- Admins only, with "Only admins can see autonomy settings" for others (like the audit page): simpler and no API change, but it drops the issue's read-only view for members and viewers.
- A separate read-only endpoint for members: two routes returning the same data; widening the GET gate is one line.
- Saving all rows with one Save button: more state and a partial-failure case; one PUT per change matches the API.

## ADR impact

Follows ADR-0005 (four levels, eight classes, free-plan cap on external send). No new or changed ADR. Widening GET to members shows them levels only, no personal data.
