import type {
  ActorKind,
  AuditEventView,
  CompanyView,
  ContactView,
  InvitationView,
  MeResponse,
  WorkspaceRole,
} from "@mycrm/shared";

export type RecordsResult<T> = { kind: "ok"; value: T } | { kind: "not_found" } | { kind: "error"; message: string };
export type RecordsPage<T> = { items: T[]; next: string | null };
export type ContactInput = {
  firstName?: string;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  title?: string | null;
  companyId?: string | null;
};
export type CompanyInput = { name?: string; domain?: string | null };

export type RecordsApi = {
  listContacts: (cursor?: string | null) => Promise<RecordsResult<RecordsPage<ContactView>>>;
  getContact: (id: string) => Promise<RecordsResult<ContactView>>;
  createContact: (input: ContactInput) => Promise<RecordsResult<ContactView>>;
  updateContact: (id: string, input: ContactInput) => Promise<RecordsResult<ContactView>>;
  listCompanies: (cursor?: string | null) => Promise<RecordsResult<RecordsPage<CompanyView>>>;
  getCompany: (id: string) => Promise<RecordsResult<CompanyView>>;
  createCompany: (input: CompanyInput) => Promise<RecordsResult<CompanyView>>;
  updateCompany: (id: string, input: CompanyInput) => Promise<RecordsResult<CompanyView>>;
};

export function createRecordsApi(_fetchFn: typeof fetch = (...args) => fetch(...args)): RecordsApi {
  const notImplemented = (): never => {
    throw new Error("not implemented");
  };
  return {
    listContacts: notImplemented,
    getContact: notImplemented,
    createContact: notImplemented,
    updateContact: notImplemented,
    listCompanies: notImplemented,
    getCompany: notImplemented,
    createCompany: notImplemented,
    updateCompany: notImplemented,
  };
}

export type CreatedInvitation = { id: string; email: string; role: WorkspaceRole; expiresAt: string; link: string };
export type InvitationResult<T> = { kind: "ok"; value: T } | { kind: "error"; message: string };

export type InvitationsApi = {
  createInvitation: (email: string, role: WorkspaceRole) => Promise<InvitationResult<CreatedInvitation>>;
  listInvitations: () => Promise<InvitationResult<InvitationView[]>>;
  revokeInvitation: (id: string) => Promise<InvitationResult<null>>;
};

const ERROR_MESSAGES: Record<number, string> = {
  400: "Enter a valid email address and role.",
  403: "Only admins can manage invitations.",
  404: "That invitation no longer exists.",
  409: "This email already has a pending invitation.",
  503: "mycrm is unavailable right now. Please try again shortly.",
};
const GENERIC_ERROR = "Something went wrong. Please try again.";

export function createInvitationsApi(fetchFn: typeof fetch = (...args) => fetch(...args)): InvitationsApi {
  async function call<T>(
    path: string,
    init: RequestInit,
    okStatus: number,
    parse: (res: Response) => Promise<T>,
  ): Promise<InvitationResult<T>> {
    try {
      const res = await fetchFn(path, { credentials: "same-origin", ...init });
      if (res.status !== okStatus) return { kind: "error", message: ERROR_MESSAGES[res.status] ?? GENERIC_ERROR };
      return { kind: "ok", value: await parse(res) };
    } catch {
      return { kind: "error", message: GENERIC_ERROR };
    }
  }
  return {
    createInvitation: (email, role) =>
      call(
        "/api/invitations",
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, role }) },
        201,
        async (res) => (await res.json()) as CreatedInvitation,
      ),
    listInvitations: () => call("/api/invitations", {}, 200, async (res) => (await res.json()) as InvitationView[]),
    revokeInvitation: (id) =>
      call(`/api/invitations/${encodeURIComponent(id)}`, { method: "DELETE" }, 204, async () => null),
  };
}

export type MeResult = { kind: "ok"; me: MeResponse } | { kind: "unauthenticated" } | { kind: "error" };

export type AuditQuery = { actorKind?: ActorKind; table?: string; from?: string; to?: string; before?: string };
export type AuditResult =
  | { kind: "ok"; events: AuditEventView[]; nextCursor: string | null }
  | { kind: "forbidden" }
  | { kind: "error" };

export type ApiClient = {
  me: () => Promise<MeResult>;
  signOut: () => Promise<boolean>;
  auditEvents: (query: AuditQuery) => Promise<AuditResult>;
};

export function createApiClient(fetchFn: typeof fetch = (...args) => fetch(...args)): ApiClient {
  return {
    async auditEvents(query) {
      const p = new URLSearchParams();
      if (query.actorKind) p.set("actorKind", query.actorKind);
      if (query.table) p.set("table", query.table);
      if (query.from) p.set("from", query.from);
      if (query.to) p.set("to", query.to);
      if (query.before) p.set("before", query.before);
      p.set("limit", "50");
      try {
        const res = await fetchFn(`/api/audit?${p.toString()}`, { credentials: "same-origin" });
        if (res.status === 403) return { kind: "forbidden" };
        if (res.status !== 200) return { kind: "error" };
        const body = (await res.json()) as { events: AuditEventView[]; nextCursor: string | null };
        if (!Array.isArray(body.events)) return { kind: "error" };
        return { kind: "ok", events: body.events, nextCursor: body.nextCursor ?? null };
      } catch {
        return { kind: "error" };
      }
    },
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
