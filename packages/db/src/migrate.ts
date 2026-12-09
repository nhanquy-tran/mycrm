import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type pg from "pg";

export const MIGRATION_FILE = /^(\d{4})_[a-z0-9_]+\.sql$/;

export function orderMigrations(files: string[]): string[] {
  return files.filter((f) => MIGRATION_FILE.test(f)).sort();
}

export async function migrate(client: pg.Client, dir: string): Promise<string[]> {
  await client.query(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const done = new Set((await client.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name));
  const applied: string[] = [];
  for (const file of orderMigrations(await readdir(dir))) {
    if (done.has(file)) continue;
    const sql = await readFile(join(dir, file), "utf8");
    await client.query("begin");
    try {
      await client.query(sql);
      await client.query("insert into schema_migrations (name) values ($1)", [file]);
      await client.query("commit");
      applied.push(file);
    } catch (err) {
      await client.query("rollback");
      throw new Error(`migration ${file} failed: ${(err as Error).message}`, { cause: err });
    }
  }
  return applied;
}
