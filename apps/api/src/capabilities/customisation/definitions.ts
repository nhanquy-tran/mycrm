import type pg from "pg";
import type { FieldDefinition } from "@mycrm/shared";
import type { DefinitionInput } from "./validate";

export type DefRow = {
  id: string;
  object: FieldDefinition["object"];
  key: string;
  label: string;
  type: FieldDefinition["type"];
  choices: string[] | null;
  created_at: Date;
};

export const COLUMNS = "id, object, key, label, type, choices, created_at";

export const view = (r: DefRow): FieldDefinition => ({
  id: r.id,
  object: r.object,
  key: r.key,
  label: r.label,
  type: r.type,
  choices: r.choices,
  createdAt: r.created_at.toISOString(),
});

export async function createDefinition(
  tx: Pick<pg.PoolClient, "query">,
  workspaceId: string,
  input: DefinitionInput,
): Promise<FieldDefinition> {
  const r = await tx.query<DefRow>(
    `insert into custom_field_definitions (workspace_id, object, key, label, type, choices)
     values ($1, $2, $3, $4, $5, $6) returning ${COLUMNS}`,
    [workspaceId, input.object, input.key, input.label, input.type, input.choices],
  );
  const row = r.rows[0];
  if (!row) throw new Error("definition was not stored");
  return view(row);
}
