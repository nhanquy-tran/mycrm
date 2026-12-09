# ADR-0005: Autonomy levels per action class

Status: accepted (2026-12-09)

## Decision
Every action an AI or agent can take belongs to one class: read, internal write, record create, merge, stage move, external send, delete, settings. Each class has a workspace level: `suggest` (goes to the decision inbox), `do_and_tell` (runs, shows in the inbox as done, undoable), `do_silently` (runs, logged), `off`.
Defaults: reads do_silently; internal writes and record creates do_and_tell; merges and stage moves suggest; external sends suggest; delete and settings off for agents.
External sends can never be set above `suggest` on the free plan, and recipients must be existing contacts (SAF).
One admission function decides every action: workspace, role, token scopes, autonomy level. Nothing bypasses it.
