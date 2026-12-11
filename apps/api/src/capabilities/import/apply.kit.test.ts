import type pg from "pg";
import type { ImportDb } from "./import.kit.test";

export type SeedRow = { action: "create" | "update" | "error"; matched?: string; data?: Record<string, string>; code?: string };
export type ApplyAnswer = { id: string; status: string; counts: { applied: number; skipped: number; failed: number } };
export type RowState = {
  row_number: number;
  applied_at: Date | null;
  result_record_id: string | null;
  previous_values: Record<string, string | null> | null;
  written_fields: Record<string, unknown> | null;
  apply_error: string | null;
};

// a previewed batch with exactly these rows (row numbers follow the order given)
export async function seedBatch(kit: ImportDb, ws: string, user: string, object: "contacts" | "deals", rows: SeedRow[]): Promise<string> {
  const n = (a: string) => rows.filter((r) => r.action === a).length;
  const id = String(
    (
      await kit.seed(
        `insert into import_batches (workspace_id, object, status, mapping, row_count, create_count, update_count, error_count, created_by, created_at, expires_at)
         values ($1, $2, 'previewed', $3::jsonb, $4, $5, $6, $7, $8, now() - interval '1 hour', now() + interval '23 hours') returning id`,
        [ws, object, JSON.stringify({ object, columns: {}, unknownColumns: [] }), rows.length, n("create"), n("update"), n("error"), user],
      )
    )[0]?.id,
  );
  for (const [i, r] of rows.entries()) {
    await kit.seed(
      `insert into import_rows (workspace_id, batch_id, row_number, action, matched_record_id, data, error_code) values ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
      [ws, id, i + 1, r.action, r.matched ?? null, r.data ? JSON.stringify(r.data) : null, r.code ?? null],
    );
  }
  return id;
}

export const applyPath = (id: string) => `/import/batches/${id}/apply`;

export async function rowStates(kit: ImportDb, batch: string): Promise<RowState[]> {
  const r = await kit.pool().query<RowState>(
    "select row_number, applied_at, result_record_id, previous_values, written_fields, apply_error from import_rows where batch_id = $1 order by row_number",
    [batch],
  );
  return r.rows;
}

export const batchStatus = async (kit: ImportDb, id: string): Promise<string> =>
  String((await kit.pool().query<{ status: string }>("select status from import_batches where id = $1", [id])).rows[0]?.status);

// a pool whose connections fail a statement when `shouldFail(text, params)` says so
export function failingWhen(pool: pg.Pool, shouldFail: (text: string, params: string) => boolean): pg.Pool {
  return new Proxy(pool, {
    get(target, prop) {
      if (prop === "connect") {
        return async () => {
          const client = await target.connect();
          const original = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
          const ownQuery = Object.getOwnPropertyDescriptor(client, "query");
          const release = client.release.bind(client) as (err?: Error | boolean) => void;
          Object.assign(client, {
            release: (err?: Error | boolean) => {
              if (ownQuery) Object.defineProperty(client, "query", ownQuery);
              else Reflect.deleteProperty(client, "query");
              release(err);
            },
            query: (...args: unknown[]) => {
              const first = args[0];
              const text = typeof first === "string" ? first : ((first as { text?: string } | undefined)?.text ?? "");
              const params = JSON.stringify(args[1] ?? (first as { values?: unknown } | undefined)?.values ?? []);
              if (shouldFail(text, params)) return Promise.reject(Object.assign(new Error("failed on ana@acme.com"), { code: "XX000" }));
              return original(...args);
            },
          });
          return client;
        };
      }
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}
