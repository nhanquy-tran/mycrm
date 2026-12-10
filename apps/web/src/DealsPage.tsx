import { useEffect, useState, type FormEvent } from "react";
import type { CompanyView, ContactView, DealView, PipelineStageView, WorkspaceRole } from "@mycrm/shared";
import type { RecordsApi, RecordsResult, RecordsPage } from "./api";
import { UUID } from "./ContactsPage";
import { CustomFieldsPanel } from "./CustomFieldsPanel";
import type { CustomisationApi } from "./customisationApi";

function useFirstPage<T>(load: () => Promise<RecordsResult<RecordsPage<T>>>, deps: unknown[]): T[] {
  const [items, setItems] = useState<T[]>([]);
  useEffect(() => {
    let live = true;
    void load().then((r) => {
      if (live && r.kind === "ok") setItems(r.value.items);
    });
    return () => {
      live = false;
    };
  }, deps);
  return items;
}

const contactName = (c: ContactView) => [c.firstName, c.lastName].filter(Boolean).join(" ");

function useLookups(records: RecordsApi) {
  const stages = useFirstPage<PipelineStageView>(() => records.listPipelineStages(), [records]);
  const companies = useFirstPage<CompanyView>(() => records.listCompanies(), [records]);
  const contacts = useFirstPage<ContactView>(() => records.listContacts(), [records]);
  return { stages, companies, contacts };
}

const stageName = (stages: PipelineStageView[], id: string | null) =>
  id === null ? "No stage" : (stages.find((s) => s.id === id)?.name ?? "No stage");

function DealList({ records, canWrite }: { records: RecordsApi; canWrite: boolean }) {
  const { stages, companies } = useLookups(records);
  const [rows, setRows] = useState<DealView[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [moreError, setMoreError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void records.listDeals().then((r) => {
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
    const r = await records.listDeals(next);
    if (r.kind === "ok") {
      setRows((prev) => [...prev, ...r.value.items]);
      setNext(r.value.next);
    } else setMoreError(r.kind === "error" ? r.message : "Could not load more deals.");
  };

  return (
    <section className="page">
      <h1>Deals</h1>
      {canWrite && (
        <a className="button" href="/deals/new">
          New deal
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
            We couldn't load deals.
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
      {state === "ready" && rows.length === 0 && <p className="muted">No deals yet.</p>}
      {state === "ready" && rows.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Stage</th>
              <th>Amount</th>
              <th>Company</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.id}>
                <td>
                  <a href={`/deals/${d.id}`}>{d.name}</a>
                </td>
                <td>{stageName(stages, d.stageId)}</td>
                <td>{d.amount ?? ""}</td>
                <td>{companies.find((c) => c.id === d.companyId)?.name ?? ""}</td>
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

function DealDetail({
  id,
  records,
  canWrite,
  canAdmin,
  customisation,
}: {
  id: string;
  records: RecordsApi;
  canWrite: boolean;
  canAdmin: boolean;
  customisation?: CustomisationApi | undefined;
}) {
  const { stages, companies, contacts } = useLookups(records);
  const [state, setState] = useState<
    { kind: "loading" } | { kind: "ok"; deal: DealView } | { kind: "not_found" } | { kind: "error" }
  >({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void records.getDeal(id).then((r) => {
      if (!live) return;
      if (r.kind === "ok") setState({ kind: "ok", deal: r.value });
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
        <p>Deal not found.</p>
        <a href="/deals">Back to deals</a>
      </section>
    );
  }
  if (state.kind === "error") {
    return (
      <section className="page">
        <p className="alert" role="alert">
          We couldn't load this deal.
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
  const d = state.deal;
  const contact = contacts.find((c) => c.id === d.contactId);
  return (
    <section className="page">
      <h1>{d.name}</h1>
      <dl>
        <dt>Stage</dt>
        <dd>{stageName(stages, d.stageId)}</dd>
        <dt>Amount</dt>
        <dd>{d.amount ?? ""}</dd>
        <dt>Company</dt>
        <dd>{companies.find((c) => c.id === d.companyId)?.name ?? ""}</dd>
        <dt>Contact</dt>
        <dd>{contact ? contactName(contact) : ""}</dd>
      </dl>
      {customisation && <CustomFieldsPanel object="deals" recordId={d.id} canWrite={canWrite} canAdmin={canAdmin} api={customisation} />}
      {canWrite && (
        <a className="button" href={`/deals/${d.id}/edit`}>
          Edit
        </a>
      )}{" "}
      <a href={`/meetings?dealId=${d.id}`}>Meetings</a>{" "}
      <a href="/deals">Back to deals</a>
    </section>
  );
}

function DealForm({
  id,
  records,
  navigate,
}: {
  id: string | null;
  records: RecordsApi;
  navigate: (path: string) => void;
}) {
  const { stages, companies, contacts } = useLookups(records);
  const [loaded, setLoaded] = useState<"loading" | "ready" | "not_found" | "error">(id === null ? "ready" : "loading");
  const [values, setValues] = useState({ name: "", amount: "", stageId: "", companyId: "", contactId: "" });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (id === null) return;
    let live = true;
    void records.getDeal(id).then((r) => {
      if (!live) return;
      if (r.kind === "ok") {
        const d = r.value;
        setValues({
          name: d.name,
          amount: d.amount ?? "",
          stageId: d.stageId ?? "",
          companyId: d.companyId ?? "",
          contactId: d.contactId ?? "",
        });
        setLoaded("ready");
      } else setLoaded(r.kind);
    });
    return () => {
      live = false;
    };
  }, [records, id]);

  const set = (key: keyof typeof values) => (value: string) => setValues((v) => ({ ...v, [key]: value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    const orNull = (v: string) => (v.trim() === "" ? null : v.trim());
    const input = {
      name: values.name.trim(),
      amount: orNull(values.amount),
      stageId: orNull(values.stageId),
      companyId: orNull(values.companyId),
      contactId: orNull(values.contactId),
    };
    const r = id === null ? await records.createDeal(input) : await records.updateDeal(id, input);
    setSaving(false);
    if (r.kind === "ok") navigate(`/deals/${r.value.id}`);
    else setError(r.kind === "error" ? r.message : "Deal not found.");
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
        <p>{loaded === "not_found" ? "Deal not found." : "We couldn't load this deal."}</p>
        <a href="/deals">Back to deals</a>
      </section>
    );
  }
  return (
    <section className="page">
      <h1>{id === null ? "New deal" : "Edit deal"}</h1>
      <form onSubmit={(e) => void submit(e)}>
        <label>
          Name
          <input type="text" required value={values.name} onChange={(e) => set("name")(e.target.value)} />
        </label>
        <label>
          Amount
          <input type="text" value={values.amount} onChange={(e) => set("amount")(e.target.value)} />
        </label>
        <label>
          Stage
          <select value={values.stageId} onChange={(e) => set("stageId")(e.target.value)}>
            <option value="">No stage</option>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Company
          <select value={values.companyId} onChange={(e) => set("companyId")(e.target.value)}>
            <option value="">No company</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Contact
          <select value={values.contactId} onChange={(e) => set("contactId")(e.target.value)}>
            <option value="">No contact</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {contactName(c)}
              </option>
            ))}
          </select>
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

export function DealsPage({
  path,
  role,
  records,
  customisation,
  navigate,
}: {
  path: string;
  role: WorkspaceRole;
  records: RecordsApi;
  customisation?: CustomisationApi;
  navigate: (path: string) => void;
}) {
  const canWrite = role !== "viewer";
  const rest = path.replace(/^\/deals\/?/, "");
  if (rest === "") return <DealList records={records} canWrite={canWrite} />;
  const parts = rest.split("/");
  const [first, second] = parts;
  const notFound = (
    <section className="page">
      <p>Deal not found.</p>
      <a href="/deals">Back to deals</a>
    </section>
  );
  const denied = (
    <section className="page">
      <p className="muted">Only members can create or edit deals.</p>
      <a href="/deals">Back to deals</a>
    </section>
  );
  if (parts.length === 1 && first === "new") {
    return canWrite ? <DealForm id={null} records={records} navigate={navigate} /> : denied;
  }
  if (parts.length > 2 || first === undefined || !UUID.test(first)) return notFound;
  if (parts.length === 1) {
    return <DealDetail id={first} records={records} canWrite={canWrite} canAdmin={role === "admin"} customisation={customisation} />;
  }
  if (second !== "edit") return notFound;
  return canWrite ? <DealForm id={first} records={records} navigate={navigate} /> : denied;
}
