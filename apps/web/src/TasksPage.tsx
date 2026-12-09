import { useEffect, useState, type FormEvent } from "react";
import type { CompanyView, ContactView, DealView, TaskView, WorkspaceRole } from "@mycrm/shared";
import type { RecordsApi, RecordsPage, RecordsResult, TaskInput } from "./api";
import { UUID } from "./ContactsPage";

type Kind = "deal" | "contact" | "company";
const KIND_LABELS: Record<Kind, string> = { deal: "Deal", contact: "Contact", company: "Company" };
const LINK_KEYS = { deal: "dealId", contact: "contactId", company: "companyId" } as const;

const linkOf = (t: TaskView): { kind: Kind; target: string } => {
  if (t.contactId !== null) return { kind: "contact", target: t.contactId };
  if (t.companyId !== null) return { kind: "company", target: t.companyId };
  return { kind: "deal", target: t.dealId ?? "" };
};
const hasLink = (t: TaskView) => t.dealId !== null || t.contactId !== null || t.companyId !== null;

const contactName = (c: ContactView) => [c.firstName, c.lastName].filter(Boolean).join(" ");

const formatDue = (iso: string | null) => {
  if (iso === null) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString();
};

const toLocalInput = (iso: string | null) => {
  if (iso === null) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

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

function TaskList({ records, canWrite }: { records: RecordsApi; canWrite: boolean }) {
  const [rows, setRows] = useState<TaskView[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [moreError, setMoreError] = useState<string | null>(null);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let live = true;
    void records.listTasks().then((r) => {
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
    const r = await records.listTasks(next);
    if (r.kind === "ok") {
      setRows((prev) => [...prev, ...r.value.items]);
      setNext(r.value.next);
    } else setMoreError(r.kind === "error" ? r.message : "Could not load more tasks.");
  };

  const toggle = async (t: TaskView) => {
    if (pending.has(t.id)) return;
    setToggleError(null);
    setPending((prev) => new Set(prev).add(t.id));
    const r = await records.updateTask(t.id, { completedAt: t.completedAt === null ? new Date().toISOString() : null });
    setPending((prev) => {
      const nextSet = new Set(prev);
      nextSet.delete(t.id);
      return nextSet;
    });
    if (r.kind === "ok") setRows((prev) => prev.map((row) => (row.id === t.id ? r.value : row)));
    else setToggleError(r.kind === "error" ? r.message : "Task not found.");
  };

  return (
    <section className="page">
      <h1>Tasks</h1>
      {canWrite && (
        <a className="button" href="/tasks/new">
          New task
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
            We couldn't load tasks.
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
      {state === "ready" && rows.length === 0 && <p className="muted">No tasks yet.</p>}
      {state === "ready" && rows.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Done</th>
              <th>Title</th>
              <th>Due</th>
              <th>Linked to</th>
              {canWrite && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id}>
                <td>
                  {canWrite ? (
                    <input
                      type="checkbox"
                      aria-label="Done"
                      checked={t.completedAt !== null}
                      disabled={pending.has(t.id)}
                      onChange={() => void toggle(t)}
                    />
                  ) : (
                    t.completedAt !== null && "Done"
                  )}
                </td>
                <td>{t.title}</td>
                <td>{formatDue(t.dueAt)}</td>
                <td>{hasLink(t) ? KIND_LABELS[linkOf(t).kind] : ""}</td>
                {canWrite && (
                  <td>
                    <a href={`/tasks/${t.id}/edit`}>Edit</a>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {toggleError !== null && (
        <p className="alert" role="alert">
          {toggleError}
        </p>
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

function TaskForm({
  id,
  records,
  navigate,
}: {
  id: string | null;
  records: RecordsApi;
  navigate: (path: string) => void;
}) {
  const deals = useFirstPage<DealView>(() => records.listDeals(), [records]);
  const contacts = useFirstPage<ContactView>(() => records.listContacts(), [records]);
  const companies = useFirstPage<CompanyView>(() => records.listCompanies(), [records]);
  const [loaded, setLoaded] = useState<"loading" | "ready" | "not_found" | "error">(id === null ? "ready" : "loading");
  const [values, setValues] = useState({ title: "", dueAt: "", kind: "deal" as Kind, target: "" });
  const [original, setOriginal] = useState<{ dueAt: string; kind: Kind; target: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (id === null) return;
    let live = true;
    void records.getTask(id).then((r) => {
      if (!live) return;
      if (r.kind === "ok") {
        const t = r.value;
        const link = linkOf(t);
        const dueAt = toLocalInput(t.dueAt);
        setValues({ title: t.title, dueAt, kind: link.kind, target: link.target });
        setOriginal({ dueAt, ...link });
        setLoaded("ready");
      } else setLoaded(r.kind);
    });
    return () => {
      live = false;
    };
  }, [records, id]);

  const groups: { kind: Kind; options: { id: string; label: string }[] }[] = [
    { kind: "deal", options: deals.map((d) => ({ id: d.id, label: d.name })) },
    { kind: "contact", options: contacts.map((c) => ({ id: c.id, label: contactName(c) })) },
    { kind: "company", options: companies.map((c) => ({ id: c.id, label: c.name })) },
  ];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    const input: TaskInput = { title: values.title.trim() };
    if (original === null || values.dueAt !== original.dueAt) {
      const due = values.dueAt === "" ? null : new Date(values.dueAt);
      input.dueAt = due === null || Number.isNaN(due.getTime()) ? null : due.toISOString();
    }
    const linkChanged = original === null || values.kind !== original.kind || values.target !== original.target;
    if (linkChanged && values.target !== "") input[LINK_KEYS[values.kind]] = values.target;
    const r = id === null ? await records.createTask(input) : await records.updateTask(id, input);
    setSaving(false);
    if (r.kind === "ok") navigate("/tasks");
    else setError(r.kind === "error" ? r.message : "Task not found.");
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
        <p>{loaded === "not_found" ? "Task not found." : "We couldn't load this task."}</p>
        <a href="/tasks">Back to tasks</a>
      </section>
    );
  }
  return (
    <section className="page">
      <h1>{id === null ? "New task" : "Edit task"}</h1>
      <form onSubmit={(e) => void submit(e)}>
        <label>
          Title
          <input
            type="text"
            required
            value={values.title}
            onChange={(e) => setValues((v) => ({ ...v, title: e.target.value }))}
          />
        </label>
        <label>
          Due
          <input
            type="datetime-local"
            value={values.dueAt}
            onChange={(e) => setValues((v) => ({ ...v, dueAt: e.target.value }))}
          />
        </label>
        <label>
          Link kind
          <select
            value={values.kind}
            onChange={(e) => setValues((v) => ({ ...v, kind: e.target.value as Kind, target: "" }))}
          >
            {(Object.keys(KIND_LABELS) as Kind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Link target
          <select value={values.target} onChange={(e) => setValues((v) => ({ ...v, target: e.target.value }))}>
            <option value="" disabled={original !== null && original.target !== ""}>
              No link
            </option>
            {groups.map((g) => (
              <optgroup key={g.kind} label={KIND_LABELS[g.kind]}>
                {g.options.map((o) => (
                  <option key={o.id} value={o.id} disabled={g.kind !== values.kind}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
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

export function TasksPage({
  path,
  role,
  records,
  navigate,
}: {
  path: string;
  role: WorkspaceRole;
  records: RecordsApi;
  navigate: (path: string) => void;
}) {
  const canWrite = role !== "viewer";
  const rest = path.replace(/^\/tasks\/?/, "");
  if (rest === "") return <TaskList records={records} canWrite={canWrite} />;
  const parts = rest.split("/");
  const [first, second] = parts;
  const notFound = (
    <section className="page">
      <p>Task not found.</p>
      <a href="/tasks">Back to tasks</a>
    </section>
  );
  const denied = (
    <section className="page">
      <p className="muted">Only members can create or edit tasks.</p>
      <a href="/tasks">Back to tasks</a>
    </section>
  );
  if (parts.length === 1 && first === "new") {
    return canWrite ? <TaskForm id={null} records={records} navigate={navigate} /> : denied;
  }
  if (parts.length !== 2 || first === undefined || !UUID.test(first) || second !== "edit") return notFound;
  return canWrite ? <TaskForm id={first} records={records} navigate={navigate} /> : denied;
}
