# mycrm build plan

Owner: nhanquy-tran · Lead: Claude (desktop lead session "CRM project") · Started: 2026-12-09 · Target: core live in local Docker by day 5

This file is the plan of record. The lead session updates the **Status** table and the **Log** at every checkpoint. Scope comes from `docs/product/feature-map.yml`; the reasoning is in `docs/research/` (three reports, 9 Dec 2026).

## 1. Goal and definition of done

Build the 5-day core of an AI-native CRM for first-time small-business buyers: it fills itself from mail and calendar, every AI-written value shows its evidence and confidence, the AI acts within an autonomy level per action class, memory keeps history and learns from corrections, and agents work in it over MCP with the user's rights.

Done means, for each P0 feature:
- every story specced, built, reviewed and merged through the factory;
- every requirement named by at least one test (`traceability` gate) and `npm run trace -- --check` clean;
- `npm run check:ci`, `npm run build` and the Docker stack smoke test pass on `main`;
- the owner's day-5 walk-through with a test mailbox passes (checklist in section 9).

Success measures built into the product from day 1: time to first value under 15 minutes; 100% of AI-written values with evidence (database constraint); extraction precision at least 0.9 on the golden set (pass^3); zero external sends without approval at default settings; AI cost under $3 per active user a month.

## 2. Scope

17 features, 60 stories, about 232 build items (feature map). P0: F-01 to F-14. P1: F-15 to F-17 (slip to days 6-7 if needed). Later: see `later:` in the feature map.

## 3. Timeline

Times are GMT+7. Each build day targets about 44 merged items over up to 10 lanes; specs are written one milestone ahead.

| Day | Date | Milestone | Features | Items | Exit check (evening) |
|---|---|---|---|---|---|
| 0 | Tue 9 Dec | Setup | Repo, factory adoption, upgrades U1-U5, product map, M0 and M1 specs | - | Factory doctor green; pilot item built end to end; 30+ M0/M1 specs merged |
| 1 | Wed 10 Dec | M0 Foundation | F-01, F-13 (router core), F-02 (connect) | ~35 | Workspaces with RLS, sign-in, audit log, AI router, mailbox connect; stack smoke green |
| 2 | Thu 11 Dec | M1 Capture and records | F-02, F-03, F-04, F-05, F-06 | ~60 | Mail becomes records with evidence; **checkpoint A: ≥40 items/day or replan** |
| 3 | Fri 12 Dec | M2 Trust and memory | F-06, F-07, F-08 | ~55 | Decision inbox, autonomy levels, memory with history |
| 4 | Sat 13 Dec | M3 Intelligence and agents | F-09, F-10, F-11, F-12 | ~55 | Ask, customisation by description, brief, MCP; **checkpoint B: P1 in or out** |
| 5 | Sun 14 Dec | M4 Hardening | F-14, F-15, F-16, F-17 | ~15 | Golden-set evals, injection tests, E2E journeys, completion review, owner walk-through |

If checkpoint A misses: F-08 drops to its first three stories, F-10 to US-1003 only, and P1 moves to days 6-7.

Actual: P0 was merged by 10 Dec and P1 the same day, so checkpoints A and B are moot. Day 5 keeps the hardening and the owner walk-through.

## 4. How each item flows (factory v1, light mode, risk tiers)

1. **Story to items.** The lead turns each story into 2-5 build items (GitHub issues titled `US-nnss: <item>`, labels `story:US-nnss`, `feature:F-nn`, `risk:high` where the feature is high risk, `autopilot`).
2. **Spec.** Spec writer agent writes `openspec/changes/<us-nnss>-<slug>/` (proposal naming the story and issue, design citing ADRs, tasks, delta spec with `CODE-nn` requirements and scenarios). Risk-high specs get the architect. Spec PR merged → issue `ready`.
3. **Build.** Scheduler starts the build in a lane: test writer commit (tests name the requirement IDs, red), developer commit (green), gates (check, pack gates, trace, build, smoke), PR `<type>: <summary> (#issue)` with `Story:` and `Spec:`.
4. **Review.** AI review (cross-family: Sonnet reviews DeepSeek, DeepSeek or Opus second stage reviews Claude on risk-high). High or medium findings → fix round.
5. **Merge.** `npx -y github:nhanquy-tran/ai-factory#v1 land <pr>`: updates from main once, waits for checks on that head, squash-merges; main stays green. Archive the change; the feature map status moves to `done`.
6. **Trace.** `npm run trace` refreshes the matrix; the completion review per milestone checks gaps.

Lanes: risk-high items build with Claude Sonnet 5.5 (subscription token in Actions); normal items with DeepSeek V4 Pro. Lane locks by capability (`Touches:`) so two lanes never edit the same module.

## 5. Factory upgrades (in nhanquy-tran/ai-factory, done before or during day 1)

| # | Upgrade | Needed by | Owner of the work | Status |
|---|---|---|---|---|
| U1 | Per-risk build model (`models.build_high` for risk:high on Claude via `CLAUDE_CODE_OAUTH_TOKEN`, already supported since v1.4.0; DeepSeek for normal); `max_parallel` up to 10; re-queue after a subscription-limit failure | Day 1 | AI Factory session | done: ai-factory v1.10.0 (`models.build_high`, 10 lanes, usage-limit hold); adopted 2026-12-09 |
| U2 | `node-postgres` stack pack: SQL migration checks (numbered, applied never changed, destructive SQL needs `migration-approved`), workspace_id + RLS check within the same migration file with an explicit waiver comment, service Postgres in CI, platform notes | Day 1 (first) | AI Factory session | done: ai-factory v1.9.0, adopted 2026-12-09 |
| U3 | Module and contract gates: static import-boundary check (no new dependency); one owner module per table; OpenAPI contract as the single API source; lane lock per capability; rebase and recheck once at the gate before merge (private personal repos have no GitHub merge queue) | Day 2 | AI Factory session | done: ai-factory v1.11.0 (module boundaries, table owners, `land` merge queue); adopted 2026-12-09 |
| U4 | Spec waves from a product map, one wave (the next 1-2 days) at a time, never all items up front | Day 0 | Lead, by hand; factory later | in progress (manual) |
| U5 | Product check: Docker Compose preview, Playwright smoke, screenshots on the PR; on risk:high and UI-touching PRs and nightly on main (5-10 min each) | Day 2 | AI Factory session | done: ai-factory v1.12.0; adopted 2026-12-09 (pages list grows as screens land) |
| U6 | Security scans (done in v1.8.0); AI eval runner contract in the core (golden-set format, recorded provider); the golden data lives in mycrm | Day 4 | AI Factory session + mycrm | scans done; runner waiting for owner OK |
| U7 | Lifecycle traceability in the core: feature-map and story checks, PR template fields, release and deployment records, CR flow (mycrm's `npm run trace` is the pilot) | Day 5 | mycrm first, then factory | planned |

## 6. Setup and owner actions

| # | Action | Who | Status |
|---|---|---|---|
| O1 | Decisions: private repo, TypeScript + Postgres, local Docker demo, BSL 1.1 | owner | done 2026-12-09 |
| O1b | Releases U1-U6 in nhanquy-tran/ai-factory; personal Claude subscription token unattended in Actions | owner | done 2026-12-09: U1-U6 approved; token may run unattended 9-14 Dec 2026, then remove or rotate `CLAUDE_CODE_OAUTH_TOKEN` (O9) |
| O2 | `gh secret set CLAUDE_CODE_OAUTH_TOKEN -R nhanquy-tran/mycrm` (value from `claude setup-token`) | owner | done 2026-12-09 |
| O3 | `gh secret set DEEPSEEK_API_KEY -R nhanquy-tran/mycrm` (cap the key at $50) | owner | done 2026-12-09 |
| O4 | `CLAUDE_API_KEY` (paid API fallback, cap $80) | owner | not needed: reviews, architect and risk-high builds use the subscription token; add it only if subscription limits stall lanes |
| O5 | `FACTORY_TOKEN` (PAT with repo and workflow scopes) | owner | optional: the private repo's CI has `workflow_dispatch` and builds dispatch it; add it only if factory PRs show no CI |
| O6 | Google Cloud OAuth client (Gmail read, Calendar read; test users) in a local `.env`; steps in `docs/setup/oauth.md` | owner | Google done 2026-12-09; Microsoft skipped for now (#18 on hold) |
| O7 | A test mailbox with realistic sales mail for the day-5 walk-through | owner | open, needed by day 5 |
| O9 | 14 Dec 2026: remove or rotate `CLAUDE_CODE_OAUTH_TOKEN` (`gh secret delete CLAUDE_CODE_OAUTH_TOKEN -R nhanquy-tran/mycrm`) | owner | due 14 Dec |
| O8 | Approve any migration that drops, renames or retypes (`migration-approved`) | owner | as needed |

## 7. Budget

| Item | At API prices | Cash | Paid by |
|---|---|---|---|
| Day 0 upgrades and product map | $250-400 | $0 | Claude subscription |
| Specs and architect (~232) | $450-700 | $0 | subscription |
| Risk-high builds on Claude (~110) | $800-1,200 | $0 | subscription (Actions via OAuth token) |
| Normal builds on DeepSeek (~120) | $25-40 | $25-40 | DeepSeek |
| Reviews | $70-130 | $0-25 | subscription, API fallback |
| Lead session, 6 days | $600-900 | $0 | subscription |
| API fallback when limits hit | - | $0 (none set) | Anthropic API only if added later |
| **Total** | **$2,200-3,400** | **$25-65** | |

GitHub Actions minutes: private repo, so builds use the plan's quota; expect 2,000-4,000 minutes over the run. The lead checks usage each evening and moves builds to the laptop if the quota runs low.

## 8. Risks

| Risk | Mitigation | Trigger to act |
|---|---|---|
| Subscription limits stop lanes | U1 fallback to DeepSeek; queue risk-high until reset | 2 lanes blocked > 30 min |
| Lanes collide | U3 module boundaries, contract-first, lane locks, merge queue | 3 rebase failures in an hour |
| Specs bottleneck | Write specs one milestone ahead; batches of 5-10 | Queue of ready items < 10 |
| Merged but not working | U5 preview + smoke; owner walk-through | Any smoke failure on main |
| Gmail restricted scopes | Test users only; IMAP and Microsoft as alternatives | - |
| Prompt injection via mail | ADR-0005 admission, SAF stories, injection cases in the golden set | Any eval failure |
| Actions minutes run out | Laptop builds through `ai-factory gates` | Under 500 minutes left |
| Competitor code contamination | ADR-0003 clean room | Any reference to competitor source |

## 9. Day-5 walk-through (owner, about an hour)

1. `docker compose up --build`, open http://localhost:8090, sign up with Google or Microsoft.
2. Connect the test mailbox; first deals and contacts appear within 15 minutes.
3. Open a deal: every AI value has a "why?" with a quote and confidence; edit one, confirm it sticks after a new mail.
4. Decision inbox: approve, reject and undo; change an autonomy level; confirm sends need approval.
5. Ask "which deals are at risk and why?"; check citations.
6. Add a field by description; check the 5-record preview and the backfill approval.
7. Connect Claude over MCP; propose a change from inside Claude, then approve it in the app's decision inbox (a token can never approve, ADR-0011).
8. Read `docs/traceability/matrix.md`: no gaps for P0.

## 10. Status

Updated 10 Dec 2026. Details per run are in [build-log/](build-log/).

| Features | Priority | Status | Built |
|---|---|---|---|
| F-01 to F-14 | P0 | done, except Microsoft 365 mail (#18, on hold), widgets in Claude and ChatGPT (US-1203, deferred) and custom objects (out of scope) | 9-10 Dec ([days 3-5 log](build-log/2026-12-09-days-3-5.md)) |
| F-15 Plans, F-16 Import, F-17 Meetings | P1 | done | 10 Dec ([P1 log](build-log/2026-12-10-p1.md)), ahead of the day-4 checkpoint |
| Quote deletion (US-0302), extraction backfill (US-0801) | owner follow-ups | done (#288 being built) | 10 Dec |

Still open: hosting gate #30 (on hold), the day-5 walk-through (O7 test mailbox) and the owner items in the P1 log.

## 11. Log

- 2026-12-10: P1 built (F-15 plans, F-16 import and HubSpot sync, F-17 meetings) plus quote deletion (US-0302) and extraction backfill (US-0801, #288): 52 PRs merged from 23:17 9 Dec to 02:36 10 Dec UTC. ADRs 0013, 0014 and 0015 proposed for the owner. Decisions and owner items: [build-log/2026-12-10-p1.md](build-log/2026-12-10-p1.md).
- 2026-12-10: Owner answered the day 3-5 items: ADRs 0011 and 0012 accepted, quotes deleted on purge or exclusion, extraction backfill wanted, P1 goes ahead.
- 2026-12-09 (afternoon): Day-1 wave specced and reviewed: 20 items (#2-#17, #25, #29, #32; #18 on hold) with spec-writer and spec-reviewer agents (up to 6 in parallel), architect findings folded in (spec PRs #36, #34). Merged builds: #2 (PR #22), #4 (#31), #12 (#35), #29 (#39). Post-merge architect review of #2 found 3 mediums: two fixed by #29, one tracked as hosting gate #30. Factory fixes found while building and released the same day: land crash (v1.12.1), land merged with pending runs (v1.13.1), architect verdict as a status (v1.13.3), scheduler ignored dependencies and locks with batch spec commits (v1.13.2), no Postgres in build jobs (v1.14.0), change lookup picked the wrong change for batch commits (v1.14.1). Rule: one issue per spec PR. Scheduler on at 6 lanes; actual parallelism is set by the dependency graph (2-5). A background lander lands green factory PRs with `land --require security`.
- 2026-12-09: U6 released (ai-factory v1.13.0, eval gate); adopt with the golden set in M4. Owner decided O1b. Specs never fix migration numbers (CLAUDE.md rule 10). ADR-0010 audit log. Pilot build of #2 started.
- 2026-12-09: Wave-1 spec review decisions (lead): (1) the app runs queries via `set local role mycrm_app` on the owner pool, guarded by WSP-03 tests; a separate non-superuser login role is required before any hosting (hosting gate H1). (2) docker-compose keeps dev-only defaults for SESSION_SECRET like POSTGRES_PASSWORD; self-host docs must tell people to override them (H2). (3) `sign_in_with_identity` stays callable by the app role, safe only after ID-token verification; covered by H1. ADR-0009 secrets at rest added.
- 2026-12-09: U5 released (ai-factory v1.12.0, product check); adopted. Google OAuth client set up; Microsoft skipped, #18 on hold.
- 2026-12-09: U3 released (ai-factory v1.11.0); mycrm sets `modules.roots` and `owners: true`.
- 2026-12-09: U1 released (ai-factory v1.10.0); mycrm sets `models.build_high` to Claude Sonnet 5.5 and 10 lanes (scheduler still off until the pilot). Owner set CLAUDE_CODE_OAUTH_TOKEN and DEEPSEEK_API_KEY.
- 2026-12-09: U2 released (ai-factory v1.9.0, node-postgres pack plus the first-adoption fix); mycrm adopts `packs: [node-postgres]`. Wave-1 issues #2-#18 created.
- 2026-12-09: AI Factory session reviewed U1-U6: agreed design changes above (U1 smaller since OAuth builds exist; no merge queue on personal repos; waves not bulk issues; U5 selective). It needs the owner's OK to cut releases in the public ai-factory repo.
- 2026-12-09: Owner approved the build (private, TypeScript + Postgres, local Docker, BSL). Repo created; skeleton with health endpoints, migrations runner, CI and Docker stack; feature map, ADR-0001 to 0008, traceability model and this plan written. Upgrade brief sent to the AI Factory session.
