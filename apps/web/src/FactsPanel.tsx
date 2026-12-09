import { useCallback, useEffect, useState, type ReactElement } from "react";
import type { FactEntry } from "@mycrm/shared";
import type { FactsApi } from "./api";

const day = (iso: string) => iso.slice(0, 10);

function Source({ fact }: { fact: FactEntry }): ReactElement {
  if (fact.source === "person") return <span className="muted">Edited by a person</span>;
  const percent = typeof fact.confidence === "number" ? ` ${Math.round(fact.confidence * 100)}%` : "";
  const model = fact.model ? ` ${fact.model}` : "";
  return <span className="muted">{`AI${model}${percent}`}</span>;
}

function FactRow({ fact }: { fact: FactEntry }): ReactElement {
  const text = `${fact.predicate}: ${fact.object}`;
  if (fact.retiredAt !== null || fact.validTo !== null) {
    const to = fact.validTo ?? fact.retiredAt ?? "";
    return (
      <tr>
        <td>
          <del>{`${text} (${day(fact.validFrom)} to ${day(to)})`}</del>
        </td>
        <td>
          <Source fact={fact} />
        </td>
      </tr>
    );
  }
  return (
    <tr>
      <td>{text}</td>
      <td>
        <Source fact={fact} />
      </td>
    </tr>
  );
}

export function FactsPanel({ api, table, id }: { api: FactsApi; table: "contacts" | "companies"; id: string }): ReactElement {
  const [date, setDate] = useState("");
  const [items, setItems] = useState<FactEntry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);

  const load = useCallback(
    async (asOfDate: string, cursor?: string) => {
      const options: { asOf?: string; cursor?: string } = {};
      if (asOfDate) options.asOf = `${asOfDate}T23:59:59.999Z`;
      if (cursor !== undefined) options.cursor = cursor;
      const res = await api.list(table, id, options);
      if (res.kind === "error") {
        if (cursor === undefined) {
          setFailed(true);
          setLoaded(true);
        } else setMoreFailed(true);
        return;
      }
      setFailed(false);
      setMoreFailed(false);
      setItems((prev) => (cursor === undefined ? res.value.items : [...prev, ...res.value.items]));
      setNext(res.value.next);
      setLoaded(true);
    },
    [api, table, id],
  );

  useEffect(() => {
    setLoaded(false);
    void load(date);
  }, [load, date]);

  return (
    <section>
      <h3>Facts</h3>
      <label>
        As of date
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      {date && <h4>{`As of ${date}`}</h4>}
      {failed ? (
        <div role="alert">
          We could not load facts.{" "}
          <button type="button" className="button secondary" onClick={() => void load(date)}>
            Retry
          </button>
        </div>
      ) : !loaded ? (
        <p className="muted">Loading…</p>
      ) : items.length === 0 ? (
        <p className="muted">No facts yet.</p>
      ) : (
        <table className="table">
          <tbody>
            {items.map((f) => (
              <FactRow key={f.id} fact={f} />
            ))}
          </tbody>
        </table>
      )}
      {moreFailed && <div role="alert">We could not load more facts.</div>}
      {next !== null && !failed && (
        <button type="button" className="button secondary" onClick={() => void load(date, next)}>
          Load more
        </button>
      )}
    </section>
  );
}
