# AI evals

`npm run eval` runs the golden set (`golden/*.jsonl`, 100 cases) through the real `memory.extract` task and the AI router, scores precision and recall per task, and checks them against `thresholds.json`. `npm run eval:adversarial` runs the injection set in `adversarial/`.

| `EVAL_MODE` | What it does | Needs a key |
|---|---|---|
| `replay` (default) | Answers each call from `recordings/extract.json`; no network | no |
| `live` | Calls the provider; writes `results.json` | yes |
| `record` | Calls the provider and rewrites `recordings/extract.json` with its replies | yes |

## Provenance

Every recording says where it came from:

- `model`: written by record mode from a real provider reply, with `provider`, `model`, `recordedAt` and the provider's real token usage.
- `hand-written`: written by a person. The current golden recordings are all hand-written, so replay scores test the scorer and the router, not the model.
- `simulated-attack`: the adversarial recordings, which simulate a model that obeyed an injection so the guards can be tested.

Replay prints `eval: provenance scored=... model=... hand-written=... simulated-attack=...`, writes the same counts to `results.json`, and prints `eval: WARNING n/N recordings are hand-written; scores do not measure the model` while any scored case is not model-recorded. With `EVAL_REQUIRE_MODEL_RECORDINGS=1` that warning fails the run instead.

## Providers

`EVAL_PROVIDER` picks the provider for `live` and `record`. Each reads only its own key.

| `EVAL_PROVIDER` | Key | Other settings |
|---|---|---|
| `anthropic` (default) | `ANTHROPIC_API_KEY` | |
| `deepseek` | `DEEPSEEK_API_KEY` | `EVAL_MODEL` (default `deepseek-chat`), `EVAL_BASE_URL` (default `https://api.deepseek.com`) |
| `openai-compatible` | `EVAL_API_KEY` | `EVAL_BASE_URL` and `EVAL_MODEL` required |
| `ollama` | none | `EVAL_MODEL` required, `EVAL_BASE_URL` optional |

`EVAL_RUNS` (1-20, default 1) repeats each case in `live` and `record`; each run is one paid call per case.

## Recording the golden set

Recording costs one provider call per case (100 calls). Run it from the repo root:

```bash
EVAL_MODE=record EVAL_PROVIDER=deepseek DEEPSEEK_API_KEY=... npm run eval
```

Or with Anthropic:

```bash
EVAL_MODE=record EVAL_PROVIDER=anthropic ANTHROPIC_API_KEY=... npm run eval
```

Record mode writes what the model returned, never the expected answer, so cases the model gets wrong stay wrong in replay. Then:

1. Run `npm run eval` (replay) and check that the provenance line shows `model=100` and no warning.
2. A person reviews the diff of `recordings/extract.json`: the replies should look like model output (varied usage, quotes from the mail) and contain no secret or personal data beyond the golden inputs. If the scores fall below `thresholds.json`, fix the prompt or discuss the thresholds; do not edit recordings by hand.
3. Commit the recordings, then turn on `EVAL_REQUIRE_MODEL_RECORDINGS=1` for the eval in CI so hand-written recordings can no longer pass the gate.

A change to the task's prompt or rendering changes the recording keys, so replay fails with `missing_recording` until the set is recorded again.

## Scheduled live eval

`.github/workflows/eval-live.yml` runs `EVAL_MODE=live npm run eval` nightly with DeepSeek and on manual dispatch (inputs `provider` and `runs`). It reads `DEEPSEEK_API_KEY` or `ANTHROPIC_API_KEY` from the repo secrets, skips cleanly when the chosen secret is missing, writes the score lines to the run summary and uploads `results.json`.
