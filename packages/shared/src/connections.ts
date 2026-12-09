export type MailboxConnectionView = {
  provider: "google";
  accountEmail: string;
  scopes: string[];
  status: "active" | "error";
  connectedAt: string;
};
