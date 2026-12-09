import type { VerifiedRecipients } from "@mycrm/shared";
import { describe, expect, it, vi } from "vitest";
import { createGmailSender, encodeSubject } from "./index";

const WORD = /=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/g;
const verified = (...a: string[]) => a as VerifiedRecipients;

const decodeWords = (text: string): string[] =>
  [...text.matchAll(WORD)].map((m) => new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(m[1] ?? "", "base64")));

// The header block of the decoded RFC 822 message, with folded lines joined.
const headersOf = (message: string): string => (message.split(/\r?\n\r?\n/)[0] ?? "").replace(/\r?\n[ \t]+/g, " ");

describe("gmail sender", () => {
  it("DEC-74 subject encoding and error mapping", async () => {
    expect(encodeSubject("Hello")).toBe("Hello");

    // 40 two-byte letters plus emoji (four bytes): longer than one 75-character word once encoded
    const long = `Café ${"é".repeat(40)} 😀 ${"ü".repeat(20)} 😀 fin`;
    const encoded = encodeSubject(long);
    const words = encoded.match(WORD) ?? [];
    expect(words.length).toBeGreaterThan(1);
    for (const w of words) expect(w.length).toBeLessThanOrEqual(75);
    // each word decodes on its own (split on character boundaries) and together they give the original
    expect(decodeWords(encoded).join("")).toBe(long);
    expect(encoded.replace(WORD, "").replace(/\s/g, "")).toBe("");

    const sentRaw: string[] = [];
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const answers: (Response | Error)[] = [new Response("{}", { status: 200 }), new Response("{}", { status: 200 }), new Response("no", { status: 400 }), new Response("no", { status: 503 })];
    const fakeFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const raw = (JSON.parse(String(init?.body ?? "{}")) as { raw?: string }).raw;
      if (raw) sentRaw.push(Buffer.from(raw, "base64url").toString("utf8"));
      const next = answers.shift();
      if (!next) throw new Error("unexpected request");
      if (next instanceof Error) throw next;
      return next;
    });
    let tokenFails = 1;
    const sender = createGmailSender({
      accessToken: async () => {
        if (tokenFails-- > 0) throw new Error("refresh refused");
        return "tok";
      },
      fetch: fakeFetch as unknown as typeof fetch,
    });
    const base = { workspaceId: "11111111-1111-4111-8111-111111111111", userId: "22222222-2222-4222-8222-222222222222", to: verified("ann@x.com"), body: "Body ünï" };

    // the token step fails once: no Gmail request
    expect(await sender.send({ ...base, subject: "Hello" })).toEqual({ ok: false, code: "token-failed" });
    expect(fakeFetch).not.toHaveBeenCalled();

    expect(await sender.send({ ...base, subject: "Hello" })).toEqual({ ok: true });
    expect(await sender.send({ ...base, subject: long })).toEqual({ ok: true });
    expect(calls[0]?.url).toContain("gmail.googleapis.com/gmail/v1/users/me/messages/send");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.stringify(calls[0]?.init?.headers)).toContain("Bearer tok");

    const plain = headersOf(sentRaw[0] ?? "");
    expect(plain).toMatch(/^Subject: Hello$/m);
    expect(plain).toMatch(/Content-Type: text\/plain; charset="?UTF-8"?/i);
    expect(plain).toMatch(/To: ann@x\.com/);
    expect(plain).not.toMatch(/^From:/im);
    const folded = headersOf(sentRaw[1] ?? "");
    expect(decodeWords(folded.split(/^Subject: /m)[1] ?? "").join("")).toBe(long);
    expect(folded).not.toContain("é");

    expect(await sender.send({ ...base, subject: "Hello" })).toEqual({ ok: false, code: "send-rejected" });
    expect(await sender.send({ ...base, subject: "Hello" })).toEqual({ ok: false, code: "send-unavailable" });

    // a network error is send-unavailable and never thrown
    fakeFetch.mockRejectedValueOnce(new Error("socket hang up"));
    expect(await sender.send({ ...base, subject: "Hello" })).toEqual({ ok: false, code: "send-unavailable" });

    // a line break in an address: no request at all
    const before = fakeFetch.mock.calls.length;
    expect(await sender.send({ ...base, to: verified("ann@x.com\r\nBcc: evil@x.com"), subject: "Hello" })).toEqual({ ok: false, code: "invalid-message" });
    expect(await sender.send({ ...base, to: verified("a@x.com\nb@x.com"), subject: "Hello" })).toEqual({ ok: false, code: "invalid-message" });
    expect(fakeFetch.mock.calls.length).toBe(before);
  });
});
