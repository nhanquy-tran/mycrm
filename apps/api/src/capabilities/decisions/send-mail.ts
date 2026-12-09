import type pg from "pg";
import type { ProposalSourceType } from "@mycrm/shared";
import type { ProposalHandler } from "./proposals";

export type SendMailInput = {
  fromUserId: string;
  to: string[];
  subject: string;
  body: string;
  evidence: { sourceType: ProposalSourceType; sourceId: string; evidenceQuote: string };
};

export type SendMailError = "invalid_request" | "scope_missing" | "recipient_not_contact" | "refused" | "unavailable";

export type SendMailResult = { ok: true; proposalId: string } | { ok: false; error: SendMailError };

export type SendMailDeps = {
  hasScope: (client: pg.PoolClient, userId: string, scope: string) => Promise<boolean>;
  contactEmails: (client: pg.PoolClient, emails: string[]) => Promise<string[]>;
};

export type ProposeSendMail = (client: pg.PoolClient, input: SendMailInput, deps: SendMailDeps) => Promise<SendMailResult>;

export const proposeSendMail: ProposeSendMail = async () => {
  throw new Error("not implemented");
};

export const sendMailHandler: (deps: SendMailDeps) => ProposalHandler = () => {
  throw new Error("not implemented");
};
