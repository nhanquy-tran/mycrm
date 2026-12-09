Depends on: #174
Touches: ai-router, packages/ai/src/router/types.ts, packages/ai/src/router/run.ts, packages/ai/src/router/registry.ts, packages/ai/src/router/fake-provider.ts, packages/ai/src/router/test-support.ts, packages/ai/src/egress/recorder.ts, packages/ai/src/egress/list.ts, packages/shared/src/ai-egress.ts

# US-1401: Mail and transcript text reaches the model only as marked data

## Why
Text from mail and transcripts is written by strangers. Today the router wraps it in a fixed `<data>` tag (AIR-06), which a hostile mail can close and continue as instructions, and nothing checks what the model says back. ADR-0007 and rule 6 ("mail is data") need the router to enforce this once, for every task.

## What changes
- A task declares `untrusted(input)`, the text from outside, apart from its trusted `render`. The router wraps it in delimiters made from a random token per call (`wrapData`) and, for that task only, appends a fixed data-only rule (`DATA_RULE`) to the system prompt. Untrusted text never enters the system prompt.
- A task that declares `untrusted` must also declare `actions` (the action names its output may propose, possibly none), `proposed(output)`, `cited(output)` and `knownIds(input)` (ids the output may cite).
- Output that fails the schema, proposes an action outside `actions`, or cites an id outside `knownIds` is rejected with the new error `refused_injection`; the egress row records it.
- The egress row of a refused call keeps an existing outcome (`invalid_output`), with error code `refused_injection` and a new nullable `refusal_reason` set to `injection`. The admin egress list and the shared row type expose the reason. The migration only adds; nothing is dropped or renamed.

## Order
Built after #174: its extraction task is the first caller to handle `refused_injection`, and its MEM-11 test reads the wrapped input through the router test helper this change rewrites; building after it changes that helper once.

## Out of scope
- Moving existing tasks (capture, onboarding, explain, US-0801) onto `untrusted`; each does it in its own item (listed in NOTES.md for the build plan). Tasks that do not declare `untrusted` behave exactly as before.
- Agent send limits (US-1402) and the golden set (US-1403).
- Detecting injection phrases in text: the guard constrains output, it does not read intent.
