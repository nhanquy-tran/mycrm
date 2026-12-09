import { defineTask, v, type TaskSpec } from "@mycrm/ai";
import type { ProposalHandler } from "../decisions";

// Stubs so the tests compile; the developer replaces both.
export const fieldDesign: TaskSpec<{ sentence: string }, unknown> = defineTask({
  name: "field-design",
  tier: "small",
  essential: true,
  autonomy: "read",
  egress: { dataClasses: ["crm_record"], purpose: "not implemented" },
  system: "not implemented",
  input: v.object<{ sentence: string }>({ sentence: v.string() }),
  render: (i) => i.sentence,
  output: () => ({ ok: false, path: "", reason: "not implemented" }),
  maxOutputTokens: 1,
});

export const settingsHandler: ProposalHandler = async () => {
  throw new Error("not implemented");
};
