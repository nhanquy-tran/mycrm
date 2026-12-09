import type { Actor, AiProviderKind, AiProviderSettingInput, AiProviderSettingView } from "@mycrm/shared";
import { decryptSecret, encryptSecret } from "@mycrm/shared/secrets";
import type { InWorkspace } from "../cost/index.ts";
import type { ModelProvider } from "../router/index.ts";
import { createAnthropicProvider } from "./anthropic.ts";
import { checkEndpoint, createGuardedFetch, type GuardedLookup } from "./endpoint.ts";
import { createOllamaProvider, createOpenAiCompatibleProvider } from "./openai-compatible.ts";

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

export class SettingsError extends Error {
  constructor(public readonly code: "invalid_request" | "endpoint_not_allowed") {
    super(code);
    this.name = "SettingsError";
  }
}

const OLLAMA_DEFAULT_URL = "http://localhost:11434/v1";
const KINDS: readonly string[] = ["anthropic", "openai-compatible", "ollama"];

type Row = {
  kind: AiProviderKind;
  base_url: string | null;
  model_small: string | null;
  model_mid: string | null;
  model_large: string | null;
  api_key_ciphertext: string | null;
  updated_at: Date;
};

const aad = (workspaceId: string): string => `ai-provider-key:${workspaceId}`;

function toView(row: Row | undefined): AiProviderSettingView {
  if (!row) return { kind: "platform" };
  return {
    kind: row.kind,
    baseUrl: row.base_url,
    models: { small: row.model_small, mid: row.model_mid, large: row.model_large },
    keySet: row.api_key_ciphertext !== null,
    updatedAt: row.updated_at.toISOString(),
  };
}

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

function validate(input: AiProviderSettingInput): void {
  if (!input || typeof input !== "object" || !KINDS.includes(input.kind)) throw new SettingsError("invalid_request");
  if (input.apiKey !== undefined && !nonEmpty(input.apiKey)) throw new SettingsError("invalid_request");
  if (input.baseUrl !== undefined && !nonEmpty(input.baseUrl)) throw new SettingsError("invalid_request");
  if (input.kind === "anthropic") return;
  const m = input.models;
  if (!m || !nonEmpty(m.small) || !nonEmpty(m.mid) || !nonEmpty(m.large)) throw new SettingsError("invalid_request");
  if (input.kind === "openai-compatible" && input.baseUrl === undefined) throw new SettingsError("invalid_request");
}

export async function saveAiProviderSetting(
  deps: SettingsDeps,
  workspaceId: string,
  input: AiProviderSettingInput,
  actor: Actor,
): Promise<AiProviderSettingView> {
  validate(input);
  const baseUrl = input.kind === "anthropic" ? null : (input.baseUrl ?? OLLAMA_DEFAULT_URL);
  if (baseUrl !== null) {
    try {
      await checkEndpoint(baseUrl, deps.env, deps.lookup ? { lookup: deps.lookup } : {});
    } catch {
      throw new SettingsError("endpoint_not_allowed");
    }
  }
  const m = input.kind === "anthropic" ? undefined : input.models;
  return deps.inWorkspace(
    workspaceId,
    async (client) => {
      const existing = await client.query<{ api_key_ciphertext: string | null }>(
        "select api_key_ciphertext from ai_provider_settings where workspace_id = $1 for update",
        [workspaceId],
      );
      let ciphertext: string | null = null;
      if (input.kind !== "ollama") {
        ciphertext =
          input.apiKey !== undefined
            ? encryptSecret(deps.encryptionKey, input.apiKey, aad(workspaceId))
            : (existing.rows[0]?.api_key_ciphertext ?? null);
        if (ciphertext === null) throw new SettingsError("invalid_request");
      }
      const res = await client.query<Row>(
        `insert into ai_provider_settings
           (workspace_id, kind, base_url, model_small, model_mid, model_large, api_key_ciphertext, updated_by, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, now())
         on conflict (workspace_id) do update set
           kind = excluded.kind, base_url = excluded.base_url,
           model_small = excluded.model_small, model_mid = excluded.model_mid, model_large = excluded.model_large,
           api_key_ciphertext = excluded.api_key_ciphertext, updated_by = excluded.updated_by, updated_at = now()
         returning *`,
        [workspaceId, input.kind, baseUrl, m?.small ?? null, m?.mid ?? null, m?.large ?? null, ciphertext, actor.id],
      );
      return toView(res.rows[0]);
    },
    actor,
  );
}

export function readAiProviderSetting(deps: SettingsDeps, workspaceId: string): Promise<AiProviderSettingView> {
  return deps.inWorkspace(workspaceId, async (client) => {
    const res = await client.query<Row>("select * from ai_provider_settings where workspace_id = $1", [workspaceId]);
    return toView(res.rows[0]);
  });
}

export async function deleteAiProviderSetting(deps: SettingsDeps, workspaceId: string, actor: Actor): Promise<void> {
  await deps.inWorkspace(
    workspaceId,
    async (client) => {
      await client.query("delete from ai_provider_settings where workspace_id = $1", [workspaceId]);
    },
    actor,
  );
}

export function createWorkspaceResolver(opts: WorkspaceResolverOptions): (workspaceId: string) => Promise<ModelProvider> {
  return async (workspaceId) => {
    const row = await opts.inWorkspace(workspaceId, async (client) => {
      const res = await client.query<Row>("select * from ai_provider_settings where workspace_id = $1", [workspaceId]);
      return res.rows[0];
    });
    if (!row) return opts.platform;

    const fetchFn = opts.fetch ?? createGuardedFetch(opts.env, opts.lookup ? { lookup: opts.lookup } : {});
    const models = { small: row.model_small ?? "", mid: row.model_mid ?? "", large: row.model_large ?? "" };
    if (row.kind === "ollama") {
      return createOllamaProvider({ baseUrl: row.base_url ?? OLLAMA_DEFAULT_URL, models, fetch: fetchFn, env: opts.env });
    }
    if (row.api_key_ciphertext === null) throw new Error("provider key missing");
    const apiKey = decryptSecret(opts.encryptionKey, row.api_key_ciphertext, aad(workspaceId));
    if (row.kind === "anthropic") return createAnthropicProvider({ apiKey, fetch: fetchFn });
    if (row.base_url === null) throw new Error("provider base url missing");
    return createOpenAiCompatibleProvider({ baseUrl: row.base_url, apiKey, models, fetch: fetchFn });
  };
}
