import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../../app";
import type { AuditStore } from "./index";

const secret = "s".repeat(32);
const config = { secret, ttlHours: 168, secureCookie: false };
const workspaceId = randomUUID();

const cookie = () => {
  const token = randomBytes(32).toString("base64url");
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
};

function poolWithRole(role: string): pg.Pool {
  const client = {
    query: async (sql: string) => {
      if (sql.includes("session_lookup")) {
        return { rows: [{ session_id: randomUUID(), user_id: randomUUID(), workspace_id: workspaceId, role }] };
      }
      return { rows: [], command: sql.trim().toLowerCase() === "commit" ? "COMMIT" : "SELECT" };
    },
    release: () => undefined,
  };
  return { connect: async () => client } as unknown as pg.Pool;
}

const build = (role: string, store: Pick<AuditStore, "list">) =>
  createApp({
    dbReady: async () => true,
    workspaces: { pool: poolWithRole(role), session: config },
    audit: { store: { exportBatch: async () => [], ...store } },
  });

const get = (app: ReturnType<typeof build>, path: string) => app.request(path, { headers: { cookie: cookie() } });

describe("audit routes (unit)", () => {
  it("WSP-86 a member cannot read the log", async () => {
    const list = vi.fn(async () => []);
    for (const role of ["member", "viewer"]) {
      const res = await get(build(role, { list }), "/audit");
      expect(res.status).toBe(403);
    }
    expect(list).not.toHaveBeenCalled();
  });

  it("WSP-86 invalid parameters and store failures fail closed", async () => {
    const list = vi.fn(async () => []);
    const app = build("admin", { list });
    for (const query of ["limit=101", "limit=0", "actorKind=robot", "actorId=nope", "from=yesterday", "before=tampered"]) {
      const res = await get(app, `/audit?${query}`);
      expect([query, res.status]).toEqual([query, 400]);
    }
    expect(list).not.toHaveBeenCalled();

    const failing = build("admin", {
      list: async () => {
        throw new Error("db down");
      },
    });
    const res = await get(failing, "/audit");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable" });
  });
});
