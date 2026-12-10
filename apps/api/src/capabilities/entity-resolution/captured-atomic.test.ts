import { randomUUID } from "node:crypto";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { resolveReleasedItem } from "./index";
import { enabled, useDatabase } from "./entity.kit.test";

// wraps a pool so any insert into field_values fails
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
              if (/insert\s+into\s+field_values/i.test(sql)) return Promise.reject(new Error("forced evidence failure"));
              return (c.query as (...a: unknown[]) => Promise<unknown>).call(c, text, ...rest);
            };
          },
        });
      };
    },
  });

describe.skipIf(!enabled)("captured mail atomicity", () => {
  const kit = useDatabase();

  it("ENT-42 a failing evidence insert rolls the records back", async () => {
    const ws = await kit.newWorkspace();
    const id = String(
      (
        await kit.pool().query(
          `insert into capture_items (workspace_id, source_id, sender, snippet, status, kind, sender_verdict, thread_verdict, released_at)
           values ($1, $2, 'Ivy Ode <ivy@acme.com>', 'Ivy Ode\nCEO', 'released', 'business', 'allow', 'allow', now()) returning id`,
          [ws, `msg-${randomUUID()}`],
        )
      ).rows[0].id,
    );
    await expect(resolveReleasedItem(failingPool(kit.pool()), { workspaceId: ws, itemId: id })).rejects.toThrow("forced evidence failure");
    for (const table of ["contacts", "companies", "entity_identities", "field_values"]) expect(await kit.count(table, ws)).toBe(0);
  });
});
