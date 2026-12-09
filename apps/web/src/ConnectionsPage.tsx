import { useCallback, useEffect, useRef, useState } from "react";
import type { MailboxConnectionView } from "@mycrm/shared";
import type { BackfillApi, FirstValueApi, ConnectionImpact, ConnectionsApi, ConnectionsResult, DisconnectResult } from "./api";

import { BackfillPanel } from "./BackfillPanel";
import { FirstValuePanel } from "./FirstValuePanel";

const ERROR_TEXTS: Record<string, string> = {
  cancelled: "The connection was cancelled at Google and nothing was connected.",
  invalid_request: "The connection request was not valid. Please try again.",
  missing_scope: "Both read-only permissions (mail and calendar) are needed to connect your Google account.",
  provider_error: "Google could not complete the connection. Please try again.",
  unavailable: "Connecting is unavailable right now. Please try again shortly.",
};
const GENERIC_ERROR = "Connecting your Google account did not work. Please try again.";

type ListState = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; items: MailboxConnectionView[] };
type DialogState =
  | { kind: "loading" }
  | { kind: "impact-error"; message: string }
  | { kind: "ready"; impact: ConnectionImpact; error: string | null; busy: boolean };

function describe(r: DisconnectResult): string {
  const { calendarEvents, heldMail, syncCursors } = r.purged;
  const base = `Disconnected. Deleted ${calendarEvents} calendar events, ${heldMail} held mail and ${syncCursors} sync cursors.`;
  return r.revoked ? base : `${base} Google access could not be revoked automatically; remove it in your Google account.`;
}

export function ConnectionsPage({
  connections,
  navigate,
  backfill,
  firstValue,
}: {
  connections: ConnectionsApi;
  navigate: (path: string) => void;
  backfill?: BackfillApi;
  firstValue?: FirstValueApi;
}) {
  const [list, setList] = useState<ListState>({ kind: "loading" });
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const sending = useRef(false);
  const [banner] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get("error");
    if (error !== null) return { ok: false, text: Object.hasOwn(ERROR_TEXTS, error) ? (ERROR_TEXTS[error] ?? GENERIC_ERROR) : GENERIC_ERROR };
    if (params.get("connected") === "google") return { ok: true, text: "Google account connected." };
    return null;
  });

  const guard = useCallback(
    <T,>(r: ConnectionsResult<T>): r is Exclude<ConnectionsResult<T>, { kind: "unauthenticated" }> => {
      if (r.kind === "unauthenticated") {
        navigate("/sign-in");
        return false;
      }
      return true;
    },
    [navigate],
  );

  const load = useCallback(async () => {
    setList({ kind: "loading" });
    const r = await connections.list();
    if (!guard(r)) return;
    if (r.kind === "ok") setList({ kind: "ready", items: r.value });
    else if (r.kind === "not_connected") setList({ kind: "ready", items: [] });
    else setList({ kind: "error", message: r.message });
  }, [connections, guard]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDialog = async () => {
    setResult(null);
    setDialog({ kind: "loading" });
    const r = await connections.impact();
    if (!guard(r)) return;
    if (r.kind === "ok") setDialog({ kind: "ready", impact: r.value, error: null, busy: false });
    else if (r.kind === "not_connected") {
      setDialog(null);
      void load();
    } else setDialog({ kind: "impact-error", message: r.message });
  };

  const confirm = async (impact: ConnectionImpact) => {
    if (sending.current) return;
    sending.current = true;
    setDialog({ kind: "ready", impact, error: null, busy: true });
    const r = await connections.disconnect();
    sending.current = false;
    if (!guard(r)) return;
    if (r.kind === "ok") {
      setDialog(null);
      setResult(describe(r.value));
      void load();
    } else if (r.kind === "not_connected") {
      setDialog(null);
      void load();
    } else setDialog({ kind: "ready", impact, error: r.message, busy: false });
  };

  const connect = (
    <button type="button" className="button" onClick={() => navigate("/api/connections/google/start")}>
      Connect Google
    </button>
  );

  return (
    <section className="page">
      <h1>Connections</h1>
      {banner && (
        <p className={banner.ok ? "banner" : "banner alert"} role={banner.ok ? "status" : "alert"}>
          {banner.text}
        </p>
      )}
      {result && (
        <p className="banner" role="status">
          {result}
        </p>
      )}
      {list.kind === "loading" && <p className="muted">Loading…</p>}
      {list.kind === "error" && (
        <div>
          <p className="alert" role="alert">
            {list.message}
          </p>
          <button type="button" className="button" onClick={() => void load()}>
            Retry
          </button>
        </div>
      )}
      {list.kind === "ready" && list.items.length === 0 && (
        <div>
          <p className="muted">No mailboxes connected yet. Connect Google to get started.</p>
          {connect}
        </div>
      )}
      {list.kind === "ready" && list.items.length > 0 && (
        <>
          <table className="table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Status</th>
                <th>Connected</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.items.map((c) => (
                <tr key={c.provider}>
                  <td>{c.accountEmail}</td>
                  <td>{c.status}</td>
                  <td>{new Date(c.connectedAt).toLocaleString()}</td>
                  <td>
                    <button type="button" className="button secondary" onClick={() => void openDialog()}>
                      Disconnect
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {backfill && <BackfillPanel client={backfill} />}
          {firstValue && <FirstValuePanel client={firstValue} />}
        </>
      )}
      {dialog && (
        <div className="dialog" role="dialog" aria-modal="true" aria-label="Disconnect mailbox">
          {dialog.kind === "loading" && <p className="muted">Checking what will be deleted…</p>}
          {dialog.kind === "impact-error" && (
            <p className="alert" role="alert">
              {dialog.message}
            </p>
          )}
          {dialog.kind === "ready" && (
            <>
              <p>Disconnect {dialog.impact.accountEmail}?</p>
              {dialog.impact.shared ? (
                <p>No synced data will be deleted because another member uses this mailbox. Only your connection is removed.</p>
              ) : (
                <p>
                  This deletes {dialog.impact.calendarEvents} calendar events, {dialog.impact.heldMail} held mail and{" "}
                  {dialog.impact.syncCursors} sync cursors.
                </p>
              )}
              {dialog.error && (
                <p className="alert" role="alert">
                  {dialog.error}
                </p>
              )}
            </>
          )}
          <div>
            {dialog.kind === "ready" && (
              <button type="button" className="button" disabled={dialog.busy} onClick={() => void confirm(dialog.impact)}>
                {dialog.error ? "Retry" : "Confirm"}
              </button>
            )}
            <button type="button" className="button secondary" onClick={() => setDialog(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
