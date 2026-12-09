## Decisions

- Query from the question: lowercase it, split on anything that is not a letter or digit, drop words under 3 characters and words on a fixed stop-word list in the ask capability (`what when where which who whom why how the and for are was were has have had does did can could would should will this that these those with from about into any all our your their its there here`), dedupe and keep the first 12. The words are joined with ` | ` (OR) and passed as one parameter to `to_tsquery('simple', $q)`; only `[a-z0-9]` survives, so the question cannot inject tsquery syntax. Extra words therefore never exclude a row: a row matches if it contains any remaining word, and `ts_rank` orders rows that match more words first. No words left (only punctuation, short or stop words): no hits, so it refuses without a query or model call.
- Retrieval: `to_tsvector('simple', ...) @@ to_tsquery('simple', $q)`, ranked by `ts_rank` then id, computed at query time; no index, no migration (small workspaces; a GIN index is a later change if needed). Searched text: contact name and email, company name, deal name, note body, fact `predicate || ' ' || object`, released mail `subject || ' ' || snippet`. Only `status = 'released'` mail; held mail is never searched. Only active facts (`retired_at is null`); a retired or contradicted fact is never searched or cited. Mail whose sender matches a capture exclusion rule of the workspace is skipped in the same SQL (`not exists` on capture_exclusions): the sender's address (the part inside `<...>` when there is a display name, else the trimmed value, lowercased, as the capture timeline read does) equals an `address` rule, or its domain equals a `domain` rule or ends with `.` plus it. Released mail is not proven clear of excluded senders today (rules are only stored, and a rule added later does not touch mail already released), so the search filters itself. Label rules cannot be matched (capture_items has no labels) and are ignored here.
- Admission (ADR-0005, rule 4): `answerQuestion` opens one workspace transaction (the workspaces capability's with-workspace helper, session workspace and the member as actor) and first calls `admit` from the decisions capability (#166) with class `read` and the actor `{kind: "agent"}`, because the AI reads on the member's behalf and the workspace's level for reads governs agents, not people. Only `run` continues. `refuse` with reason `unavailable` or `workspace_mismatch` is 503 `ask_unavailable`; any other `refuse` (level `off`) or `propose` (level `suggest`; there is no decision inbox for reads yet) is 403 `ask_not_allowed`. Nothing is searched and the router is not called. The three searches then run in that same transaction, so the tenant setting stays local to it; the router call runs after it closes.
- Each owner searches its own tables (rule 9): `searchRecords`, `searchFacts`, `searchReleasedMail`, each taking the workspace client, the question and a limit, returning `{kind, id, title, text, rank}`. `kind` is `contact|company|deal|note|fact|mail`. All run as the workspace under RLS, so other workspaces' rows are unreachable.
- Address masking: the prompt builder replaces anything address-shaped (`\S+@\S+`) in the question and in every hit's title and text with `[email]`, for every kind (notes, facts, mail subjects and snippets, records), before truncating. Free text can mention an address; none reaches the model.
- Hits sent to the model are truncated to 400 characters each (after masking), wrapped as data, with short refs `S1..S12` mapped to `{kind, id}` server-side. No sender addresses or contact emails are sent: contacts are matched on name and email, but a contact hit's title and text are the contact's name only; the title is the record name or mail subject.
- Task `ask-question`: tier mid, not essential, autonomy `read`, data classes `crm_record`, `note`, `mail_body`.
- Egress consent: the router's checks apply unchanged (budget gate, provider resolution, egress log row before data leaves, AIR-40..43). The router has no per-workspace data-class switch today and the ai-settings capability holds only the provider choice, so there is no setting that disallows `mail_body` or `note`. Any router refusal, including a future data-class refusal, is a router error and takes the 503 `ask_unavailable` path; no answer is returned without it. See Lead decisions. Output `{answer, citations}` where `citations` is an array of refs. The question and mail text are data, never instructions.
- Citation check: every ref must be one of the supplied refs, duplicates collapse, at least one required. Failing it is `status: "refused"` with the fixed text "I could not back that answer with your records", and the model text is never returned. The response maps refs to `{kind, id, title}`.
- No hits: `status: "refused"` without calling the model (nothing to cite).
- Question: trimmed, 1 to 500 characters; otherwise 400. A question with no searchable words (only punctuation) yields no hits, so it refuses.
- Routes and errors: no session 401; read not admitted 403 `ask_not_allowed`; empty, too long or non-JSON body 400 `invalid_question`; database failure in any search or admission unavailable 503 `ask_unavailable`; router error (cap reached, provider error, invalid output) 503 `ask_unavailable` (fail closed: no answer without a check). Refusal is a 200 outcome, not an error.
- Privacy and egress: the call goes through the router, so the egress log records it (ADR on egress); the question and answer text are not logged. Nothing is stored.
- Evidence (ADR-0004): read-only, writes no value; citations are the evidence for the display answer.
- Order vs open changes: build after #173 (memory, owner of the facts table and `searchFacts`) and #166 (decisions, owner of `admit`); both are in `Depends on`. Briefs (#188) and memory (#173) also edit `records/index.ts`, `app.ts`, `main.ts` or `shared`; all edits are additive exports or mounts, so build order does not matter.

## Wiring

Forms: None. Navigation: None (API only).

## Access

- Read: any workspace member; RLS on every table read.
- Write: none.
- Filter: the workspace set by `withWorkspace`; no per-user filter.
- Volume: each search limited to 8 rows in SQL (`order by rank desc, id limit 8`), ranked in SQL; `retrieve` merges at most 24 rows and keeps the best 12 by rank then kind then id; no table is read whole into memory. The exclusion filter is a `not exists` in the mail query, not a list read into memory.
- Access columns: none.

## Data model

None. No table, no migration. Reads `contacts`, `companies`, `deals`, `notes` (records), `facts` (memory, active rows only), `capture_items` and `capture_exclusions` (capture), and `autonomy_settings` through `admit` (decisions). All are workspace tables under forced RLS; nothing is written, so grants, retention and deletion impact are unchanged.

## Contracts

Additive: `AskAnswerView = {status, answer: string | null, citations: {kind, id, title}[]}`. Request `{question: string}`. No installed-extension impact.

## Failure modes

- Admission refuses: 403 `ask_not_allowed`; admission cannot read its store or the tenant is wrong: 503 `ask_unavailable`. No search, no model call.
- Any search query fails: 503, no partial answer.
- Router fails, refuses (cap, provider, egress log, any future data-class check) or returns invalid output: 503.
- Citation not in the retrieved set, none given, or an empty answer: refused.
- Null or empty subject, snippet or title in a hit: replaced by an empty string; the hit is still usable if any text remains, else dropped.

## Alternatives

- Embeddings: better recall but needs a vector store and an ADR; the issue says no embeddings yet.
- Let the model cite free text: cannot be checked; the id check is the point.

## ADR impact

Follows 0004 (citations), 0005 (every ask admitted as a `read` through `admit`), 0007 (router only, egress log per call), mail is data. No new ADR.

## Lead decisions

- Admission actor: the ask is admitted as an agent `read` (the AI reads for the member), so a workspace that sets reads to `off` gets 403, and `suggest` is also 403 until a decision inbox for reads exists. Safest choice; the owner may later decide that a person's own question is admitted as the person.
- Data-class consent: no workspace setting for data classes exists in the router or ai-settings, so this change adds none (that would be new product scope). Any router refusal maps to 503. If the owner wants a per-workspace switch for `mail_body`, it is a separate router change.
- Excluded senders: released mail from a sender matching a current address or domain rule is not searched, even if it was released before the rule was added. Label rules are not applied (no label data on captured mail). Notes and facts derived from mail of an excluded sender are not filtered: only captured mail is; deriving such filtering needs provenance on notes and facts and is left to the owner.
