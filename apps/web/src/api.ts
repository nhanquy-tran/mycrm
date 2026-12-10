import { ACTION_CLASSES, AUTONOMY_LEVELS } from "@mycrm/shared";
import type {
  AgentScope,
  AgentTokenView,
  ActionClass,
  ActorKind,
  AskAnswerView,
  AskCitationView,
  AutonomyLevel,
  AutonomySettingView,
  AuditEventView,
  BackfillProgress,
  BriefView,
  FirstValueView,
  CompanyView,
  ContactView,
  DealView,
  ExclusionKind,
  ExclusionRuleView,
  FactsPage,
  FieldEvidenceView,
  HistoryPage,
  InvitationView,
  MailboxConnectionView,
  MeResponse,
  PipelineStageView,
  ProposalView,
  SavedViewView,
  TaskView,
  WorkspaceRole,
} from "@mycrm/shared";

export type AutonomyListResult = { kind: "ok"; settings: AutonomySettingView[] } | { kind: "error" };
export type AutonomyUpdateResult =
  | { kind: "ok"; setting: AutonomySettingView }
  | { kind: "error"; reason: "exceeds_plan" | "forbidden" | "failed" };
export type AutonomyApi = {
  list: () => Promise<AutonomyListResult>;
  update: (actionClass: ActionClass, level: AutonomyLevel) => Promise<AutonomyUpdateResult>;
};

function isAutonomySetting(value: unknown): value is AutonomySettingView {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    ACTION_CLASSES.includes(v.actionClass as ActionClass) &&
    AUTONOMY_LEVELS.includes(v.level as AutonomyLevel) &&
    (v.source === "default" || v.source === "set")
  );
}

export function createAutonomyApi(fetchFn: typeof fetch = (...args) => fetch(...args)): AutonomyApi {
  return {
    list: async () => {
      try {
        const res = await fetchFn("/api/settings/autonomy", { credentials: "same-origin" });
        if (res.status !== 200) return { kind: "error" };
        const body = (await res.json()) as { settings?: unknown };
        if (!Array.isArray(body?.settings) || !body.settings.every(isAutonomySetting)) return { kind: "error" };
        return { kind: "ok", settings: body.settings };
      } catch {
        return { kind: "error" };
      }
    },
    update: async (actionClass, level) => {
      try {
        const res = await fetchFn("/api/settings/autonomy", {
          method: "PUT",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ actionClass, level }),
        });
        if (res.status === 200) {
          const body: unknown = await res.json();
          return isAutonomySetting(body) ? { kind: "ok", setting: body } : { kind: "error", reason: "failed" };
        }
        if (res.status === 400) {
          const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
          return { kind: "error", reason: body?.error === "exceeds_plan" ? "exceeds_plan" : "failed" };
        }
        return { kind: "error", reason: res.status === 403 ? "forbidden" : "failed" };
      } catch {
        return { kind: "error", reason: "failed" };
      }
    },
  };
}

export type ExclusionResult<T> = { kind: "ok"; value: T } | { kind: "error"; message: string };

export type ExclusionsApi = {
  list: () => Promise<ExclusionResult<ExclusionRuleView[]>>;
  add: (input: { kind: ExclusionKind; value: string }) => Promise<ExclusionResult<ExclusionRuleView>>;
  remove: (id: string) => Promise<ExclusionResult<null>>;
};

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
export type DealInput = {
  name?: string;
  amount?: string | null;
  stageId?: string | null;
  companyId?: string | null;
  contactId?: string | null;
};
export type TaskInput = {
  title?: string;
  dueAt?: string | null;
  completedAt?: string | null;
  dealId?: string | null;
  contactId?: string | null;
  companyId?: string | null;
};

export type RecordsApi = {
  listContacts: (cursor?: string | null) => Promise<RecordsResult<RecordsPage<ContactView>>>;
  getContact: (id: string) => Promise<RecordsResult<ContactView>>;
  createContact: (input: ContactInput) => Promise<RecordsResult<ContactView>>;
  updateContact: (id: string, input: ContactInput) => Promise<RecordsResult<ContactView>>;
  listCompanies: (cursor?: string | null) => Promise<RecordsResult<RecordsPage<CompanyView>>>;
  getCompany: (id: string) => Promise<RecordsResult<CompanyView>>;
  createCompany: (input: CompanyInput) => Promise<RecordsResult<CompanyView>>;
  updateCompany: (id: string, input: CompanyInput) => Promise<RecordsResult<CompanyView>>;
  listPipelineStages: () => Promise<RecordsResult<RecordsPage<PipelineStageView>>>;
  listDeals: (cursor?: string | null) => Promise<RecordsResult<RecordsPage<DealView>>>;
  getDeal: (id: string) => Promise<RecordsResult<DealView>>;
  createDeal: (input: DealInput) => Promise<RecordsResult<DealView>>;
  updateDeal: (id: string, input: DealInput) => Promise<RecordsResult<DealView>>;
  moveDeal: (id: string, stageId: string | null) => Promise<RecordsResult<DealView>>;
  listTasks: (cursor?: string | null) => Promise<RecordsResult<RecordsPage<TaskView>>>;
  getTask: (id: string) => Promise<RecordsResult<TaskView>>;
  createTask: (input: TaskInput) => Promise<RecordsResult<TaskView>>;
  updateTask: (id: string, input: TaskInput) => Promise<RecordsResult<TaskView>>;
};

const RECORDS_ERRORS: Record<number, string> = {
  400: "Check the fields and try again.",
  403: "Your role can't change records.",
  409: "A record with this name already exists.",
  503: "mycrm is unavailable right now. Please try again shortly.",
};

export function createRecordsApi(fetchFn: typeof fetch = (...args) => fetch(...args)): RecordsApi {
  async function call<T>(
    path: string,
    init: RequestInit,
    okStatuses: number[],
    parse: (body: unknown) => T,
  ): Promise<RecordsResult<T>> {
    try {
      const res = await fetchFn(path, { credentials: "same-origin", ...init });
      if (res.status === 404) return { kind: "not_found" };
      if (!okStatuses.includes(res.status)) {
        return { kind: "error", message: RECORDS_ERRORS[res.status] ?? "Something went wrong. Please try again." };
      }
      return { kind: "ok", value: parse(await res.json()) };
    } catch {
      return { kind: "error", message: "Something went wrong. Please try again." };
    }
  }
  const send = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const list = <T>(
    table: "contacts" | "companies" | "deals" | "tasks" | "pipeline-stages",
    cursor: string | null | undefined,
    limit?: number,
  ) => {
    const key = table === "pipeline-stages" ? "stages" : table;
    const query = [
      limit === undefined ? null : `limit=${limit}`,
      cursor ? `cursor=${encodeURIComponent(cursor)}` : null,
    ].filter((q): q is string => q !== null);
    return call<RecordsPage<T>>(
      `/api/records/${table}${query.length > 0 ? `?${query.join("&")}` : ""}`,
      {},
      [200],
      (body) => {
        const b = body as Record<string, unknown>;
        const items = b[key];
        if (!Array.isArray(items)) throw new Error("bad page");
        return { items: items as T[], next: typeof b.next === "string" ? b.next : null };
      },
    );
  };
  const one =<T>(path: string, init: RequestInit, ok: number[]) => call<T>(path, init, ok, (body) => body as T);
  const url = (table: string, id?: string) => `/api/records/${table}${id === undefined ? "" : `/${encodeURIComponent(id)}`}`;
  return {
    listContacts: (cursor) => list<ContactView>("contacts", cursor),
    getContact: (id) => one<ContactView>(url("contacts", id), {}, [200]),
    createContact: (input) => one<ContactView>(url("contacts"), send("POST", input), [201]),
    updateContact: (id, input) => one<ContactView>(url("contacts", id), send("PATCH", input), [200]),
    listCompanies: (cursor) => list<CompanyView>("companies", cursor),
    getCompany: (id) => one<CompanyView>(url("companies", id), {}, [200]),
    createCompany: (input) => one<CompanyView>(url("companies"), send("POST", input), [201]),
    updateCompany: (id, input) => one<CompanyView>(url("companies", id), send("PATCH", input), [200]),
    listPipelineStages: () => list<PipelineStageView>("pipeline-stages", null, 100),
    listDeals: (cursor) => list<DealView>("deals", cursor, 100),
    getDeal: (id) => one<DealView>(url("deals", id), {}, [200]),
    createDeal: (input) => one<DealView>(url("deals"), send("POST", input), [201]),
    updateDeal: (id, input) => one<DealView>(url("deals", id), send("PATCH", input), [200]),
    moveDeal: (id, stageId) => one<DealView>(url("deals", id), send("PATCH", { stageId }), [200]),
    listTasks: (cursor) => list<TaskView>("tasks", cursor),
    getTask: (id) => one<TaskView>(url("tasks", id), {}, [200]),
    createTask: (input) => one<TaskView>(url("tasks"), send("POST", input), [201]),
    updateTask: (id, input) => one<TaskView>(url("tasks", id), send("PATCH", input), [200]),
  };
}

export type TableEntity = "contacts" | "companies" | "deals";
export type TableFilters = { q?: string; companyId?: string; stageId?: string };
export type TableRow = ContactView | CompanyView | DealView;

export type ViewsApi = {
  queryTable: (
    entity: TableEntity,
    filters: TableFilters,
    cursor?: string | null,
  ) => Promise<RecordsResult<RecordsPage<TableRow>>>;
  listViews: () => Promise<RecordsResult<RecordsPage<SavedViewView>>>;
  createView: (input: { entity: TableEntity; name: string; filters: TableFilters }) => Promise<RecordsResult<SavedViewView>>;
  deleteView: (id: string) => Promise<RecordsResult<null>>;
  listPipelineStages: () => Promise<RecordsResult<RecordsPage<PipelineStageView>>>;
};

export function createViewsApi(fetchFn: typeof fetch = (...args) => fetch(...args)): ViewsApi {
  const errors: Record<number, string> = {
    400: "Check the fields and try again.",
    403: "Your role can't save views.",
    409: "A view with this name already exists.",
    503: "mycrm is unavailable right now. Please try again shortly.",
  };
  async function call<T>(path: string, init: RequestInit, ok: number, parse: (body: unknown) => T): Promise<RecordsResult<T>> {
    try {
      const res = await fetchFn(path, { credentials: "same-origin", ...init });
      if (res.status === 404) return { kind: "not_found" };
      if (res.status !== ok) return { kind: "error", message: errors[res.status] ?? "Something went wrong. Please try again." };
      return { kind: "ok", value: parse(ok === 204 ? null : await res.json()) };
    } catch {
      return { kind: "error", message: "Something went wrong. Please try again." };
    }
  }
  const page = <T>(key: string) => (body: unknown): RecordsPage<T> => {
    const b = body as Record<string, unknown>;
    const items = b[key];
    if (!Array.isArray(items)) throw new Error("bad page");
    return { items: items as T[], next: typeof b.next === "string" ? b.next : null };
  };
  return {
    queryTable: (entity, filters, cursor) => {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) if (v !== undefined) params.set(k, v);
      if (cursor) params.set("cursor", cursor);
      const query = params.toString();
      return call(`/api/records/table/${entity}${query ? `?${query}` : ""}`, {}, 200, page<TableRow>("rows"));
    },
    listViews: () => call("/api/records/views?limit=100", {}, 200, page<SavedViewView>("views")),
    createView: (input) =>
      call(
        "/api/records/views",
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) },
        201,
        (body) => body as SavedViewView,
      ),
    deleteView: (id) => call(`/api/records/views/${encodeURIComponent(id)}`, { method: "DELETE" }, 204, () => null),
    listPipelineStages: () => call("/api/records/pipeline-stages?limit=100", {}, 200, page<PipelineStageView>("stages")),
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

export type EvidenceResult = { kind: "ok"; value: FieldEvidenceView | null } | { kind: "error"; message: string };
export type EvidenceApi = {
  value: (recordTable: "contacts" | "companies", recordId: string, field: string) => Promise<EvidenceResult>;
  history: (
    table: "contacts" | "companies",
    id: string,
    field: string,
    cursor?: string,
  ) => Promise<{ kind: "ok"; value: HistoryPage } | { kind: "error"; message: string }>;
};

export function createEvidenceApi(fetchFn: typeof fetch = (...args) => fetch(...args)): EvidenceApi {
  return {
    async history(table, id, field, cursor) {
      const q = cursor === undefined ? "" : `?${new URLSearchParams({ cursor }).toString()}`;
      try {
        const res = await fetchFn(`/api/records/${table}/${id}/fields/${field}/history${q}`, {
          credentials: "same-origin",
        });
        if (res.status !== 200) return { kind: "error", message: `status ${res.status}` };
        return { kind: "ok", value: (await res.json()) as HistoryPage };
      } catch {
        return { kind: "error", message: "network" };
      }
    },
    async value(recordTable, recordId, field) {
      const p = new URLSearchParams({ recordTable, recordId, field });
      try {
        const res = await fetchFn(`/api/evidence/value?${p.toString()}`, { credentials: "same-origin" });
        if (res.status !== 200) return { kind: "error", message: `status ${res.status}` };
        const body = (await res.json()) as { value?: FieldEvidenceView | null };
        return { kind: "ok", value: body.value ?? null };
      } catch {
        return { kind: "error", message: "network" };
      }
    },
  };
}

export type ConnectionsResult<T> =
  | { kind: "ok"; value: T }
  | { kind: "unauthenticated" }
  | { kind: "not_connected" }
  | { kind: "error"; message: string };
export type ConnectionImpact = {
  accountEmail: string;
  calendarEvents: number;
  heldMail: number;
  syncCursors: number;
  shared: boolean;
};
export type DisconnectResult = {
  revoked: boolean;
  purged: { calendarEvents: number; heldMail: number; syncCursors: number };
};
export type ConnectionsApi = {
  list: () => Promise<ConnectionsResult<MailboxConnectionView[]>>;
  impact: () => Promise<ConnectionsResult<ConnectionImpact>>;
  disconnect: () => Promise<ConnectionsResult<DisconnectResult>>;
};

export type AgentTokensResult<T> = { kind: "ok"; value: T } | { kind: "unauthenticated" } | { kind: "error"; message: string };
export type CreatedAgentToken = AgentTokenView & { secret: string };
export type AgentTokensApi = {
  list: () => Promise<AgentTokensResult<AgentTokenView[]>>;
  create: (input: { name: string; scopes: AgentScope[]; expiresInDays: number }) => Promise<AgentTokensResult<CreatedAgentToken>>;
  revoke: (id: string) => Promise<AgentTokensResult<null>>;
};

export type BackfillResult =
  | { kind: "ok"; value: BackfillProgress }
  | { kind: "unauthenticated" }
  | { kind: "not_connected" }
  | { kind: "no_backfill" }
  | { kind: "unavailable" };
export type FirstValueResult =
  | { kind: "ok"; value: FirstValueView }
  | { kind: "unauthenticated" }
  | { kind: "not_connected" }
  | { kind: "unavailable" };
export type FirstValueApi = { get: () => Promise<FirstValueResult> };

export type BackfillApi = {
  start: () => Promise<BackfillResult>;
  get: () => Promise<BackfillResult>;
};

export function createFirstValueApi(fetchFn: typeof fetch = (...args) => fetch(...args)): FirstValueApi {
  return {
    get: async (): Promise<FirstValueResult> => {
      try {
        const res = await fetchFn("/api/onboarding/first-value", { credentials: "same-origin" });
        if (res.status === 401) return { kind: "unauthenticated" };
        if (res.status === 404) return { kind: "not_connected" };
        if (!res.ok) return { kind: "unavailable" };
        return { kind: "ok", value: (await res.json()) as FirstValueView };
      } catch {
        return { kind: "unavailable" };
      }
    },
  };
}

export function createBackfillApi(fetchFn: typeof fetch = (...args) => fetch(...args)): BackfillApi {
  const call = async (method: "GET" | "POST"): Promise<BackfillResult> => {
    try {
      const res = await fetchFn("/api/onboarding/backfill", { method, credentials: "same-origin" });
      if (res.status === 401) return { kind: "unauthenticated" };
      if (res.status === 404) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        return { kind: body?.error === "not_connected" ? "not_connected" : "no_backfill" };
      }
      if (!res.ok) return { kind: "unavailable" };
      return { kind: "ok", value: (await res.json()) as BackfillProgress };
    } catch {
      return { kind: "unavailable" };
    }
  };
  return { start: () => call("POST"), get: () => call("GET") };
}

export type BriefResult = { kind: "ok"; value: BriefView } | { kind: "unauthenticated" } | { kind: "unavailable" };
export type BriefApi = { get: () => Promise<BriefResult> };

export function createBriefApi(fetchFn: typeof fetch = (...args) => fetch(...args)): BriefApi {
  return {
    get: async (): Promise<BriefResult> => {
      try {
        const res = await fetchFn("/api/briefs/today", { credentials: "same-origin" });
        if (res.status === 401) return { kind: "unauthenticated" };
        if (!res.ok) return { kind: "unavailable" };
        const body = (await res.json()) as Partial<BriefView> | null;
        if (!body || !Array.isArray(body.tasks) || !Array.isArray(body.atRisk) || typeof body.truncated !== "boolean") {
          return { kind: "unavailable" };
        }
        return { kind: "ok", value: body as BriefView };
      } catch {
        return { kind: "unavailable" };
      }
    },
  };
}

const CONNECTIONS_UNAVAILABLE ="mycrm is unavailable right now. Please try again shortly.";
const CONNECTIONS_MESSAGES: Record<number, string> = {
  400: "Disconnecting needs your confirmation. Please try again.",
  503: CONNECTIONS_UNAVAILABLE,
};

export function createConnectionsApi(fetchFn: typeof fetch = (...args) => fetch(...args)): ConnectionsApi {
  const call = async <T>(url: string, method: "GET" | "DELETE"): Promise<ConnectionsResult<T>> => {
    try {
      const res = await fetchFn(url, { method, credentials: "same-origin" });
      if (res.status === 401) return { kind: "unauthenticated" };
      if (res.status === 404) return { kind: "not_connected" };
      if (!res.ok) return { kind: "error", message: CONNECTIONS_MESSAGES[res.status] ?? "Something went wrong. Please try again." };
      return { kind: "ok", value: (await res.json()) as T };
    } catch {
      return { kind: "error", message: "We can't reach mycrm right now. Please try again." };
    }
  };
  return {
    list: () => call<MailboxConnectionView[]>("/api/connections", "GET"),
    impact: () => call<ConnectionImpact>("/api/connections/google/impact", "GET"),
    disconnect: () => call<DisconnectResult>("/api/connections/google?confirm=true", "DELETE"),
  };
}

export function createAgentTokensApi(fetchFn: typeof fetch = (...args) => fetch(...args)): AgentTokensApi {
  const errors: Record<number, string> = {
    400: "Check the name, scopes and expiry and try again.",
    403: "Only members can manage agent tokens.",
    404: "That token no longer exists.",
    503: "mycrm is unavailable right now. Please try again shortly.",
  };
  async function call<T>(path: string, init: RequestInit, ok: number, parse: (body: unknown) => T): Promise<AgentTokensResult<T>> {
    try {
      const res = await fetchFn(path, { credentials: "same-origin", ...init });
      if (res.status === 401) return { kind: "unauthenticated" };
      if (res.status !== ok) return { kind: "error", message: errors[res.status] ?? "Something went wrong. Please try again." };
      return { kind: "ok", value: parse(ok === 204 ? null : await res.json()) };
    } catch {
      return { kind: "error", message: "We can't reach mycrm right now. Please try again." };
    }
  }
  return {
    list: () => call("/api/settings/agent-tokens", { method: "GET" }, 200, (b) => (b as { tokens: AgentTokenView[] }).tokens),
    create: (input) =>
      call(
        "/api/settings/agent-tokens",
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) },
        201,
        (b) => b as CreatedAgentToken,
      ),
    revoke: (id) => call(`/api/settings/agent-tokens/${encodeURIComponent(id)}`, { method: "DELETE" }, 204, () => null),
  };
}

export function createExclusionsApi(fetchFn: typeof fetch = (...args) => fetch(...args)): ExclusionsApi {
  const errors: Record<number, string> = {
    400: "Check the value and try again.",
    403: "Only members can manage exclusion rules.",
    404: "That rule no longer exists.",
    409: "This rule already exists.",
    503: "mycrm is unavailable right now. Please try again shortly.",
  };
  async function call<T>(path: string, init: RequestInit, ok: number, parse: (body: unknown) => T): Promise<ExclusionResult<T>> {
    try {
      const res = await fetchFn(path, { credentials: "same-origin", ...init });
      if (res.status !== ok) return { kind: "error", message: errors[res.status] ?? "Something went wrong. Please try again." };
      return { kind: "ok", value: parse(ok === 204 ? null : await res.json()) };
    } catch {
      return { kind: "error", message: "Something went wrong. Please try again." };
    }
  }
  return {
    list: () => call("/api/capture/exclusions", {}, 200, (body) => body as ExclusionRuleView[]),
    add: (input) =>
      call(
        "/api/capture/exclusions",
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) },
        201,
        (body) => body as ExclusionRuleView,
      ),
    remove: (id) => call(`/api/capture/exclusions/${encodeURIComponent(id)}`, { method: "DELETE" }, 204, () => null),
  };
}

export type MergeSuggestionView = {
  id: string;
  score: number;
  reason: string;
  status: string;
  keep: ContactView;
  drop: ContactView;
  createdAt: string;
};
export type MergeResult<T> = { kind: "ok"; value: T } | { kind: "gone" } | { kind: "conflict" } | { kind: "error"; message: string };
export type MergeSuggestionsApi = {
  list: (cursor?: string) => Promise<MergeResult<{ suggestions: MergeSuggestionView[]; next: string | null }>>;
  scan: () => Promise<MergeResult<{ created: number }>>;
  accept: (id: string) => Promise<MergeResult<{ keepId: string }>>;
  reject: (id: string) => Promise<MergeResult<null>>;
};

export function createMergeSuggestionsApi(fetchFn: typeof fetch = (...args) => fetch(...args)): MergeSuggestionsApi {
  const errors: Record<number, string> = {
    403: "Your role can't merge contacts.",
    503: "mycrm is unavailable right now. Please try again shortly.",
  };
  const generic = { kind: "error" as const, message: "Something went wrong. Please try again." };
  async function call<T>(path: string, method: "GET" | "POST", ok: number, parse: (body: unknown) => T): Promise<MergeResult<T>> {
    try {
      const res = await fetchFn(path, { method, credentials: "same-origin" });
      if (res.status === ok) return { kind: "ok", value: parse(ok === 204 ? null : await res.json()) };
      if (res.status === 404) return { kind: "gone" };
      if (res.status === 409) {
        const body = (await res.json()) as { error?: unknown };
        if (body.error === "merge_conflict") return { kind: "conflict" };
        if (body.error === "already_decided") return { kind: "gone" };
        return generic;
      }
      return { kind: "error", message: errors[res.status] ?? generic.message };
    } catch {
      return generic;
    }
  }
  const base = "/api/merge-suggestions";
  const decide = (id: string, action: "accept" | "reject") => `${base}/${encodeURIComponent(id)}/${action}`;
  return {
    list: (cursor) =>
      call(cursor ? `${base}?cursor=${encodeURIComponent(cursor)}` : base, "GET", 200, (body) => {
        const b = body as { suggestions?: unknown; next?: unknown };
        if (!Array.isArray(b.suggestions)) throw new Error("bad page");
        return { suggestions: b.suggestions as MergeSuggestionView[], next: typeof b.next === "string" ? b.next : null };
      }),
    scan: () =>
      call(`${base}/scan`, "POST", 200, (body) => {
        const created = (body as { created?: unknown }).created;
        if (typeof created !== "number") throw new Error("bad scan");
        return { created };
      }),
    accept: (id) =>
      call(decide(id, "accept"), "POST", 200, (body) => {
        const keepId = (body as { keepId?: unknown }).keepId;
        if (typeof keepId !== "string") throw new Error("bad accept");
        return { keepId };
      }),
    reject: (id) => call(decide(id, "reject"), "POST", 204, () => null),
  };
}

export type FactsListResult = { kind: "ok"; value: FactsPage } | { kind: "error"; message: string };
export type FactsApi = {
  list: (
    table: "contacts" | "companies",
    id: string,
    options?: { asOf?: string; cursor?: string },
  ) => Promise<FactsListResult>;
};

export function createFactsApi(fetchFn: typeof fetch = (...args) => fetch(...args)): FactsApi {
  return {
    async list(table, id, options = {}) {
      const p = new URLSearchParams();
      if (options.asOf !== undefined) p.set("asOf", options.asOf);
      if (options.cursor !== undefined) p.set("cursor", options.cursor);
      const q = p.size > 0 ? `?${p.toString()}` : "";
      try {
        const res = await fetchFn(`/api/records/${table}/${id}/facts${q}`, { credentials: "same-origin" });
        if (res.status !== 200) return { kind: "error", message: `status ${res.status}` };
        return { kind: "ok", value: (await res.json()) as FactsPage };
      } catch {
        return { kind: "error", message: "network" };
      }
    },
  };
}

export type ProposalsListResult = { kind: "ok"; rows: ProposalView[]; next: string | null } | { kind: "error" };
export type ProposalsDecideResult = { kind: "ok"; results: { id: string; outcome: string }[] } | { kind: "error" };
export type ProposalsApi = {
  list: (opts?: { cursor?: string | null; limit?: number }) => Promise<ProposalsListResult>;
  decide: (decision: "approve" | "reject", ids: string[]) => Promise<ProposalsDecideResult>;
};

export function createProposalsApi(fetchFn: typeof fetch = (...args) => fetch(...args)): ProposalsApi {
  const wellFormedRow = (r: unknown): r is ProposalView => {
    if (typeof r !== "object" || r === null) return false;
    const o = r as Record<string, unknown>;
    return (
      typeof o.id === "string" &&
      typeof o.actionClass === "string" &&
      typeof o.summary === "string" &&
      typeof o.sourceType === "string" &&
      (o.evidenceQuote === null || (typeof o.evidenceQuote === "string" && o.evidenceQuote.trim() !== ""))
    );
  };
  const wellFormedResult = (r: unknown): r is { id: string; outcome: string } =>
    typeof r === "object" &&
    r !== null &&
    typeof (r as { id?: unknown }).id === "string" &&
    typeof (r as { outcome?: unknown }).outcome === "string";
  return {
    list: async (opts) => {
      try {
        const params = new URLSearchParams({ status: "pending", limit: String(opts?.limit ?? 50) });
        if (opts?.cursor) params.set("cursor", opts.cursor);
        const res = await fetchFn(`/api/proposals?${params.toString()}`);
        if (res.status !== 200) return { kind: "error" };
        const body = (await res.json()) as { proposals?: unknown; nextCursor?: unknown };
        if (!Array.isArray(body.proposals) || !body.proposals.every(wellFormedRow)) return { kind: "error" };
        return {
          kind: "ok",
          rows: body.proposals,
          next: typeof body.nextCursor === "string" ? body.nextCursor : null,
        };
      } catch {
        return { kind: "error" };
      }
    },
    decide: async (decision, ids) => {
      try {
        const res = await fetchFn(`/api/proposals/${decision}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ids }),
        });
        if (res.status !== 200) return { kind: "error" };
        const body = (await res.json()) as { results?: unknown };
        if (!Array.isArray(body.results) || !body.results.every(wellFormedResult)) return { kind: "error" };
        return { kind: "ok", results: body.results };
      } catch {
        return { kind: "error" };
      }
    },
  };
}

export type AskResult =
  | { kind: "answered"; answer: string; citations: AskCitationView[] }
  | { kind: "refused"; answer: string | null; citations: AskCitationView[] }
  | { kind: "invalid" }
  | { kind: "signed_out" }
  | { kind: "forbidden" }
  | { kind: "unavailable" };
export type AskApi = { ask: (question: string) => Promise<AskResult> };

export function createAskApi(fetchFn: typeof fetch = (...args) => fetch(...args)): AskApi {
  return {
    ask: async (question: string): Promise<AskResult> => {
      try {
        const res = await fetchFn("/api/ask", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ question }),
        });
        if (res.status === 400) return { kind: "invalid" };
        if (res.status === 401) return { kind: "signed_out" };
        if (res.status === 403) return { kind: "forbidden" };
        if (res.status !== 200) return { kind: "unavailable" };
        const body = (await res.json()) as Partial<AskAnswerView> | null;
        if (
          !body ||
          (body.status !== "answered" && body.status !== "refused") ||
          !Array.isArray(body.citations) ||
          (body.answer !== null && typeof body.answer !== "string")
        ) {
          return { kind: "unavailable" };
        }
        if (body.status === "answered") {
          if (body.answer === null) return { kind: "unavailable" };
          return { kind: "answered", answer: body.answer, citations: body.citations };
        }
        return { kind: "refused", answer: body.answer, citations: body.citations };
      } catch {
        return { kind: "unavailable" };
      }
    },
  };
}

export type TranscriptView = { id: string; title: string; format: string; dealId: string | null; createdAt: string };
export type SegmentView = { position: number; speaker: string; start_seconds: number; text: string };
export type SummaryPoint = { text: string; cites: number[] };
export type SummaryView = { status: "claimed" | "done" | "held"; points: SummaryPoint[] };

export type MeetingsResult<T> =
  | { kind: "ok"; value: T }
  | { kind: "unauthenticated" }
  | { kind: "notFound" }
  | { kind: "inProgress" }
  | { kind: "invalid"; code: string }
  | { kind: "unavailable" };

export type MeetingsApi = {
  list: (
    dealId?: string | null,
    cursor?: string | null,
  ) => Promise<MeetingsResult<{ items: TranscriptView[]; nextCursor?: string | null }>>;
  upload: (file: File, dealId?: string | null) => Promise<MeetingsResult<TranscriptView>>;
  get: (id: string) => Promise<MeetingsResult<TranscriptView>>;
  segments: (id: string) => Promise<MeetingsResult<SegmentView[]>>;
  summary: (id: string) => Promise<MeetingsResult<SummaryView>>;
  summarise: (id: string) => Promise<MeetingsResult<SummaryView>>;
};

const SEGMENT_PAGE = 500;
const MAX_SEGMENT_PAGES = 200;

export function createMeetingsApi(fetchFn: typeof fetch = (...args) => fetch(...args)): MeetingsApi {
  async function call<T>(url: string, init: RequestInit = {}): Promise<MeetingsResult<T>> {
    try {
      const res = await fetchFn(url, { credentials: "same-origin", ...init });
      if (res.status === 401) return { kind: "unauthenticated" };
      if (res.status === 404) return { kind: "notFound" };
      if (res.status === 409) return { kind: "inProgress" };
      if (res.status === 400 || res.status === 413) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        return { kind: "invalid", code: body?.error ?? (res.status === 413 ? "file_too_large" : "invalid") };
      }
      if (!res.ok) return { kind: "unavailable" };
      return { kind: "ok", value: (await res.json()) as T };
    } catch {
      return { kind: "unavailable" };
    }
  }
  return {
    list: (dealId, cursor) => {
      const q = new URLSearchParams();
      if (dealId) q.set("dealId", dealId);
      if (cursor) q.set("cursor", cursor);
      const qs = q.toString();
      return call(`/api/transcripts${qs ? `?${qs}` : ""}`);
    },
    upload: (file, dealId) => {
      const q = new URLSearchParams({ title: file.name.slice(0, 200) || "Untitled meeting" });
      if (dealId) q.set("dealId", dealId);
      return call(`/api/transcripts?${q.toString()}`, { method: "POST", body: file });
    },
    get: (id) => call(`/api/transcripts/${id}`),
    segments: async (id) => {
      const all: SegmentView[] = [];
      let after = -1;
      for (let i = 0; i < MAX_SEGMENT_PAGES; i++) {
        const r = await call<{ items: SegmentView[]; nextAfter: number | null }>(
          `/api/transcripts/${id}/segments?after=${after}&limit=${SEGMENT_PAGE}`,
        );
        if (r.kind !== "ok") return r;
        all.push(...r.value.items);
        if (r.value.nextAfter === null || r.value.items.length < SEGMENT_PAGE) return { kind: "ok", value: all };
        after = r.value.nextAfter;
      }
      return { kind: "unavailable" };
    },
    summary: (id) => call(`/api/transcripts/${id}/summary`),
    summarise: (id) => call(`/api/transcripts/${id}/summary`, { method: "POST" }),
  };
}
