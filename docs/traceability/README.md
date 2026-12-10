# Traceability: from feature to production and back

Every piece of mycrm can be traced in both directions:

```
Feature F-05 ─► Story US-0501 ─► Build item (issue #42) ─► Spec (OpenSpec change + requirement EVD-03)
   ▲                                                         │
   │                                                         ├─► Design (design.md, ADR-0004)
   │                                                         ├─► Code (PR #57, commits)
   │                                                         ├─► Tests (test names contain EVD-03)
   │                                                         └─► Release (v0.3.0) ─► Deployment record
   └──────────── Change request CR-007 (issue) ◄──────────── feedback, defect or new need
```

## Identifiers

| Level | ID | Lives in | Rule |
|---|---|---|---|
| Feature | `F-nn` | `docs/product/feature-map.yml` | One capability code per feature (for example `EVD`) |
| User story | `US-nnss` (`nn` = feature) | `feature-map.yml`, then a GitHub issue labelled `story` | Written as role, want, so-that |
| Build item | GitHub issue `#n`, title starts with the story ID | GitHub Issues, labels `story:US-nnss`, `feature:F-nn` | One issue = one OpenSpec change = one build PR |
| Spec change | `openspec/changes/<us-nnss>-<slug>/` | proposal, design, tasks, delta specs | `proposal.md` names the story and the issue |
| Requirement | `CODE-nn` (for example `EVD-03`) | `openspec/specs/<capability>/spec.md` as `### Requirement: EVD-03 ...` | Numbers are never reused, even when a requirement is removed |
| Architecture | `ADR-nnnn` | `docs/decisions/` | `design.md` cites the ADRs it relies on |
| Code | PR `#n` | PR title `<type>: <summary> (#issue)`, body `Closes #issue`, `Story: US-nnss`, `Spec: <change>` | The PR template asks for all three |
| Test | test name | `*.test.ts(x)`, end-to-end journeys `e2e/*.e2e.ts` (ADR-0016) | Each test's name contains the requirement ID it checks |
| Release | `vX.Y.Z` | Git tag + GitHub release | Release notes list the stories and CRs it ships |
| Deployment | `D-yyyymmdd-n` | `docs/traceability/deployments.md` | Which release went where, by whom, with rollback notes |
| Change request | `CR-nnn` | GitHub issue labelled `change-request` | Names the F, US and requirement IDs it changes; becomes a new build item |

## Rules the gates enforce

1. Every requirement in `openspec/specs` has at least one test that names it (factory `traceability.id`).
2. Every spec change names a story in `proposal.md`, and every story exists in `feature-map.yml` (`npm run trace -- --check`).
3. Every build PR closes an issue and names its story and spec (PR template plus the factory's PR checks).
4. Requirement IDs are append-only: a changed requirement keeps its ID; a removed one is marked `Removed in CR-nnn`.
5. A change after release is a CR issue first, never a direct edit: CR, then new or changed story, then spec delta, then PR.

## The matrix

`npm run trace` writes `docs/traceability/matrix.md`: one row per requirement with its feature, story, issue, spec, tests, PRs and release, and a gap list (stories without specs, requirements without tests, CRs without a delivery). The completion review at the end of each milestone reads it.
