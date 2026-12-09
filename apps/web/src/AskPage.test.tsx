import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AskCitationView } from "@mycrm/shared";
import type { AskApi, AskResult } from "./api";
import { AskPage } from "./AskPage";

afterEach(cleanup);

const ID = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const REFUSAL = "I could not back that answer with your records.";
const INVALID = "Type a question of up to 500 characters.";

const answered = (answer: string, citations: AskCitationView[]): AskResult => ({ kind: "answered", answer, citations });
const askWith = (...results: AskResult[]) => {
  const fn = vi.fn<AskApi["ask"]>();
  for (const r of results) fn.mockResolvedValueOnce(r);
  return fn;
};
const box = () => screen.getByRole("textbox") as HTMLTextAreaElement | HTMLInputElement;
const press = () => fireEvent.click(screen.getByRole("button", { name: "Ask" }));
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const alertText = (container: HTMLElement) => container.querySelector(".alert")?.textContent ?? null;

describe("AskPage", () => {
  it("ASK-11 an answered question lists numbered sources", async () => {
    const citations: AskCitationView[] = [
      { kind: "contact", id: ID(1), title: "Ana Lee" },
      { kind: "note", id: ID(2), title: "Call notes" },
      { kind: "mail", id: ID(3), title: "Re: quote" },
    ];
    const ask = askWith(answered("Ana asked for a quote.", citations));
    render(<AskPage ask={{ ask }} />);
    expect(screen.queryByText("Ana asked for a quote.")).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();

    type("What did Ana ask for?");
    press();
    expect(await screen.findByText("Ana asked for a quote.")).toBeTruthy();
    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(screen.getByRole("list").tagName).toBe("OL");
    expect(items).toHaveLength(3);
    // API order, each with kind label and title
    expect(items[0]?.textContent).toMatch(/contact/i);
    expect(items[0]?.textContent).toContain("Ana Lee");
    expect(items[1]?.textContent).toMatch(/note/i);
    expect(items[1]?.textContent).toContain("Call notes");
    expect(items[2]?.textContent).toMatch(/mail/i);
    expect(items[2]?.textContent).toContain("Re: quote");
  });

  it("ASK-12 record sources link and others do not", async () => {
    const citations: AskCitationView[] = [
      { kind: "contact", id: ID(1), title: "Ana Lee" },
      { kind: "company", id: ID(2), title: "Globex" },
      { kind: "deal", id: ID(3), title: "Expansion" },
      { kind: "note", id: ID(4), title: "A note" },
      { kind: "fact", id: ID(5), title: "A fact" },
      { kind: "mail", id: ID(6), title: "A mail" },
      { kind: "contact", id: "not-a-uuid", title: "Broken id" },
    ];
    render(<AskPage ask={{ ask: askWith(answered("See sources.", citations)) }} />);
    type("Where from?");
    press();
    const items = within(await screen.findByRole("list")).getAllByRole("listitem");
    expect(items).toHaveLength(7);
    const href = (i: number) => items[i]?.querySelector("a")?.getAttribute("href") ?? null;
    expect(href(0)).toBe(`/contacts/${ID(1)}`);
    expect(href(1)).toBe(`/companies/${ID(2)}`);
    expect(href(2)).toBe(`/deals/${ID(3)}`);
    for (const i of [3, 4, 5, 6]) expect(href(i)).toBeNull();
    expect(items[6]?.textContent).toContain("Broken id");
    expect(screen.getAllByRole("link")).toHaveLength(3);
  });

  it("ASK-13 refusals and uncited answers show no answer", async () => {
    const ask = askWith(
      { kind: "refused", answer: "model words", citations: [] },
      answered("uncited words", []),
    );
    const { container } = render(<AskPage ask={{ ask }} />);
    type("Anything?");
    press();
    expect(await screen.findByText(REFUSAL)).toBeTruthy();
    expect(container.textContent).not.toContain("model words");
    expect(screen.queryByRole("list")).toBeNull();

    press();
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(REFUSAL)).toBeTruthy();
    expect(container.textContent).not.toContain("uncited words");
    expect(container.textContent).not.toContain("model words");
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("ASK-14 failures show messages and keep the question", async () => {
    const ask = askWith(
      answered("Earlier answer.", [{ kind: "contact", id: ID(1), title: "Ana Lee" }]),
      { kind: "forbidden" },
      { kind: "unavailable" },
    );
    const { container } = render(<AskPage ask={{ ask }} />);
    type("Who is Ana?");
    press();
    expect(await screen.findByText("Earlier answer.")).toBeTruthy();

    press();
    await waitFor(() => expect(alertText(container)).toBe("Your workspace does not allow asking questions."));
    expect(screen.queryByText("Earlier answer.")).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
    expect(box().value).toBe("Who is Ana?");

    press();
    await waitFor(() => expect(alertText(container)).toBe("mycrm can't answer right now. Please try again."));
    expect(box().value).toBe("Who is Ana?");
  });

  it("ASK-15 blank and long questions are not sent", async () => {
    const ask = askWith(answered("Ana is a contact.", [{ kind: "contact", id: ID(1), title: "Ana Lee" }]));
    const { container } = render(<AskPage ask={{ ask }} />);

    press();
    expect(alertText(container)).toBe(INVALID);
    type("   ");
    press();
    expect(alertText(container)).toBe(INVALID);
    type("x".repeat(501));
    press();
    expect(alertText(container)).toBe(INVALID);
    expect(ask).not.toHaveBeenCalled();

    type("  who is Ana?  ");
    press();
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(ask).toHaveBeenCalledWith("who is Ana?");
    expect(await screen.findByText("Ana is a contact.")).toBeTruthy();
  });

  it("ASK-16 pending state disables the button", async () => {
    let release: (r: AskResult) => void = () => undefined;
    const ask = vi.fn<AskApi["ask"]>(() => new Promise<AskResult>((resolve) => (release = resolve)));
    render(<AskPage ask={{ ask }} />);
    type("Who is Ana?");
    press();

    expect(await screen.findByText("Thinking…")).toBeTruthy();
    const button = screen.getByRole("button", { name: "Ask" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    press();
    expect(ask).toHaveBeenCalledTimes(1);

    release(answered("Ana is a contact.", [{ kind: "contact", id: ID(1), title: "Ana Lee" }]));
    expect(await screen.findByText("Ana is a contact.")).toBeTruthy();
    expect(screen.queryByText("Thinking…")).toBeNull();
    expect((screen.getByRole("button", { name: "Ask" }) as HTMLButtonElement).disabled).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("ASK-16 a reply that arrives after the page was left is ignored", async () => {
    let release: (r: AskResult) => void = () => undefined;
    const ask = vi.fn<AskApi["ask"]>(() => new Promise<AskResult>((resolve) => (release = resolve)));
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const view = render(<AskPage ask={{ ask }} />);
    type("Who is Ana?");
    press();
    await screen.findByText("Thinking…");
    view.unmount();
    release(answered("Late answer.", [{ kind: "contact", id: ID(1), title: "Ana Lee" }]));
    await Promise.resolve();
    expect(document.body.textContent).not.toContain("Late answer.");
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("ASK-17 markup in the answer stays text", async () => {
    const answer = '<img src=x onerror=alert(1)> <a href="/evil">x</a>';
    const ask = askWith(answered(answer, [{ kind: "note", id: ID(1), title: "<b>Bold</b>" }]));
    const { container } = render(<AskPage ask={{ ask }} />);
    type("Show me");
    press();
    await screen.findByRole("list");
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector('a[href="/evil"]')).toBeNull();
    expect(container.textContent).toContain(answer);
    expect(container.textContent).toContain("<b>Bold</b>");
  });
});
