import type { AiRouter } from "@mycrm/ai";
import type pg from "pg";
import { captureReader } from "../capture";
import { evidenceTx } from "../evidence";
import { extractMailFacts } from "../memory";
import { applyAiValue } from "../records";
import { withWorkspace } from "../workspaces";
import { pgEntityResolver, type Resolved, type WrittenValue } from "./index";

export class ItemNotFoundError extends Error {}
export class ItemNotReleasedError extends Error {}

const BUDGET_CODES = new Set(["cap_reached", "budget_unavailable"]);

const SENDER = /^\s*"?([^"<]*?)"?\s*<([^<>]+)>\s*$/;

function parseSender(sender: string): { address: string; displayName: string | null } {
  const m = SENDER.exec(sender);
  if (!m) return { address: sender, displayName: null };
  const name = (m[1] ?? "").trim();
  return { address: m[2] ?? sender, displayName: name === "" ? null : name };
}

export type ResolveReleasedOptions = { ai?: AiRouter; report?: (line: string) => void };

export async function resolveReleasedItem(
  pool: pg.Pool,
  input: { workspaceId: string; itemId: string },
  options: ResolveReleasedOptions = {},
): Promise<Resolved & { extractionSkipped?: string }> {
  const { workspaceId, itemId } = input;
  const item = await withWorkspace(pool, workspaceId, (client) => captureReader(client).getItem(itemId), { kind: "system", id: null });
  if (!item) throw new ItemNotFoundError("capture item not found");
  if (item.status !== "released") throw new ItemNotReleasedError("capture item is not released");

  const { address, displayName } = parseSender(item.sender);
  const onWritten = async (client: pg.PoolClient, written: WrittenValue[]): Promise<void> => {
    const evidence = evidenceTx(client);
    for (const w of written) {
      const target = { recordTable: w.recordTable, recordId: w.recordId, field: w.field };
      const winner = await evidence.getWinningValue(workspaceId, target);
      if (winner?.source === "person") continue;
      await applyAiValue(
        pool,
        workspaceId,
        {
          ...target,
          value: w.value,
          sourceType: "message",
          sourceId: item.sourceId,
          quote: w.quote,
          model: "rules",
          task: "resolve-participant",
          confidence: w.confidence,
        },
        { client },
      );
    }
  };
  const resolved = await pgEntityResolver(pool).resolveParticipant({
    workspaceId,
    address,
    displayName,
    signature: item.snippet,
    sender: item.sender,
    onWritten,
  });
  if (options.ai) {
    const extracted = await extractMailFacts(
      pool,
      options.ai,
      {
        workspaceId,
        itemId,
        contactId: resolved.contactId,
        sourceId: item.sourceId,
        subject: item.subject,
        snippet: item.snippet,
        receivedAt: item.receivedAt,
      },
      options.report ? { report: options.report } : {},
    );
    if (extracted.status === "skipped" && BUDGET_CODES.has(extracted.code)) return { ...resolved, extractionSkipped: extracted.code };
  }
  return resolved;
}
