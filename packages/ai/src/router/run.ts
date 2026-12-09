import { randomUUID } from "node:crypto";
import { getTask } from "./registry.ts";
import type {
  AiError, AiResult, AiRouter, AiRouterPorts, CallOutcome, CallStart, ModelProvider, TaskSpec, Usage,
} from "./types.ts";

const DEFAULT_TIMEOUT_MS = 60_000;

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  let body = text.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/.exec(body);
  if (fenced?.[1] !== undefined) body = fenced[1].trim();
  try {
    return { ok: true, value: JSON.parse(body) };
  } catch {
    return { ok: false };
  }
}

function withTimeout<T>(work: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const signal = AbortSignal.timeout(ms);
  return new Promise<T>((resolve, reject) => {
    signal.addEventListener("abort", () => reject(new Error("timeout")), { once: true });
    work(signal).then(resolve, reject);
  });
}

export function createAiRouter(ports: AiRouterPorts): AiRouter {
  if (!ports || typeof ports.resolveProvider !== "function" || !ports.budgetGate || !Array.isArray(ports.recorders)) {
    throw new Error("createAiRouter needs resolveProvider, budgetGate and recorders");
  }
  const timeoutMs = ports.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function run<I, O>(
    taskOrName: TaskSpec<I, O> | string,
    rawInput: unknown,
    ctx: { workspaceId: string; actorUserId?: string },
  ): Promise<AiResult<O>> {
    const failure = (error: AiError, callId: string | null = null): AiResult<O> => {
      console.error(`ai.run failed: ${error}${callId ? ` call=${callId}` : ""}`);
      return { ok: false, error, callId };
    };

    const task = (typeof taskOrName === "string" ? getTask(taskOrName) : taskOrName) as TaskSpec<I, O> | undefined;
    if (!task) return failure("unknown_task");

    const parsedInput = task.input(rawInput);
    if (!parsedInput.ok) return failure("input_invalid");

    let tier = task.tier;
    try {
      const decision = await ports.budgetGate.check(ctx.workspaceId, {
        name: task.name,
        tier: task.tier,
        essential: task.essential,
      });
      if (!decision.allow) return failure("cap_reached");
      tier = decision.tier;
    } catch {
      return failure("budget_unavailable");
    }

    let provider: ModelProvider;
    try {
      provider = await ports.resolveProvider(ctx.workspaceId);
    } catch {
      return failure("provider_error");
    }

    const callId = randomUUID();
    const model = provider.modelFor(tier);
    const call: CallStart = {
      callId,
      workspaceId: ctx.workspaceId,
      actor: ctx.actorUserId ?? "system",
      task: task.name,
      tierAsked: task.tier,
      tierUsed: tier,
      provider: provider.id,
      host: provider.host,
      model,
      dataClasses: task.egress.dataClasses,
      purpose: task.egress.purpose,
      autonomy: task.autonomy,
      startedAt: new Date(),
    };

    const started: AiRouterPorts["recorders"] = [];
    try {
      for (const recorder of ports.recorders) {
        await recorder.start(call);
        started.push(recorder);
      }
    } catch {
      const outcome: CallOutcome = { result: "record_failed", usage: null, costMicroUsd: null, finishedAt: new Date() };
      await Promise.allSettled(started.map((r) => r.finish(call, outcome)));
      return failure("record_failed", callId);
    }

    const finishAll = async (outcome: CallOutcome): Promise<boolean> => {
      const settled = await Promise.allSettled(started.map((r) => r.finish(call, outcome)));
      return settled.every((s) => s.status === "fulfilled");
    };
    const finishWithError = async (error: AiError, usage: Usage | null = null, cost: number | null = null) => {
      const recorded = await finishAll({ result: error, usage, costMicroUsd: cost, finishedAt: new Date() });
      return failure(recorded ? error : "record_failed", callId);
    };

    let reply: Awaited<ReturnType<ModelProvider["complete"]>>;
    try {
      reply = await withTimeout(
        (signal) =>
          provider.complete({
            task: task.name,
            model,
            tier,
            system: task.system,
            user: `<data>${task.render(parsedInput.value)}</data>`,
            maxOutputTokens: task.maxOutputTokens,
            signal,
          }),
        timeoutMs,
      );
    } catch {
      return finishWithError("provider_error");
    }

    const json = parseJson(reply.text);
    const output = json.ok ? task.output(json.value) : null;
    if (!output?.ok) return finishWithError("invalid_output", reply.usage, reply.costMicroUsd);

    const recorded = await finishAll({
      result: "ok",
      usage: reply.usage,
      costMicroUsd: reply.costMicroUsd,
      finishedAt: new Date(),
    });
    if (!recorded) return failure("record_failed", callId);
    return { ok: true, output: output.value, callId, provider: provider.id, model: reply.model, tier };
  }

  return { run };
}
