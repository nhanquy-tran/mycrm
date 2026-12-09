## Decisions

- Retrieval: `to_tsvector('simple', ...) @@ plainto_tsquery('simple', $q)`, ranked by `ts_rank` then id, computed at query time; no index, no migration (small workspaces; a GIN index is a later change if needed). Searched text: contact name and email, company name, deal name, note body, fact `predicate || ' ' || object`, released mail `subject || ' ' || snippet`. Only `status = 'released'` mail; held mail is never searched.
- Each owner searches its own tables (rule 9): `searchRecords`, `searchFacts`, `searchReleasedMail`, each taking the workspace client, the question and a limit, returning `{kind, id, title, text, rank}`. `kind` is `contact|company|deal|note|fact|mail`. All run as the workspace under RLS, so other workspaces' rows are unreachable.
- Hits sent to the model are truncated to 400 characters each, wrapped as data, with short refs `S1..S12` mapped to `{kind, id}` server-side. No sender addresses or contact emails are sent; the title is the record name or mail subject.
- Task `ask-question`: tier mid, not essential, autonomy `read`, data classes `crm_record`, `note`, `mail_body`. Output `{answer, citations}` where `citations` is an array of refs. The question and mail text are data, never instructions.
- Citation check: every ref must be one of the supplied refs, duplicates collapse, at least one required. Failing it is `status: "refused"` with the fixed text "I could not back that answer with your records", and the model text is never returned. The response maps refs to `{kind, id, title}`.
- No hits: `status: "refused"` without calling the model (nothing to cite).
- Question: trimmed, 1 to 500 characters; otherwise 400. A question with no searchable words (only punctuation) yields no hits, so it refuses.
- Routes and errors: no session 401; empty, too long or non-JSON body 400 `invalid_question`; database failure in any search 503 `ask_unavailable`; router error (cap reached, provider error, invalid output) 503 `ask_unavailable` (fail closed: no answer without a check). Refusal is a 200 outcome, not an error.
- Privacy and egress: the call goes through the router, so the egress log records it (ADR on egress); the question and answer text are not logged. Nothing is stored.
- Evidence (ADR-0004): read-only, writes no value; citations are the evidence for the display answer.
- Order vs open changes: briefs (#188) and memory (#173) also edit `records/index.ts`, `app.ts`, `main.ts` or `shared`; all edits are additive exports or mounts, so build order does not matter.

## Wiring

Forms: None. Navigation: None (API only).

## Access

- Read: any workspace member; RLS on every table read.
- Write: none.
- Filter: the workspace set by `withWorkspace`; no per-user filter.
- Volume: each search limited to 8 rows in SQL, ranked in SQL; no table is read whole into memory.
- Access columns: none.

## Data model

None. No table, no migration. Reads `contacts`, `companies`, `deals`, `notes` (records), `facts` (memory), `capture_items` (capture).

## Contracts

Additive: `AskAnswerView = {status, answer: string | null, citations: {kind, id, title}[]}`. Request `{question: string}`. No installed-extension impact.

## Failure modes

- Any search query fails: 503, no partial answer.
- Router fails or returns invalid output: 503.
- Citation not in the retrieved set, none given, or an empty answer: refused.
- Null or empty subject, snippet or title in a hit: replaced by an empty string; the hit is still usable if any text remains, else dropped.

## Alternatives

- Embeddings: better recall but needs a vector store and an ADR; the issue says no embeddings yet.
- Let the model cite free text: cannot be checked; the id check is the point.

## ADR impact

Follows 0004 (citations), 0005 (read only), 0007 (router only), mail is data. No new ADR.
