import { useCallback, useEffect, useState } from "react";
import type { ActionClass, AutonomyLevel, AutonomySettingView, WorkspaceRole } from "@mycrm/shared";
import type { AutonomyApi } from "./api";

const CLASS_LABELS: Record<ActionClass, string> = {
  read: "Read",
  internal_write: "Internal write",
  record_create: "Create records",
  merge: "Merge",
  stage_move: "Move stage",
  external_send: "External send",
  delete: "Delete",
  settings: "Settings",
};
const LEVELS: { level: AutonomyLevel; label: string }[] = [
  { level: "suggest", label: "Suggest" },
  { level: "do_and_tell", label: "Do and tell me" },
  { level: "do_silently", label: "Do silently" },
  { level: "off", label: "Off" },
];
const ERRORS = {
  exceeds_plan: "External sends need approval on the free plan.",
  forbidden: "Only admins can change autonomy levels.",
  failed: "Couldn't save. Please try again.",
};

type RowState = { saving: boolean; saved: boolean; error: string | null };

export function AutonomyPage(props: { role: WorkspaceRole; autonomy: AutonomyApi }) {
  const { role, autonomy } = props;
  const [settings, setSettings] = useState<AutonomySettingView[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [rows, setRows] = useState<Record<string, RowState>>({});

  const load = useCallback(async () => {
    setLoadFailed(false);
    const result = await autonomy.list();
    if (result.kind === "ok") setSettings(result.settings);
    else setLoadFailed(true);
  }, [autonomy]);

  useEffect(() => {
    void load();
  }, [load]);

  const patchRow = (key: string, state: Partial<RowState>) =>
    setRows((prev) => ({ ...prev, [key]: { saving: false, saved: false, error: null, ...prev[key], ...state } }));

  async function choose(setting: AutonomySettingView, level: AutonomyLevel) {
    const key = setting.actionClass;
    const lockedLevel = key === "external_send" && (level === "do_and_tell" || level === "do_silently");
    if (role !== "admin" || lockedLevel || rows[key]?.saving || level === setting.level) return;
    patchRow(key, { saving: true, saved: false, error: null });
    const result = await autonomy.update(setting.actionClass, level);
    if (result.kind === "ok") {
      setSettings((prev) => prev && prev.map((s) => (s.actionClass === key ? result.setting : s)));
      patchRow(key, { saving: false, saved: true, error: null });
    } else {
      patchRow(key, { saving: false, saved: false, error: ERRORS[result.reason] });
    }
  }

  const readOnly = role !== "admin";

  return (
    <section className="page">
      <h1>Autonomy</h1>
      {readOnly && <p className="muted">Only admins can change autonomy levels.</p>}
      {loadFailed && (
        <>
          <p className="alert" role="alert">
            We can't load autonomy settings right now.
          </p>
          <button type="button" className="button" onClick={() => void load()}>
            Retry
          </button>
        </>
      )}
      {!loadFailed &&
        settings?.map((setting) => {
          const state = rows[setting.actionClass];
          const locked = setting.actionClass === "external_send";
          return (
            <fieldset key={setting.actionClass}>
              <legend>{CLASS_LABELS[setting.actionClass] ?? setting.actionClass}</legend>
              {setting.source === "default" && <span className="muted">Default</span>}
              {LEVELS.map(({ level, label }) => {
                const lockedLevel = locked && (level === "do_and_tell" || level === "do_silently");
                return (
                  <label key={level}>
                    <input
                      type="radio"
                      name={setting.actionClass}
                      checked={setting.level === level}
                      disabled={readOnly || !!state?.saving || lockedLevel}
                      onChange={() => void choose(setting, level)}
                    />
                    {label}
                    {lockedLevel && <span className="muted"> Locked on the free plan</span>}
                  </label>
                );
              })}
              {state?.saved && <span className="muted">Saved</span>}
              {state?.error && (
                <p className="alert" role="alert">
                  {state.error}
                </p>
              )}
            </fieldset>
          );
        })}
    </section>
  );
}
