import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { WorkspaceRole } from "@mycrm/shared";
import type { MeetingsApi, MeetingsResult, SegmentView, SummaryView, TranscriptView } from "./api";

type Props = { path: string; role: WorkspaceRole; meetings: MeetingsApi; navigate: (path: string) => void };

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

function ErrorBar({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div>
      <p className="alert" role="alert">
        {message}
      </p>
      <button type="button" className="button secondary" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

function MeetingList({ role, meetings, navigate }: Omit<Props, "path">) {
  const [search] = useState(() => new URLSearchParams(window.location.search));
  const dealId = search.get("dealId");
  const canUpload = role === "admin" || role === "member";
  const [rows, setRows] = useState<TranscriptView[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void meetings.list(dealId).then((r) => {
      if (!live) return;
      if (r.kind === "ok") {
        setRows(r.value.items);
        setNextCursor(r.value.nextCursor ?? null);
        setFailed(false);
      } else if (r.kind === "unauthenticated") navigate("/sign-in");
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [meetings, dealId, navigate, attempt]);

  const loadMore = async () => {
    if (!nextCursor) return;
    setMoreBusy(true);
    setMoreFailed(false);
    const r = await meetings.list(dealId, nextCursor);
    setMoreBusy(false);
    if (r.kind === "ok") {
      setRows((prev) => [...(prev ?? []), ...r.value.items]);
      setNextCursor(r.value.nextCursor ?? null);
    } else if (r.kind === "unauthenticated") navigate("/sign-in");
    else setMoreFailed(true);
  };

  const upload = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) {
      setUploadError("Choose a file first.");
      return;
    }
    setBusy(true);
    setUploadError(null);
    const r = await meetings.upload(file, dealId);
    setBusy(false);
    if (r.kind === "ok") navigate(`/meetings/${r.value.id}`);
    else if (r.kind === "unauthenticated") navigate("/sign-in");
    else if (r.kind === "invalid") {
      setUploadError(r.code === "file_too_large" ? "The file is over 5 MB" : "That file could not be read");
    } else setUploadError("Upload failed. Try again.");
  };

  return (
    <section className="page">
      <h1>Meetings</h1>
      {canUpload && (
        <form onSubmit={(e) => void upload(e)}>
          <label>
            File
            <input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>{" "}
          <button type="submit" className="button" disabled={busy}>
            Upload
          </button>
          {uploadError && (
            <p className="alert" role="alert">
              {uploadError}
            </p>
          )}
        </form>
      )}
      {failed && <ErrorBar message="We couldn't load your meetings." onRetry={() => setAttempt((n) => n + 1)} />}
      {rows === null && !failed && (
        <p className="muted" role="status">
          Loading…
        </p>
      )}
      {rows !== null && rows.length === 0 && <p className="muted">No meetings yet</p>}
      {rows !== null && rows.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Meeting</th>
              <th>Uploaded</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id}>
                <td>
                  <a href={`/meetings/${t.id}`}>{t.title}</a>
                </td>
                <td>{t.createdAt.slice(0, 10)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {moreFailed && (
        <p className="alert" role="alert">
          We couldn't load more meetings.
        </p>
      )}
      {nextCursor && (
        <button type="button" className="button secondary" disabled={moreBusy} onClick={() => void loadMore()}>
          Load more
        </button>
      )}
    </section>
  );
}

type Loaded = {
  transcript: TranscriptView | null;
  segments: SegmentView[] | null;
  summary: SummaryView | "none" | null;
};

function MeetingDetail({ id, role, meetings, navigate }: Omit<Props, "path"> & { id: string }) {
  const canSummarise = role === "admin" || role === "member";
  const [data, setData] = useState<Loaded>({ transcript: null, segments: null, summary: null });
  const [missing, setMissing] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [pressed, setPressed] = useState<number | null>(null);
  const [action, setAction] = useState<{ kind: "failed" | "inProgress" } | null>(null);
  const [working, setWorking] = useState(false);
  const refs = useRef(new Map<number, HTMLElement>());

  const load = useCallback(() => {
    let live = true;
    const check = <T,>(r: MeetingsResult<T>): r is { kind: "ok"; value: T } => {
      if (r.kind === "unauthenticated") navigate("/sign-in");
      return r.kind === "ok";
    };
    void Promise.all([meetings.get(id), meetings.segments(id), meetings.summary(id)]).then(([t, s, m]) => {
      if (!live) return;
      if (t.kind === "notFound") {
        setMissing(true);
        return;
      }
      const summaryMissing = m.kind === "notFound";
      const next: Loaded = {
        transcript: check(t) ? t.value : null,
        segments: check(s) ? s.value : null,
        summary: check(m) ? m.value : summaryMissing ? "none" : null,
      };
      setData((old) => ({
        transcript: next.transcript ?? old.transcript,
        segments: next.segments ?? old.segments,
        summary: next.summary ?? old.summary,
      }));
      setLoadFailed(!next.transcript || !next.segments || !next.summary);
    });
    return () => {
      live = false;
    };
  }, [meetings, id, navigate]);

  useEffect(() => load(), [load, attempt]);

  const retry = () => {
    setLoadFailed(false);
    setAttempt((n) => n + 1);
  };

  const summarise = async () => {
    setWorking(true);
    setAction(null);
    const r = await meetings.summarise(id);
    setWorking(false);
    if (r.kind === "ok") {
      setData((d) => ({ ...d, summary: r.value }));
      setPressed(null);
    } else if (r.kind === "inProgress") setAction({ kind: "inProgress" });
    else if (r.kind === "unauthenticated") navigate("/sign-in");
    else setAction({ kind: "failed" });
  };

  const refresh = async () => {
    const r = await meetings.summary(id);
    if (r.kind === "ok") setData((d) => ({ ...d, summary: r.value }));
    else if (r.kind === "notFound") setData((d) => ({ ...d, summary: "none" }));
    else if (r.kind === "unauthenticated") navigate("/sign-in");
    else setLoadFailed(true);
  };

  if (missing) {
    return (
      <section className="page">
        <p>Meeting not found</p>
        <a href="/meetings">Back to meetings</a>
      </section>
    );
  }
  if (!data.transcript) {
    return loadFailed ? (
      <section className="page">
        <ErrorBar message="We couldn't load this meeting." onRetry={retry} />
      </section>
    ) : (
      <p className="page muted" role="status">
        Loading…
      </p>
    );
  }

  const segments = data.segments ?? [];
  const summary = data.summary;
  const points = summary && summary !== "none" && summary.status === "done" ? summary.points : [];
  const active = pressed !== null ? points[pressed] : undefined;
  const citedStarts = new Set(active?.cites ?? []);

  const jump = (index: number) => {
    const point = points[index];
    if (!point) return;
    const hits = segments.filter((s) => point.cites.includes(s.start_seconds));
    setPressed(index);
    const first = hits.reduce<SegmentView | null>((a, s) => (a === null || s.start_seconds < a.start_seconds ? s : a), null);
    const el = first ? refs.current.get(first.position) : undefined;
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center" });
  };

  return (
    <section className="page">
      <h1>{data.transcript.title}</h1>
      <a href="/meetings">Back to meetings</a>
      {loadFailed && <ErrorBar message="Some of this meeting could not be loaded." onRetry={retry} />}
      <h2>Summary</h2>
      {summary === "none" && <p className="muted">Not summarised yet</p>}
      {summary && summary !== "none" && summary.status === "claimed" && (
        <p>
          Summary in progress{" "}
          <button type="button" className="button secondary" onClick={() => void refresh()}>
            Refresh
          </button>
        </p>
      )}
      {summary && summary !== "none" && summary.status === "held" && <p className="muted">Summary unavailable</p>}
      {summary && summary !== "none" && summary.status === "done" && points.length === 0 && (
        <p className="muted">No supported points</p>
      )}
      {points.length > 0 && (
        <ul className="points">
          {points.map((p, i) => (
            <li key={i}>
              <button type="button" aria-pressed={pressed === i} disabled={data.segments === null} onClick={() => jump(i)}>
                {p.text}
              </button>
            </li>
          ))}
        </ul>
      )}
      {canSummarise && summary !== null && (
        <button type="button" className="button" disabled={working} onClick={() => void summarise()}>
          {summary !== "none" && summary.status === "done" ? "Summarise again" : "Summarise"}
        </button>
      )}
      {action?.kind === "inProgress" && <p role="status">Already being summarised</p>}
      {action?.kind === "failed" && (
        <p className="alert" role="alert">
          We couldn't summarise this meeting. Try again.
        </p>
      )}
      <h2>Transcript</h2>
      {segments.map((s) => (
        <div
          key={s.position}
          className={citedStarts.has(s.start_seconds) ? "segment cited" : "segment"}
          ref={(el) => {
            if (el) refs.current.set(s.position, el);
            else refs.current.delete(s.position);
          }}
        >
          <span className="muted">
            {clock(s.start_seconds)} {s.speaker}
          </span>{" "}
          <span>{s.text}</span>
        </div>
      ))}
    </section>
  );
}

export function MeetingPage({ path, ...rest }: Props) {
  const m = /^\/meetings\/([^/]+)\/?$/.exec(path);
  return m?.[1] ? <MeetingDetail id={decodeURIComponent(m[1])} {...rest} /> : <MeetingList {...rest} />;
}
