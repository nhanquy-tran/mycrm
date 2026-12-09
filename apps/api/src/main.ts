import { serve } from "@hono/node-server";
import { createPool, ping } from "@mycrm/db";
import { createApp } from "./app";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const pool = createPool(url);
const port = Number(process.env.PORT ?? 8080);
serve({ fetch: createApp({ dbReady: () => ping(pool) }).fetch, port });
console.warn(`api listening on ${port}`);
