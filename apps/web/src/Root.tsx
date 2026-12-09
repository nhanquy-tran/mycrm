import { useCallback, useEffect, useState } from "react";
import type { MeResponse } from "@mycrm/shared";
import { createApiClient, type ApiClient, type InvitationsApi } from "./api";
import { SignInPage } from "./SignInPage";
import { WorkspaceHeader } from "./WorkspaceHeader";

export type RootProps = { api?: ApiClient; invitations?: InvitationsApi; navigate?: (path: string) => void };

type ShellState = { kind: "loading" } | { kind: "error" } | { kind: "ready"; me: MeResponse };

const defaultApi = createApiClient();
const defaultNavigate = (path: string) => window.location.assign(path);

function Shell({ api, navigate }: { api: ApiClient; navigate: (path: string) => void }) {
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
      <section className="page">
        <h1>Welcome to {state.me.workspace.name}</h1>
      </section>
    </div>
  );
}

export function Root({ api = defaultApi, navigate = defaultNavigate }: RootProps) {
  const [location] = useState(() => ({
    path: window.location.pathname,
    error: new URLSearchParams(window.location.search).get("error"),
  }));
  if (location.path === "/sign-in") return <SignInPage error={location.error} />;
  if (location.path === "/") return <Shell api={api} navigate={navigate} />;
  return (
    <section className="page">
      <h1>Page not found</h1>
      <a className="button" href="/">
        Go home
      </a>
    </section>
  );
}
