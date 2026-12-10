import { describe, expect, it } from "vitest";
import { enabled, useMergeDb } from "./merge.kit.test";

describe.skipIf(!enabled)("merge suggestion scan", () => {
  const kit = useMergeDb();

  const scan = async (cookie: string): Promise<number> => {
    const res = await kit.call(cookie, "POST", "/merge-suggestions/scan");
    expect(res.status).toBe(200);
    return ((await res.json()) as { created: number }).created;
  };
  const rows = async (ws: string, status?: string) =>
    (
      await kit
        .pool()
        .query(
          "select contact_a, contact_b, score, reason, status from merge_suggestions where workspace_id = $1 and ($2::text is null or status = $2) order by score desc",
          [ws, status ?? null],
        )
    ).rows as { contact_a: string; contact_b: string; score: number; reason: string; status: string }[];

  it("ENT-31 four duplicate pairs get their reasons and scores", async () => {
    const { ws, member } = await kit.newWorkspace();
    const acme = await kit.company(ws, "Acme Co");
    // pair 1 also shares a phone (60): the higher rule, same_email 95, wins
    const e1 = await kit.contact(ws, { first: "Al", email: "a@x.com", phone: "555 111 2222" });
    const e2 = await kit.contact(ws, { first: "Bea", email: " A@X.com ", phone: "(555) 111-2222" });
    const n1 = await kit.contact(ws, { first: "Ana", last: "Lopez", companyId: acme });
    const n2 = await kit.contact(ws, { first: "ana", last: " lopez", companyId: acme });
    // pair 3 also shares a phone (60): same_name_same_domain 80 wins
    const d1 = await kit.contact(ws, { first: "Bo", last: "Kim", email: "bo@acme.com", phone: "555 333 4444" });
    const d2 = await kit.contact(ws, { first: "Bo", last: "Kim", email: "bkim@acme.com", phone: "5553334444" });
    const p1 = await kit.contact(ws, { first: "Cy", phone: "+1 (555) 010-2030" });
    const p2 = await kit.contact(ws, { first: "Di", phone: "1 555 010 2030" });

    expect(await scan(member.cookie)).toBe(4);
    const got = await rows(ws);
    expect(got).toHaveLength(4);
    expect(got.map((r) => [r.score, r.reason, r.status])).toEqual([
      [95, "same_email", "pending"],
      [90, "same_name_same_company", "pending"],
      [80, "same_name_same_domain", "pending"],
      [60, "same_phone", "pending"],
    ]);
    const pairOf = (x: string, y: string) => (x < y ? [x, y] : [y, x]);
    expect(got.map((r) => [r.contact_a, r.contact_b])).toEqual([pairOf(e1, e2), pairOf(n1, n2), pairOf(d1, d2), pairOf(p1, p2)]);
  });

  it("ENT-32 colleagues and empty fields produce no suggestion", async () => {
    const { ws, member } = await kit.newWorkspace();
    await kit.contact(ws, { first: "Ana", last: "Lopez", email: "ana@acme.com" });
    await kit.contact(ws, { first: "Bob", last: "Ray", email: "bob@acme.com" });
    await kit.contact(ws, { first: "Sam", last: "Poe", email: "sam@gmail.com" });
    await kit.contact(ws, { first: "Sam", last: "Poe", email: "sam@yahoo.com" });
    await kit.contact(ws, { first: "Kim", last: "Lee", email: "kim1@gmail.com" });
    await kit.contact(ws, { first: "Kim", last: "Lee", email: "kim2@gmail.com" });
    await kit.contact(ws, { first: "Nul" });
    await kit.contact(ws, { first: "Void" });

    expect(await scan(member.cookie)).toBe(0);
    expect(await rows(ws)).toEqual([]);
  });

  it("ENT-33 a repeated or concurrent scan leaves one row per pair", async () => {
    const { ws, member } = await kit.newWorkspace();
    await kit.contact(ws, { first: "Al", email: "same@x.com" });
    await kit.contact(ws, { first: "Bea", email: "SAME@x.com" });

    const concurrent = await Promise.all([scan(member.cookie), scan(member.cookie)]);
    expect(concurrent[0] + concurrent[1]).toBe(1);
    expect(await scan(member.cookie)).toBe(0);
    expect(await rows(ws)).toHaveLength(1);
  });

  it("ENT-33 rejected pairs are not suggested again and do not hide a new pair", async () => {
    const { ws, member } = await kit.newWorkspace();
    const pool = kit.pool();
    // 501 pairs = more than one 500-pair page; ids 0000...0000 to 0000...1001 sort before the new pair's ffff... ids
    await pool.query(
      `insert into contacts (id, workspace_id, first_name, email)
       select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, $1, 'Dup' || (n / 2), 'dup' || (n / 2) || '@x.com'
       from generate_series(0, 1001) as n`,
      [ws],
    );
    await pool.query(
      `insert into merge_suggestions (workspace_id, contact_a, contact_b, score, reason, status, decided_at)
       select $1, ('00000000-0000-4000-8000-' || lpad((2 * n)::text, 12, '0'))::uuid, ('00000000-0000-4000-8000-' || lpad((2 * n + 1)::text, 12, '0'))::uuid,
              95, 'same_email', 'rejected', now()
       from generate_series(0, 500) as n`,
      [ws],
    );
    const fresh1 = await kit.contact(ws, { first: "New", email: "new@x.com", id: "ffffffff-0000-4000-8000-000000000001" });
    const fresh2 = await kit.contact(ws, { first: "Newer", email: "NEW@x.com", id: "ffffffff-0000-4000-8000-000000000002" });
    const before = (await pool.query("select id, status, score, reason, decided_at, created_at from merge_suggestions where workspace_id = $1 order by id", [ws])).rows;
    expect(before).toHaveLength(501);

    expect(await scan(member.cookie)).toBe(1);

    const pending = await rows(ws, "pending");
    expect(pending.map((r) => [r.contact_a, r.contact_b])).toEqual([[fresh1, fresh2]]);
    const after = (
      await pool.query("select id, status, score, reason, decided_at, created_at from merge_suggestions where workspace_id = $1 and status = 'rejected' order by id", [ws])
    ).rows;
    expect(after).toEqual(before);
  }, 60_000);
});
