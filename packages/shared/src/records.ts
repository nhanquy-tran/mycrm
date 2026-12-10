export type CustomFieldObject = "contacts" | "companies" | "deals";
export type CustomFieldType = "text" | "number" | "date" | "choice";

export type FieldDefinition = {
  id: string;
  object: CustomFieldObject;
  key: string;
  label: string;
  type: CustomFieldType;
  choices: string[] | null;
  createdAt: string;
};

export type CustomValue = FieldDefinition & { value: string | null };

export type CompanyView = {
  id: string;
  name: string;
  domain: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ContactView = {
  id: string;
  companyId: string | null;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  title: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PipelineStageView = {
  id: string;
  name: string;
  position: number;
  createdAt: string;
  updatedAt: string;
};

export type DealView = {
  id: string;
  name: string;
  stageId: string | null;
  companyId: string | null;
  contactId: string | null;
  amount: string | null;
  createdAt: string;
  updatedAt: string;
};

export type SavedViewEntity = "contacts" | "companies" | "deals";

export type SavedViewView = {
  id: string;
  entity: SavedViewEntity;
  name: string;
  filters: { q?: string; companyId?: string; stageId?: string };
  createdAt: string;
  updatedAt: string;
};

export type TaskView = {
  id: string;
  title: string;
  dealId: string | null;
  contactId: string | null;
  companyId: string | null;
  dueAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type NoteView = {
  id: string;
  body: string;
  dealId: string | null;
  contactId: string | null;
  companyId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TimelineEntryView =
  | { kind: "mail"; id: string; at: string; sender: string; subject: string | null; snippet: string | null }
  | {
      kind: "meeting";
      id: string;
      at: string;
      summary: string | null;
      startsAt: string;
      endsAt: string;
      allDay: boolean;
      transcriptId?: string;
      pointCount?: number;
      points?: { text: string; cites: number[] }[];
    }
  | { kind: "note"; id: string; at: string; body: string }
  | {
      kind: "change";
      id: string;
      at: string;
      operation: "insert" | "update" | "delete";
      changedColumns: string[];
      actorKind: "person" | "agent" | "system";
      actorId: string | null;
    };
