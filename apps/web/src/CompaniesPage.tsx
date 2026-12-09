import { useEffect, useState, type FormEvent } from "react";
import type { CompanyView, WorkspaceRole } from "@mycrm/shared";
import type { CompanyInput, EvidenceApi, FactsApi, RecordsApi } from "./api";
import { CustomFieldsPanel } from "./CustomFieldsPanel";
import type { CustomisationApi } from "./customisationApi";
import { FactsPanel } from "./FactsPanel";
import { SourcePopover } from "./SourcePopover";
import { HistoryButton, ValueHistoryPanel } from "./ValueHistoryPanel";
import { UUID } from "./ContactsPage";

const BackLink = () => <a href="/companies">Back to companies</a>;

function CompanyList({ records, canWrite }: { records: RecordsApi; canWrite: boolean }) {
  const [rows, setRows] = useState<CompanyView[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [moreError, setMoreError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void records.listCompanies().then((r) => {
      if (!live) return;
      if (r.kind === "ok") {
        setRows(r.value.items);
        setNext(r.value.next);
        setState("ready");
      } else setState("failed");
    });
    return () => {
      live = false;
    };
  }, [records, attempt]);

  const loadMore = async () => {
    setMoreError(null);
    const r = await records.listCompanies(next);
    if (r.kind === "ok") {
      setRows((prev) => [...prev, ...r.value.items]);
      setNext(r.value.next);
    } else setMoreError(r.kind === "error" ? r.message : "Could not load more companies.");
  };

  return (
    <section className="page">
      <h1>Companies</h1>
      {canWrite && (
        <a className="button" href="/companies/new">
          New company
        </a>
      )}
      {state === "loading" && (
        <p className="muted" role="status">
          Loading…
        </p>
      )}
      {state === "failed" && (
        <>
          <p className="alert" role="alert">
            We couldn't load companies.
          </p>
          <button
            type="button"
            className="button"
            onClick={() => {
              setState("loading");
              setAttempt((n) => n + 1);
            }}
          >
            Retry
          </button>
        </>
      )}
      {state === "ready" && rows.length === 0 && <p className="muted">No companies yet.</p>}
      {state === "ready" && rows.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Domain</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td>
                  <a href={`/companies/${c.id}`}>{c.name}</a>
                </td>
                <td>{c.domain ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {moreError !== null && (
        <p className="alert" role="alert">
          {moreError}
        </p>
      )}
      {state === "ready" && next !== null && (
        <button type="button" className="button secondary" onClick={() => void loadMore()}>
          Load more
        </button>
      )}
    </section>
  );
}

function CompanyDetail({
  id,
  records,
  evidence,
  facts,
  canWrite,
  canAdmin,
  customisation,
}: {
  id: string;
  records: RecordsApi;
  evidence: EvidenceApi;
  facts: FactsApi;
  canWrite: boolean;
  canAdmin: boolean;
  customisation?: CustomisationApi | undefined;
}) {
  const [state, setState] = useState<
    { kind: "loading" } | { kind: "ok"; company: CompanyView } | { kind: "not_found" } | { kind: "error" }
  >({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [historyField, setHistoryField] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void records.getCompany(id).then((r) => {
      if (!live) return;
      if (r.kind === "ok") setState({ kind: "ok", company: r.value });
      else setState({ kind: r.kind });
    });
    return () => {
      live = false;
    };
  }, [records, id, attempt]);

  if (state.kind === "loading") {
    return (
      <p className="page muted" role="status">
        Loading…
      </p>
    );
  }
  if (state.kind === "not_found") {
    return (
      <section className="page">
        <p>Company not found.</p>
        <BackLink />
      </section>
    );
  }
  if (state.kind === "error") {
    return (
      <section className="page">
        <p className="alert" role="alert">
          We couldn't load this company.
        </p>
        <button
          type="button"
          className="button"
          onClick={() => {
            setState({ kind: "loading" });
            setAttempt((n) => n + 1);
          }}
        >
          Retry
        </button>
      </section>
    );
  }
  const c = state.company;
  return (
    <section className="page">
      <h1>{c.name}</h1>
      <dl>
        <dt>Name</dt>
        <dd>
          {c.name}
          <SourcePopover api={evidence} recordTable="companies" recordId={c.id} field="name" displayed={c.name} />
          <HistoryButton open={historyField === "name"} onToggle={() => setHistoryField((f) => (f === "name" ? null : "name"))} />
          {historyField === "name" && <ValueHistoryPanel api={evidence} table="companies" id={c.id} field="name" label="Name" />}
        </dd>
        <dt>Domain</dt>
        <dd>
          {c.domain ?? "—"}
          <SourcePopover api={evidence} recordTable="companies" recordId={c.id} field="domain" displayed={c.domain} />
          <HistoryButton
            open={historyField === "domain"}
            onToggle={() => setHistoryField((f) => (f === "domain" ? null : "domain"))}
          />
          {historyField === "domain" && (
            <ValueHistoryPanel api={evidence} table="companies" id={c.id} field="domain" label="Domain" />
          )}
        </dd>
      </dl>
      <FactsPanel api={facts} table="companies" id={c.id} />
      {customisation && <CustomFieldsPanel object="companies" recordId={c.id} canWrite={canWrite} canAdmin={canAdmin} api={customisation} />}
      {canWrite && (
        <a className="button" href={`/companies/${c.id}/edit`}>
          Edit
        </a>
      )}{" "}
      <BackLink />
    </section>
  );
}

function CompanyForm({
  id,
  records,
  navigate,
}: {
  id: string | null;
  records: RecordsApi;
  navigate: (path: string) => void;
}) {
  const [loaded, setLoaded] = useState<"loading" | "ready" | "not_found" | "error">(id === null ? "ready" : "loading");
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (id === null) return;
    let live = true;
    void records.getCompany(id).then((r) => {
      if (!live) return;
      if (r.kind === "ok") {
        setName(r.value.name);
        setDomain(r.value.domain ?? "");
        setLoaded("ready");
      } else setLoaded(r.kind);
    });
    return () => {
      live = false;
    };
  }, [records, id]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    const d = domain.trim();
    const input: CompanyInput = { name: name.trim() };
    if (d !== "") input.domain = d;
    else if (id !== null) input.domain = null;
    const r = id === null ? await records.createCompany(input) : await records.updateCompany(id, input);
    setSaving(false);
    if (r.kind === "ok") navigate(`/companies/${r.value.id}`);
    else setError(r.kind === "error" ? r.message : "Company not found.");
  };

  if (loaded === "loading") {
    return (
      <p className="page muted" role="status">
        Loading…
      </p>
    );
  }
  if (loaded !== "ready") {
    return (
      <section className="page">
        <p>{loaded === "not_found" ? "Company not found." : "We couldn't load this company."}</p>
        <BackLink />
      </section>
    );
  }
  return (
    <section className="page">
      <h1>{id === null ? "New company" : "Edit company"}</h1>
      <form onSubmit={(e) => void submit(e)}>
        <label>
          Name
          <input type="text" required value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Domain
          <input type="text" value={domain} onChange={(e) => setDomain(e.target.value)} />
        </label>
        <button type="submit" className="button" disabled={saving}>
          Save
        </button>
      </form>
      {error !== null && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export function CompaniesPage({
  path,
  role,
  records,
  evidence,
  facts,
  customisation,
  navigate,
}: {
  path: string;
  role: WorkspaceRole;
  records: RecordsApi;
  evidence: EvidenceApi;
  facts: FactsApi;
  customisation?: CustomisationApi;
  navigate: (path: string) => void;
}) {
  const canWrite = role !== "viewer";
  const parts = path.replace(/^\/companies\/?/, "").split("/");
  const [first, second] = parts;
  const notFound = (
    <section className="page">
      <p>Company not found.</p>
      <BackLink />
    </section>
  );
  const denied = (
    <section className="page">
      <p className="muted">Only members can create or edit companies.</p>
      <BackLink />
    </section>
  );
  if (first === "") return <CompanyList records={records} canWrite={canWrite} />;
  if (parts.length === 1 && first === "new") {
    return canWrite ? <CompanyForm id={null} records={records} navigate={navigate} /> : denied;
  }
  if (parts.length > 2 || first === undefined || !UUID.test(first)) return notFound;
  if (parts.length === 1) {
    return (
      <CompanyDetail
        id={first}
        records={records}
        evidence={evidence}
        facts={facts}
        canWrite={canWrite}
        canAdmin={role === "admin"}
        customisation={customisation}
      />
    );
  }
  if (second !== "edit") return notFound;
  return canWrite ? <CompanyForm id={first} records={records} navigate={navigate} /> : denied;
}
