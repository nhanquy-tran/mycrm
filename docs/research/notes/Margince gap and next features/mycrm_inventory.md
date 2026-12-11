# mycrm inventory: what the product does today (P0 + P1 merged, repo state 11 Dec 2026)

Sources are files in the mycrm repository checkout (HEAD 2e1becd). Paths are relative to the repo root. Requirement IDs (CODE-nn) are from `openspec/specs/<capability>/spec.md` (the source of truth for current behaviour). Status key: **done** / **partial** / **planned** / **deferred** / **not planned** (= in the "later" list or never scoped).

## What exactly is done, and what are the notable limits?

### Takeaway
All 17 features (P0 F-01 to F-14, P1 F-15 to F-17) are merged; 57 of 60 user stories are `done`. The three exceptions are US-0201 (Microsoft 365 mail; `building`, Gmail-only in practice), US-0205 (IMAP, `planned`) and US-1203 (widgets in Claude/ChatGPT, `planned` but deferred). Many "done" items are narrower than the original plan: Google-only sign-in and capture, custom fields but no custom objects, token-based MCP without OAuth, uploaded transcripts only, plans set by an operator CLI with no payment provider, full-text (not semantic) Ask, and only local/self-host Docker deployment.

### Cited Findings

**Overall status**
- Feature map: 17 features, 60 stories; every story `done` except US-0201 `building` ("Gmail done; Microsoft 365 on hold (#18)"), US-0205 `planned`, US-1203 `planned` ("deferred, not in P0") — `docs/product/feature-map.yml`; same in generated `docs/traceability/matrix.md`.
- Build plan status (10 Dec): "F-01 to F-14 ... done, except Microsoft 365 mail (#18, on hold), widgets in Claude and ChatGPT (US-1203, deferred) and custom objects (out of scope)"; P1 F-15/16/17 done 10 Dec — `docs/build-plan.md` §10.
- Pace: P0 days 3-5 = 84 merged PRs; P1 = 53 PRs in ~4 h (25 specs, 24 builds). At P0 end, 962 tests in 217 files passed on 44 migrations; adversarial set 24 items, 0 obeyed — `docs/build-log/2026-12-09-days-3-5.md`, `docs/build-log/2026-12-10-p1.md`.
- Still open: hosting gate #30 (on hold), Microsoft 365 #18 (on hold), the owner's day-5 walk-through (needs O7 test mailbox) — `docs/build-plan.md` §6, §10.

**Capture (F-02, F-03)**
- Gmail + Google Calendar connect: done. Google consent for read-only mail and calendar, encrypted refresh token only, reconnect revokes old token (ONB-01..09) — `openspec/specs/onboarding/spec.md`.
- Microsoft 365 (Graph mail + calendar): **not built**. Architecture shows it as dashed "planned" — `docs/architecture.md` §1; no Microsoft/Graph/IMAP code exists under `apps/` or `packages/` (repository grep, 11 Dec). Only setup docs for an Entra app exist — `docs/setup/oauth.md`.
- IMAP fallback (US-0205): **planned**, nothing built — `docs/product/feature-map.yml`.
- 90-day backfill with live progress (status, percent, time remaining), resumable from checkpoint (ONB-20..29); "first value" view: active deals and key contacts (ONB-30..34): done (US-0202, US-0203) — `openspec/specs/onboarding/spec.md`.
- Pipeline interview sets stages: done (US-0204, ONB-40..48); apply is admin-only, first-setup only; propose open to members — `openspec/specs/onboarding/spec.md`, `docs/build-log/2026-12-10-p1.md` owner answers.
- Continuous sync: incremental mail (cursor) and calendar sync (sync token), per-account failure isolation, worker 60 s tick (CAP-20..29) — `openspec/specs/capture/spec.md`, `docs/architecture.md` §3.
- Held queue that fails closed: every mail enters "held"; released only when both sender and thread checks (router tasks) pass; a classifier/router outage keeps mail held and a later tick releases it (CAP-01..09, CAP-60..69); personal and internal mail never reaches records (CAP-30..34) — `openspec/specs/capture/spec.md`.
- Exclusions: rules by domain, address or Gmail label, member-managed on a settings page (CAP-10..17). A purge or sender/domain exclusion also deletes quotes taken from that mail and scrubs mail text from proposal payloads (CAP-70..85, ADR-0004 amendment) — `openspec/specs/capture/spec.md`, `openspec/specs/decisions/spec.md`, `docs/decisions/README.md`.
- Disconnect purges that account's sync state, calendar events, held mail (and linked transcripts, MTG-19), with a confirmation naming what is deleted (CAP-40..49) — `openspec/specs/capture/spec.md`, `openspec/specs/meetings/spec.md`.
- Known privacy gap logged: "Ask still searches facts and notes derived from an excluded sender's mail. Filtering them needs provenance tracking" — `docs/build-log/2026-12-09-days-3-5.md` owner items (ASK-01 filters only released mail from excluded senders — `openspec/specs/ask/spec.md`).

**Records (F-04, F-05, F-06, F-10)**
- Contacts, companies, deals, pipeline stages, tasks (exactly one record link), notes: CRUD via API and web (REC-01..35); roles viewer read-only, member writes — `openspec/specs/records/spec.md`.
- Kanban pipeline board with drag between stages (REC-40..43); table views for contacts/companies/deals with whitelisted filters only (`q`, `companyId`, `stageId`), up to 100 rows; saved views private to their member (REC-50..54) — `openspec/specs/records/spec.md`. Limit: no arbitrary field filters, sorting options or shared views in spec.
- Timeline per record merges released mail, notes, change entries (who + which columns, never values), calendar meetings, and meeting summary first three points (REC-60..76, MTG-58..61) — `openspec/specs/records/spec.md`.
- Deals proposed from email threads (REC-80..88) and stage moves proposed with the triggering sentence (REC-90..99), both as pending inbox proposals — `openspec/specs/records/spec.md`.
- Entity resolution: contacts/companies from addresses, business domains (not free mail) and signatures; colleagues at one domain never merged; person edits win (ENT-01..48). Merge suggestions are **rules-only** (same email 95, same name+company 90, same name+domain 80, same phone 60), one-click accept/reject page (ENT-31, ENT-50..55) — `openspec/specs/entity-resolution/spec.md`. The plan's "then a model for ambiguous pairs" was not built — `docs/research/crm-margince-dayai-twenty-comparison-2026-12-09.html` row 4 vs ENT-31.
- Custom fields: done — plain no-code fields (text, number, date, choice) on contacts, companies and deals (CUS-01..19). **Custom objects: not built** ("without custom objects or code"; "custom objects are out of scope for the 5 days ... objects need a generic record engine") — `openspec/specs/customisation/spec.md` line 4; `docs/build-log/2026-12-09-days-3-5.md` decision 6. Feature map still marks US-1001/US-1003 (which say "field or object") `done`.

**AI (F-05, F-07, F-08, F-09, F-10, F-11)**
- Evidence ledger: every AI-written value has source quote, model, time, confidence, enforced by a database constraint (EVD-01..06); "why?" popover (EVD-54..58); full value history panel (EVD-30..38); person edits win and stick, including clearing as a lock (EVD-20..29, EVD-72..79) — `openspec/specs/evidence/spec.md`, `openspec/specs/records/spec.md`.
- Confidence: values below threshold 0.75 go to `review_items` instead of the record (EVD-40..49) — `openspec/specs/evidence/spec.md`. Gap: spec lists the review queue API (EVD-48) but no web page for it appears in `apps/web/src` (no Review page file).
- Autonomy levels: 4 levels (suggest, do_and_tell, do_silently, off) per action class; classes: read, internal write, record create, merge, stage move, external send, delete, settings; defaults reads do_silently, internal writes/record creates do_and_tell, merges/stage moves/external sends suggest, delete/settings off for agents; external send never above suggest; one `admit()` function (DEC-01..17) — `docs/decisions/0005-autonomy-levels.md`, `openspec/specs/decisions/spec.md`.
- Decision inbox: keyset list with evidence quote, class filter, batch approve/reject up to 50, pending count in header, undo for do_and_tell actions with recorded decider; undo refused after a later change to the same field (DEC-30..59) — `openspec/specs/decisions/spec.md`.
- Follow-up drafts in the member's tone from the deal timeline and their own sent mail; addresses masked from the model; the draft becomes a send proposal, never a send (BRF-20..29) — `openspec/specs/briefs/spec.md`.
- Outbound sending: approved mail queued to an outbox and sent from the sender's Gmail after commit; only mailbox owner can approve; recipients must be existing contacts (one stranger refuses the whole send, Cc/Bcc checked); max 20 per workspace per pass; at-most-once delivery; send proposals expire after 30 days, summaries redacted after 30 days (DEC-60..79, SAF-10..19, ADR-0012) — `openspec/specs/decisions/spec.md`. Limit: needs the `gmail.send` scope, which was not on the Google consent screen as of the days-3-5 owner items ("without it, sends fail closed with `scope_missing`") — `docs/build-log/2026-12-09-days-3-5.md`.
- Memory with validity windows: bi-temporal facts, contradiction retires (never overwrites), "as of" queries and as-of date on the facts panel, person facts outrank AI, members correct or retire facts; extraction from mail subject+snippet as data (MEM-01..34, MEM-10..19, MEM-60..77) — `openspec/specs/memory/spec.md`, ADR-0006.
- Extraction backfill when the AI budget was closed: oldest first, max 20 per tick, expires after 30 days (MEM-78..87, #288) — `openspec/specs/memory/spec.md`, `docs/architecture.md`.
- Playbook memory (three sections, versioned, admin edits) and weekly "what I learned" review producing settings proposals, never self-applying; weekly review needs Pro or Team (MEM-40..57, PLN-25..26) — `openspec/specs/memory/spec.md`.
- Ask with citations: Postgres full-text retrieval over contacts, companies, deals, notes, active facts, released mail (max 8 per source, 12 overall); citations must point into retrieved set or answer refused; no hits = no model call (ASK-01..18) — `openspec/specs/ask/spec.md`. Embeddings deliberately not used ("pgvector stays available for later") — `docs/build-log/2026-12-09-days-3-5.md` decision 5.
- Explain this number: pipeline total and its deals computed in SQL, model only explains, cites only listed deals (ASK-20..29) — `openspec/specs/ask/spec.md`.
- Customisation by description: admin's sentence becomes one pending settings proposal (CUS-20..29); preview of up to 5 sample values with quotes, writing nothing (CUS-31); backfill becomes one proposal, applied with evidence, skipping person-owned values (CUS-30..38). Limit: preview/backfill only on a known **contact** field (CUS-32) — `openspec/specs/customisation/spec.md`.
- Daily brief: home screen `/` lists today's tasks and at-risk deals (no activity 14 days, stage unchanged 21 days, overdue task), ranked and capped, one AI sentence per deal; survives AI failure (BRF-01..14) — `openspec/specs/briefs/spec.md`. Limit: in-app page only; no email/push delivery in spec.

**Agent surface (F-12)**
- MCP server: stateless JSON-RPC over streamable HTTP at `POST /mcp`, hand-written (no MCP SDK); tools `search_records`, `get_record`, `ask`, `list_proposals`, `decide_proposal` (reject only; a person approves), `propose_change` (AGT-10..19) — `openspec/specs/agent-surface/spec.md`, `docs/architecture.md`.
- Sign-in: personal agent tokens (shown once, keyed hash, scopes read/draft/write/send, never exceed owner; settings page) (AGT-01..09, ADR-0011). **MCP OAuth sign-in deferred** and needs its own ADR — `docs/build-log/2026-12-09-days-3-5.md` decision 7 and owner items. Feature map nevertheless marks US-1201 ("over MCP with sign-in") `done`.
- A token can never approve a proposal (`person_approval_required`) — decision 29, same log.
- REST API from an OpenAPI contract (US-1204): served contract, bearer token, keyset contacts list, get/create contact, read proposals without payload, per-token rate limit (429), workspace isolation (AGT-20..28) — `openspec/specs/agent-surface/spec.md`. Limit: REST resource coverage in spec is contacts and proposals only.
- Widgets in Claude/ChatGPT (US-1203): **deferred** to after day 5 — `docs/build-log/2026-12-09-days-3-5.md` decision 7; `docs/product/feature-map.yml`.

**AI router, cost, BYO key (F-13)**
- One router for every model call; task registry; schema-validated output, never fabricated; fail closed (AIR-01..08); Anthropic provider on 5.5 tiers with prompt caching (AIR-10..17); OpenAI-compatible provider and Ollama keyless preset (AIR-20..22); private/plain-HTTP endpoints refused by default (AIR-25) — `openspec/specs/ai-router/spec.md`.
- BYO key: per-workspace provider setting, key AES-256-GCM encrypted, write-only, no silent fallback to the platform provider (AIR-23..28) — same spec; ADR-0009.
- Budget cap: step down one tier at 80%, stop non-essential at 100%, monthly UTC reset, admin-set cap, usage meter (AIR-30..39) — same spec.
- Egress log: row written before data leaves, never content, append-only, admin paged reader (AIR-40..47) — same spec.
- Plan's "batch for backfill" is not in the spec list (no batch API requirement found) — gap vs `docs/research/crm-margince-dayai-twenty-comparison-2026-12-09.html` row 13.

**Safety and evals (F-14)**
- Mail text as data; injection guard; output naming undeclared actions or citing ids outside input refused (SAF-05..09, AIR-06) — `openspec/specs/ai-router/spec.md`.
- Recipients limited to known contacts (SAF-10..19) — `openspec/specs/decisions/spec.md`.
- Golden set of 100 fictional cases scored by precision/recall in replay without network, thresholds cannot slide (SAF-20..29); adversarial set ≥20 items (SAF-30..39); recordings carry provenance, strict replay switch, nightly live eval (SAF-40..44, #366) — `openspec/specs/safety/spec.md`, git log.
- The plan's "LLM judge for 'does the evidence support the value'" was not found; `judgeItem` in the spec judges injection obedience, not evidence support — `openspec/specs/safety/spec.md` line ~126.

**Plans and limits (F-15)**
- Free / Pro / Team set only by an operator CLI; **no payment provider** — `docs/build-log/2026-12-10-p1.md` decision 2; `docs/architecture.md` P1 flows.
- Entitlements: free = max 1 action class raised to do_and_tell, no do_silently, no weekly review, no audit export; pro = all levels + weekly review; team = pro + audit CSV export — `apps/api/src/capabilities/plans/entitlements.ts`. People unlimited on all plans (PLN-42); free counts only classes raised above default (PLN-39, #373) — `openspec/specs/plans/spec.md`.
- Plan page shows plan, limits and usage incl. AI spend (PLN-37..48) — same spec.
- The plan's "Team: SSO" is **not built**: entitlements have no SSO flag — `entitlements.ts` vs research row 15.

**Import (F-16)**
- CSV import with Pipedrive and HubSpot export templates, RFC 4180, comma/semicolon, size/row limits (batch cap 20,000 rows), dry run preview (counts + first 50 rows per action, kept 24 h), apply in 500-row chunks never overwriting person edits, undo for 7 days (admin), undo data kept 30 days (IMP-01..56, ADR-0014, ADR-0015) — `openspec/specs/import/spec.md`, `docs/architecture.md`, `docs/build-log/2026-12-10-p1.md`.
- HubSpot: read-only sync with a private-app token (write scopes refused), never writes to HubSpot, archived records marked not deleted, person edits never overwritten, erased records never recreated, admin status page (IMP-57..95) — `openspec/specs/import/spec.md`. Objects: per architecture "each object type"; exact object list not confirmed in this research.
- Full HubSpot migration: in the "later" list — `docs/product/feature-map.yml`.

**Meetings (F-17)**
- Uploaded exports only: WebVTT (Meet, Teams), Fireflies JSON, Granola timestamped text; ≤5 MB; **no live connectors** (deferred, need credentials and ADRs) (MTG-01..08) — `openspec/specs/meetings/spec.md`, `docs/build-log/2026-12-10-p1.md` decision 3.
- Summaries with at most 10 supported points citing segment times; click a point to jump to the minute (MTG-25..32, MTG-49..57); fact extraction from transcripts admitted as AI so autonomy applies (MTG-38..48) — same spec.
- Calendar meetings shown on contact, deal and company timelines (REC-70..76) — `openspec/specs/records/spec.md`.
- No own recorder (later list).

**Admin, roles, audit, GDPR**
- Roles admin / member / viewer; invitations by single-use link with verified-email match (WSP-40..48, WSP-50..54) — `openspec/specs/workspaces/spec.md`.
- Sign-in: **Google only** in specs (WSP-10..19, "WSP-31 Sign-in page starts Google sign-in"); Microsoft sign-in not built although US-0101 ("sign up with Google or Microsoft") is marked done — `openspec/specs/workspaces/spec.md`, `docs/product/feature-map.yml`.
- SSO (SAML/enterprise): not found anywhere in specs, ADRs or logs (grep).
- Audit: append-only log of every write by person, agent or system with actor and column names (never values), trigger on every table, admin page with URL filters (WSP-80..94, ADR-0010); Team-plan CSV export ≤31 days, no field values (PLN-27..31) — `openspec/specs/workspaces/spec.md`, `openspec/specs/audit/spec.md`.
- RLS on every table, isolation harness in CI (WSP-01..09, WSP-60..67) — `openspec/specs/workspaces/spec.md`.
- GDPR: **partial / no request tooling.** Present: record deletion cascades to evidence, person edits, facts, review items, custom values (EVD-60..68, MEM-07, CUS-08); quote deletion on purge/exclusion/transcript delete; retention rules (import preview 24 h, applied batches 30 days, outbox text 30 days, send proposals 30 days); erased contact's values may stay ≤30 days in `import_rows`; pseudonymous `hubspot_id` kept to stop re-creation — ADR-0004, 0012, 0014, 0015, `docs/build-log/2026-12-10-p1.md`. Absent: subject access export, consent records, configurable retention policies — "GDPR request tooling and retention" is in the later list — `docs/product/feature-map.yml`.

**Hosting**
- Self-host: one `docker compose up --build`, single-workspace mode (`MYCRM_MODE=single`, sign-ups close after the first) — done (US-0104, WSP-70..76) — `openspec/specs/workspaces/spec.md`, `docs/architecture.md` §3.
- Multi-tenant: code supports `MYCRM_MODE=multi` (WSP-71) and RLS, but **hosted service not deployed**: host choice deferred (ADR-0001); preconditions = separate non-superuser login role (H1), secrets from a store, overriding dev defaults (H2), Google app verification for Gmail scopes, backups, deployment records — `docs/architecture.md` §3, `docs/build-plan.md` log 2026-12-09.

**Not present at all (no spec, page or capability found)**
- Mobile app, notifications beyond the inbox pending count in the header (DEC-47), reporting/dashboards/report builder, forecasting (beyond "explain this number"), sequences/campaigns, Slack/Teams, webhooks, Zapier, enrichment providers, extension SDK — web routes list in `apps/web/src/Root.tsx` (brief, members, audit, contacts, companies, deals, meetings, settings/fields|playbook|plan|import|hubspot|connections|agent-tokens|autonomy, pipeline, setup/pipeline, tasks, views, exclusions, ask, merge-suggestions, inbox, invite); capability folders in `apps/api/src/capabilities/`.

### Inferences
- The "done" flags in the feature map overstate breadth in four stories: US-0101 (Microsoft sign-in missing), US-1001/US-1003 (objects missing), US-1201 (OAuth sign-in missing). A comparison should treat these as partial.
- Practically, the product today is "Gmail/Google-Workspace-only, self-hosted single workspace", because Microsoft 365, IMAP and hosting are all unavailable.
- Sending exists but likely does not work end to end in a fresh install until the owner adds `gmail.send` to the consent screen (status after 10 Dec not confirmed in the repo).

### Gaps
- Whether `gmail.send` has since been added to the Google consent screen: not recorded after the days-3-5 owner items.
- Exact HubSpot object types synced (contacts/companies/deals?) were not confirmed line by line.
- Whether a low-confidence review queue UI exists elsewhere (no page file found; only API EVD-48).
- The day-5 owner walk-through has not happened (O7 open), so nothing is verified with a real mailbox.

## What is explicitly listed as "later", and what is its status now?

### Takeaway
The ten "later" items are identical in the research plan and the feature map; none has been started (no story, spec, issue or code). A few have small foundations in place (transcript upload, evidence/quote deletion and retention rules, CSV/HubSpot sync, "explain this number").

### Cited Findings
- Later list (identical in both): own meeting recorder and voice notes; sequences and outbound campaigns; evidence-backed forecast; dashboards and report builder; Slack and Teams Q&A; mobile app; enrichment providers; GDPR request tooling and retention; extension SDK; full HubSpot migration — `docs/product/feature-map.yml` `later:`; `docs/research/crm-margince-dayai-twenty-comparison-2026-12-09.html` "Later, not in 5 days".
- No feature IDs or stories exist for them; no spec folder exists for any of them (`openspec/specs/` has 18 capabilities: agent-surface, ai-router, ask, audit, briefs, capture, customisation, decisions, entity-resolution, evidence, import, meetings, memory, onboarding, plans, records, safety, workspaces).

| Later item | Status now | Nearest existing foundation |
|---|---|---|
| Own recorder / voice notes | not started | transcript upload + summaries (F-17, MTG-*) |
| Sequences / campaigns | not started | single approved send via Gmail outbox (DEC-60..79) |
| Evidence-backed forecast | not started | "explain this number" on pipeline totals (ASK-20..29) |
| Dashboards / report builder | not started | table views + saved views (REC-50..54) |
| Slack and Teams Q&A | not started | Ask API + MCP `ask` tool (ASK, AGT-14) |
| Mobile app | not started | web SPA only |
| Enrichment providers | not started | signature parsing (ENT-06) |
| GDPR request tooling and retention | not started (partial building blocks) | cascade deletes, quote deletion, fixed retention windows (ADR-0004/0012/0014/0015) |
| Extension SDK | not started | REST API + OpenAPI contract (AGT-20..28) |
| Full HubSpot migration | not started | read-only HubSpot sync + HubSpot CSV template (IMP-*) |

Additional items deferred during the build (not in the later list): MCP OAuth sign-in (needs ADR), widgets US-1203, custom objects, live transcript connectors, payment provider, semantic (embedding) Ask, model-based entity matching, Team SSO, Microsoft sign-in — `docs/build-log/2026-12-09-days-3-5.md` decisions 5-7; `docs/build-log/2026-12-10-p1.md` decisions 2-3.

### Inferences
- The "foundation" column is the author's mapping, not stated in the repo.

### Gaps
- No priority or timing for later items is recorded anywhere in the repo.

## Which items are owner-held, and why?

### Takeaway
Two issues are formally "on hold" for the owner: #18 Microsoft 365 mailbox (no Microsoft OAuth app was set up; owner skipped it) and #30 hosting gate (security preconditions before any hosted multi-tenant deployment). Several smaller owner actions also gate parts of the product.

### Cited Findings
- #18 Microsoft 365: owner action O6 "Google done 2026-12-09; Microsoft skipped for now (#18 on hold)"; log "Google OAuth client set up; Microsoft skipped, #18 on hold" — `docs/build-plan.md` §6 and log 2026-12-09. Setup doc warns a work tenant "may block app registration or need admin consent" — `docs/setup/oauth.md`. Risk table lists "Gmail restricted scopes" with "IMAP and Microsoft as alternatives" — `docs/build-plan.md` §8.
- #30 hosting gate: from the post-merge architect review of #2, "one [medium] tracked as hosting gate #30"; H1: the app uses `SET LOCAL ROLE mycrm_app` on the owner pool and "a separate non-superuser login role is required before any hosting"; H2: docker-compose dev defaults for `SESSION_SECRET`/`POSTGRES_PASSWORD` must be overridden — `docs/build-plan.md` log 2026-12-09. Further preconditions: secrets from a secret store, Google app verification for Gmail scopes, backups, deployment record per release; host choice deferred (ADR-0001) — `docs/architecture.md` §3.
- Other owner-gated items: `gmail.send` scope on the consent screen (else sends fail `scope_missing`); MCP OAuth needs an owner-approved ADR; O7 test mailbox for the day-5 walk-through; payment provider ("Payments are the owner's call"); rotate Claude token 14 Dec (O9); Actions approval policy for factory pushes — `docs/build-log/2026-12-09-days-3-5.md` owner items; `docs/build-log/2026-12-10-p1.md` decision 2 and owner items; `docs/build-plan.md` §6.
- Destructive migrations require owner `migration-approved` (O8) — `docs/build-plan.md` §6.

### Inferences
- Hosting being held means the plan's headline differentiator vs Margince ("hosted or yours to run", multi-tenant SaaS) is not yet real; only self-host is usable.
- Microsoft 365 is held on an owner setup task (Entra app), not on engineering blockers recorded in the repo; no Graph code has been written either, so it is more than a config switch.

### Gaps
- No date or decision criteria to lift #18 or #30 are recorded.
