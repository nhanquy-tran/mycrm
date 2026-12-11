import { describe, expect, it } from "vitest";
import {
  createBackfillApi,
  createBriefApi,
  createConnectionsApi,
  createFirstValueApi,
  createRecordsApi,
} from "../../apps/web/src/api";
import { createOnboardingApi } from "../../apps/web/src/onboardingApi";
import { enabled, external, useContract } from "./kit";

describe.skipIf(!enabled)("contract: mailbox connections", () => {
  const kit = useContract();

  const connected = async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    const email = await kit.connectMailbox(ws, m.user);
    return { ws, m, email, api: createConnectionsApi(m.fetch) };
  };

  it("ONB-54 connections.list returns the member's mailboxes", async () => {
    const { email, api } = await connected();
    const r = await api.list();
    if (r.kind !== "ok") throw new Error(JSON.stringify(r));
    expect(r.value).toEqual([expect.objectContaining({ provider: "google", accountEmail: email, status: "active" })]);
  });

  it("ONB-54 connections.list maps a missing session to unauthenticated", async () => {
    expect(await createConnectionsApi(kit.anonymous().fetch).list()).toEqual({ kind: "unauthenticated" });
  });

  it("ONB-52 connections.impact returns what a disconnect would purge", async () => {
    const { email, api } = await connected();
    expect(await api.impact()).toEqual({
      kind: "ok",
      value: { accountEmail: email, calendarEvents: 0, heldMail: 0, syncCursors: 0, shared: false },
    });
  });

  it("ONB-54 connections.impact maps no mailbox's 404 to not_connected", async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    expect(await createConnectionsApi(m.fetch).impact()).toEqual({ kind: "not_connected" });
  });

  it("ONB-53 connections.disconnect removes the mailbox and revokes the token", async () => {
    const { ws, m, api } = await connected();
    expect(await api.disconnect()).toEqual({
      kind: "ok",
      value: { revoked: true, purged: { calendarEvents: 0, heldMail: 0, syncCursors: 0 } },
    });
    expect(await kit.owner("select id from mailbox_connections where workspace_id = $1 and user_id = $2", [ws, m.user])).toEqual([]);
    expect(external.calls).toContain("https://oauth2.googleapis.com/revoke");
    expect(await api.disconnect()).toEqual({ kind: "not_connected" });
  });
});

describe.skipIf(!enabled)("contract: backfill and first value", () => {
  const kit = useContract();

  it("ONB-21 backfill.start creates the running job for the connected mailbox", async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    await kit.connectMailbox(ws, m.user);
    const r = await createBackfillApi(m.fetch).start();
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.value).toMatchObject({ status: "running", processed: 0, stalled: false });
    expect(await kit.owner("select status from onboarding_backfills where workspace_id = $1 and user_id = $2", [ws, m.user])).toEqual([
      { status: "running" },
    ]);
  });

  it("ONB-21 backfill.start maps no mailbox's 404 to not_connected", async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    expect(await createBackfillApi(m.fetch).start()).toEqual({ kind: "not_connected" });
  });

  it("ONB-23 backfill.get returns the progress and maps no job's 404 to no_backfill", async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    await kit.connectMailbox(ws, m.user);
    const api = createBackfillApi(m.fetch);
    expect(await api.get()).toEqual({ kind: "no_backfill" });
    const started = await api.start();
    expect(await api.get()).toEqual(started);
  });

  it("ONB-39 firstValue.get returns readiness with the active deals", async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    await kit.connectMailbox(ws, m.user);
    await createBackfillApi(m.fetch).start();
    const deal = await createRecordsApi(m.fetch).createDeal({ name: "First value deal" });
    if (deal.kind !== "ok") throw new Error("deal failed");
    const r = await createFirstValueApi(m.fetch).get();
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.value).toMatchObject({ ready: true, backfillStatus: "running", withinTarget: true });
    expect(r.value.deals.map((d) => d.id)).toEqual([deal.value.id]);
  });

  it("ONB-33 firstValue.get maps no mailbox's 404 to not_connected", async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    expect(await createFirstValueApi(m.fetch).get()).toEqual({ kind: "not_connected" });
  });
});

describe.skipIf(!enabled)("contract: pipeline interview", () => {
  const kit = useContract();

  it("ONB-40 onboarding.questions returns the interview questions", async () => {
    const ws = await kit.newWorkspace();
    const admin = await kit.as(ws, "admin");
    const r = await createOnboardingApi(admin.fetch).questions();
    if (r.kind !== "ok") throw new Error(r.error);
    expect(r.value).toHaveLength(5);
    expect(r.value[0]).toEqual({ id: "q1", text: expect.any(String) });
  });

  it("ONB-47 onboarding.propose returns the model's stage names and writes nothing", async () => {
    const ws = await kit.newWorkspace();
    const admin = await kit.as(ws, "admin");
    const r = await createOnboardingApi(admin.fetch).propose([{ questionId: "q3", text: "Call, quote, invoice" }]);
    expect(r).toEqual({ kind: "ok", value: ["Lead", "Qualified", "Proposal", "Won", "Lost"] });
    expect(await kit.owner("select id from pipeline_stages where workspace_id = $1", [ws])).toEqual([]);
  });

  it("ONB-42 onboarding.propose maps empty answers to the 400 error code", async () => {
    const ws = await kit.newWorkspace();
    const admin = await kit.as(ws, "admin");
    expect(await createOnboardingApi(admin.fetch).propose([])).toEqual({ kind: "error", status: 400, error: "answers_required" });
  });

  it("ONB-47 onboarding.apply stores the stages in order and a second apply is refused", async () => {
    const ws = await kit.newWorkspace();
    const admin = await kit.as(ws, "admin");
    const api = createOnboardingApi(admin.fetch);
    const r = await api.apply(["Lead", "Quote", "Won"]);
    if (r.kind !== "ok") throw new Error(r.error);
    expect(r.value.map((s) => [s.name, s.position])).toEqual([
      ["Lead", 0],
      ["Quote", 1],
      ["Won", 2],
    ]);
    expect(await kit.owner("select name from pipeline_stages where workspace_id = $1 order by position", [ws])).toEqual([
      { name: "Lead" },
      { name: "Quote" },
      { name: "Won" },
    ]);
    expect(await api.apply(["Again", "Twice"])).toEqual({ kind: "error", status: 409, error: "stages_exist" });
  });

  it("ONB-46 onboarding.apply maps a member's 403 to the forbidden code", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    expect(await createOnboardingApi(member.fetch).apply(["Lead", "Won"])).toEqual({ kind: "error", status: 403, error: "forbidden" });
  });
});

describe.skipIf(!enabled)("contract: brief", () => {
  const kit = useContract();

  it("BRF-13 brief.get returns today's tasks", async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    const records = createRecordsApi(m.fetch);
    const c = await records.createContact({ firstName: "Due" });
    if (c.kind !== "ok") throw new Error("contact failed");
    const t = await records.createTask({ title: "Send quote", contactId: c.value.id, dueAt: new Date(Date.now() - 60_000).toISOString() });
    if (t.kind !== "ok") throw new Error("task failed");
    const r = await createBriefApi(m.fetch).get();
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.value).toMatchObject({ truncated: false, atRisk: [] });
    expect(r.value.tasks).toEqual([expect.objectContaining({ id: t.value.id, title: "Send quote", contactId: c.value.id })]);
  });

  it("BRF-12 brief.get maps a missing session to unauthenticated", async () => {
    expect(await createBriefApi(kit.anonymous().fetch).get()).toEqual({ kind: "unauthenticated" });
  });
});
