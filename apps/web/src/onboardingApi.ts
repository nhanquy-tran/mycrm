import type { PipelineStageView } from "@mycrm/shared";

export type OnboardingResult<T> = { kind: "ok"; value: T } | { kind: "error"; status: number; error: string };

export type InterviewQuestion = { id: string; text: string };
export type InterviewAnswer = { questionId: string; text: string };

export type OnboardingApi = {
  questions: () => Promise<OnboardingResult<InterviewQuestion[]>>;
  propose: (answers: InterviewAnswer[]) => Promise<OnboardingResult<string[]>>;
  apply: (stages: string[]) => Promise<OnboardingResult<PipelineStageView[]>>;
};

export function createOnboardingApi(_fetch: typeof fetch = globalThis.fetch): OnboardingApi {
  throw new Error("not implemented");
}
