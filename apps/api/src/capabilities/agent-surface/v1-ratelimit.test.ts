import { describe, expect, it } from "vitest";
import { createRateLimiter } from "./index";
import { addToken, contactStatements, newState, v1App } from "./v1.kit.test";

describe("REST API v1 rate limit", () => {
  it("AGT-27 a token over its budget gets 429 and others do not", async () => {
    const state = newState();
    const one = addToken(state);
    const two = addToken(state);
    let now = 1_000_000;
    const limiter = createRateLimiter({ limit: 3, windowMs: 60_000, now: () => now });
    const { send, bearer } = v1App(state, limiter);
    const list = (t: typeof one) => send("GET", "/api/v1/contacts", bearer(t));

    for (let i = 0; i < 3; i += 1) expect((await list(one)).status).toBe(200);
    const queriesBefore = contactStatements(state).length;
    const over = await list(one);
    expect(over.status).toBe(429);
    expect(await over.json()).toEqual({ error: "rate_limited" });
    const retry = Number(over.headers.get("retry-after"));
    // the window started at the first request and lasts 60 s, so the wait is between 1 and 60 seconds
    expect(retry).toBeGreaterThanOrEqual(1);
    expect(retry).toBeLessThanOrEqual(60);
    expect(contactStatements(state).length).toBe(queriesBefore);

    expect((await list(two)).status).toBe(200);

    now += 61_000;
    expect((await list(one)).status).toBe(200);
  });

  it("AGT-27 a failing limiter answers 503", async () => {
    const state = newState();
    const token = addToken(state);
    const limiter = {
      check: () => {
        throw new Error("limiter broke");
      },
    };
    const { send, bearer } = v1App(state, limiter);
    const before = contactStatements(state).length;
    const res = await send("GET", "/api/v1/contacts", bearer(token));
    expect(res.status).toBe(503);
    expect(contactStatements(state).length).toBe(before);
  });
});
