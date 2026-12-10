## Decisions
- Names: `MeetingPage` (both routes, chosen by path), `createMeetingsApi`, `MeetingsApi` (in `api.ts`, result-kind style like the brief client: `ok`, `unauthenticated`, `notFound`, `inProgress`, `unavailable`, plus `invalid` carrying the API error code for uploads). New file `apps/web/src/MeetingPage.tsx`.
- Calls: `POST /api/transcripts` (raw file body, `title` from the file name, optional `dealId`), `GET /api/transcripts?dealId=&cursor=`, `GET /api/transcripts/:id`, `GET /api/transcripts/:id/segments?after=` (follow pages until fewer than the limit come back), `GET` and `POST /api/transcripts/:id/summary`. Segment fields `position`, `speaker`, `start_seconds`, `text`; summary `{status, points:[{text, cites}]}`; match the field names of the merged #302/#303 code.
- Jump: a point is a `<button>`. Click scrolls the segment with the smallest `start_seconds` among its cites into view (scroll into view, guarded when the method is missing) and gives every segment whose `start_seconds` is in `cites` the class `segment cited`; the pressed point has `aria-pressed="true"`. A cite with no loaded segment is ignored.
- Transcript text is rendered as React text only, never as HTML, and never written to the console. Segment time is shown as `m:ss`.
- Summary states: `done` shows points (`[]` shows "No supported points"); `claimed` shows "Summary in progress" with a Refresh button; `held` shows "Summary unavailable" (reason code not shown); 404 on the summary shows "Not summarised yet". Members see "Summarise" (or "Summarise again" when `done`); viewers do not. 409 `in_progress` shows "Already being summarised".
- Role comes from `me.role` like other pages; the server stays the authority (a 403 shows the generic error).

## Wiring
- Forms: the upload form posts the file to `POST /api/transcripts`; success navigates to `/meetings/:id`; 400 `unsupported_format` or `empty` shows "That file could not be read", 413 shows "The file is over 5 MB", 403 or other failures show "Upload failed. Try again." and keep the form. The Summarise button calls `POST .../summary`; success replaces the points, failure shows an alert and keeps the old points.
- Navigation: nav item "Meetings" in `WorkspaceHeader.tsx` to `/meetings`; link "Meetings" on the deal page to `/meetings?dealId=<id>`; each list row links to `/meetings/:id`; `Root.tsx` routes `^/meetings(/|$)`; no session navigates to `/sign-in`.
- Styling: existing classes in `styles.css` (`page`, `button`, `table`, `alert`, `muted`); add `.segment`, `.segment.cited` (highlight) and `.points` there. The repo has no separate design-token file.

## Failure modes
- Every call failure shows an alert with Retry and leaves earlier data on screen; 401 goes to sign-in; 404 on the transcript shows "Meeting not found".
- Fail closed: if segments fail to load the points are still shown but their buttons are disabled.
