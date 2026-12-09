# ADR-0010: Append-only audit log

Status: accepted (lead, 2026-12-09; from the #10 spec)

## Decision
- One table `audit_events`, owned by the `audit` capability. The app role may only select and insert; triggers refuse update, delete and truncate for every role, the owner included.
- A trigger on every workspace table writes an event for each insert, update and delete, with the actor kind (person, agent, system), the actor id, the table, the row id and the names of the changed columns. Values are never stored (ADR-0004 keeps value history where it matters).
- A write by the app role with no actor set in the transaction fails and rolls back, so no write is anonymous.
- A check fails CI when a workspace table has no audit trigger.
