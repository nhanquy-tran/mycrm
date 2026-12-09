import { useEffect, useRef, useState, type FormEvent } from "react";
import type { CompanyView, ContactView, DealView, PipelineStageView, SavedViewView, WorkspaceRole } from "@mycrm/shared";
import type { TableEntity, TableFilters, TableRow, ViewsApi } from "./api";

type Draft = { q: string; companyId: string; stageId: string };
const EMPTY: Draft = { q: "", companyId: "", stageId: "" };

const toFilters = (d: Draft): TableFilters => {
  const out: TableFilters = {};
  if (d.q.trim() !== "") out.q = d.q.trim();
  if (d.companyId.trim() !== "") out.companyId = d.companyId.trim();
  if (d.stageId !== "") out.stageId = d.stageId;
  return out;
};
const toDraft = (f: TableFilters): Draft => ({ q: f.q ?? "", companyId: f.companyId ?? "", stageId: f.stageId ?? "" });

export function ViewsPage({ role, views }: { role: WorkspaceRole; views: ViewsApi }) {
  const canSave = role !== "viewer";
  const [entity, setEntity] = useState<TableEntity>("contacts");
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [applied, setApplied] = useState<TableFilters>({});
  const [rows, setRows] = useState<TableRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState<SavedViewView[]>([]);
  const [stages, setStages] = useState<PipelineStageView[]>([]);
  const [name, setName] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const latest = useRef(0);

  const query = async (target: TableEntity, filters: TableFilters, cursor?: string) => {
    const ticket = ++latest.current;
    setNotice(null);
    setLoading(true);
    const r = await views.queryTable(target, filters, cursor);
    if (ticket !== latest.current) return;
    setLoading(false);
    if (r.kind !== "ok") {
      setNotice(r.kind === "error" ? r.message : "That list was not found.");
      return;
    }
    setEntity(target);
    setApplied(filters);
    setRows(cursor === undefined ? r.value.items : (prev) => [...prev, ...r.value.items]);
    setNext(r.value.next);
  };

  useEffect(() => {
    let live = true;
    void query("contacts", {}, undefined);
    void views.listViews().then((r) => {
      if (!live) return;
      if (r.kind === "ok") setSaved(r.value.items);
      else setNotice(r.kind === "error" ? r.message : "Saved views could not be loaded.");
    });
    void views.listPipelineStages().then((r) => {
      if (!live) return;
      if (r.kind === "ok") setStages(r.value.items);
      else setNotice(r.kind === "error" ? r.message : "Pipeline stages could not be loaded.");
    });
    return () => {
      live = false;
    };
  }, [views]);

  const changeEntity = (value: string) => {
    const target = value as TableEntity;
    setEntity(target);
    setDraft(EMPTY);
    void query(target, {}, undefined);
  };
  const filter = (e: FormEvent) => {
    e.preventDefault();
    void query(entity, toFilters(draft), undefined);
  };
  const apply = (v: SavedViewView) => {
    setEntity(v.entity);
    setDraft(toDraft(v.filters));
    void query(v.entity, v.filters, undefined);
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const r = await views.createView({ entity, name: name.trim(), filters: toFilters(draft) });
    if (r.kind !== "ok") {
      setNotice(r.kind === "error" ? r.message : "The view could not be saved.");
      return;
    }
    setSaved((prev) => [r.value, ...prev]);
    setName("");
  };
  const remove = async (v: SavedViewView) => {
    setNotice(null);
    const r = await views.deleteView(v.id);
    if (r.kind === "error") setNotice(r.message);
    else setSaved((prev) => prev.filter((s) => s.id !== v.id));
  };

  const stageName = (id: string | null) => stages.find((s) => s.id === id)?.name ?? "";
  const hasCompany = entity !== "companies";

  return (
    <section className="page">
      <h1>Views</h1>
      {notice !== null && (
        <p className="alert" role="alert">
          {notice}
        </p>
      )}

      <form className="filters" onSubmit={filter}>
        <label>
          Entity
          <select value={entity} onChange={(e) => changeEntity(e.target.value)}>
            <option value="contacts">Contacts</option>
            <option value="companies">Companies</option>
            <option value="deals">Deals</option>
          </select>
        </label>
        <label>
          Search
          <input type="text" value={draft.q} maxLength={100} onChange={(e) => setDraft({ ...draft, q: e.target.value })} />
        </label>
        {hasCompany && (
          <label>
            Company ID
            <input type="text" value={draft.companyId} onChange={(e) => setDraft({ ...draft, companyId: e.target.value })} />
          </label>
        )}
        {entity === "deals" && (
          <label>
            Stage
            <select value={draft.stageId} onChange={(e) => setDraft({ ...draft, stageId: e.target.value })}>
              <option value="">All stages</option>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="submit" className="button">
          Filter
        </button>
      </form>

      {canSave && (
        <form className="filters" onSubmit={(e) => void save(e)}>
          <label>
            View name
            <input type="text" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          <button type="submit" className="button">
            Save view
          </button>
        </form>
      )}

      {saved.length > 0 && (
        <ul>
          {saved.map((v) => (
            <li key={v.id}>
              <span>{v.name}</span> <span className="muted">({v.entity})</span>{" "}
              <button type="button" className="button secondary" aria-label={`Apply ${v.name}`} onClick={() => apply(v)}>
                Apply
              </button>
              {canSave && (
                <button type="button" className="button secondary" aria-label={`Delete ${v.name}`} onClick={() => void remove(v)}>
                  Delete
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {loading && rows.length === 0 ? (
        <p className="muted" role="status">
          Loading…
        </p>
      ) : rows.length === 0 ? (
        <p className="muted">No records match these filters.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              {entity === "contacts" && <th>Email</th>}
              {entity === "companies" && <th>Domain</th>}
              {entity === "deals" && <th>Stage</th>}
              {entity === "deals" && <th>Amount</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                {entity === "contacts" && (
                  <>
                    <td>{`${(r as ContactView).firstName} ${(r as ContactView).lastName ?? ""}`.trim()}</td>
                    <td>{(r as ContactView).email ?? ""}</td>
                  </>
                )}
                {entity === "companies" && (
                  <>
                    <td>{(r as CompanyView).name}</td>
                    <td>{(r as CompanyView).domain ?? ""}</td>
                  </>
                )}
                {entity === "deals" && (
                  <>
                    <td>{(r as DealView).name}</td>
                    <td>{stageName((r as DealView).stageId)}</td>
                    <td>{(r as DealView).amount ?? ""}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {next !== null && (
        <button type="button" className="button secondary" onClick={() => void query(entity, applied, next)}>
          Load more
        </button>
      )}
    </section>
  );
}
