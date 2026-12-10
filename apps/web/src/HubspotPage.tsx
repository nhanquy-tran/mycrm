import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { WorkspaceRole } from "@mycrm/shared";
import type { HubspotApi, HubspotConnected, HubspotObject, HubspotSyncEntry } from "./hubspotApi";

const LABELS: Record<HubspotObject, string> = { contacts: "Contacts", companies: "Companies", deals: "Deals" };

const ERROR_TEXT: Record<string, string> = {
  hubspot_unavailable: "last attempt failed, will retry",
  db_failed: "last attempt failed, will retry",
  not_admitted: "last attempt failed, will retry",
};
const GENERIC_ERROR_TEXT = "last attempt failed, will retry";

type Load =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "not_connected" }
  | { kind: "connected"; connection: HubspotConnected; sync: HubspotSyncEntry[] | null };

const when = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "unknown time" : d.toLocaleString();
};

function pauseReason(connection: HubspotConnected, sync: HubspotSyncEntry[] | null): string | null {
  if (connection.status === "error") return "error: the token was rejected or can no longer be read. An admin must reconnect HubSpot with a new token.";
  const connectedAt = new Date(connection.connectedAt).getTime();
  const missing = (sync ?? []).some(
    (e) => e.lastError === "owner_missing" && e.updatedAt !== null && new Date(e.updatedAt).getTime() >= connectedAt,
  );
  return missing ? "owner_missing: the owner of the connection is no longer in the workspace. An admin must reconnect HubSpot." : null;
}

function TokenForm({ label, busy, onSubmit }: { label: string; busy: boolean; onSubmit: (token: string) => void }) {
  const [token, setToken] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = token.trim();
    setToken("");
    if (trimmed) onSubmit(trimmed);
  };
  return (
    <form onSubmit={submit}>
      <label>
        HubSpot token
        <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
      </label>{" "}
      <button type="submit" className="button" disabled={busy}>
        {label}
      </button>
    </form>
  );
}

function AdminPage({ hubspotApi }: { hubspotApi: HubspotApi }) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const disconnecting = useRef(false);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const readSync = useCallback(
    async (connection: HubspotConnected) => {
      const s = await hubspotApi.syncStatus();
      if (live.current) setLoad({ kind: "connected", connection, sync: s.kind === "ok" ? s.value : null });
    },
    [hubspotApi],
  );

  const reload = useCallback(async () => {
    const c = await hubspotApi.status();
    if (!live.current) return;
    if (c.kind === "error") setLoad({ kind: "error", message: c.message });
    else if (!c.value.connected) setLoad({ kind: "not_connected" });
    else await readSync(c.value);
  }, [hubspotApi, readSync]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const connect = async (token: string, paused: boolean) => {
    setBusy(true);
    setMessage(null);
    setNotice(null);
    try {
      const r = await hubspotApi.connect(token);
      if (!live.current) return;
      if (r.kind === "error") setMessage(r.message);
      else if (paused) await reload();
      else await readSync(r.value);
    } finally {
      if (live.current) setBusy(false);
    }
  };

  const disconnect = async () => {
    if (disconnecting.current) return;
    disconnecting.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const r = await hubspotApi.disconnect();
      if (!live.current) return;
      setConfirming(false);
      if (r.kind === "error") setMessage(r.message);
      else {
        setLoad({ kind: "not_connected" });
        setNotice("HubSpot is disconnected. The token is still active in HubSpot: deactivate it there too.");
      }
    } finally {
      disconnecting.current = false;
      if (live.current) setBusy(false);
    }
  };

  if (load.kind === "loading") {
    return (
      <p className="page muted" role="status">
        Loading…
      </p>
    );
  }

  const alert = message && (
    <p className="alert" role="alert">
      {message}
    </p>
  );

  if (load.kind === "error") {
    return (
      <div className="page">
        <h1>HubSpot</h1>
        <p className="alert" role="alert">
          {load.message}
        </p>
      </div>
    );
  }

  if (load.kind === "not_connected") {
    return (
      <div className="page">
        <h1>HubSpot</h1>
        {notice && <p className="banner">{notice}</p>}
        <p className="muted">Paste a read-only HubSpot private app token. mycrm only reads from HubSpot.</p>
        {alert}
        <TokenForm label="Connect HubSpot" busy={busy} onSubmit={(t) => void connect(t, false)} />
      </div>
    );
  }

  const { connection, sync } = load;
  const reason = pauseReason(connection, sync);
  return (
    <div className="page">
      <h1>HubSpot</h1>
      <p>Hub ID: {connection.hubId}</p>
      <p>Scopes: {connection.scopes.join(", ")}</p>
      <p>Connected: {when(connection.connectedAt)}</p>
      {reason && (
        <div className="banner">
          <p className="alert">Paused: {reason}</p>
          <TokenForm label="Reconnect HubSpot" busy={busy} onSubmit={(t) => void connect(t, true)} />
        </div>
      )}
      {sync === null ? (
        <p className="muted">Sync status is unavailable</p>
      ) : (
        <ul>
          {sync.map((e) => (
            <li key={e.objectType}>
              {`${LABELS[e.objectType]}: ${e.linked} pulled${e.skipped > 0 ? `, ${e.skipped} skipped` : ""}${
                e.lastSyncedAt ? `, last synced ${when(e.lastSyncedAt)}` : ", never synced"
              }`}
              {e.lastError && e.lastError !== "owner_missing" && <span className="muted"> ({ERROR_TEXT[e.lastError] ?? GENERIC_ERROR_TEXT})</span>}
            </li>
          ))}
        </ul>
      )}
      {alert}
      <button type="button" className="button secondary" onClick={() => setConfirming(true)}>
        Disconnect
      </button>
      {confirming && (
        <div className="dialog" role="dialog" aria-modal="true" aria-label="Disconnect HubSpot">
          <p>Syncing from HubSpot stops. The token is deleted from mycrm. Records already imported stay in mycrm.</p>
          <p>The token stays active in HubSpot until you deactivate it there.</p>
          <button type="button" className="button secondary" onClick={() => setConfirming(false)}>
            Cancel
          </button>{" "}
          <button type="button" className="button" disabled={busy} onClick={() => void disconnect()}>
            Disconnect HubSpot
          </button>
        </div>
      )}
    </div>
  );
}

export function HubspotPage({ role, hubspotApi }: { role: WorkspaceRole; hubspotApi: HubspotApi }): ReactNode {
  if (role !== "admin") {
    return (
      <div className="page">
        <h1>HubSpot</h1>
        <p className="muted">HubSpot settings are for admins</p>
      </div>
    );
  }
  return <AdminPage hubspotApi={hubspotApi} />;
}
