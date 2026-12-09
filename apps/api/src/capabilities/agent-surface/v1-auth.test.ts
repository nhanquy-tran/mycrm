import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { addToken, contactStatements, newState, sessionCookie, v1App, writeStatements } from "./v1-kit.test";

describe("REST API v1 authentication and admission", () => {
  it("AGT-21 bad credentials get 401 and a failing lookup 503", async () => {
    const state = newState();
    const live = addToken(state);
    const revoked = addToken(state, { revoked: true });
    const { send, bearer } = v1App(state);

    const ok = await send("GET", "/api/v1/contacts", bearer(live));
    expect(ok.status).toBe(200);

    // a revoked token and an expired one both fail the lookup; the fake models both as "no live row"
    const unknownSecret = { authorization: "Bearer mcrm_at_unknownsecret" };
    const bad: [string, Record<string, string>][] = [
      ["/api/v1/contacts", bearer(revoked)],
      ["/api/v1/contacts", unknownSecret],
      ["/api/v1/contacts", { authorization: "Basic abc" }],
      ["/api/v1/contacts", {}],
      ["/api/v1/contacts", { cookie: sessionCookie }],
      ["/api/v1/nothing", {}],
    ];
    for (const [path, headers] of bad) {
      const res = await send("GET", path, headers);
      expect(res.status, `${path} ${JSON.stringify(headers)}`).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe("Bearer");
    }

    const before = contactStatements(state).length;
    for (const path of ["/api/v1", "//api/v1/contacts", "/api/v1x"]) {
      const res = await send("GET", path);
      expect(res.status, path).toBe(401);
    }
    expect(contactStatements(state).length).toBe(before);

    state.lookupFails = true;
    const down = await send("GET", "/api/v1/contacts", bearer(live));
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ error: "unavailable" });
  });

  it("AGT-22 admission answers map to statuses", async () => {
    const state = newState();
    const wsA = randomUUID();
    const wsB = randomUUID();
    const readOnly = addToken(state, { workspaceId: wsA, scopes: ["read"] });
    const writeOnly = addToken(state, { workspaceId: wsA, scopes: ["write"] });
    const both = addToken(state, { workspaceId: wsA, scopes: ["read", "write"] });
    const viewer = addToken(state, { workspaceId: wsA, scopes: ["read", "write"], role: "viewer" });
    const suggest = addToken(state, { workspaceId: wsB, scopes: ["read", "write"] });
    const off = addToken(state, { workspaceId: randomUUID(), scopes: ["read", "write"] });
    const { send, bearer } = v1App(state);
    const valid = { firstName: "Ada", email: "ada@example.com" };

    // levels are per workspace in production; the fake keys them by class, so switch them around each call
    const get = (t: typeof both) => send("GET", "/api/v1/contacts", bearer(t));
    const post = (t: typeof both) => send("POST", "/api/v1/contacts", bearer(t), valid);

    expect((await get(readOnly)).status).toBe(200);
    const noWrite = await post(readOnly);
    expect(noWrite.status).toBe(403);
    expect(await noWrite.json()).toEqual({ error: "insufficient_scope" });

    const noRead = await get(writeOnly);
    expect(noRead.status).toBe(403);
    expect(await noRead.json()).toEqual({ error: "insufficient_scope" });

    state.levels.record_create = "do_and_tell";
    expect((await post(both)).status).toBe(201);
    expect((await get(both)).status).toBe(200);

    const viewerPost = await post(viewer);
    expect(viewerPost.status).toBe(403);
    expect(await viewerPost.json()).toEqual({ error: "forbidden" });
    expect((await get(viewer)).status).toBe(200);

    const writesBefore = writeStatements(state).length;
    state.levels.record_create = "suggest";
    const proposed = await post(suggest);
    expect(proposed.status).toBe(409);
    expect(await proposed.json()).toEqual({ error: "approval_required" });

    state.levels.record_create = "off";
    const refused = await post(off);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "action_off" });
    expect(writeStatements(state).length).toBe(writesBefore);

    both.revoked = true;
    expect((await get(both)).status).toBe(401);

    state.admitFails = true;
    const down = await get(readOnly);
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ error: "unavailable" });
  });
});
