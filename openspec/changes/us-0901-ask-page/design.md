## Decisions

- The page uses the `AskAnswerView` of #181 (`status`, `answer`, `citations[{kind, id, title}]`) from `@mycrm/shared`; no shared or API change.
- The answer is shown as text only (React escaping, never HTML). It is shown only when `status` is `answered` and at least one citation came with it; otherwise the page treats it as refused, so an uncited answer is never displayed.
- Sources are an ordered list numbered 1..n in API order. A source is a link only when `kind` is `contact`, `company` or `deal` and `id` is a uuid (the `UUID` check in `ContactsPage`); otherwise plain text. An empty title shows the kind label.
- Question: trimmed, 1 to 500 characters, checked in the page before any call (the API's limit, 400 `invalid_question`). One request at a time: the button is disabled while pending, and a reply that arrives after the page was left or a newer question was sent is ignored.
- Client answers (never throws): 200 with a well-formed body gives `answered` or `refused`; 400 `invalid`; 401 `signed_out`; 403 `forbidden`; 503, any other status, a bad body or a network error `unavailable`. The page shows its own fixed refusal text, never model text from a refusal.
- Messages: invalid "Type a question of up to 500 characters."; signed out "Your session ended. Sign in again."; forbidden "Your workspace does not allow asking questions."; unavailable "mycrm can't answer right now. Please try again."; refused "I could not back that answer with your records."
- Privacy: question and answer live in component state only; nothing in storage, URL or logs.

## Wiring

- Forms: one form (question box and Ask button); submitting calls `createAskApi().ask` (POST `/api/ask`). Success shows the answer and numbered sources; a refusal shows the refusal text; failure shows the message for its status in a `.alert` and keeps the question text so the user can retry.
- Navigation: `/ask` is a new route in `Root.tsx` inside the signed-in shell; `WorkspaceHeader.tsx` gets an "Ask" link for every role, before Contacts. Styling uses `.page`, `.muted`, `.alert` and `.button` from `styles.css`.

## Access

- Read: whatever `POST /api/ask` allows (RLS in the API); the page reads nothing else.
- Write: none.
- Filter: none in the page; the API limits to the session's workspace.
- Volume: at most 12 sources per answer, from the API.
- Access columns: none.
