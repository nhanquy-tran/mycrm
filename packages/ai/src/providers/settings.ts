import type { Actor, AiProviderSettingInput, AiProviderSettingView } from "@mycrm/shared";
import type { InWorkspace } from "../cost/index.ts";
import type { ModelProvider } from "../router/index.ts";
import type { GuardedLookup } from "./endpoint.ts";

export interface SettingsDeps {
  inWorkspace: InWorkspace;
  encryptionKey: Buffer;
  env: Record<string, string | undefined>;
  lookup?: GuardedLookup;
}

export interface WorkspaceResolverOptions extends SettingsDeps {
  platform: ModelProvider;
  /** test seam: replaces the guarded fetch for OpenAI-compatible and Ollama providers */
  fetch?: typeof globalThis.fetch;
}

const notImplemented = (): never => {
  throw new Error("not implemented");
};

export function saveAiProviderSetting(
  _deps: SettingsDeps,
  _workspaceId: string,
  _input: AiProviderSettingInput,
  _actor: Actor,
): Promise<AiProviderSettingView> {
  return notImplemented();
}

export function readAiProviderSetting(_deps: SettingsDeps, _workspaceId: string): Promise<AiProviderSettingView> {
  return notImplemented();
}

export function deleteAiProviderSetting(_deps: SettingsDeps, _workspaceId: string, _actor: Actor): Promise<void> {
  return notImplemented();
}

export function createWorkspaceResolver(_opts: WorkspaceResolverOptions): (workspaceId: string) => Promise<ModelProvider> {
  return notImplemented();
}
