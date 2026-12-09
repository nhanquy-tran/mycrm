import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";

describe("docker compose", () => {
  it("WSP-75 compose defaults the api to single mode", () => {
    const file = new URL("../../../docker-compose.yml", import.meta.url);
    const doc = parse(readFileSync(file, "utf8")) as { services: Record<string, { environment?: Record<string, string> }> };
    expect(doc.services.api?.environment?.MYCRM_MODE).toBe("${MYCRM_MODE:-single}");
  });
});
