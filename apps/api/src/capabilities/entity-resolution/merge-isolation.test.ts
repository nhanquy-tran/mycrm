import { describe, expect, it } from "vitest";
import { withAppRole } from "../workspaces";
import { enabled, useMergeDb } from "./merge-kit.test";

describe.skipIf(!enabled)("merge suggestion isolation and roles", () => {
  const kit = useMergeDb();

  it("ENT-38 other workspaces, no workspace, viewers and anonymous callers are refused", async () => {
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    const x = await kit.contact(a.ws, { first: "Iso", email: "iso@x.com", ageMinutes: 20 });
    const y = await kit.contact(a.ws, { first: "Iso2", email: "iso@x.com", ageMinutes: 10 });
    const s = await kit.suggestion(a.ws, x, y);

    const listB = await kit.call(b.member.cookie, "GET", "/merge-suggestions");
    expect(listB.status).toBe(200);
    expect(((await listB.json()) as { suggestions: unknown[] }).suggestions).toEqual([]);
    expect((await kit.call(b.member.cookie, "POST", `/merge-suggestions/${s}/accept`)).status).toBe(404);

    expect((await kit.call(a.viewer.cookie, "POST", "/merge-suggestions/scan")).status).toBe(403);
    expect((await kit.call(a.viewer.cookie, "POST", `/merge-suggestions/${s}/accept`)).status).toBe(403);
    expect((await kit.call(a.viewer.cookie, "POST", `/merge-suggestions/${s}/reject`)).status).toBe(403);
    expect((await kit.call(null, "GET", "/merge-suggestions")).status).toBe(401);

    const unset = await withAppRole(kit.pool(), (c) => c.query("select count(*)::int as n from merge_suggestions"));
    expect(unset.rows[0].n).toBe(0);

    const row = (await kit.pool().query("select status from merge_suggestions where id = $1", [s])).rows[0];
    expect(row.status).toBe("pending");
  });
});
