import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { MeResponse } from "@mycrm/shared";
import {
  createApiClient,
  createBackfillApi,
  createAutonomyApi,
  createBriefApi,
  createConnectionsApi,
  createAgentTokensApi,
  type AgentTokensApi,
  createEvidenceApi,
  createExclusionsApi,
  createFactsApi,
  createFirstValueApi,
  createInvitationsApi,
  createMergeSuggestionsApi,
  createMeetingsApi,
  type MeetingsApi,
  createProposalsApi,
  createAskApi,
  createRecordsApi,
  createViewsApi,
  type ApiClient,
  type AskApi,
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
import { AgentTokensPage } from "./AgentTokensPage";
import { ContactsPage } from "./ContactsPage";
import { DealsPage } from "./DealsPage";
import { createCustomisationApi, type CustomisationApi } from "./customisationApi";
import { ExclusionsPage } from "./ExclusionsPage";
import { FieldsSettingsPage } from "./FieldsSettingsPage";
import { InboxPage } from "./InboxPage";
import { MeetingPage } from "./MeetingPage";
import { MembersPage } from "./MembersPage";
import { AskPage } from "./AskPage";
import { MergeSuggestionsPage } from "./MergeSuggestionsPage";
import { PipelineInterviewPage } from "./PipelineInterviewPage";
import { createOnboardingApi, type OnboardingApi } from "./onboardingApi";
import { PipelinePage } from "./PipelinePage";
import { SignInPage } from "./SignInPage";
import { TasksPage } from "./TasksPage";
import { PlaybookPage } from "./PlaybookPage";
import { createPlaybookApi, type PlaybookApi } from "./playbookApi";
import { PlanPage } from "./PlanPage";
import { createPlanApi, type PlanApi } from "./planApi";
import { createImportApi, type ImportApi } from "./importApi";
import { ImportPage } from "./ImportPage";
import { createHubspotApi, type HubspotApi } from "./hubspotApi";
import { HubspotPage } from "./HubspotPage";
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
  agentTokens?: AgentTokensApi;
  backfill?: BackfillApi;
  brief?: BriefApi;
  firstValue?: FirstValueApi;
  exclusions?: ExclusionsApi;
  mergeSuggestions?: MergeSuggestionsApi;
  autonomy?: AutonomyApi;
  customisation?: CustomisationApi;
  proposals?: ProposalsApi;
  ask?: AskApi;
  playbook?: PlaybookApi;
  meetings?: MeetingsApi;
  plan?: PlanApi;
  importApi?: ImportApi;
  hubspotApi?: HubspotApi;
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
const defaultAgentTokens = createAgentTokensApi();
const defaultBackfill =createBackfillApi();
const defaultBrief = createBriefApi();
const defaultFirstValue = createFirstValueApi();
const defaultExclusions = createExclusionsApi();
const defaultAutonomy = createAutonomyApi();
const defaultMergeSuggestions = createMergeSuggestionsApi();
const defaultCustomisation = createCustomisationApi();
const defaultProposals = createProposalsApi();
const defaultAsk = createAskApi();
const defaultPlaybook = createPlaybookApi();
const defaultMeetings = createMeetingsApi();
const defaultPlan = createPlanApi();
const defaultImport = createImportApi();
const defaultHubspot = createHubspotApi();
const defaultNavigate =(path: string) => window.location.assign(path);

function Shell({
  api,
  navigate,
  proposals,
  children,
}: {
  api: ApiClient;
  navigate: (path: string) => void;
  proposals: ProposalsApi;
  children: (me: MeResponse, onInboxDecided: () => void) => ReactNode;
}) {
  const [state, setState] = useState<ShellState>({ kind: "loading" });
  const [inboxVersion, setInboxVersion] = useState(0);
  const onInboxDecided = useCallback(() => setInboxVersion((n) => n + 1), []);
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
      <WorkspaceHeader me={state.me} onSignOut={signOut} proposals={proposals} inboxVersion={inboxVersion} />
      {children(state.me, onInboxDecided)}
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
  agentTokens = defaultAgentTokens,
  backfill = defaultBackfill,
  brief = defaultBrief,
  firstValue = defaultFirstValue,
  exclusions = defaultExclusions,
  mergeSuggestions = defaultMergeSuggestions,
  autonomy = defaultAutonomy,
  customisation = defaultCustomisation,
  proposals = defaultProposals,
  ask = defaultAsk,
  playbook = defaultPlaybook,
  meetings = defaultMeetings,
  plan = defaultPlan,
  importApi = defaultImport,
  hubspotApi = defaultHubspot,
  navigate = defaultNavigate,
}: RootProps) {
  const [location] = useState(() => ({
    path: window.location.pathname,
    error: new URLSearchParams(window.location.search).get("error"),
  }));
  if (location.path === "/sign-in") return <SignInPage error={location.error} />;
  if (location.path === "/") {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {() => <BriefPage brief={brief} navigate={navigate} />}
      </Shell>
    );
  }
  if (location.path === "/members") {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <MembersPage role={me.role} invitations={invitations} />}
      </Shell>
    );
  }
  if (location.path === "/audit") {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <AuditPage role={me.role} api={api} />}
      </Shell>
    );
  }
  if (/^\/contacts(\/|$)/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <ContactsPage path={location.path} role={me.role} records={records} evidence={evidence} facts={facts} customisation={customisation} navigate={navigate} />}
      </Shell>
    );
  }
  if (/^\/companies(\/|$)/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <CompaniesPage path={location.path} role={me.role} records={records} evidence={evidence} facts={facts} customisation={customisation} navigate={navigate} />}
      </Shell>
    );
  }
  if (/^\/deals(\/|$)/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <DealsPage path={location.path} role={me.role} records={records} customisation={customisation} navigate={navigate} />}
      </Shell>
    );
  }
  if (/^\/meetings(\/|$)/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <MeetingPage path={location.path} role={me.role} meetings={meetings} navigate={navigate} />}
      </Shell>
    );
  }
  if (/^\/settings\/fields\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <FieldsSettingsPage role={me.role} customisation={customisation} />}
      </Shell>
    );
  }
  if (/^\/settings\/playbook\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <PlaybookPage role={me.role} playbook={playbook} />}
      </Shell>
    );
  }
  if (/^\/settings\/plan\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <PlanPage role={me.role} plan={plan} />}
      </Shell>
    );
  }
  if (/^\/settings\/import\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <ImportPage role={me.role} importApi={importApi} />}
      </Shell>
    );
  }
  if (/^\/settings\/hubspot\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <HubspotPage role={me.role} hubspotApi={hubspotApi} />}
      </Shell>
    );
  }
  if (/^\/pipeline\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <PipelinePage role={me.role} records={records} />}
      </Shell>
    );
  }
  if (/^\/setup\/pipeline\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <PipelineInterviewPage role={me.role} onboarding={onboarding} />}
      </Shell>
    );
  }
  if (/^\/tasks(\/|$)/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <TasksPage path={location.path} role={me.role} records={records} navigate={navigate} />}
      </Shell>
    );
  }
  if (/^\/views\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <ViewsPage role={me.role} views={views} />}
      </Shell>
    );
  }
  if (/^\/settings\/connections\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {() => <ConnectionsPage connections={connections} navigate={navigate} backfill={backfill} firstValue={firstValue} />}
      </Shell>
    );
  }
  if (/^\/settings\/agent-tokens\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {() => <AgentTokensPage tokens={agentTokens} />}
      </Shell>
    );
  }
  if (/^\/settings\/autonomy\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <AutonomyPage role={me.role} autonomy={autonomy} />}
      </Shell>
    );
  }
  if (/^\/exclusions\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <ExclusionsPage role={me.role} exclusions={exclusions} />}
      </Shell>
    );
  }
  if (/^\/ask\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {() => <AskPage ask={ask} />}
      </Shell>
    );
  }
  if (/^\/merge-suggestions\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me) => <MergeSuggestionsPage role={me.role} suggestions={mergeSuggestions} />}
      </Shell>
    );
  }
  if (/^\/inbox\/?$/.test(location.path)) {
    return (
      <Shell api={api} navigate={navigate} proposals={proposals}>
        {(me, onInboxDecided) => <InboxPage role={me.role} proposals={proposals} onDecided={onInboxDecided} />}
      </Shell>
    );
  }
  const invite = /^\/invite\/([^/]+)\/([^/]+)$/.exec(location.path);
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
