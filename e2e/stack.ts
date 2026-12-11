// npm run e2e:stack: start a separate Compose project, run the journeys against it, always remove it.
import { spawnSync } from "node:child_process";

const project = process.env.E2E_COMPOSE_PROJECT ?? "mycrm-e2e";
const extra = process.argv.slice(2);

function run(cmd: string, args: string[]): number {
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32" });
  return r.status ?? 1;
}

const compose = (...args: string[]) => run("docker", ["compose", "-p", project, ...args]);

let status = compose("up", "-d", "--build", "--wait", "db", "api", "web");
if (status === 0) {
  status = run("npx", ["playwright", "test", "-c", "e2e/playwright.config.ts", ...extra]);
  if (status !== 0) compose("logs", "--no-color", "--tail", "200", "api", "web");
} else {
  compose("logs", "--no-color", "--tail", "200");
}
compose("down", "-v", "--remove-orphans");
process.exit(status);
