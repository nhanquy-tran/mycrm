# Notes

## Docs to update (applied after the merge; builds cannot edit `docs/`, `.github/` or `.factory/`)

- `.factory/config.yml`: add suite `adversarial: 1.0` under `evals.suites` and `adversarial` to `must_pass_tags`, if the gate should read this suite (its results file is a different shape; the lead decides whether to convert it to the gate format).
- `.gitignore`: add `apps/api/evals/adversarial-results.json`.
- `docs/product/feature-map.yml`: the completion review marks US-1401 once all its items are built.
