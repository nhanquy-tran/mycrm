# How the AI factory builds mycrm

mycrm is built by the [AI factory](https://github.com/nhanquy-tran/ai-factory) pinned to tag `v1` (v1.13.0 on 9 Dec 2026). Settings: [`.factory/config.yml`](../.factory/config.yml). The plan, status and log: [build-plan.md](build-plan.md). Traceability rules: [traceability/README.md](traceability/README.md).

## 1. Roles

| Who | Where | Does |
|---|---|---|
| Owner | GitHub, chat with the lead | Decides scope and risk, sets secrets, approves destructive migrations (`migration-approved`), the day-5 walk-through |
| Lead | Claude desktop session "CRM project" | Turns stories into build items, runs spec waves with spec-writer and spec-reviewer agents, merges green PRs with `land`, keeps the plan and matrix current |
| AI Factory session | Claude desktop session, repo `ai-factory` | Owns the factory itself: workflows, gates, packs, releases |
| Factory agents | GitHub Actions | Test writer, developer, debugger, reviewers, architect; prompts are factory core + node-postgres pack rules + `.factory/overlay/<role>.md` |

## 2. One item, end to end

```mermaid
flowchart TB
  fm[feature-map.yml<br/>F-nn → US-nnss] --> issue[Build item issue<br/>US-nnss: title · labels story, feature, risk]
  issue --> spec[Spec writer → openspec/changes/us-nnss-slug<br/>proposal · design · tasks · delta spec with CODE-nn requirements]
  spec --> review[Spec reviewer<br/>security, fail-closed, testability, size]
  review --> specpr[Spec PR 'spec: … (#n)'<br/>spec gate: OpenSpec strict + factory spec rules]
  specpr -->|land| ready[issue gets ready]
  ready --> sched{Scheduler<br/>lanes free? Touches lock free?<br/>dependencies merged?}
  sched --> build[Factory 3: build in Actions]
  subgraph build_steps[Build job]
    direction TB
    risk[Risk tier<br/>risk:high → Claude Sonnet 5.5 · else DeepSeek V4 Pro]
    tw[Test writer commit<br/>tests name CODE-nn, red]
    dev[Developer commit<br/>green]
    gates[Gates: check:ci, build, pack gates,<br/>RLS + owners + module boundaries, traceability]
    risk --> tw --> dev --> gates
  end
  build --> build_steps
  build_steps --> pr[Build PR 'feat: … (#n)'<br/>Closes #n · Story · Spec]
  pr --> checks[CI · stack smoke · factory review<br/>architect + 2nd review stage when risk high<br/>security · product check · evals]
  checks -->|findings high/medium| fix[Debugger fix round]
  fix --> checks
  checks -->|all green| land[land: update from main once,<br/>wait for checks on that head, squash-merge]
  land --> archive[Change archived into openspec/specs<br/>feature-map status · npm run trace]
```

### Step details

1. **Plan a wave.** The lead takes the next 1-2 days of stories from `feature-map.yml` and opens 2-5 build items per story (`US-nnss: …`, labels `story:US-nnss`, `feature:F-nn`, `risk:high` when the feature is high risk). One wave at a time, never the whole backlog.
2. **Spec.** Spec-writer agents write one OpenSpec change per item, in parallel on disjoint folders. Each proposal starts with `Story:`, `Feature:`, `Implements #n`, `Depends on #m`, `Touches:`. Requirements use the feature's code and an ID range given by the lead (`WSP-10..19`). Specs never fix migration numbers.
3. **Review.** A spec-reviewer agent per batch checks security, fail-closed paths, testability, size (one PR, about 300-800 lines) and consistency with sibling changes, and fixes clear defects.
4. **Merge the spec.** The spec gate runs `openspec validate --strict` and the factory rules (scenario limit 12 in light mode, risk sections for risk high, Touches includes the capability). `land` merges it; the issue becomes `ready`.
5. **Build.** The scheduler starts a build when a lane is free, the item's `Touches:` lock is free and its dependencies are merged. Risk-high items build on Claude via the subscription token; others on DeepSeek. When Claude hits a subscription limit the item is labelled `usage-limit` and re-queued after the reset; DeepSeek lanes keep going.
6. **Gate and review.** Tests come first (test writer commit), then the code. The PR runs CI, the stack smoke test, the factory review (Claude reviews DeepSeek code and vice versa), the architect and a second stage for risk high, security scans, the product check for UI or risk-high PRs and the AI evals when they exist. High or medium findings start a debugger fix round.
7. **Land.** `npx -y github:nhanquy-tran/ai-factory#v1 land <pr>` updates the PR from main once, waits for the checks on that exact head and squash-merges. It stops on a conflict, a failure or a push during the checks.
8. **Trace.** The change is archived into `openspec/specs/`, the story status moves on, and `npm run trace` refreshes `traceability/matrix.md`.

## 3. Lanes and parallelism

| Setting | Value | Meaning |
|---|---|---|
| `scheduler.enabled` | off until the pilot build lands | Then builds start on their own every 30 minutes and after each build |
| `scheduler.max_parallel` | 6 at first, up to 10 | Total builds at once |
| Lanes | database 1, shared, web | A migration build holds the database lane; web-only items use web lanes |
| `Touches:` lock | per capability | Two builds never change the same capability at once |

Spec waves run on the desktop with up to 6 agents at a time (writers and reviewers on separate folders).

## 4. Gates that protect mycrm

| Gate | Source | Fails when |
|---|---|---|
| Migrations | node-postgres pack | A merged migration changes, a number is reused or not above main, destructive SQL without `migration-approved` |
| Isolation | node-postgres pack `rls-check` | A table lacks `workspace_id`, forced RLS or a policy (unless waived with a reason) |
| Modules | `modules` config | A deep import into another capability; a write to a table owned by another capability |
| Traceability | `traceability.id` + `npm run trace -- --check` | A requirement has no test naming it; a change names no story |
| Spec | spec gate | OpenSpec invalid, too many scenarios, missing risk sections or Touches |
| Product | U5 product check | A page errors, logs a console error or renders blank |
| Evals | U6 eval gate (from M4) | A golden case fails any of its runs; an `injection` case fails once |
| Security | CodeQL, secret scan, dependency and licence review | A finding at or above the threshold; a licence that clashes with BSL |

## 5. What the owner sees and does

- **Control pane:** the factory dashboard lists mycrm; the "Factory state" issue shows queues, lanes and holds.
- **Labels needing you:** `needs-human` (a build gave up), `migration-approved` (destructive SQL), `evals-approved` (a golden case changed).
- **Secrets:** `CLAUDE_CODE_OAUTH_TOKEN` (risk-high builds and reviews, unattended 9-14 Dec, then remove or rotate), `DEEPSEEK_API_KEY`, `FACTORY_TOKEN` (lets factory-opened PRs run their own CI, security and architect jobs without approval).
- **Day 5:** the walk-through in the build plan, section 9.
