import type { VerifiedRecipients } from "@mycrm/shared";

export type GmailSendCode = "token-failed" | "send-rejected" | "send-unavailable" | "invalid-message";
export type GmailSendResult = { ok: true } | { ok: false; code: GmailSendCode };

export type GmailSender = {
  send(input: { workspaceId: string; userId: string; to: VerifiedRecipients; subject: string; body: string }): Promise<GmailSendResult>;
};

export type GmailSenderDeps = {
  accessToken: (workspaceId: string, userId: string) => Promise<string>;
  fetch: typeof fetch;
};

const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const TIMEOUT_MS = 20_000;
// "=?UTF-8?B?" + base64 + "?=" must stay within 75 characters: 60 base64 characters carry 45 bytes
const MAX_WORD_BYTES = 45;

const wrap76 = (text: string): string => text.replace(/(.{76})/g, "$1\r\n");

export function encodeSubject(subject: string): string {
  if (/^[\x20-\x7e]*$/.test(subject)) return subject;
  const encoder = new TextEncoder();
  const words: string[] = [];
  let chunk = "";
  let size = 0;
  const flush = () => {
    if (chunk !== "") words.push(`=?UTF-8?B?${Buffer.from(chunk, "utf8").toString("base64")}?=`);
    chunk = "";
    size = 0;
  };
  for (const ch of subject) {
    const bytes = encoder.encode(ch).length;
    if (size + bytes > MAX_WORD_BYTES) flush();
    chunk += ch;
    size += bytes;
  }
  flush();
  return words.join("\r\n ");
}

export function createGmailSender(deps: GmailSenderDeps): GmailSender {
  return {
    async send(input) {
      if (input.to.some((address) => /[\r\n]/.test(address))) return { ok: false, code: "invalid-message" };
      let token: string;
      try {
        token = await deps.accessToken(input.workspaceId, input.userId);
      } catch {
        return { ok: false, code: "token-failed" };
      }
      const message = [
        `To: ${input.to.join(", ")}`,
        `Subject: ${encodeSubject(input.subject)}`,
        "MIME-Version: 1.0",
        'Content-Type: text/plain; charset="UTF-8"',
        "Content-Transfer-Encoding: base64",
        "",
        wrap76(Buffer.from(input.body, "utf8").toString("base64")),
      ].join("\r\n");
      try {
        const res = await deps.fetch(SEND_URL, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ raw: Buffer.from(message, "utf8").toString("base64url") }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.ok) return { ok: true };
        return { ok: false, code: res.status >= 400 && res.status < 500 ? "send-rejected" : "send-unavailable" };
      } catch {
        return { ok: false, code: "send-unavailable" };
      }
    },
  };
}
