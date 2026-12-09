import type pg from "pg";

export type ResolveInput = { workspaceId: string; address: string; displayName: string | null; signature: string | null };
export type Resolved = { contactId: string; companyId: string | null };

export class InvalidAddressError extends Error {}

type Signature = { company: string | null; title: string | null };

export const isFreeMailDomain: (domain: string) => boolean = () => {
  throw new Error("not implemented");
};

export const parseSignature: (text: string | null, displayName: string | null) => Signature = () => {
  throw new Error("not implemented");
};

export const pgEntityResolver: (pool: pg.Pool) => { resolveParticipant(input: ResolveInput): Promise<Resolved> } = () => ({
  resolveParticipant: () => {
    throw new Error("not implemented");
  },
});
