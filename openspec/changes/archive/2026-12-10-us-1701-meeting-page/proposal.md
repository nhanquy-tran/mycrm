Depends on: #303
Touches: meetings, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx, apps/web/src/DealsPage.tsx, apps/web/src/api.ts, apps/web/src/styles.css

# US-1701: Meeting page: summary points that jump to the minute

## Why
The API stores transcripts and summaries whose points cite segment start times (#302, #303), but a member cannot upload a file or see them. The page lets a member upload a transcript, read the summary and check each point against the minute it came from.

## What changes
- Page `/meetings`: upload form (member only), list of transcripts, optional `?dealId=` that links the upload and filters the list.
- Page `/meetings/:id`: summary points and the transcript; clicking a point scrolls to its earliest cited segment and highlights every cited segment.
- A member can summarise or re-summarise from the page.
- Nav item "Meetings" and a "Meetings" link on the deal page.

## Out of scope
- Calendar-event linking from the UI, deleting a transcript, editing a summary or points, fact extraction, proposals, drag and drop, a new design system (the page uses the classes in `apps/web/src/styles.css`).
- API changes: none; it only calls the routes of #302 and #303.
