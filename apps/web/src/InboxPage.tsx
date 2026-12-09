import type { WorkspaceRole } from "@mycrm/shared";
import type { ProposalsApi } from "./api";

type InboxPageProps = { role: WorkspaceRole; proposals: ProposalsApi; onDecided?: () => void };

export function InboxPage(props: InboxPageProps) {
  return <p>not implemented ({props.role})</p>;
}
