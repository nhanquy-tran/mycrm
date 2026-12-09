import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "./App";

describe("App", () => {
  it("shows the API as up when readyz answers", async () => {
    render(<App fetcher={async () => ({ ok: true })} />);
    expect(await screen.findByText("API: up")).toBeTruthy();
  });
  it("shows the API as down when the request fails", async () => {
    render(<App fetcher={async () => { throw new Error("offline"); }} />);
    expect(await screen.findByText("API: down")).toBeTruthy();
  });
});
