# Notes

## Docs to update (applied after the merge; builds cannot edit `docs/`, `.github/` or `.factory/`)

- `.factory/config.yml`: `features.evals: true` and `evals: { command: "npm run eval", results: packages/ai/evals/results.json, golden: packages/ai/evals/golden, min_pass: 0.9, suites: { extraction: 0.9 }, must_pass_tags: [injection], nightly_runs: 3, secrets: [ANTHROPIC_API_KEY] }`.
- `.github/workflows/factory-evals.yml`: copy from the factory template.
- `.gitignore`: add `packages/ai/evals/results.json`.
- `docs/product/feature-map.yml`: US-1403 status, added by the completion review once built.
