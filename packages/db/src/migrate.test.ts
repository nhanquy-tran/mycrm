import { describe, expect, it } from "vitest";
import { orderMigrations } from "./migrate";

describe("orderMigrations", () => {
  it("keeps numbered sql files in order and ignores the rest", () => {
    expect(orderMigrations(["0002_b.sql", "README.md", "0001_a.sql", "x.sql"])).toEqual(["0001_a.sql", "0002_b.sql"]);
  });
});
