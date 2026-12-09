import type { EvidenceApi } from "./api";

export type ValueHistoryPanelProps = {
  api: EvidenceApi;
  table: "contacts" | "companies";
  id: string;
  field: string;
  label: string;
};

export function ValueHistoryPanel(props: ValueHistoryPanelProps): never {
  throw new Error(`not implemented: ${props.field}`);
}
