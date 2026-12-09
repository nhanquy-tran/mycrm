import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { MeResponse } from "@mycrm/shared";
import {
  createApiClient,
  createBackfillApi,
  createAutonomyApi,
  createBriefApi,
  createConnectionsApi,
  createEvidenceApi,
  createExclusionsApi,
  createFactsApi,
  createFirstValueApi,
  createInvitationsApi,
  createMergeSuggestionsApi,
  createRecordsApi,
  createViewsApi,
  type ApiClient,
  type BackfillApi,
  type AutonomyApi,
  type BriefApi,
  type ConnectionsApi,
  type EvidenceApi,
  type ExclusionsApi,
  type FactsApi,
  type FirstValueApi,
  type InvitationsApi,
  type MergeSuggestionsApi,
  type ProposalsApi,
  type RecordsApi,
  type ViewsApi,
} from "./api";
import { AcceptInvitePage } from "./AcceptInvitePage";
import { AuditPage } from "./AuditPage";
import { AutonomyPage } from "./AutonomyPage";
import { BriefPage } from "./BriefPage";
import { CompaniesPage } from "./CompaniesPage";
import { ConnectionsPage } from "./ConnectionsPage";
import { ContactsPage } from "./ContactsPage";
import { DealsPage } from "./DealsPage";
import { createCustomisationApi, type CustomisationApi } from "./customisationApi";
import { ExclusionsPage } from "./ExclusionsPage";
import { FieldsSettingsPage } from "./FieldsSettingsPage";
import { MembersPage } from "./MembersPage";
import { MergeSuggestionsPage } from "./MergeSuggestionsPage";
import { PipelineInterviewPage } from "./PipelineInterviewPage";
import { createOnboardingApi, type OnboardingApi } from "./onboardingApi";
import { PipelinePage } from "./PipelinePage";
import { SignInPage } from "./SignInPage";
import { TasksPage } from "./TasksPage";
import { ViewsPage } from "./ViewsPage";
import { WorkspaceHeader } from "./WorkspaceHeader";

export type RootProps = {
  api?: ApiClient;
  invitations?: InvitationsApi;
  records?: RecordsApi;
  views?: ViewsApi;
  evidence?: EvidenceApi;
  facts?: FactsApi;
  onboarding?: OnboardingApi;
  connections?: ConnectionsApi;
  backfill?: BackfillApi;
  brief?: BriefApi;
  firstValue?: FirstValueApi;
  exclusions?: ExclusionsApi;
  mergeSuggestions?: MergeSuggestionsApi;
  autonomy?: AutonomyApi;
  customisation?: CustomisationApi;
  proposals?: ProposalsApi;
  navigate?: (path: string) => void;
};

type ShellState = { kind: "loading" } | { kind: "error" } | { kind: "ready"; me: MeResponse };

const defaultApi = createApiClient();
const defaultInvitations = createInvitationsApi();
const defaultRecords = createRecordsApi();
const defaultViews = createViewsApi();
const defaultEvidence = createEvidenceApi();
const defaultFacts = createFactsApi();
const defaultOnboarding = createOnboardingApi();
const defaultConnections = createConnectionsApi();
const defaultBackfill = createBackfillApi();
const defaultBrief = createBriefApi();
const defaultFirstValue = createFirstValueApi();
const defaultExclusions = createExclusionsApi();
const defaultAutonomy = createAutonomyApi();
const defaultMergeSuggestions = createMergeSuggestionsApi();
const defaultCustomisation = createCustomisationApi();
const defaultNavigate = (path: string) => window.location.assign(path);

function Shell({
  api,
  navigate,
  children,
}: {
  api: ApiClient;
  navigate: (path: string) => void;
  children: (me: MeResponse) => ReactNode;
}) {
  const [state, setState] = useState<ShellState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void api.me().then((r) => {
      if (!live) return;
      if (r.kind === "ok") setState({ kind: "ready", me: r.me });
      else if (r.kind === "unauthenticated") navigate("/sign-in");
      else setState({ kind: "error" });
    });
    return () => {
      live = false;
    };
  }, [api, navigate, attempt]);

  const retry = useCallback(() => {
    setState({ kind: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  if (state.kind === "loading") {
    return (
      <p className="page muted" role="status">
        Loading…
      </p>
    );
  }
  if (state.kind === "error") {
    return (
      <div className="page">
        <p className="alert" role="alert">
          We can't reach mycrm right now.
        </p>
        <button type="button" className="button" onClick={retry}>
          Retry
        </button>
      </div>
    );
  }
  const signOut = async () => {
    if (!(await api.signOut())) throw new Error("sign-out failed");
    navigate("/sign-in");
  };
  return (
    <div>
      <WorkspaceHeader me={state.me} onSignOut={signOut} />
      {children(state.me)}
    </div>
  );
}

export function Root({
  api = defaultApi,
  invitations = defaultInvitations,
  records = defaultRecords,
  views = defaultViews,
  evidence = defaultEvidence,
  facts = defaultFacts,
  onboarding = defaultOnboarding,
  connections = defaultConnections,
  backfill = defaultBackfill,
  brief = defaultBrief,
  firstValue = defaultFirstValue,
  exclusions = defaultExclusions,
  mergeSuggestions = defaultMergeSuggestions,
  autonomy = defaultAutonomy,
  customisation = defaultCustomisation,
  navigate = defaultNavigate,
}: RootProps) {
  const [location] = useState(() => ({
    path: window.location.pathname,
    error: new URLSearchParams(window.location.search).get("error"),
  }));
  if (location.path === "/sign-in") return <SignInPage error={location.error} />;
  if (location.path === "/") {
    return (
      <Shell api={api} navigate={navigate}>
        {() => <BriefPage brief={brief} navigate={navigate} />}
      </Shell>
    );
  }
  if (location.path === "/members") {
    return (
      <Shell api={api} navigate={navigate}>
        {(me) => <MembersPage role={me.role} invitations={invitations} />}
      </Shell>
    );
  }
  if (location.path === "/audit") {
    return (
      <Shell api={api} navigate={navigate}>
        {(me) => <AuditPage role={me.role} api={api} />}
      </Shell>
    );
  }
  if (/^\/contacts(\/|$)/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate}>
        {(me) => <ContactsPage path={location.path} role={me.role} records={records} evidence={evidence} facts={facts} customisation={customisation} navigate={navigate} />}
      </Shell>
    );
  }
  if (/^\/companies(\/|$)/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate}>
        {(me) => <CompaniesPage path={location.path} role={me.role} records={records} evidence={evidence} facts={facts} customisation={customisation} navigate={navigate} />}
      </Shell>
    );
  }
  if (/^\/deals(\/|$)/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate}>
        {(me) => <DealsPage path={location.path} role={me.role} records={records} customisation={customisation} navigate={navigate} />}
      </Shell>
    );
  }
  if (/^\/settings\/fields\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate}>
        {(me) => <FieldsSettingsPage role={me.role} customisation={customisation} />}
      </Shell>
    );
  }
  if (/^\/pipeline\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate}>
        {(me) => <PipelinePage role={me.role} records={records} />}
      </Shell>
    );
  }
  if (/^\/setup\/pipeline\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate}>
        {(me) => <PipelineInterviewPage role={me.role} onboarding={onboarding} />}
      </Shell>
    );
  }
  if (/^\/tasks(\/|$)/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate}>
        {(me) => <TasksPage path={location.path} role={me.role} records={records} navigate={navigate} />}
      </Shell>
    );
  }
  if (/^\/views\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate}>
        {(me) => <ViewsPage role={me.role} views={views} />}
      </Shell>
    );
  }
  if (/^\/settings\/connections\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate}>
        {() => <ConnectionsPage connections={connections} navigate={navigate} backfill={backfill} firstValue={firstValue} />}
      </Shell>
    );
  }
  if (/^\/settings\/autonomy\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate}>
        {(me) => <AutonomyPage role={me.role} autonomy={autonomy} />}
      </Shell>
    );
  }
  if (/^\/exclusions\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate}>
        {(me) => <ExclusionsPage role={me.role} exclusions={exclusions} />}
      </Shell>
    );
  }
  if (/^\/merge-suggestions\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate}>
        {(me) => <MergeSuggestionsPage role={me.role} suggestions={mergeSuggestions} />}
      </Shell>
    );
  }
  const invite =/^\/invite\/([^/]+)\/([^/]+)$/.exec(location.path);
  const [, rawWorkspace, rawToken] = invite ?? [];
  if (rawWorkspace !== undefined && rawToken !== undefined) {
    try {
      return <AcceptInvitePage workspaceId={decodeURIComponent(rawWorkspace)} token={decodeURIComponent(rawToken)} />;
    } catch {
      // malformed percent-encoding: fall through to not found
    }
  }
  return (
    <section className="page">
      <h1>Page not found</h1>
      <a className="button" href="/">
        Go home
      </a>
    </section>
  );
}
