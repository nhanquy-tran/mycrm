Story: US-0302
Feature: F-03
Implements #70
Depends on: #69
Touches: capture, packages/db/migrations, packages/shared/src/index.ts, apps/api/src/app.ts, apps/web/src/api.ts, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx, apps/web/src/ExclusionsPage.tsx

# Exclusion rules by domain, address and label

## Why

US-0302: a member decides what mail the capture engine may read by setting exclusion rules for a domain, an address or a provider label, so private or unwanted mail never reaches records. This change delivers the rules and their management surface. The capture queue the rules will govern is #69; the check that applies them to mail is US-0301.

## What changes

- New `capture_exclusions` table (owner: capture): one rule per workspace, kind `domain`, `address` or `label`, a lowercased value, forced RLS and the ADR-0010 audit trigger.
- `pgExclusionStore` in `exclusion-store.ts`, exposing `listExclusions`, `addExclusion` and `removeExclusion`, added to the existing capture `index.ts` from #69 and wired in `Deps` as `captureExclusions`.
- `exclusionRoutes` (`GET`, `POST` and `DELETE /capture/exclusions`) wired in `app.ts`; members add and remove, viewers read, writes run as the caller.
- A settings page `ExclusionsPage` at `/exclusions` that lists rules and lets members add and remove them, with a header link.
- Shared `ExclusionKind` and `ExclusionRuleView` types.

## Out of scope

- Applying rules to mail: the sender check consults them in US-0301; here a rule only exists and is listed.
- Personal and internal mail detection (US-0301); mail sync and backfill (US-0304, US-0202).
- Editing a rule's value: rules are add and remove only.
- Records, entity resolution and evidence (F-04, F-05, F-06).

## Impact

- New: `packages/db/migrations/NNNN_capture_exclusions.sql`, `apps/api/src/capabilities/capture/exclusions.ts` and `exclusion-store.ts` (added to the capture capability that #69 creates), `apps/web/src/ExclusionsPage.tsx`.
- Changed: `apps/api/src/capabilities/capture/index.ts` (adds exports next to #69's), `packages/shared/src/index.ts`, `apps/api/src/app.ts`, `apps/web/src/api.ts`, `Root.tsx`, `WorkspaceHeader.tsx`, and their tests.
