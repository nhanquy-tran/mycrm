import { randomUUID } from "node:crypto";
import { ACTION_CLASSES } from "@mycrm/shared";
import { beforeAll, describe, expect, it } from "vitest";
import { createProposal, registerHandler } from "../../apps/api/src/capabilities/decisions";
import { createAutonomyApi, createProposalsApi } from "../../apps/web/src/api";
import { enabled, useContract } from "./kit";

describe.skipIf(!enabled)("contract: decisions", () => {
  const kit = useContract();

  beforeAll(() => {
    registerHandler("internal_write", async (client, proposal) => {
      await client.query(
        "insert into companies (workspace_id, name) values (nullif(current_setting('app.workspace_id', true), '')::uuid, $1)",
        [String(proposal.payload.marker)],
      );
    });
  });

  const propose = async (ws: string, user: string) => {
    const marker = `marker-${randomUUID()}`;
    const stored = await kit.inWorkspace(
      ws,
      (c) =>
        createProposal(c, {
          actionClass: "internal_write",
          payload: { marker },
          summary: "Add the marker company",
          sourceType: "message",
          sourceId: `msg-${randomUUID()}`,
          evidenceQuote: `quote ${marker}`,
        }),
      user,
    );
    return { id: stored.id, marker };
  };

  it("DEC-10 autonomy.list returns every action class with its level", async () => {
    const ws = await kit.newWorkspace();
    const viewer = await kit.as(ws, "viewer");
    const r = await createAutonomyApi(viewer.fetch).list();
    if (r.kind !== "ok") throw new Error("expected ok");
    expect(r.settings.map((s) => s.actionClass)).toEqual([...ACTION_CLASSES]);
    expect(r.settings.find((s) => s.actionClass === "merge")).toEqual({ actionClass: "merge", level: "suggest", source: "default" });
  });

  it("DEC-10 autonomy.update sets the level and stores it", async () => {
    const ws = await kit.newWorkspace();
    const admin = await kit.as(ws, "admin");
    expect(await createAutonomyApi(admin.fetch).update("merge", "do_and_tell")).toEqual({
      kind: "ok",
      setting: { actionClass: "merge", level: "do_and_tell", source: "set" },
    });
    expect(await kit.owner("select level, updated_by from autonomy_settings where workspace_id = $1 and action_class = 'merge'", [ws])).toEqual([
      { level: "do_and_tell", updated_by: admin.user },
    ]);
  });

  it("DEC-14 autonomy.update maps external send above suggest to exceeds_plan", async () => {
    const ws = await kit.newWorkspace();
    const admin = await kit.as(ws, "admin");
    expect(await createAutonomyApi(admin.fetch).update("external_send", "do_and_tell")).toEqual({ kind: "error", reason: "exceeds_plan" });
    expect(await kit.owner("select level from autonomy_settings where workspace_id = $1", [ws])).toEqual([]);
  });

  it("DEC-15 autonomy.update maps a member's 403 to forbidden", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    expect(await createAutonomyApi(member.fetch).update("merge", "off")).toEqual({ kind: "error", reason: "forbidden" });
  });

  it("DEC-40 proposals.list returns the pending proposals with their quote", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    const { id, marker } = await propose(ws, member.user);
    const r = await createProposalsApi(member.fetch).list();
    if (r.kind !== "ok") throw new Error("expected ok");
    expect(r.next).toBeNull();
    expect(r.rows).toEqual([
      expect.objectContaining({ id, actionClass: "internal_write", summary: "Add the marker company", evidenceQuote: `quote ${marker}`, status: "pending" }),
    ]);
  });

  it("DEC-46 proposals.list maps a viewer's 403 to error", async () => {
    const ws = await kit.newWorkspace();
    const viewer = await kit.as(ws, "viewer");
    expect(await createProposalsApi(viewer.fetch).list()).toEqual({ kind: "error" });
  });

  it("DEC-40 proposals.decide approves and runs the proposal", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    const { id, marker } = await propose(ws, member.user);
    expect(await createProposalsApi(member.fetch).decide("approve", [id])).toEqual({ kind: "ok", results: [{ id, outcome: "done" }] });
    expect(await kit.owner("select status, decided_by from proposals where id = $1", [id])).toEqual([{ status: "done", decided_by: member.user }]);
    expect(await kit.owner("select name from companies where workspace_id = $1", [ws])).toEqual([{ name: marker }]);
  });

  it("DEC-40 proposals.decide rejects the proposal and runs nothing", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    const { id } = await propose(ws, member.user);
    expect(await createProposalsApi(member.fetch).decide("reject", [id])).toEqual({ kind: "ok", results: [{ id, outcome: "rejected" }] });
    expect(await kit.owner("select status from proposals where id = $1", [id])).toEqual([{ status: "rejected" }]);
    expect(await kit.owner("select name from companies where workspace_id = $1", [ws])).toEqual([]);
  });

  it("DEC-44 proposals.decide maps an invalid batch's 400 to error", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    expect(await createProposalsApi(member.fetch).decide("approve", [])).toEqual({ kind: "error" });
  });
});
