## Decisions

- Number and list come from SQL, never from the model: `listTotalDeals(client, stageId | null, limit)` runs `select coalesce(sum(amount),0), count(*)` over the deals of the workspace (`where stage_id = $1` when a stage is given) and a second select of the top 50 `(id, name, amount)` ordered `amount desc nulls last, id`, in one transaction. A deal without an amount counts 0 and is still listed. `total` is a decimal string with 2 places (numeric, no float). `truncated` is `count > 50`; the total still covers every deal.
- A pipeline total covers every deal of the workspace, including deals with no stage. There is no won/lost status, so "total" means the sum of amounts.
- Stage given: it must exist in the workspace (`select 1 from pipeline_stages where id = $1`), else 404 `stage_not_found`, before any deal query. A non-uuid `stageId` is 400 `invalid_scope`; `stageId: null` is also 400.
- Admission (ADR-0005): `explainTotal` opens one workspace transaction and calls `admit` with class `read` and actor `{kind: "agent"}`, as the ask change (#181) does for questions, with the same mapping: `run` continues; `refuse` with `unavailable` or `workspace_mismatch` is 503 `ask_unavailable`; any other `refuse`, or `propose`, is 403 `ask_not_allowed`. Otherwise nothing is queried and no model is called.
- Model input: total, count and each deal as `{ref: D1..D50, name, amount}`, names cut to 200 characters, wrapped as data; address-shaped text (`\S+@\S+`) in names becomes `[email]`. Refs map to deal ids server-side. The view's `total` and `count` always come from SQL, so the model cannot change them.
- Citation check: output `{explanation, citations: ref[]}`; at least one citation and every ref one of the supplied refs, duplicates collapse. Failing it is `status: "refused"`: `explanation` null, no citations, SQL `total`, `count` and `deals` still returned (they are not model output); model text is never returned.
- No deals: `status: "empty"`, total `0.00`, no model call.
- Task `explain-total`: tier mid, not essential, autonomy `read`, data class `crm_record`. The router's checks apply unchanged (budget gate, egress log row before data leaves). A router error is 503 `ask_unavailable` (fail closed). Deal names and the explanation are not logged.
- Errors: no session 401; non-JSON body or bad `stageId` 400 `invalid_scope`; unknown stage 404 `stage_not_found`; read not admitted 403 `ask_not_allowed`; database, admission-store or router failure 503 `ask_unavailable`. Refused and empty are 200 outcomes.
- Records owns deals (rule 9): ask reads them only through `listTotalDeals`, exported from `records/index.ts`.
- Order: build after #181 (ask routes and admission step) and #61 (stage and deal reads). Other open changes that add exports to `records/index.ts` or `shared` are additive, so their order does not matter.

## Wiring

Forms: None. Navigation: None (API only; the kanban button is a follow-up).

## Access

- Read: any workspace member; RLS on `deals` and `pipeline_stages`.
- Write: none.
- Filter: the workspace set by the workspace transaction; no per-user filter.
- Volume: sum and count aggregate in SQL; at most 50 deal rows are read and sent to the model.
- Access columns: none.

## Data model

None. No table or migration. Reads `deals` and `pipeline_stages` (records) and `autonomy_settings` through `admit` (decisions). All are workspace tables under forced RLS; nothing is written.

## Contracts

Additive: request `{stageId?: string}`; `ExplainTotalView = {status, total: string, count: number, truncated: boolean, deals: {id, name, amount: string | null}[], explanation: string | null, citations: {id, name}[]}`. No installed-extension impact.

## Failure modes

- Admission refuses: 403; its store unreadable or wrong tenant: 503. No query, no model call.
- Stage lookup or deal query fails: 503, no partial view.
- Router fails, refuses or returns invalid output: 503.
- Citation missing or not in the listed deals, or empty explanation: refused (200) with the SQL numbers.
- A deal name is never null (check constraint); a null amount counts 0.

## Alternatives

- Let the model compute the total: unverifiable; the SQL sum is the point.
- Reuse `POST /ask` with a canned question: full-text retrieval would not return exactly the deals behind a number.

## ADR impact

Follows 0004 (citations are the evidence for the display text), 0005 (read admitted), 0007 (router only, egress log); record text is data. No new ADR.
