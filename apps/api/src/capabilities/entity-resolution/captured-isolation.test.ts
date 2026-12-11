import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ItemNotFoundError, ItemNotReleasedError, resolveReleasedItem } from "./index";
import { enabled, useDatabase } from "./entity.kit.test";

describe.skipIf(!enabled)("captured mail isolation", () => {
  const kit = useDatabase();

  it("ENT-43 held, missing and other-workspace items write nothing", async () => {
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    const insert = async (ws: string, sender: string, status: "held" | "released") =>
      String(
        (
          await kit.pool().query(
            `insert into capture_items (workspace_id, source_id, sender, snippet, status, kind, released_at)
             values ($1, $2, $3, null, $4, case when $4 = 'released' then 'business' end, case when $4 = 'released' then now() end) returning id`,
            [ws, `msg-${randomUUID()}`, sender, status],
          )
        ).rows[0].id,
      );
    const held = await insert(a, "held@acme.com", "held");
    await insert(a, "ok@acme.com", "released");
    const other = await insert(b, "other@acme.com", "released");

    await expect(resolveReleasedItem(kit.pool(), { workspaceId: a, itemId: held })).rejects.toBeInstanceOf(ItemNotReleasedError);
    await expect(resolveReleasedItem(kit.pool(), { workspaceId: a, itemId: randomUUID() })).rejects.toBeInstanceOf(ItemNotFoundError);
    await expect(resolveReleasedItem(kit.pool(), { workspaceId: a, itemId: other })).rejects.toBeInstanceOf(ItemNotFoundError);

    for (const ws of [a, b]) {
      for (const table of ["contacts", "companies", "entity_identities", "field_values"]) expect(await kit.count(table, ws)).toBe(0);
    }
  });
});
