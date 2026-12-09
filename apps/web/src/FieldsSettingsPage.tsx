import { useEffect, useState, type FormEvent } from "react";
import type { CustomFieldObject, CustomFieldType, FieldDefinition, WorkspaceRole } from "@mycrm/shared";
import type { CustomisationApi } from "./customisationApi";

const OBJECTS: Array<{ object: CustomFieldObject; label: string }> = [
  { object: "contacts", label: "Contacts" },
  { object: "companies", label: "Companies" },
  { object: "deals", label: "Deals" },
];
const TYPES: CustomFieldType[] = ["text", "number", "date", "choice"];

const keyFromLabel = (label: string) => label.trim().toLowerCase().replace(/\s+/g, "_");

type ListState = { kind: "loading" } | { kind: "ok"; fields: FieldDefinition[] } | { kind: "error"; message: string };

export function FieldsSettingsPage({ role, customisation }: { role: WorkspaceRole; customisation: CustomisationApi }) {
  if (role !== "admin") {
    return (
      <section className="page">
        <p className="muted">Only admins can manage fields.</p>
      </section>
    );
  }
  return <AdminFields customisation={customisation} />;
}

function DescribeFieldForm({ customisation }: { customisation: CustomisationApi }) {
  const [sentence, setSentence] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposed, setProposed] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    const trimmed = sentence.trim();
    setProposed(null);
    if (trimmed === "") {
      setError("Enter a sentence first.");
      return;
    }
    setError(null);
    setPending(true);
    const r = await customisation.describeField(trimmed);
    setPending(false);
    if (r.kind === "ok") {
      setProposed(r.value.summary);
      setSentence("");
    } else setError(r.kind === "error" ? r.message : "Something went wrong. Please try again.");
  };

  return (
    <>
      <h2>Describe a field</h2>
      <form onSubmit={(e) => void submit(e)}>
        <label>
          Describe the field you want
          <textarea
            maxLength={500}
            value={sentence}
            onChange={(e) => {
              setSentence(e.target.value);
              setError(null);
            }}
          />
        </label>
        <button type="submit" className="button" disabled={pending}>
          Describe field
        </button>
      </form>
      {error !== null && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {proposed !== null && (
        <p role="status">
          {`Proposed: ${proposed}. Waiting for approval in the inbox.`} <a href="/inbox">Open the inbox</a>
        </p>
      )}
    </>
  );
}

function AdminFields({ customisation }: { customisation: CustomisationApi }) {
  const [object, setObject] = useState<CustomFieldObject>("contacts");
  const [list, setList] = useState<ListState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [label, setLabel] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [type, setType] = useState<CustomFieldType>("text");
  const [choices, setChoices] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<FieldDefinition | null>(null);
  const [typed, setTyped] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setList({ kind: "loading" });
    void customisation.listFields(object).then((r) => {
      if (!live) return;
      if (r.kind === "ok") setList({ kind: "ok", fields: r.value });
      else setList({ kind: "error", message: r.kind === "error" ? r.message : "Fields not found." });
    });
    return () => {
      live = false;
    };
  }, [customisation, object, attempt]);

  const chooseObject = (next: CustomFieldObject) => {
    setObject(next);
    setAddError(null);
    setDeleting(null);
  };

  const onLabel = (value: string) => {
    setLabel(value);
    if (!keyEdited) setKey(keyFromLabel(value));
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setAddError(null);
    setSaving(true);
    const input = {
      object,
      key: key.trim(),
      label: label.trim(),
      type,
      ...(type === "choice"
        ? {
            choices: choices
              .split(",")
              .map((c) => c.trim())
              .filter((c) => c !== ""),
          }
        : {}),
    };
    const r = await customisation.createField(input);
    setSaving(false);
    if (r.kind === "ok") {
      const created = r.value;
      setList((prev) => (prev.kind === "ok" ? { kind: "ok", fields: [...prev.fields, created] } : prev));
      setLabel("");
      setKey("");
      setKeyEdited(false);
      setType("text");
      setChoices("");
    } else setAddError(r.kind === "error" ? r.message : "Could not add the field.");
  };

  const openDelete = (f: FieldDefinition) => {
    setDeleting(f);
    setTyped("");
    setDeleteError(null);
  };

  const confirmDelete = async () => {
    if (deleting === null) return;
    const target = deleting;
    const r = await customisation.deleteField(target.id, typed);
    if (r.kind === "ok" || r.kind === "not_found") {
      setList((prev) => (prev.kind === "ok" ? { kind: "ok", fields: prev.fields.filter((f) => f.id !== target.id) } : prev));
      setDeleting(null);
    } else setDeleteError(r.message);
  };

  return (
    <section className="page">
      <h1>Custom fields</h1>
      <div role="tablist">
        {OBJECTS.map((o) => (
          <button
            key={o.object}
            type="button"
            role="tab"
            aria-selected={object === o.object}
            className={object === o.object ? "button" : "button secondary"}
            onClick={() => chooseObject(o.object)}
          >
            {o.label}
          </button>
        ))}
      </div>
      {list.kind === "loading" && (
        <p className="muted" role="status">
          Loading…
        </p>
      )}
      {list.kind === "error" && (
        <>
          <p className="alert" role="alert">
            {list.message}
          </p>
          <button type="button" className="button" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </button>
        </>
      )}
      {list.kind === "ok" && list.fields.length === 0 && <p className="muted">No fields yet.</p>}
      {list.kind === "ok" && list.fields.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Label</th>
              <th>Key</th>
              <th>Type</th>
              <th>Choices</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.fields.map((f) => (
              <tr key={f.id}>
                <td>{f.label}</td>
                <td>{f.key}</td>
                <td>{f.type}</td>
                <td>{f.choices ? f.choices.join(", ") : ""}</td>
                <td>
                  <button type="button" className="button secondary" aria-label={`Delete ${f.label}`} onClick={() => openDelete(f)}>
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {deleting !== null && (
        <div role="dialog" aria-label="Delete field">
          <p>
            {`Delete the field ${deleting.label} (${deleting.key})? Its values on every record are deleted.`}
          </p>
          <label>
            Type the key to confirm
            <input type="text" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
          <button type="button" className="button" disabled={typed !== deleting.key} onClick={() => void confirmDelete()}>
            Delete field
          </button>{" "}
          <button type="button" className="button secondary" onClick={() => setDeleting(null)}>
            Cancel
          </button>
          {deleteError !== null && (
            <p className="alert" role="alert">
              {deleteError}
            </p>
          )}
        </div>
      )}
      <DescribeFieldForm customisation={customisation} />
      <h2>Add a field</h2>
      <form onSubmit={(e) => void add(e)}>
        <label>
          Label
          <input type="text" required value={label} onChange={(e) => onLabel(e.target.value)} />
        </label>
        <label>
          Key
          <input
            type="text"
            required
            value={key}
            onChange={(e) => {
              setKey(e.target.value);
              setKeyEdited(true);
            }}
          />
        </label>
        <label>
          Type
          <select value={type} onChange={(e) => setType(e.target.value as CustomFieldType)}>
            {TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        {type === "choice" && (
          <label>
            Choices
            <input type="text" value={choices} onChange={(e) => setChoices(e.target.value)} />
          </label>
        )}
        <button type="submit" className="button" disabled={saving}>
          Add field
        </button>
      </form>
      {addError !== null && (
        <p className="alert" role="alert">
          {addError}
        </p>
      )}
    </section>
  );
}
