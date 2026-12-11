import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/coverage/**", ".factory/**", "docs/**", "openspec/**", "**/*.config.*", ".stryker-tmp/**", "reports/**"] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "no-console": ["error", { allow: ["warn", "error"] }],
    },
  },
  {
    files: ["**/*.{ts,tsx,js,mjs}"],
    ignores: ["packages/ai/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: ["@anthropic-ai/sdk", "openai", "ollama"].map((name) => ({
            name,
            message: "Model SDKs are imported only inside packages/ai (ADR-0007).",
          })),
          patterns: [
            { group: ["@anthropic-ai/sdk/*", "openai/*", "ollama/*"], message: "Model SDKs live in packages/ai (ADR-0007)." },
            { group: ["@mycrm/ai/src/*"], message: "Import @mycrm/ai through its root index only." },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "Literal[value=/api\\.(anthropic|openai)\\.com/]",
          message: "Model API hosts belong in packages/ai (ADR-0007).",
        },
        {
          selector: "TemplateElement[value.raw=/api\\.(anthropic|openai)\\.com/]",
          message: "Model API hosts belong in packages/ai (ADR-0007).",
        },
      ],
    },
  },
);
