import type pg from "pg";
import { evidenceTx } from "../evidence";

// Where the kept record has no value yet, the dropped record's value moves to it and stays locked for the person who typed it.
export async function moveCustomValues(client: Pick<pg.PoolClient, "query">, object: string, fromId: string, toId: string): Promise<void> {
  const moved = await client.query<{ key: string; value: string; updated_by: string; workspace_id: string }>(
    `with moved as (
       update custom_field_values v set record_id = $3
       from custom_field_definitions d
       where v.definition_id = d.id and d.object = $1 and v.record_id = $2
         and not exists (select 1 from custom_field_values k where k.definition_id = v.definition_id and k.record_id = $3)
       returning v.definition_id, v.value, v.updated_by, v.workspace_id
     )
     select d.key, moved.value, moved.updated_by, moved.workspace_id
     from moved join custom_field_definitions d on d.id = moved.definition_id
     order by d.key`,
    [object, fromId, toId],
  );
  const evidence = evidenceTx(client);
  for (const row of moved.rows) {
    await evidence.recordPersonEdit(
      row.workspace_id,
      { recordTable: object, recordId: toId, field: `custom.${row.key}`, value: row.value },
      { kind: "person", id: row.updated_by },
    );
  }
}
