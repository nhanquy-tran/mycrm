import type pg from "pg";
import { describe, expect, it } from "vitest";
import { pgEntityResolver } from "./index";
import { enabled, useDatabase } from "./entity.kit.test";

// wraps a pool so any insert into entity_identities fails
const failingPool = (pool: pg.Pool): pg.Pool =>
  new Proxy(pool, {
    get(target, prop) {
      if (prop !== "connect") {
        const v = Reflect.get(target, prop);
        return typeof v === "function" ? v.bind(target) : v;
      }
      return async () => {
        const client = await target.connect();
        return new Proxy(client, {
          get(c, p) {
            if (p !== "query") {
              const v = Reflect.get(c, p);
              return typeof v === "function" ? v.bind(c) : v;
            }
            return (text: unknown, ...rest: unknown[]) => {
              const sql = typeof text === "string" ? text : String((text as { text?: string }).text);
              if (/insert\s+into\s+entity_identities/i.test(sql)) return Promise.reject(new Error("forced failure"));
              return (c.query as (...a: unknown[]) => Promise<unknown>).call(c, text, ...rest);
            };
          },
        });
      };
    },
  });

describe.skipIf(!enabled)("entity resolution failures", () => {
  const kit = useDatabase();

  it("ENT-10 a failed resolve leaves no rows and a deleted contact frees its address", async () => {
    const ws = await kit.newWorkspace();
    const base = { workspaceId: ws, displayName: null, signature: null };
    await expect(pgEntityResolver(failingPool(kit.pool())).resolveParticipant({ ...base, address: "fail@acme.com" })).rejects.toThrow();
    for (const table of ["contacts", "companies", "entity_identities"]) expect(await kit.count(table, ws)).toBe(0);

    const resolver = pgEntityResolver(kit.pool());
    const first = await resolver.resolveParticipant({ ...base, address: "ana@acme.com" });
    await kit.pool().query("delete from contacts where id = $1", [first.contactId]);
    expect(await kit.count("entity_identities", ws, "kind = 'email'")).toBe(0);
    const second = await resolver.resolveParticipant({ ...base, address: "ana@acme.com" });
    expect(second.contactId).not.toBe(first.contactId);
  });
});
