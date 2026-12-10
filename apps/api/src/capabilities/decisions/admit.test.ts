import { describe, expect, it } from "vitest";
import type { Actor } from "@mycrm/shared";
import { admit } from "./index";

const WS = "11111111-1111-4111-8111-111111111111";
const agent: Actor = { kind: "agent", id: "22222222-2222-4222-8222-222222222222" };
const person: Actor = { kind: "person", id: "33333333-3333-4333-8333-333333333333" };

// The single statement admit issues returns one row: the tenant setting, the person's role, the stored level and the workspace plan.
type Row = { tenant: string | null; role: string | null; level: string | null; plan?: string | null };
const stub = (row: Row | (() => Row)) => ({
  query: async () => ({ rows: [typeof row === "function" ? row() : row] }),
});
const throwing = {
  query: async () => {
    throw new Error("db down");
  },
};

const DEFAULTS: Record<string, string> = {
  read: "do_silently",
  internal_write: "do_and_tell",
  record_create: "do_and_tell",
  merge: "suggest",
  stage_move: "suggest",
  external_send: "suggest",
  delete: "off",
  settings: "off",
};

describe("decisions admit", () => {
  it("DEC-01 a new workspace gets the default levels", async () => {
    for (const [actionClass, level] of Object.entries(DEFAULTS)) {
      const got = await admit(stub({ tenant: WS, role: null, level: null }) as never, {
        workspaceId: WS,
        actor: agent,
        actionClass,
      });
      expect(got.level, actionClass).toBe(level);
    }
  });

  it("DEC-02 each level gives its decision and a change applies at once", async () => {
    let level = "suggest";
    const client = stub(() => ({ tenant: WS, role: null, level, plan: "pro" })) as never;
    const seen = [];
    for (const l of ["suggest", "do_and_tell", "do_silently", "off"]) {
      level = l;
      seen.push(await admit(client, { workspaceId: WS, actor: agent, actionClass: "merge" }));
    }
    expect(seen.map((a) => [a.decision, a.notify])).toEqual([
      ["propose", false],
      ["run", true],
      ["run", false],
      ["refuse", false],
    ]);
    expect(seen.map((a) => a.level)).toEqual(["suggest", "do_and_tell", "do_silently", "off"]);
  });

  it("DEC-03 admit lowers a higher level and treats a person the same", async () => {
    const row = { tenant: WS, role: "admin", level: "do_silently" };
    const forAgent = await admit(stub(row) as never, { workspaceId: WS, actor: agent, actionClass: "external_send" });
    const forAdmin = await admit(stub(row) as never, { workspaceId: WS, actor: person, actionClass: "external_send" });
    expect(forAgent.decision).toBe("propose");
    expect(forAdmin.decision).toBe("propose");
  });

  it("DEC-04 roles limit what a person may do", async () => {
    const run = (role: string | null, actionClass: string) =>
      admit(stub({ tenant: WS, role, level: null }) as never, { workspaceId: WS, actor: person, actionClass });
    const decide = (role: string | null) =>
      Promise.all(["read", "merge", "delete"].map(async (c) => (await run(role, c)).decision));
    expect(await decide("admin")).toEqual(["run", "run", "run"]);
    expect(await decide("member")).toEqual(["run", "run", "refuse"]);
    expect(await decide("viewer")).toEqual(["run", "refuse", "refuse"]);
    expect(await decide(null)).toEqual(["refuse", "refuse", "refuse"]);
    expect((await run("viewer", "merge")).reason).toBe("role");
    expect((await run("member", "delete")).reason).toBe("role");
    expect((await run(null, "read")).reason).toBe("not_a_member");
  });

  it("DEC-05 a failing read or an unknown class refuses", async () => {
    const failed = await admit(throwing as never, { workspaceId: WS, actor: agent, actionClass: "merge" });
    expect(failed).toMatchObject({ decision: "refuse", reason: "unavailable" });
    const unknown = await admit(stub({ tenant: WS, role: null, level: "do_silently" }) as never, {
      workspaceId: WS,
      actor: agent,
      actionClass: "shred",
    });
    expect(unknown).toMatchObject({ decision: "refuse", reason: "unknown_class" });
  });

  it("PLN-16 a stored do_silently on free runs as do_and_tell", async () => {
    const answer = (plan: string | null) =>
      admit(stub({ tenant: WS, role: null, level: "do_silently", plan }) as never, {
        workspaceId: WS,
        actor: agent,
        actionClass: "merge",
      });
    for (const plan of ["free", "gold", null]) {
      expect(await answer(plan), String(plan)).toMatchObject({ decision: "run", level: "do_and_tell", notify: true });
    }
    expect(await answer("pro")).toMatchObject({ decision: "run", level: "do_silently", notify: false });
  });

  it("PLN-17 defaults are not capped and a read failure refuses", async () => {
    const first = await admit(stub({ tenant: WS, role: null, level: null, plan: "free" }) as never, {
      workspaceId: WS,
      actor: agent,
      actionClass: "read",
    });
    expect(first).toMatchObject({ decision: "run", level: "do_silently" });
    const second = await admit(throwing as never, { workspaceId: WS, actor: agent, actionClass: "read" });
    expect(second).toMatchObject({ decision: "refuse", reason: "unavailable" });
  });
});
