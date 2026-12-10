import type { AuditExportRow, AuditStore } from "./index";

export const EXPORT_BATCH = 1000;
const HEADER = ["time", "actor_kind", "actor_id", "action", "record_type", "record_id"];

export function csvCell(value: string): string {
  const text = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const line = (cells: string[]): string => `${cells.map(csvCell).join(",")}\r\n`;

// only the six columns are read from a row, whatever else the store returns
const rowLine = (r: AuditExportRow): string =>
  line([r.time, r.actor_kind, r.actor_id ?? "", r.action, r.record_type, r.record_id]);

export type ExportInput = { workspaceId: string; from: Date; to: Date };

/**
 * Reads the first batch (so a failure can still answer 503), then returns a body that pulls
 * one keyset batch per read. A later failure errors the stream instead of ending it cleanly.
 */
export async function streamAuditCsv(store: AuditStore, input: ExportInput): Promise<ReadableStream<Uint8Array>> {
  const { workspaceId, from, to } = input;
  const encoder = new TextEncoder();
  let pending: AuditExportRow[] | null = await store.exportBatch(workspaceId, { from, to, limit: EXPORT_BATCH });
  let after: { occurredAt: string; id: string } | null = null;
  let first = true;
  let finished = false;

  const cursorOf = (rows: AuditExportRow[]) => {
    const last = rows[rows.length - 1];
    return rows.length >= EXPORT_BATCH && last ? { occurredAt: last.time, id: last.id } : null;
  };
  after = cursorOf(pending);

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (finished) return;
      let rows: AuditExportRow[];
      if (pending) {
        rows = pending;
        pending = null;
      } else if (after) {
        try {
          rows = await store.exportBatch(workspaceId, { from, to, after, limit: EXPORT_BATCH });
        } catch {
          finished = true;
          controller.error(new Error("export_aborted"));
          return;
        }
        after = cursorOf(rows);
      } else {
        finished = true;
        controller.close();
        return;
      }
      const text = (first ? line(HEADER) : "") + rows.map(rowLine).join("");
      first = false;
      controller.enqueue(encoder.encode(text));
      if (!after) {
        finished = true;
        controller.close();
      }
    },
    cancel() {
      finished = true;
      pending = null;
      after = null;
    },
  });
}
