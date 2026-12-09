import { defineTask, v, type TaskSpec } from "@mycrm/ai";

export type FillInput = { label: string; type: string; choices: string[]; subject: string; snippet: string };
export type FillRaw = { value: string | null; quote: string | null; confidence: number };
export type Filled = { value: string; quote: string; confidence: number };

export const fieldFill: TaskSpec<FillInput, FillRaw> = defineTask({
  name: "field-fill",
  tier: "mid",
  essential: true,
  autonomy: "read",
  egress: { dataClasses: ["mail_metadata"], purpose: "stub" },
  system: "stub",
  input: v.object<FillInput>({
    label: v.string(),
    type: v.string(),
    choices: v.array(v.string()),
    subject: v.string(),
    snippet: v.string(),
  }),
  render: (i) => i.snippet,
  output: v.object<FillRaw>({ value: v.nullable(v.string()), quote: v.nullable(v.string()), confidence: v.number() }),
  maxOutputTokens: 100,
});

export function parseFill(
  field: { type: string; choices: string[] | null },
  mail: { subject: string; snippet: string },
  raw: unknown,
): Filled | null {
  void [field, mail, raw];
  throw new Error("not implemented");
}
