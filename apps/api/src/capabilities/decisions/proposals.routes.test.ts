import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type { ProposalView } from "@mycrm/shared";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withWorkspace } from "../workspaces";
import { makeEnv, registerTestHandlers } from "./proposals-kit.test";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

type Page = { proposals: (ProposalView & Record<string, unknown>)[]; nextCursor: string | null };

describe.skipIf(!enabled)("proposal inbox routes (database)", () => {
  let pool: pg.Pool;
  const env = makeEnv(() => pool);
  const { newWorkspace, mk, send, row, markers } = env;

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    registerTestHandlers();
  });

  afterAll(async () => {
    if (!pool) return;
    await env.cleanup();
    await pool.end();
  });

  it("DEC-31 pages follow the cursor and filter by status", async () => {
    const { ws, member } = await newWorkspace();
    const rejectedByHand = await mk(ws, member.user, { quote: "quote rejected by hand" });
    const rejectedStale = await mk(ws, member.user, { kind: "stale", quote: "quote rejected stale" });
    for (let i = 0; i < 3; i += 1) await mk(ws, member.user, { quote: `quote pending ${i}` });
    expect((await send("POST", `/proposals/${rejectedByHand.id}/reject`, member.cookie)).status).toBe(200);
    expect((await send("POST", `/proposals/${rejectedStale.id}/approve`, member.cookie)).status).toBe(409);

    const expected = (
      await withWorkspace(pool, ws, (c) =>
        c.query<{ id: string; evidence_quote: string }>(
          "select id, evidence_quote from proposals order by created_at desc, id desc",
        ),
      )
    ).rows;
    expect(expected).toHaveLength(5);

    const seen: Page["proposals"] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 10; guard += 1) {
      const qs: string = `limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const res = await send("GET", `/proposals?${qs}`, member.cookie);
      expect(res.status).toBe(200);
      const page = (await res.json()) as Page;
      expect(page.proposals.length).toBeLessThanOrEqual(2);
      seen.push(...page.proposals);
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    expect(seen.map((p) => p.id)).toEqual(expected.map((r) => r.id));
    expect(seen.map((p) => p.evidenceQuote)).toEqual(expected.map((r) => r.evidence_quote));
    for (const p of seen) expect("payload" in p).toBe(false);
    expect(seen.find((p) => p.id === rejectedByHand.id)?.rejectReason).toBeNull();
    expect(seen.find((p) => p.id === rejectedStale.id)?.rejectReason).toBe("stage-changed");

    const pending = (await (await send("GET", "/proposals?status=pending", member.cookie)).json()) as Page;
    expect(pending.proposals).toHaveLength(3);
    expect(pending.proposals.every((p) => p.status === "pending")).toBe(true);
  });

  it("DEC-31 a bad cursor or status is 400", async () => {
    const { member } = await newWorkspace();
    const cursor = await send("GET", "/proposals?cursor=abc", member.cookie);
    expect(cursor.status).toBe(400);
    expect(await cursor.json()).toMatchObject({ error: "invalid_cursor" });
    const status = await send("GET", "/proposals?status=bogus", member.cookie);
    expect(status.status).toBe(400);
    expect(await status.json()).toMatchObject({ error: "invalid_request" });
  });

  it("DEC-34 reject, repeat reject and unknown ids", async () => {
    const { ws, member } = await newWorkspace();
    const other = await newWorkspace();
    const mine = await mk(ws, member.user);
    const foreign = await mk(other.ws, other.member.user);

    const statuses = [
      (await send("POST", `/proposals/${mine.id}/reject`, member.cookie)).status,
      (await send("POST", `/proposals/${mine.id}/reject`, member.cookie)).status,
      (await send("POST", `/proposals/${foreign.id}/reject`, member.cookie)).status,
      (await send("POST", "/proposals/not-a-uuid/reject", member.cookie)).status,
    ];
    expect(statuses).toEqual([200, 409, 404, 404]);
    const stored = await row(ws, mine.id);
    expect(stored?.status).toBe("rejected");
    expect(stored?.reject_reason).toBeNull();
    expect(await markers(ws, mine.marker)).toBe(0);
    expect((await row(other.ws, foreign.id))?.status).toBe("pending");
  });

  it("DEC-35 over 50, empty or malformed ids is 400", async () => {
    const { ws, member } = await newWorkspace();
    const p = await mk(ws, member.user);
    const tooMany = [p.id, ...Array.from({ length: 50 }, () => randomUUID())];
    const bodies = [{ ids: tooMany }, { ids: [] }, { ids: [p.id, "not-a-uuid"] }, { ids: "nope" }];
    for (const path of ["/proposals/approve", "/proposals/reject"]) {
      for (const body of bodies) {
        const res = await send("POST", path, member.cookie, body);
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ error: "invalid_request" });
      }
    }
    expect((await row(ws, p.id))?.status).toBe("pending");
    expect(await markers(ws, p.marker)).toBe(0);
  });

  it("DEC-36 no session and viewer are refused", async () => {
    const { ws, member, viewer } = await newWorkspace();
    const p = await mk(ws, member.user);
    const calls: [string, string, unknown?][] = [
      ["GET", "/proposals"],
      ["POST", `/proposals/${p.id}/approve`],
      ["POST", `/proposals/${p.id}/reject`],
      ["POST", "/proposals/approve", { ids: [p.id] }],
      ["POST", "/proposals/reject", { ids: [p.id] }],
    ];
    for (const [method, path, body] of calls) {
      expect((await send(method, path, null, body)).status).toBe(401);
      expect((await send(method, path, viewer.cookie, body)).status).toBe(403);
    }
    expect((await row(ws, p.id))?.status).toBe("pending");
    expect(await markers(ws, p.marker)).toBe(0);
  });

  it("DEC-39 a failing database gives 503", async () => {
    const { ws, member } = await newWorkspace();
    const p = await mk(ws, member.user);
    const secret = "secret-payload-text";
    // queries on proposals fail; session and role lookups keep working so the request reaches the route
    const failing = {
      connect: async () => {
        const client = await pool.connect();
        return new Proxy(client, {
          get(target, key) {
            if (key === "query") {
              return (q: unknown, ...rest: unknown[]) =>
                typeof q === "string" && /proposals/.test(q)
                  ? Promise.reject(new Error(`db down ${secret}`))
                  : (target.query as (...a: unknown[]) => unknown)(q, ...rest);
            }
            const value = Reflect.get(target, key) as unknown;
            return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
          },
        });
      },
      query: (...a: unknown[]) => (pool.query as (...x: unknown[]) => unknown)(...a),
      on: () => undefined,
    } as unknown as pg.Pool;

    const calls: [string, string, unknown?][] = [
      ["GET", "/proposals"],
      ["POST", `/proposals/${p.id}/approve`],
      ["POST", `/proposals/${p.id}/reject`],
      ["POST", "/proposals/approve", { ids: [p.id] }],
    ];
    for (const [method, path, body] of calls) {
      const res = await send(method, path, member.cookie, body, failing);
      expect(res.status).toBe(503);
      const text = await res.text();
      expect(JSON.parse(text)).toMatchObject({ error: "unavailable" });
      expect(text).not.toContain(secret);
    }
    expect((await row(ws, p.id))?.status).toBe("pending");
  });
});
