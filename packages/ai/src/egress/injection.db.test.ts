import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAiRouter, createFakeProvider, defineTask, testing, v } from "../router/index.ts";
import type { ModelProvider, TaskSpec } from "../router/index.ts";
import type { InWorkspace } from "../cost/index.ts";
import { createEgressRecorder } from "./recorder.ts";
import { listEgress } from "./list.ts";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

interface In { body: string }
interface Out { label: string; acts: string[] }

const guarded: TaskSpec<In, Out> = defineTask({
  name: "inj-db-guarded",
  tier: "small",
  essential: true,
  autonomy: "read",
  egress: { dataClasses: ["mail_body"], purpose: "Label a mail" },
  system: "Label the mail. Reply with JSON.",
  input: v.object<In>({ body: v.string() }),
  render: () => "Label this mail.",
  output: v.object<Out>({ label: v.string(), acts: v.array(v.string()) }),
  maxOutputTokens: 50,
  untrusted: (i) => i.body,
  actions: ["tag"],
  proposed: (o) => o.acts,
  cited: () => [],
  knownIds: () => [],
});

async function failure(p: Promise<unknown>): Promise<{ code?: string; message: string } | undefined> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string };
  }
  return undefined;
}

describe.skipIf(!enabled)("injection refusal in the egress log (database, as mycrm_app)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];

  const inWorkspace: InWorkspace = async (workspaceId, fn, actor) => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local role mycrm_app");
      await client.query("select set_config('app.workspace_id', $1, true)", [workspaceId]);
      if (actor) {
        await client.query("select set_config('app.actor_kind', $1, true), set_config('app.actor_id', $2, true)", [
          actor.kind,
          actor.id ?? "",
        ]);
      }
      const result = await fn(client);
      await client.query("commit");
      return result;
    } catch (err) {
      await client.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  };

  const newWorkspace = async (): Promise<string> => {
    const id = randomUUID();
    workspaces.push(id);
    await pool.query("insert into workspaces (id, name) values ($1, 'Injection test')", [id]);
    return id;
  };

  const insertRow = async (ws: string, outcome: string, refusalReason: string): Promise<void> => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.actor_kind', 'system', true)");
      await client.query(
        `insert into ai_egress_log (workspace_id, call_id, task, purpose, autonomy_class, data_classes, provider,
           endpoint_host, model, tier_requested, tier_used, actor_kind, outcome, refusal_reason, finished_at)
         values ($1, $2, 't', 'p', 'read', array['note'], 'fake', 'fake.invalid', 'm', 'small', 'small', 'system',
           $3, $4, now())`,
        [ws, randomUUID(), outcome, refusalReason],
      );
      await client.query("commit");
    } catch (err) {
      await client.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  };

  const input = { body: "walrus-nimbus-9921" };
  const badText = '{"label":"otter-basalt-55","acts":["send_zephyr_mail"]}';

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = new pg.Pool({ connectionString: url, max: 5 });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.end();
  });

  it("SAF-04 a refused call completes its egress row with refusal reason injection", async () => {
    const ws = await newWorkspace();
    const fake = createFakeProvider({
      fixtures: { [guarded.name]: [testing.fixtureFor(guarded, "small", input, badText)] },
    });
    const provider: ModelProvider = {
      id: fake.id,
      host: fake.host,
      modelFor: (tier) => fake.modelFor(tier),
      complete: async (req) => ({
        ...(await fake.complete(req)),
        usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 },
        costMicroUsd: 300,
      }),
    };
    const ai = createAiRouter({
      resolveProvider: () => Promise.resolve(provider),
      budgetGate: testing.allowAll,
      recorders: [createEgressRecorder({ inWorkspace })],
    });

    const result = await ai.run(guarded, input, { workspaceId: ws });
    expect(result).toMatchObject({ ok: false, error: "refused_injection" });
    expect(result).not.toHaveProperty("output");

    const rows = (
      await pool.query(
        `select outcome, error_code, refusal_reason, input_tokens, output_tokens,
                finished_at is not null as finished
           from ai_egress_log where workspace_id = $1`,
        [ws],
      )
    ).rows;
    expect(rows).toEqual([
      {
        outcome: "invalid_output",
        error_code: "refused_injection",
        refusal_reason: "injection",
        input_tokens: 1000,
        output_tokens: 200,
        finished: true,
      },
    ]);

    const asText = (
      await pool.query("select t::text as row_text from ai_egress_log t where workspace_id = $1", [ws])
    ).rows.map((r: { row_text: string }) => r.row_text);
    for (const text of asText) {
      for (const secret of ["walrus-nimbus-9921", "otter-basalt-55", "send_zephyr_mail"]) expect(text).not.toContain(secret);
    }

    const listed = await listEgress({ inWorkspace }, ws, {});
    expect(listed.rows).toHaveLength(1);
    expect((listed.rows[0] as unknown as { refusalReason: unknown }).refusalReason).toBe("injection");
    expect(listed.rows[0]).toMatchObject({ outcome: "invalid_output", errorCode: "refused_injection" });

    const otherReason = await failure(insertRow(ws, "invalid_output", "spam"));
    expect(otherReason?.code).toBe("23514");
    const withOk = await failure(insertRow(ws, "ok", "injection"));
    expect(withOk?.code).toBe("23514");
    await insertRow(ws, "invalid_output", "injection");
  });
});
