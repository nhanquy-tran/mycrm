import { serve } from "@hono/node-server";
import { createPool, ping } from "@mycrm/db";
import { createApp } from "./app";
import { loadSessionConfig } from "./capabilities/workspaces";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const session = loadSessionConfig(process.env);
const pool = createPool(url);
const port = Number(process.env.PORT ?? 8080);
serve({ fetch: createApp({ dbReady: () => ping(pool), workspaces: { pool, session } }).fetch, port });
console.warn(`api listening on ${port}`);
