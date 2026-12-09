import { fileURLToPath } from "node:url";
import pg from "pg";
import { migrate } from "./migrate";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const applied = await migrate(client, fileURLToPath(new URL("../migrations", import.meta.url)));
  console.warn(applied.length ? `applied: ${applied.join(", ")}` : "database is up to date");
} finally {
  await client.end();
}
