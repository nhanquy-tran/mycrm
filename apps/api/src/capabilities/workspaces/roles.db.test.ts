import { randomUUID } from "node:crypto";
import { databaseEnabled, useDatabase } from "@mycrm/db/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "./index";


const secret = "t".repeat(40);
const sessionConfig = () => loadSessionConfig({ SESSION_SECRET: secret, PUBLIC_URL: "http://localhost:8090" });

describe.skipIf(!databaseEnabled)("workspaces role checks (database)", () => {
  const { pool, newWorkspace, newUser } = useDatabase({ workspaceName: "Roles" });
  const ws = randomUUID();
  const user = randomUUID();

  beforeAll(async () => {
    await newWorkspace({ id: ws });
    await newUser({ id: user });
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
  });

  it("WSP-52 a demoted member loses write access on the next request", async () => {
    const app = createApp({
      dbReady: async () => true,
      workspaces: { pool, session: sessionConfig() },
      routes: (a) => {
        a.post("/widgets", (c) => c.json({ ok: true }));
      },
    });
    const { cookie } = await withWorkspace(pool, ws, (c) =>
      createSession(c, { userId: user, workspaceId: ws }, sessionConfig()),
    );
    const headers = { cookie: cookie.split(";")[0] ?? "" };

    const before = await app.request("/widgets", { method: "POST", headers });
    expect(before.status).toBe(200);

    await pool.query("update workspace_members set role = 'viewer' where workspace_id = $1 and user_id = $2", [ws, user]);

    const after = await app.request("/widgets", { method: "POST", headers });
    expect(after.status).toBe(403);
  });
});
