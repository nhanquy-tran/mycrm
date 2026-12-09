import { randomBytes, randomUUID } from "node:crypto";
import { dataRule, wrapData } from "./delimit.ts";
import { getTask } from "./registry.ts";
import type {
  AiError, AiResult, AiRouter, AiRouterPorts, CallOutcome, CallStart, ModelProvider, TaskSpec, Usage,
} from "./types.ts";

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_DRAWS = 3;

function passesGuard<I, O>(task: TaskSpec<I, O>, input: I, output: O): boolean {
  try {
    const actions = new Set(task.actions);
    if (!task.proposed?.(output).every((a) => actions.has(a))) return false;
    const known = new Set(task.knownIds?.(input));
    return task.cited?.(output).every((id) => known.has(id)) === true;
  } catch {
    return false;
  }
}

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
  const randomHex = ports.randomHex ?? ((bytes: number) => randomBytes(bytes).toString("hex"));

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

    let delimiter: string | undefined;
    let system = task.system;
    let userMessage = `<data>${task.render(parsedInput.value)}</data>`;
    if (task.untrusted) {
      try {
        const text = task.untrusted(parsedInput.value);
        for (let draw = 0; draw < MAX_DRAWS && delimiter === undefined; draw++) {
          const token = randomHex(16);
          if (!text.includes(token)) delimiter = token;
        }
        if (delimiter === undefined) return failure("refused_injection");
        system = `${task.system}\n\n${dataRule(delimiter)}`;
        userMessage = `${task.render(parsedInput.value)}\n\n${wrapData(text, delimiter)}`;
      } catch {
        return failure("refused_injection");
      }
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
            system,
            user: userMessage,
            maxOutputTokens: task.maxOutputTokens,
            ...(delimiter ? { delimiter } : {}),
            signal,
          }),
        timeoutMs,
      );
    } catch {
      return finishWithError("provider_error");
    }

    const json = parseJson(reply.text);
    const output = json.ok ? task.output(json.value) : null;
    if (!output?.ok) {
      return finishWithError(task.untrusted ? "refused_injection" : "invalid_output", reply.usage, reply.costMicroUsd);
    }
    if (task.untrusted && !passesGuard(task, parsedInput.value, output.value)) {
      return finishWithError("refused_injection", reply.usage, reply.costMicroUsd);
    }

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
