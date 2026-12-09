# Design: merge suggestions page

Builds on #75's routes (`GET /merge-suggestions`, `POST /merge-suggestions/scan`, `POST /merge-suggestions/:id/accept`, `POST /merge-suggestions/:id/reject`) under the `/api` prefix, and on the shell pattern of the contacts pages (path keys the view, "Loading…", alert with Retry, "Load more").

## Decisions a builder could get wrong

- **One click is the decision, the row names what it does.** Accept deletes the other contact, so each row shows both contacts (name, email) with the kept one marked "Kept" and the other "Merged into the kept contact and removed". The button reads "Merge into {kept name}". There is no extra confirm dialog (the issue asks for one click); the row text is the naming step. Reject is "Not the same person".
- **Result mapping in `createMergeSuggestionsApi`.** The error body is `{ error: code }`. List 200 gives `{ suggestions, next }`; scan 200 gives `{ created }`; accept 200 gives `{ keepId }`; reject 204. Failures become `{ kind: "conflict" }` for 409 `merge_conflict`, `{ kind: "gone" }` for 404 or 409 `already_decided`, and `{ kind: "error", message }` for 400, 401, 403, 503, a network failure or an unparseable body. Nothing throws.
- **Messages.** `merge_conflict`: "This contact just received new mail. Try again." (row stays, buttons re-enabled; clicking again is the retry). `gone`: "Someone already decided this suggestion." and the row is removed. 403: "Your role can't merge contacts." 503: "mycrm is unavailable right now. Please try again shortly." On any failure the row stays; nothing is removed optimistically.
- **While a request for a row is in flight** both its buttons are disabled, so one row cannot be accepted and rejected at once. Other rows stay usable.
- **Scan** posts, then shows "Found N new suggestions." (`N` = `created`; "No new suggestions found." for 0) and reloads the first page of the list. A failed scan shows its message and leaves the list. The scan button is disabled while it runs.
- **List:** first page at the API's default limit, pending only (no `status` sent). "Load more" passes `next` as `cursor` and appends; a failed load-more keeps the rows and shows an alert; a failed first load shows an alert with Retry. After accept or reject the row is removed from the loaded rows without refetching.
- **Empty fields:** a contact with a null last name, email or company renders without "null"; an empty name shows "Unnamed contact".
- **Reason labels:** `same_email` "Same email", `same_name_same_company` "Same name and company", `same_name_same_domain` "Same name and email domain", `same_phone` "Same phone number"; an unknown reason shows the raw code. The score shows as "Match score: 95".
- **Roles:** viewers see the list and reason but no scan, merge or reject buttons (convenience; the API answers 403 anyway).
- Styling reuses `.page`, `.table`, `.button`, `.alert`, `.muted`; no new CSS. Follows ADR-0001, ADR-0004 (kept values win, stated on the page), ADR-0005 (a person's click is the merge decision).

## Wiring

Forms: no form; the buttons call the `createMergeSuggestionsApi` scan, accept and reject methods. Success: the row disappears and a status line says "Merged into {kept name}." or "Suggestion rejected." Failure: an alert with the message above and the row stays.
Navigation: `Root` mounts `MergeSuggestionsPage` at `/merge-suggestions`; the header link "Merge suggestions" reaches it.

## Access

- Read: every signed-in role via `GET /merge-suggestions`; the API limits rows to the session's workspace.
- Write: members and admins (scan, accept, reject); viewers get 403 from the API.
- Filter: no workspace id is sent; the session workspace applies in the API.
- Volume: the list pages at the API's limit and grows only through "Load more"; no aggregation in the web.
- Access columns: none in the web.

## Failure modes

- Every call can fail: network error, 401 (generic message; the shell's `/api/me` already sends signed-out users to sign-in), 503. Nothing is removed or marked done on failure (fail closed).
- Accept returns 404 after the other contact was already merged elsewhere: shown as `gone`.
- No model, router or other external call; no new stored data; contact fields from the API are never logged.

## Alternatives

- A confirm dialog before merge: safer, but the issue asks for one click; naming the result on the row gives the same information.
- Refetching the list after every decision: simpler, but loses loaded pages.

## ADR impact

None new or changed. Follows the ADRs above.
