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
