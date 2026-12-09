import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { Hono } from "hono";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import type { AppEnv } from "../../app";
import { sessionAndRole } from "../workspaces";
import { factCorrectionRoutes, MemoryError, type FactView, type MemoryErrorCode, type MemoryStore } from "./index";

const secret = "s".repeat(32);
const config = { secret, ttlHours: 168, secureCookie: false };
const wsA = randomUUID();
const F = randomUUID();

const cookie = () => {
  const token = randomBytes(32).toString("base64url");
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
};

// session lookups succeed with the given role; every other query is answered empty
function poolFor(role: string): pg.Pool {
  const client = {
    query: async (sql: string) => {
      if (sql.includes("session_lookup")) {
        return { rows: [{ session_id: randomUUID(), user_id: randomUUID(), workspace_id: wsA, role }] };
      }
      return { rows: [], command: sql.trim().toLowerCase() === "commit" ? "COMMIT" : "SELECT" };
    },
    release: () => undefined,
  };
  return { connect: async () => client } as unknown as pg.Pool;
}

const view = (over: Partial<FactView> = {}): FactView => ({
  id: F,
  subjectType: "contacts",
  subjectId: randomUUID(),
  predicate: "stage",
  object: "Customer",
  validFrom: "2026-12-01T10:00:00.000Z",
  validTo: null,
  recordedAt: "2026-12-01T10:00:00.000Z",
  retiredAt: null,
  source: "person",
  evidenceId: null,
  ...over,
});

type Behaviour = (call: "correct" | "retire", factId: string, object?: string) => unknown;

function fakeStore(behaviour: Behaviour = () => undefined) {
  const writes: unknown[][] = [];
  const run = async (call: "correct" | "retire", args: unknown[], factId: string, object?: string) => {
    writes.push(args);
    const out = behaviour(call, factId, object);
    if (out instanceof Error) throw out;
    return out;
  };
  const store = {
    assertFact: vi.fn(),
    listFactsAsOf: vi.fn(),
    correctFact: vi.fn(async (workspaceId: string, factId: string, object: string, actor: unknown) => {
      const out = await run("correct", [workspaceId, factId, object, actor], factId, object);
      return out ?? { outcome: "retired_previous", fact: view({ id: randomUUID(), object }) };
    }),
    retireFact: vi.fn(async (workspaceId: string, factId: string, actor: unknown) => {
      const out = await run("retire", [workspaceId, factId, actor], factId);
      return out ?? view({ id: factId, retiredAt: "2026-12-02T10:00:00.000Z", validTo: "2026-12-02T10:00:00.000Z" });
    }),
  };
  return { store: store as unknown as MemoryStore, raw: store, writes };
}

function build(role: string, store: MemoryStore) {
  const pool = poolFor(role);
  const app = new Hono<AppEnv>();
  app.use("*", sessionAndRole(pool, config));
  app.route("/", factCorrectionRoutes(pool, store));
  return app;
}

const post = (app: Hono<AppEnv>, path: string, body: string | undefined, withCookie = true) =>
  app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(withCookie ? { cookie: cookie() } : {}) },
    ...(body !== undefined ? { body } : {}),
  });
const correct = (app: Hono<AppEnv>, id: string, body: unknown, withCookie = true) =>
  post(app, `/facts/${id}/correct`, typeof body === "string" ? body : JSON.stringify(body), withCookie);
const retire = (app: Hono<AppEnv>, id: string, withCookie = true) => post(app, `/facts/${id}/retire`, undefined, withCookie);

const errorOf = async (res: Response) => ((await res.json()) as { error?: string }).error;

describe("fact correction routes (unit)", () => {
  it("MEM-33 each refusal has its status and changes nothing", async () => {
    const retired = randomUUID();
    const foreign = randomUUID();
    const { store, raw } = fakeStore((_call, factId) => {
      if (factId === retired) return new MemoryError("fact_not_active");
      if (factId === foreign) return new MemoryError("fact_not_found");
      return undefined;
    });
    const member = build("member", store);
    const viewer = build("viewer", store);

    const bad = [
      await correct(member, F, { object: "" }),
      await correct(member, F, { object: 5 }),
      await correct(member, F, { object: "x".repeat(1001) }),
      await correct(member, F, "{not json"),
    ];
    expect(bad.map((r) => r.status)).toEqual([400, 400, 400, 400]);
    for (const r of bad) expect(await errorOf(r)).toBe("invalid_fact");

    const missing = await correct(member, F, {});
    expect(missing.status).toBe(400);
    const spaces = await correct(member, F, { object: "   " });
    expect(spaces.status).toBe(400);
    const edge = await correct(member, F, { object: "x".repeat(1000) });
    expect(edge.status).toBe(200);
    expect(raw.correctFact).toHaveBeenCalledTimes(1);

    const notActive = await correct(member, retired, { object: "Customer" });
    const notFound = await correct(member, foreign, { object: "Customer" });
    const badId = await correct(member, "not-a-uuid", { object: "Customer" });
    expect([notActive.status, notFound.status, badId.status]).toEqual([409, 404, 404]);
    expect(await errorOf(notActive)).toBe("fact_not_active");
    expect(await errorOf(notFound)).toBe("fact_not_found");
    expect(await errorOf(badId)).toBe("fact_not_found");
    expect(raw.correctFact).toHaveBeenCalledTimes(3); // the non-uuid id never reached the store

    const viewerCorrect = await correct(viewer, F, { object: "Customer" });
    const viewerRetire = await retire(viewer, F);
    const anonymous = await retire(member, F, false);
    expect([viewerCorrect.status, viewerRetire.status, anonymous.status]).toEqual([403, 403, 401]);
    expect(raw.retireFact).not.toHaveBeenCalled();
    expect(raw.correctFact).toHaveBeenCalledTimes(3);

    const retiredRetire = await retire(member, retired);
    expect(retiredRetire.status).toBe(409);
    expect(await errorOf(retiredRetire)).toBe("fact_not_active");
    expect((await retire(member, "not-a-uuid")).status).toBe(404);
  });

  it("MEM-33 store conflicts answer 409 conflict", async () => {
    const codes: MemoryErrorCode[] = ["conflict", "valid_from_before_current"];
    for (const code of codes) {
      const { store } = fakeStore((call) => (call === "correct" ? new MemoryError(code) : undefined));
      const res = await correct(build("member", store), F, { object: "Customer" });
      expect([code, res.status]).toEqual([code, 409]);
      expect(await errorOf(res)).toBe("conflict");
    }
  });

  it("MEM-30 a correction passes the trimmed object, the workspace and a person actor to the store", async () => {
    const { store, raw } = fakeStore();
    const res = await correct(build("member", store), F, { object: " 222 " });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { fact?: FactView; outcome?: string };
    expect((body.fact ?? (body as unknown as FactView)).object).toBe("222");
    const call = raw.correctFact.mock.calls[0];
    expect(call?.[0]).toBe(wsA);
    expect(call?.[1]).toBe(F);
    expect(String(call?.[2]).trim()).toBe("222");
    expect(call?.[3]).toMatchObject({ kind: "person" });
  });

  it("MEM-30 an unchanged correction answers 200 with the existing fact", async () => {
    const existing = view({ id: F, object: "CEO" });
    const { store } = fakeStore((call) => (call === "correct" ? { outcome: "unchanged", fact: existing } : undefined));
    const res = await correct(build("member", store), F, { object: "CEO" });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { outcome?: string };
    expect(body.outcome).toBe("unchanged");
    expect(JSON.stringify(body)).toContain(F);
  });

  it("MEM-34 a database failure answers 503 and the body does not contain the object", async () => {
    const { store } = fakeStore(() => new MemoryError("memory_unavailable"));
    const app = build("member", store);

    const corrected = await correct(app, F, { object: "Customer" });
    expect(corrected.status).toBe(503);
    const text = JSON.stringify(await corrected.json());
    expect(text).toContain("unavailable");
    expect(text).not.toContain("Customer");

    const retired = await retire(app, F);
    expect(retired.status).toBe(503);
    expect(await errorOf(retired)).toBe("unavailable");

    const raw = fakeStore(() => new Error("db down: Customer"));
    const unknown = await correct(build("member", raw.store), F, { object: "Customer" });
    expect(unknown.status).toBe(503);
    expect(JSON.stringify(await unknown.json())).not.toContain("Customer");
  });
});
