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

export function encodeSubject(...args: [subject: string]): string {
  void args;
  throw new Error("not implemented");
}

export function createGmailSender(...args: [deps: GmailSenderDeps]): GmailSender {
  void args;
  throw new Error("not implemented");
}
