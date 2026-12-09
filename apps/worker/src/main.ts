import { createPool, ping } from "@mycrm/db";
import { runOnce } from "./worker";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const pool = createPool(url);
const tick = async () => {
  await runOnce([{ name: "db-ping", run: async () => void (await ping(pool)) }], (job, err) => console.error(job, err));
};
await tick();
setInterval(() => void tick(), 60_000);
console.warn("worker ready");
