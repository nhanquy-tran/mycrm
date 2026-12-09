import type { PipelineStageView } from "@mycrm/shared";

export type OnboardingResult<T> = { kind: "ok"; value: T } | { kind: "error"; status: number; error: string };

export type InterviewQuestion = { id: string; text: string };
export type InterviewAnswer = { questionId: string; text: string };

export type OnboardingApi = {
  questions: () => Promise<OnboardingResult<InterviewQuestion[]>>;
  propose: (answers: InterviewAnswer[]) => Promise<OnboardingResult<string[]>>;
  apply: (stages: string[]) => Promise<OnboardingResult<PipelineStageView[]>>;
};

const BASE = "/api/onboarding/pipeline-interview";

export function createOnboardingApi(fetchFn: typeof fetch = (...args) => fetch(...args)): OnboardingApi {
  async function call<T>(
    path: string,
    init: RequestInit,
    okStatus: number,
    pick: (body: Record<string, unknown>) => T,
  ): Promise<OnboardingResult<T>> {
    try {
      const res = await fetchFn(`${BASE}${path}`, { credentials: "same-origin", ...init });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.status !== okStatus) return { kind: "error", status: res.status, error: String(body.error ?? "unavailable") };
      return { kind: "ok", value: pick(body) };
    } catch {
      return { kind: "error", status: 0, error: "network" };
    }
  }
  const post = (body: unknown): RequestInit => ({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    questions: () => call("", { method: "GET" }, 200, (b) => b.questions as InterviewQuestion[]),
    propose: (answers) => call("/propose", post({ answers }), 200, (b) => b.stages as string[]),
    apply: (stages) => call("/apply", post({ stages }), 201, (b) => b.stages as PipelineStageView[]),
  };
}
