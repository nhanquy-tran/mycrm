import { useEffect, useState } from "react";
import type { PipelineStageView, WorkspaceRole } from "@mycrm/shared";
import type { InterviewQuestion, OnboardingApi, OnboardingResult } from "./onboardingApi";

type Loaded = { kind: "loading" } | { kind: "failed" } | { kind: "ready"; questions: InterviewQuestion[] };

const RULES = "Use 2 to 10 stages, each name 1 to 60 characters, with no duplicates.";

function proposeMessage(r: Extract<OnboardingResult<unknown>, { kind: "error" }>): string {
  return r.error === "cap_reached"
    ? "The AI usage limit for this month has been reached. You can type your stages by hand."
    : "Suggestions are unavailable right now. You can type your stages by hand.";
}

function applyMessage(r: Extract<OnboardingResult<unknown>, { kind: "error" }>): string {
  if (r.status === 409) return "This pipeline already has stages, so nothing was changed.";
  if (r.status === 400) return RULES;
  return "Something went wrong and nothing was saved. Please try again.";
}

export function PipelineInterviewPage({ role, onboarding }: { role: WorkspaceRole; onboarding: OnboardingApi }) {
  const isAdmin = role === "admin";
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [stages, setStages] = useState<string[]>([]);
  const [alert, setAlert] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<PipelineStageView[] | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    let live = true;
    void onboarding.questions().then((r) => {
      if (live) setLoaded(r.kind === "ok" ? { kind: "ready", questions: r.value } : { kind: "failed" });
    });
    return () => {
      live = false;
    };
  }, [onboarding, isAdmin]);

  if (!isAdmin) {
    return (
      <section className="page">
        <h1>Pipeline setup</h1>
        <p className="muted">Pipeline setup is for admins only. Ask an admin of your workspace to set it up.</p>
      </section>
    );
  }
  if (loaded.kind === "loading") {
    return (
      <p className="page muted" role="status">
        Loading…
      </p>
    );
  }
  if (loaded.kind === "failed") {
    return (
      <section className="page">
        <h1>Pipeline setup</h1>
        <p className="alert" role="alert">
          We couldn't load the questions. Please try again later.
        </p>
      </section>
    );
  }
  if (saved) {
    return (
      <section className="page">
        <h1>Pipeline saved</h1>
        <ol>
          {saved.map((s) => (
            <li key={s.id}>{s.name}</li>
          ))}
        </ol>
        <a className="button" href="/pipeline">
          Go to the pipeline
        </a>
      </section>
    );
  }

  const suggest = async () => {
    setAlert(null);
    setBusy(true);
    const list = loaded.questions.map((q) => ({ questionId: q.id, text: answers[q.id] ?? "" }));
    const r = await onboarding.propose(list);
    setBusy(false);
    if (r.kind === "ok") setStages(r.value);
    else setAlert(proposeMessage(r));
  };

  const save = async () => {
    setAlert(null);
    setBusy(true);
    const r = await onboarding.apply(stages);
    setBusy(false);
    if (r.kind === "ok") setSaved(r.value);
    else setAlert(applyMessage(r));
  };

  return (
    <section className="page">
      <h1>Pipeline setup</h1>
      <p className="muted">Answer a few questions and we'll suggest pipeline stages. You can change them before saving.</p>
      {alert && (
        <p className="alert" role="alert">
          {alert}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void suggest();
        }}
      >
        {loaded.questions.map((q) => (
          <p key={q.id}>
            <label>
              {q.text}
              <textarea
                value={answers[q.id] ?? ""}
                maxLength={600}
                onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
              />
            </label>
          </p>
        ))}
        <button type="submit" className="button" disabled={busy}>
          Suggest stages
        </button>
      </form>
      <h2>Stages</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {stages.map((name, i) => (
          <p key={i}>
            <input
              aria-label="Stage name"
              value={name}
              maxLength={60}
              onChange={(e) => setStages(stages.map((s, j) => (j === i ? e.target.value : s)))}
            />{" "}
            <button type="button" className="button secondary" onClick={() => setStages(stages.filter((_, j) => j !== i))}>
              Remove
            </button>
          </p>
        ))}
        <button type="button" className="button secondary" onClick={() => setStages([...stages, ""])}>
          Add stage
        </button>{" "}
        <button type="submit" className="button" disabled={busy}>
          Save stages
        </button>
      </form>
    </section>
  );
}
