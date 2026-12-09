import type { InvitationView, MeResponse, WorkspaceRole } from "@mycrm/shared";

export type CreatedInvitation = { id: string; email: string; role: WorkspaceRole; expiresAt: string; link: string };
export type InvitationResult<T> = { kind: "ok"; value: T } | { kind: "error"; message: string };

export type InvitationsApi = {
  createInvitation: (email: string, role: WorkspaceRole) => Promise<InvitationResult<CreatedInvitation>>;
  listInvitations: () => Promise<InvitationResult<InvitationView[]>>;
  revokeInvitation: (id: string) => Promise<InvitationResult<null>>;
};

export function createInvitationsApi(): InvitationsApi {
  const notImplemented = () => Promise.reject(new Error("not implemented"));
  return { createInvitation: notImplemented, listInvitations: notImplemented, revokeInvitation: notImplemented };
}

export type MeResult = { kind: "ok"; me: MeResponse } | { kind: "unauthenticated" } | { kind: "error" };

export type ApiClient = {
  me: () => Promise<MeResult>;
  signOut: () => Promise<boolean>;
};

export function createApiClient(fetchFn: typeof fetch = (...args) => fetch(...args)): ApiClient {
  return {
    async me() {
      try {
        const res = await fetchFn("/api/me", { credentials: "same-origin" });
        if (res.status === 401) return { kind: "unauthenticated" };
        if (res.status !== 200) return { kind: "error" };
        return { kind: "ok", me: (await res.json()) as MeResponse };
      } catch {
        return { kind: "error" };
      }
    },
    async signOut() {
      try {
        const res = await fetchFn("/api/auth/sign-out", { method: "POST", credentials: "same-origin" });
        return res.status === 204;
      } catch {
        return false;
      }
    },
  };
}
