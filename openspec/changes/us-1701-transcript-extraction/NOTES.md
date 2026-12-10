## Docs to update
- `docs/decisions/0013-transcripts.md`: change the last Decision bullet to "Quotes taken from a transcript (evidence, review items, proposals) are deleted with it; a proposal citing a transcript holds no transcript text in its payload, and facts keep only their value, never the quote."
- `docs/product/feature-map.yml` F-17: fact extraction from transcripts is delivered by #337.

## Order of merging
`us-1701-timeline-summaries`, `source-removed-payloads` and `source-removed-quotes` also touch `app.ts` or `memory/handler.ts`. Merge #304 and #287 first and recheck Touches before building.

## Deviation from the issue
The issue lists a memory-owned trigger on `memory_facts`. No such table exists and `facts` holds no quote (it points at `field_values`, deleted by MTG-21), so the trigger and migration are dropped; MTG-48 tests the outcome instead. The lead should confirm.
