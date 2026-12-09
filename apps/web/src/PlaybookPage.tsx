import { useEffect, useState } from "react";
import type { WorkspaceRole } from "@mycrm/shared";
import type { PlaybookApi, PlaybookEntries, PlaybookSection } from "./playbookApi";

const SECTIONS: Array<{ section: PlaybookSection; label: string }> = [
  { section: "audience", label: "Who we sell to" },
  { section: "approach", label: "How we sell" },
  { section: "stages", label: "Our stages" },
];

type SectionState = { text: string; version: number; message: string | null; error: string | null; pending: boolean };

type Load = { kind: "loading" } | { kind: "error" } | { kind: "ok"; sections: Record<PlaybookSection, SectionState> };

const initial = (entries: PlaybookEntries): Record<PlaybookSection, SectionState> => {
  const make = (s: PlaybookSection): SectionState => ({
    text: entries[s]?.body ?? "",
    version: entries[s]?.version ?? 0,
    message: null,
    error: null,
    pending: false,
  });
  return { audience: make("audience"), approach: make("approach"), stages: make("stages") };
};

const failure = (status: number): string => {
  if (status === 409) return "The playbook changed since you opened it. Reload the page to see the latest text.";
  if (status === 400) return "The text must be 1 to 2000 characters.";
  return "Something went wrong and nothing was saved. Please try again.";
};

export function PlaybookPage({ role, playbook }: { role: WorkspaceRole; playbook: PlaybookApi }) {
  const [state, setState] = useState<Load>({ kind: "loading" });
  const canEdit = role === "admin";

  useEffect(() => {
    let live = true;
    void playbook.load().then((r) => {
      if (live) setState(r.kind === "ok" ? { kind: "ok", sections: initial(r.value) } : { kind: "error" });
    });
    return () => {
      live = false;
    };
  }, [playbook]);

  const patch = (section: PlaybookSection, change: Partial<SectionState>) =>
    setState((s) => (s.kind === "ok" ? { kind: "ok", sections: { ...s.sections, [section]: { ...s.sections[section], ...change } } } : s));

  const save = async (section: PlaybookSection) => {
    if (state.kind !== "ok" || state.sections[section].pending) return;
    const { text, version } = state.sections[section];
    patch(section, { pending: true, message: null, error: null });
    const r = await playbook.save(section, text, version);
    if (r.kind === "ok") patch(section, { pending: false, version: r.value.version, message: `Saved (version ${r.value.version})` });
    else patch(section, { pending: false, error: failure(r.status) });
  };

  if (state.kind === "loading") return <p className="muted">Loading…</p>;
  if (state.kind === "error") {
    return (
      <p className="alert" role="alert">
        The playbook could not be loaded. Please try again.
      </p>
    );
  }
  return (
    <section className="page">
      <h1>Playbook</h1>
      {SECTIONS.map(({ section, label }) => {
        const s = state.sections[section];
        return (
          <div key={section} className="field">
            <label htmlFor={`playbook-${section}`}>{label}</label>
            <textarea
              id={`playbook-${section}`}
              value={s.text}
              rows={6}
              readOnly={!canEdit}
              onChange={(e) => patch(section, { text: e.target.value })}
            />
            {canEdit && (
              <button type="button" className="button" disabled={s.pending} onClick={() => void save(section)}>
                Save
              </button>
            )}
            {s.message && <p role="status">{s.message}</p>}
            {s.error && (
              <p className="alert" role="alert">
                {s.error}
              </p>
            )}
          </div>
        );
      })}
    </section>
  );
}
