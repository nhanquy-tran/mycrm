Depends on: none
Touches: meetings

# US-1701: Transcript readers for Google Meet, Teams, Fireflies and Granola exports

## Why
Meeting transcripts must reach the CRM before they can be summarised. This change adds the pure readers that turn exported files into segments. Later changes add upload, storage and summaries.

## What changes
- New capability `meetings` in `apps/api/src/capabilities/meetings`.
- `readTranscript` detects the format and returns segments `{speaker, start_seconds, text}` plus a `skipped` count, or an error.
- Formats: WebVTT (Google Meet and Teams), the Fireflies JSON export, Granola markdown or plain text with timestamps.
- Unknown formats are refused with `unsupported_format`. Files over 5 MB are refused with `file_too_large`. Malformed lines are skipped and counted.

## Out of scope
- Teams `.docx`, live API connectors, upload route, storage, summaries, linking to a meeting.
- No table, no migration, no route, no model call.
