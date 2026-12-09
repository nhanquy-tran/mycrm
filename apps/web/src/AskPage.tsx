import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { AskCitationView } from "@mycrm/shared";
import type { AskApi } from "./api";
import { UUID } from "./ContactsPage";

const REFUSAL = "I could not back that answer with your records.";
const MESSAGES = {
  invalid: "Type a question of up to 500 characters.",
  signed_out: "Your session ended. Sign in again.",
  forbidden: "Your workspace does not allow asking questions.",
  unavailable: "mycrm can't answer right now. Please try again.",
} as const;
const PATHS: Partial<Record<AskCitationView["kind"], string>> = {
  contact: "/contacts",
  company: "/companies",
  deal: "/deals",
};

export function citationHref(c: AskCitationView): string | null {
  const base = PATHS[c.kind];
  return base && UUID.test(c.id) ? `${base}/${c.id}` : null;
}

type View =
  | { kind: "idle" }
  | { kind: "answered"; answer: string; citations: AskCitationView[] }
  | { kind: "refused" }
  | { kind: "error"; message: string };

export function AskPage({ ask }: { ask: AskApi }) {
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [view, setView] = useState<View>({ kind: "idle" });
  const live = useRef(true);
  const busy = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy.current) return;
    const text = question.trim();
    if (text.length < 1 || text.length > 500) {
      setView({ kind: "error", message: MESSAGES.invalid });
      return;
    }
    busy.current = true;
    setPending(true);
    setView({ kind: "idle" });
    const result = await ask.ask(text);
    busy.current = false;
    if (!live.current) return;
    setPending(false);
    if (result.kind === "answered" && result.citations.length > 0) {
      setView({ kind: "answered", answer: result.answer, citations: result.citations });
    } else if (result.kind === "answered" || result.kind === "refused") {
      setView({ kind: "refused" });
    } else {
      setView({ kind: "error", message: MESSAGES[result.kind] });
    }
  };

  return (
    <main className="page">
      <h1>Ask</h1>
      <form onSubmit={(e) => void submit(e)}>
        <textarea
          aria-label="Question"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          rows={3}
        />
        <button type="submit" className="button" disabled={pending}>
          Ask
        </button>
      </form>
      {pending && <p className="muted">Thinking…</p>}
      {view.kind === "error" && (
        <p className="alert" role="alert">
          {view.message}
        </p>
      )}
      {view.kind === "refused" && <p>{REFUSAL}</p>}
      {view.kind === "answered" && (
        <>
          <p>{view.answer}</p>
          <h2>Sources</h2>
          <ol>
            {view.citations.map((c, i) => {
              const href = citationHref(c);
              const title = c.title === "" ? c.kind : c.title;
              return (
                <li key={`${i}-${c.kind}-${c.id}`}>
                  <span className="muted">{c.kind}</span> {href ? <a href={href}>{title}</a> : title}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </main>
  );
}
