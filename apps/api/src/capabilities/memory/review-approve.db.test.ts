import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { settingsHandler } from "../customisation";
import { createProposal, registerHandler } from "../decisions";
import { withWorkspace } from "../workspaces";
import { enabled, useMemoryDb } from "./extract.kit.test";
import { makeReviewKit, sessionConfig } from "./review.kit.test";
import { applyPlaybookProposal } from "./index";

describe.skipIf(!enabled)("playbook proposal approval (database)", () => {
  const mem = useMemoryDb();
  const users: string[] = [];
  const kit = makeReviewKit(() => mem.pool(), users);

  beforeAll(() => registerHandler("settings", settingsHandler));
  afterAll(async () => {
    if (users.length) await mem.pool().query("delete from users where id = any($1)", [users]);
  });

  const propose = (ws: string, admin: string, payload: Record<string, unknown>) =>
    withWorkspace(
      mem.pool(),
      ws,
      (c) =>
        createProposal(c, {
          actionClass: "settings",
          payload,
          summary: "Playbook approach: proposed text",
          sourceType: "message",
          sourceId: `msg-${randomUUID()}`,
          evidenceQuote: "quote",
          dedupeKey: `memory.review:test:${randomUUID()}`,
        }),
      { kind: "person", id: admin },
    );

  const approve = (cookie: string, id: string) =>
    createApp({ dbReady: async () => true, workspaces: { pool: mem.pool(), session: sessionConfig } }).request(`/proposals/${id}/approve`, {
      method: "POST",
      headers: { cookie },
    });

  const status = async (ws: string, id: string) =>
    (await mem.rows("select status from proposals where workspace_id = $1 and id = $2", [ws, id]))[0]?.status;

  it("MEM-53 approval writes the next version", async () => {
    const ws = await mem.newWorkspace();
    const admin = await kit.addUser(ws, "admin");
    await kit.seedPlaybook(ws, "approach", 1, "First");
    await kit.seedPlaybook(ws, "approach", 2, "Second");
    const body = `Proposed approach ${randomUUID()}`;
    const payload = { kind: "memory.playbook", section: "approach", body, baseVersion: 2, factIds: [randomUUID()] };
    const stored = await propose(ws, admin.user, payload);

    const res = await approve(admin.cookie, stored.id);

    expect(res.status).toBe(200);
    const versions = await kit.playbook(ws, "approach");
    expect(versions.map((v) => v.version)).toEqual([1, 2, 3]);
    expect(versions[2]).toMatchObject({ body, source: "person", actor_id: admin.user });
    expect(await status(ws, stored.id)).toBe("done");

    // a client whose transaction rolls back leaves version 3 as it was and releases the section lock
    await expect(
      withWorkspace(
        mem.pool(),
        ws,
        async (client) => {
          await applyPlaybookProposal(client, { ...stored, payload: { ...payload, body: "rolled back", baseVersion: 3 } });
          throw new Error("rollback");
        },
        { kind: "person", id: admin.user },
      ),
    ).rejects.toThrow("rollback");
    expect((await kit.playbook(ws, "approach")).map((v) => v.version)).toEqual([1, 2, 3]);
    const free = await withWorkspace(mem.pool(), ws, async (client) => {
      const r = await client.query("select pg_try_advisory_xact_lock(hashtext('playbook:' || $1 || ':approach')) as got", [ws]);
      return r.rows[0]?.got as boolean;
    });
    expect(free).toBe(true);
  });

  it("MEM-53 a person's edit since the proposal makes it stale", async () => {
    const ws = await mem.newWorkspace();
    const admin = await kit.addUser(ws, "admin");
    await kit.seedPlaybook(ws, "approach", 1, "First");
    await kit.seedPlaybook(ws, "approach", 2, "Second");
    const stale = await propose(ws, admin.user, { kind: "memory.playbook", section: "approach", body: "Proposed", baseVersion: 2, factIds: [randomUUID()] });
    await kit.seedPlaybook(ws, "approach", 3, "Edited by a person"); // a person edited to version 3 after the proposal
    const unknown = await propose(ws, admin.user, { kind: "unknown.kind" });

    const first = await approve(admin.cookie, stale.id);
    expect(first.status).toBe(409);
    expect(await first.json()).toMatchObject({ error: "stale", reason: "playbook-changed" });
    expect(await status(ws, stale.id)).toBe("rejected");
    expect((await kit.playbook(ws, "approach")).map((v) => v.version)).toEqual([1, 2, 3]);

    const second = await approve(admin.cookie, unknown.id);
    expect(second.status).toBe(503);
    expect(await second.json()).toMatchObject({ error: "handler_failed" });
    expect(await status(ws, unknown.id)).toBe("pending");
  });
});
