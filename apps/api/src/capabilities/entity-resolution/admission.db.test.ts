import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { NotAdmittedError } from "../records";
import { pgEntityResolver, resolveReleasedItem } from "./index";
import { enabled, useDatabase } from "./entity.kit.test";

describe.skipIf(!enabled)("resolver admission (database)", () => {
  const kit = useDatabase();
  const setLevel = (ws: string, actionClass: string, level: string) =>
    kit.pool().query(
      `insert into autonomy_settings (workspace_id, action_class, level) values ($1, $2, $3)
       on conflict (workspace_id, action_class) do update set level = excluded.level`,
      [ws, actionClass, level],
    );
  const item = async (ws: string, sender: string, snippet: string | null): Promise<string> =>
    String(
      (
        await kit.pool().query(
          `insert into capture_items (workspace_id, source_id, sender, snippet, status, kind, sender_verdict, thread_verdict, released_at)
           values ($1, $2, $3, $4, 'released', 'business', 'allow', 'allow', now()) returning id`,
          [ws, `msg-${randomUUID()}`, sender, snippet],
        )
      ).rows[0].id,
    );

  it("DEC-23 off or suggest creates no records", async () => {
    const ws = await kit.newWorkspace();
    const input = { workspaceId: ws, address: "new@acme.com", displayName: "New Person", signature: "New Person\nCEO\nAcme Inc" };
    const outcomes: unknown[] = [];

    for (const level of ["off", "suggest"]) {
      await setLevel(ws, "record_create", level);
      outcomes.push(await pgEntityResolver(kit.pool()).resolveParticipant(input).catch((e: unknown) => e));
    }

    expect(outcomes.every((o) => o instanceof NotAdmittedError)).toBe(true);
    expect(await kit.count("contacts", ws)).toBe(0);
    expect(await kit.count("companies", ws)).toBe(0);
    expect(await kit.count("entity_identities", ws)).toBe(0);
  });

  it("DEC-23 a hookless fill needs the internal write class", async () => {
    const ws = await kit.newWorkspace();
    const contactId = String(
      (await kit.pool().query("insert into contacts (workspace_id, first_name, email) values ($1, 'Ana', 'ana@gmail.com') returning id", [ws])).rows[0].id,
    );
    await setLevel(ws, "internal_write", "off");

    const outcome = await pgEntityResolver(kit.pool())
      .resolveParticipant({ workspaceId: ws, address: "ana@gmail.com", displayName: "Ana Lopez", signature: "Ana Lopez\nHead of Sales" })
      .catch((e: unknown) => e);

    expect(outcome).toBeInstanceOf(NotAdmittedError);
    const row = (await kit.pool().query("select first_name, last_name, title from contacts where id = $1", [contactId])).rows[0];
    expect(row).toEqual({ first_name: "Ana", last_name: null, title: null });
    expect(await kit.count("contacts", ws)).toBe(1);
  });

  it("DEC-25 workspace B's level does not affect workspace A", async () => {
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    await setLevel(b, "record_create", "off");
    const itemA = await item(a, "Amy Fox <amy@acme.com>", "Amy Fox\nCFO\nAcme Inc");
    const itemB = await item(b, "Ben Fox <ben@acme.com>", "Ben Fox\nCFO\nAcme Inc");

    const [resultA, resultB] = await Promise.all([
      resolveReleasedItem(kit.pool(), { workspaceId: a, itemId: itemA }).catch((e: unknown) => e),
      resolveReleasedItem(kit.pool(), { workspaceId: b, itemId: itemB }).catch((e: unknown) => e),
    ]);

    expect(resultA).not.toBeInstanceOf(Error);
    expect(resultB).toBeInstanceOf(NotAdmittedError);
    expect(await kit.count("contacts", a, "email = 'amy@acme.com'")).toBe(1);
    expect(await kit.count("contacts", b)).toBe(0);
    expect(await kit.count("companies", b)).toBe(0);
  });
});
