/* eslint-disable @typescript-eslint/no-unused-vars -- stub until implemented */
import type { TaskSpec } from "./types.ts";

export function defineTask<I, O>(_spec: TaskSpec<I, O>): TaskSpec<I, O> {
  throw new Error("not implemented");
}
export function getTask(_name: string): TaskSpec<unknown, unknown> | undefined {
  throw new Error("not implemented");
}
export function listTasks(): string[] {
  throw new Error("not implemented");
}
