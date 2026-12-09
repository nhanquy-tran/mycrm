import type { TaskSpec } from "./types.ts";

const tasks = new Map<string, TaskSpec<unknown, unknown>>();

export function defineTask<I, O>(spec: TaskSpec<I, O>): TaskSpec<I, O> {
  if (!/^[a-z0-9]+([-.][a-z0-9]+)*$/.test(spec.name)) throw new Error(`task name must be kebab-case words, optionally dot-namespaced: ${spec.name}`);
  if (tasks.has(spec.name)) throw new Error(`task already defined: ${spec.name}`);
  if (spec.egress.dataClasses.length === 0) throw new Error(`task ${spec.name}: egress needs a data class`);
  if (spec.egress.purpose.trim() === "") throw new Error(`task ${spec.name}: egress needs a purpose`);
  if (!Number.isInteger(spec.maxOutputTokens) || spec.maxOutputTokens <= 0) {
    throw new Error(`task ${spec.name}: maxOutputTokens must be positive`);
  }
  tasks.set(spec.name, spec as TaskSpec<unknown, unknown>);
  return spec;
}

export function getTask(name: string): TaskSpec<unknown, unknown> | undefined {
  return tasks.get(name);
}

export function listTasks(): string[] {
  return [...tasks.keys()];
}
