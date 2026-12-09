import { Fragment, useEffect, useState, type FormEvent } from "react";
import type { CompanyView, ContactView, WorkspaceRole } from "@mycrm/shared";
import type { ContactInput, EvidenceApi, FactsApi, RecordsApi } from "./api";
import { CustomFieldsPanel } from "./CustomFieldsPanel";
import type { CustomisationApi } from "./customisationApi";
import { FactsPanel } from "./FactsPanel";
import { SourcePopover } from "./SourcePopover";
import { HistoryButton, ValueHistoryPanel } from "./ValueHistoryPanel";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fullName = (c: ContactView) => [c.firstName, c.lastName].filter(Boolean).join(" ");

function useCompanies(records: RecordsApi): CompanyView[] {
  const [companies, setCompanies] = useState<CompanyView[]>([]);
  useEffect(() => {
    let live = true;
    void records.listCompanies().then((r) => {
      if (live && r.kind === "ok") setCompanies(r.value.items);
    });
    return () => {
      live = false;
    };
  }, [records]);
  return companies;
}

const companyName = (companies: CompanyView[], id: string | null) =>
  id === null ? "—" : (companies.find((c) => c.id === id)?.name ?? "—");

function ContactList({ records, canWrite }: { records: RecordsApi; canWrite: boolean }) {
  const companies = useCompanies(records);
  const [rows, setRows] = useState<ContactView[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [moreError, setMoreError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void records.listContacts().then((r) => {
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
    const r = await records.listContacts(next);
    if (r.kind === "ok") {
      setRows((prev) => [...prev, ...r.value.items]);
      setNext(r.value.next);
    } else setMoreError(r.kind === "error" ? r.message : "Could not load more contacts.");
  };

  return (
    <section className="page">
      <h1>Contacts</h1>
      {canWrite && (
        <a className="button" href="/contacts/new">
          New contact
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
            We couldn't load contacts.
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
      {state === "ready" && rows.length === 0 && <p className="muted">No contacts yet.</p>}
      {state === "ready" && rows.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Company</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td>
                  <a href={`/contacts/${c.id}`}>{fullName(c)}</a>
                </td>
                <td>{c.email ?? "—"}</td>
                <td>{companyName(companies, c.companyId)}</td>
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

function ContactDetail({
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
  const companies = useCompanies(records);
  const [state, setState] = useState<
    { kind: "loading" } | { kind: "ok"; contact: ContactView } | { kind: "not_found" } | { kind: "error" }
  >({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [historyField, setHistoryField] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void records.getContact(id).then((r) => {
      if (!live) return;
      if (r.kind === "ok") setState({ kind: "ok", contact: r.value });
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
        <p>Contact not found.</p>
        <a href="/contacts">Back to contacts</a>
      </section>
    );
  }
  if (state.kind === "error") {
    return (
      <section className="page">
        <p className="alert" role="alert">
          We couldn't load this contact.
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
  const c = state.contact;
  return (
    <section className="page">
      <h1>{fullName(c)}</h1>
      <dl>
        {(
          [
            ["First name", "firstName", c.firstName],
            ["Last name", "lastName", c.lastName],
            ["Email", "email", c.email],
            ["Phone", "phone", c.phone],
            ["Title", "title", c.title],
          ] as const
        ).map(([label, field, value]) => (
          <Fragment key={field}>
            <dt>{label}</dt>
            <dd>
              {value ?? "—"}
              <SourcePopover api={evidence} recordTable="contacts" recordId={c.id} field={field} displayed={value} />
              <HistoryButton open={historyField === field} onToggle={() => setHistoryField((f) => (f === field ? null : field))} />
              {historyField === field && (
                <ValueHistoryPanel api={evidence} table="contacts" id={c.id} field={field} label={label} />
              )}
            </dd>
          </Fragment>
        ))}
        <dt>Company</dt>
        <dd>{companyName(companies, c.companyId)}</dd>
      </dl>
      <FactsPanel api={facts} table="contacts" id={c.id} />
      {customisation && <CustomFieldsPanel object="contacts" recordId={c.id} canWrite={canWrite} canAdmin={canAdmin} api={customisation} />}
      {canWrite && (
        <a className="button" href={`/contacts/${c.id}/edit`}>
          Edit
        </a>
      )}{" "}
      <a href="/contacts">Back to contacts</a>
    </section>
  );
}

function ContactForm({
  id,
  records,
  navigate,
}: {
  id: string | null;
  records: RecordsApi;
  navigate: (path: string) => void;
}) {
  const companies = useCompanies(records);
  const [loaded, setLoaded] = useState<"loading" | "ready" | "not_found" | "error">(id === null ? "ready" : "loading");
  const [values, setValues] = useState({ firstName: "", lastName: "", email: "", phone: "", title: "", companyId: "" });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (id === null) return;
    let live = true;
    void records.getContact(id).then((r) => {
      if (!live) return;
      if (r.kind === "ok") {
        const c = r.value;
        setValues({
          firstName: c.firstName,
          lastName: c.lastName ?? "",
          email: c.email ?? "",
          phone: c.phone ?? "",
          title: c.title ?? "",
          companyId: c.companyId ?? "",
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
    const input: ContactInput = { firstName: values.firstName.trim() };
    const optional = ["lastName", "email", "phone", "title", "companyId"] as const;
    for (const key of optional) {
      const v = values[key].trim();
      if (v !== "") input[key] = v;
      else if (id !== null) input[key] = null;
    }
    const r = id === null ? await records.createContact(input) : await records.updateContact(id, input);
    setSaving(false);
    if (r.kind === "ok") navigate(`/contacts/${r.value.id}`);
    else setError(r.kind === "error" ? r.message : "Contact not found.");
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
        <p>{loaded === "not_found" ? "Contact not found." : "We couldn't load this contact."}</p>
        <a href="/contacts">Back to contacts</a>
      </section>
    );
  }
  return (
    <section className="page">
      <h1>{id === null ? "New contact" : "Edit contact"}</h1>
      <form onSubmit={(e) => void submit(e)}>
        <label>
          First name
          <input type="text" required value={values.firstName} onChange={(e) => set("firstName")(e.target.value)} />
        </label>
        <label>
          Last name
          <input type="text" value={values.lastName} onChange={(e) => set("lastName")(e.target.value)} />
        </label>
        <label>
          Email
          <input type="text" value={values.email} onChange={(e) => set("email")(e.target.value)} />
        </label>
        <label>
          Phone
          <input type="text" value={values.phone} onChange={(e) => set("phone")(e.target.value)} />
        </label>
        <label>
          Title
          <input type="text" value={values.title} onChange={(e) => set("title")(e.target.value)} />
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

export function ContactsPage({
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
  const rest = path.replace(/^\/contacts\/?/, "");
  {
    if (rest === "") return <ContactList records={records} canWrite={canWrite} />;
    const parts = rest.split("/");
    const [first, second] = parts;
    const notFound = (
      <section className="page">
        <p>Contact not found.</p>
        <a href="/contacts">Back to contacts</a>
      </section>
    );
    const denied = (
      <section className="page">
        <p className="muted">Only members can create or edit contacts.</p>
        <a href="/contacts">Back to contacts</a>
      </section>
    );
    if (parts.length === 1 && first === "new") return canWrite ? <ContactForm id={null} records={records} navigate={navigate} /> : denied;
    if (parts.length > 2 || first === undefined || !UUID.test(first)) return notFound;
    if (parts.length === 1) {
      return (
        <ContactDetail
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
    return canWrite ? <ContactForm id={first} records={records} navigate={navigate} /> : denied;
  }
}
