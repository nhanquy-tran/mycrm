# Ship hosting and Microsoft before more AI

Research report · 11 December 2026 · Margince (public sources only) against mycrm as built (P0 + P1, repo HEAD 2e1becd)

Margince's real lead over mycrm is not its AI. It is reach and selling breadth. It captures Gmail, Microsoft 365 and IMAP mail, both calendars, WhatsApp, Telegram and Slack/Teams channels. It also has quotes, deal rooms, a forecast, analytics, booking links, webhooks and full GDPR request tooling ([Capture help](https://margince.com/help/capture/); [Help index](https://margince.com/help/)). mycrm today only works on Gmail and Google Calendar, only self-hosted, with no payment provider, so most of its target buyers cannot use it yet (`docs/build-plan.md` §10; `docs/architecture.md` §3). On the AI trust layer, mycrm is level or ahead. It shows a confidence score, has memory with validity windows, lets admins set autonomy per kind of action, and adds fields by description. Margince documents none of these. The ten next features, ranked, therefore start with access, not intelligence: hosted go-live, Microsoft 365, sending that actually works, self-serve payment and GDPR basics. Agent widgets, integrations, IMAP and dashboards come after. Most of the top five wait on owner actions (#30, #18, the `gmail.send` scope, a payment provider), so the owner's queue, not the factory, sets the pace. The 9 Dec view of Margince also needs correcting in seven places, because part of it came from reading Margince's source code, which ADR-0003 now forbids.

## Method: public facts only, with the 9 Dec view corrected

This report uses three notes from 11 Dec 2026. The first is a Margince inventory built only from margince.com, its help centre (handbook v1.0.2, 28 Nov 2026) and its news page; no repository content was opened. The second is a mycrm inventory from the repo's specs, ADRs and build logs. The third is a review of SMB buying evidence. Every Margince fact is a **vendor claim**. No independent reviews, G2 listing or press coverage of Margince exist yet ([Margince news](https://margince.com/news/)). "Shipped" below means the v1.0.2 handbook describes it as working. "Claim" means only marketing says so.

The only public change since GA (18 Nov) is the v1.0.2 release on 28 Nov. There is no public changelog, and nothing dated after 9 Dec was found ([Install](https://margince.com/install/); [News](https://margince.com/news/)).

### Where the 9 Dec view changes

| 9 Dec statement | Public view, 11 Dec | Change |
|---|---|---|
| Margince ships MCP Apps widgets | Not documented. Only ready-made prompts and confirmation forms ([Agents help](https://margince.com/help/agents-and-passports/)) | Drop. Widgets are now an open lead for mycrm |
| Duplicates are merged with a stated reason | Duplicates are flagged; nothing merges automatically ([Capture help](https://margince.com/help/capture/)) | Weaker than stated |
| Meeting notes link to the transcript minute | Homepage claim only; handbook does not say so ([Meetings help](https://margince.com/help/meetings-and-booking/)) | Downgrade to claim |
| Forecast is evidence-backed with locked snapshots | Snapshots and a recorded manager's call are shipped. The Commit / Best case categories appear only on the homepage ([Analytics help](https://margince.com/help/analytics/)) | Partly confirmed |
| Azure OpenAI is a built-in provider | Not on the help page's provider list ([Which AI](https://margince.com/help/which-ai-you-can-use/)) | Downgrade to claim |
| Code size, ~375 tables, 39 AI tasks, Claude trailers, licence history | Came from the repository | Drop. Cannot be used under ADR-0003 |
| Margince is narrow (capture, evidence, forecast) | It is broad: offers, deal rooms, booking links, web forms, card scanning, WhatsApp/Zalo/Telegram, Slack/Teams channels, analytics, goals, webhooks, GDPR suite ([Help index](https://margince.com/help/)) | Wider than stated |

The verdict from 9 Dec still holds. Margince is self-hosted only, with no vendor SaaS ([FAQ](https://margince.com/faq/)). It suits regulated mid-market firms better than first-time small buyers. What changes is the gap list: Margince's selling breadth is larger than the 9 Dec reports showed.

## Margince leads on reach and selling breadth, mycrm on the trust layer

The table groups features by area. "Both" means each product has a working version, not that they are equal. mycrm statuses come from `docs/product/feature-map.yml` and `openspec/specs/*/spec.md`.

| Area | Margince (public) | mycrm (as built) | Status |
|---|---|---|---|
| **Capture** | Gmail, Microsoft 365, IMAP mail ([Capture](https://margince.com/help/capture/)) | Gmail only. M365 not built (#18); IMAP planned | Margince-only (M365, IMAP) |
| | Held queue, exclusions, fail closed when AI is down | Held queue, exclusions, fail closed (CAP-01..85) | Both |
| | Google and Microsoft calendars | Google Calendar only | Margince-only (Microsoft) |
| | Google Meet notes and transcripts, linked automatically | Uploaded files: Meet/Teams WebVTT, Fireflies, Granola (MTG-01..08) | Both, different sources |
| | WhatsApp Business and Zalo, read-only ([WhatsApp/Zalo](https://margince.com/help/connecting-whatsapp-and-zalo/)); Telegram and personal chat filing ([Chat accounts](https://margince.com/help/chat-accounts/)) | None | Margince-only |
| | Slack/Teams channel linked to a record, with AI summaries ([Chat channels](https://margince.com/help/chat-channels/)) | None | Margince-only |
| | Web form to lead; business-card photo to contact; vCard ([Records](https://margince.com/help/records/)) | None | Margince-only |
| | Own meeting recorder | None | Neither |
| **Records** | Contacts, companies, leads, deals, projects | Contacts, companies, deals, tasks, notes | Margince-only (leads, projects) |
| | Custom fields (8 types), no custom objects | Custom fields (4 types), no custom objects | Both (fields); neither (objects) |
| | Duplicate flags, nightly check, no auto-merge | Rules-only merge suggestions with scores (ENT-50..55) | Both |
| | Board and table; AND/OR filters on any field; natural-language filter; shared live lists ([Lists](https://margince.com/help/lists-filters-and-views/)) | Board and table; filters on 3 fixed keys; private saved views (REC-50..54) | Margince deeper |
| | Bulk edit up to 500 records with undo | Batch approve in the inbox only | Margince-only |
| | Relationship paths, quiet-company re-engagement | None | Margince-only |
| **Selling** | Products and quotes as PDF, multi-currency, tax by country ([Offers](https://margince.com/help/offers-and-products/)) | None | Margince-only |
| | Deal rooms (buyer portal) ([Deal Rooms](https://margince.com/help/deal-rooms/)) | None | Margince-only |
| | Composer, signatures, scheduled send, unsubscribe in sales mail | Approved send via Gmail outbox; blocked until `gmail.send` is granted (DEC-60..79) | Both, mycrm partial |
| | Booking links, personal and team ([Meetings](https://margince.com/help/meetings-and-booking/)) | None | Margince-only |
| | Forecast with manager's call and snapshots; analytics tabs; goals and scorecard ([Analytics](https://margince.com/help/analytics/)) | "Explain this number" on pipeline total only (ASK-20..29) | Margince-only |
| | Sequences, open/click tracking, e-signature | None | Neither |
| **AI** | Every AI change linked to a source, with undo | Evidence ledger enforced by a DB constraint, "why?" popover, value history (EVD-01..58) | Both |
| | Confidence used only to trigger a sender question | Confidence on every value; below 0.75 goes to review (EVD-40..49) | mycrm-only |
| | One global mode: ask first or act and report ([Handbook](https://margince.com/help/margince-handbook.md)) | Four levels per action class, external send capped at suggest (DEC-01..17) | mycrm finer |
| | Corrections persist; writing voice | Memory with validity windows, "as of", contradictions retire; playbook; weekly review (MEM-*) | mycrm-only (memory) |
| | Morning brief, meeting prep, follow-up drafts, commitment detection, knowledge-set Q&A ([What the AI does](https://margince.com/help/what-the-ai-does/)) | Daily brief page, follow-up drafts, Ask with citations | Margince broader |
| | None documented | Add a field by description, preview on 5 records, backfill as one proposal (CUS-20..38) | mycrm-only |
| | Bring your own model, per-task model choice, monthly AI allowance | Bring your own key, Ollama preset, budget cap with step-down, egress log (AIR-*) | Both |
| | No public eval set | Golden set of 100, adversarial set, nightly live eval (SAF-20..44) | mycrm-only |
| **Agents** | MCP and REST; per-user passports with 5 scopes, expiry, daily limits ([Agents](https://margince.com/help/agents-and-passports/); [Allowances](https://margince.com/help/agent-allowances/)) | MCP and REST; personal tokens with 4 scopes; agents cannot approve (AGT-*) | Both; Margince deeper (expiry, quotas, full REST) |
| | Webhooks with signing, retry, replay; Zapier via catch hook ([Webhooks](https://margince.com/help/sending-events-to-other-tools/)) | None | Margince-only |
| | MCP OAuth, MCP Apps widgets | Neither built | Neither |
| **Admin and compliance** | Google and Microsoft sign-in; 2FA; custom roles; group-to-role mapping ([Roles](https://margince.com/help/roles-and-permissions/)) | Google sign-in only; 3 fixed roles | Margince-only (Microsoft, 2FA, custom roles) |
| | Append-only audit, reads logged | Append-only audit of writes, Team CSV export (WSP-80..94) | Both |
| | Consent, erasure, access requests, legal holds, retention rules, jurisdiction rules ([Retention](https://margince.com/help/retention-exports-and-deletion/); [Compliance](https://margince.com/help/compliance/)) | Cascade deletes and fixed retention windows; no request tooling | Margince-only |
| | List export; whole-company export has no button; backups not documented | No workspace export; backups not set up | Neither (full export) |
| **Platform** | Self-hosted only; PWA on mobile; UI in EN, DE, VI | Self-hosted single workspace; multi-tenant code not deployed (#30); web only | Neither hosted |
| | CSV import (15,000 rows); HubSpot migration as a paid service ([Importing](https://margince.com/help/importing-data/)) | CSV with Pipedrive/HubSpot templates (20,000 rows), dry run, 7-day undo; live read-only HubSpot sync (IMP-*) | Both; mycrm stronger |
| **Commercial** | $29 per acting seat, free viewers, 14-day trial ([Pricing](https://margince.com/pricing/)) | Free/Pro/Team set by operator CLI; unlimited people; no payment provider | mycrm has a free tier; neither self-serve paid |

### mycrm's advantages to keep

Six things are mycrm-only or clearly stronger, on public evidence. A **confidence score on every AI value**, with a review threshold. **Memory with validity windows** that retires old facts instead of overwriting them. **Autonomy per action class**, where Margince documents one global switch. **Fields added by description** and backfilled from evidence. A **free tier with unlimited people**, where Margince has only a 14-day trial. **Self-serve migration**: Pipedrive and HubSpot templates plus live HubSpot sync, against Margince's HubSpot service project. The published eval sets are an internal strength. They become a selling point only if mycrm publishes the results. These match what buyers ask for. Only 4% of US businesses let AI send without review ([Textmagic](https://www.textmagic.com/blog/ai-business-communication-survey/)). 59% of professionals prefer "reads automatic, writes approved" ([Nylas](https://www.nylas.com/agentic-ai-report-h2-2026/)). Keep these features and put them in the marketing. Do not trade them away for breadth.

### Items marked done that are only partial

The feature map overstates breadth in nine places. Each one should be reopened or relabelled (`docs/product/feature-map.yml`; `docs/build-log/2026-12-09-days-3-5.md`; `docs/build-log/2026-12-10-p1.md`).

| Item | Marked | Reality |
|---|---|---|
| US-0101 Sign up with Google or Microsoft | done | Google only (WSP-10..31) |
| US-1001 / US-1003 Add a field or object | done | Fields only; objects out of scope |
| US-1201 Agents over MCP with sign-in | done | Personal tokens; OAuth deferred, needs an ADR |
| US-0104 Hosted or self-hosted | done | Self-host only; hosted held by #30 |
| Outbound send (DEC-60..79) | done | Fails `scope_missing` until `gmail.send` is on the consent screen. Not confirmed since 9 Dec |
| Low-confidence review (EVD-40..49) | done | API only; no review page in `apps/web/src` |
| Customisation preview and backfill | done | Contact fields only (CUS-32) |
| Ask with citations and exclusions | done | Can still cite facts drawn from an excluded sender's mail (logged privacy gap) |
| Plans, Team tier | done | No payment provider; the planned Team SSO is not built |

Two more items from the plan were dropped quietly: the model step for unclear duplicate pairs (ENT-31 is rules-only) and the LLM judge for "does the evidence support the value" (SAF judges injection only). Inference: none of these is a hidden defect, but the walk-through (O7) has not run with a real mailbox. So "done" means "tested in replay", not "seen working".

## Access blocks the target buyer, so close those gaps first

The target buyer is a first-time small business with 2–50 people, outside the US, on Google or Microsoft 365, wanting trust and a low price. The evidence says these buyers switch over fit and ease, not AI. In G2's 2026 review set, capability fit drove **30.9%** of switches and ease of use **26.7%**. Price followed at 14.6%, integrations at 10.0%, AI at 7.4% and reporting at 5.5% ([G2 CRM Migration Report](https://learn.g2.com/crm-migration)). Small businesses switch most often (**29.5%** had changed CRM). **64%** of them go live in under a month, and only 18.7% use outside help ([G2](https://learn.g2.com/crm-migration)). A product that needs a server, or does not read the buyer's mailbox, fails the fit test before the AI is ever seen.

Microsoft matters most outside the US. Among 80,361 European company domains, mail pointed to Microsoft 365 for **25.2%** and Google Workspace for **12.6%**. Another **48.3%** used European-operated mail servers ([CipherCue](https://ciphercue.com/blog/europe-email-microsoft-google)). This is a vendor blog without a size split, so treat it as direction, not share. Inference: a Gmail-only CRM reaches perhaps a third of the European buyers that a Microsoft-plus-IMAP CRM would. AI-native rivals treat Outlook as standard ([MarTech Edge on Lightfield](https://martechedge.com/news/lightfield-targets-salesforce-customers-with-enterprise-crm-launch)).

### Gaps worth closing

Hosting, Microsoft 365 mail, calendar and sign-in, and IMAP close the access gap. Working send, and later approved-draft sequences, close the "can I email from it" fit gap. Basic GDPR requests (access, erasure, consent) and a full workspace export are needed for EU trust; Margince also lacks an export button, so this is a chance to lead. Webhooks with Zapier/Make, and a Slack or Teams digest of the brief and inbox, cover the 10% of switches driven by integrations. Basic dashboards and a pipeline report cover reporting. Web forms to leads and booking links are cheap lead-capture parity. MCP OAuth and widgets would make mycrm the first of the two in Claude and ChatGPT. Attio and Pipedrive moved there in H2 2026 ([Attio changelog](https://attio.com/changelog/2026); [BusinessWire on Pipedrive MCP](https://www.businesswire.com/news/home/20260630723066/en/Pipedrive-Launches-Native-MCP-Server-Bringing-CRM-Workflows-Directly-Into-AI-Assistants)). WhatsApp read-only capture matters for APAC and Latin American buyers, but it comes later.

### Gaps to ignore for now

Deal rooms, the forecast with manager's call, goals and scorecards, partner commission, territories and legal review requests serve mid-market sales teams with managers. That is Margince's buyer, not mycrm's. The projects record type, invoices and customer payments belong to services firms with finance access; they are out of scope. The jurisdiction engine, works-council switches and group-to-role mapping are compliance depth for German and Vietnamese mid-market firms. Zalo and Telegram capture are tied to Margince's Vietnam market. Custom objects are high effort; no source shows small buyers asking for them, and fields by description covers most needs. Quotes and PDF offers are real value for services firms, but they are a large build. Park them until buyers ask. Business-card scanning is cheap. It is still a nice-to-have, not a blocker.

## Ten next features, ranked by what unblocks buyers

Size is the author's estimate in factory terms: **S** ≈ under 10 items, **M** ≈ 10–25, **L** ≈ over 25. Phase "P2 now" means start in the next build round. "Later" means after the P2 core ships.

| # | Feature | Why (evidence) | Size | Depends on | Owner-held blocker | Phase |
|---|---|---|---|---|---|---|
| 1 | **Hosted multi-tenant go-live**, with backups and deployment records | No-admin buyers need a URL; 64% of SMB switchers go live in under a month, mostly alone ([G2](https://learn.g2.com/crm-migration)). Margince has no SaaS, so this is the clearest edge (FAQ) | L | Non-superuser DB role (H1), secrets store (H2), multi mode already in code | **#30** hosting gate; host choice (ADR-0001); Google app verification for Gmail scopes | P2 now |
| 2 | **Microsoft 365 mail, calendar and sign-in** | Microsoft leads Google ~2:1 on EU company domains ([CipherCue](https://ciphercue.com/blog/europe-email-microsoft-google)); Margince ships it ([Capture](https://margince.com/help/capture/)); fixes US-0101 and US-0201 | L | Capture engine, held queue; no Graph code exists | **#18** Microsoft (Entra) OAuth app; a test tenant | P2 now |
| 3 | **Sending that works end to end**: `gmail.send`, then Graph send, plus scheduled send and signatures | "Send from the CRM" is basic fit; buyers want drafts they approve ([Nylas](https://www.nylas.com/agentic-ai-report-h2-2026/)). Today sends fail closed | S (Gmail) / M (with Graph) | #2 for Graph send | **`gmail.send`** on the consent screen; covered by Google verification | P2 now |
| 4 | **Self-serve sign-up and payment** | Price is 14.6% of switches ([G2](https://learn.g2.com/crm-migration)); the free tier only converts if upgrading needs no operator | M | #1; plans and entitlements exist (PLN-*) | **Payment provider** choice | P2 now, after #1 |
| 5 | **GDPR basics and full export**: access export, erasure with proof, consent per purpose, settable retention, workspace export; fix the Ask provenance gap | EU buyers expect it, and a hosted service needs it; Margince ships it ([Retention](https://margince.com/help/retention-exports-and-deletion/)) but has no export button | M | Evidence and quote deletion exist (ADR-0004) | None in code; legal text for a DPA when hosted | P2 now |
| 6 | **Finish the partials**: review-queue page, preview/backfill on all objects, Salesforce CSV template, wider REST coverage | Cheap; turns "done" into true; Pipedrive and Salesforce are top switch sources ([G2](https://learn.g2.com/crm-migration)) | S–M | None | None | P2 now |
| 7 | **MCP OAuth sign-in and widgets in Claude/ChatGPT** | Rivals moved into assistants in H2 2026 ([Attio](https://attio.com/changelog/2026); [Pipedrive](https://www.businesswire.com/news/home/20260630723066/en/Pipedrive-Launches-Native-MCP-Server-Bringing-CRM-Workflows-Directly-Into-AI-Assistants)); Margince documents neither | M | #1 for a public endpoint | **ADR** for MCP OAuth (owner approval) | P2, second half |
| 8 | **Webhooks, Zapier/Make, and a Slack or Teams daily digest** | Integrations drive 10% of switches ([G2](https://learn.g2.com/crm-migration)); Margince ships signed webhooks ([Webhooks](https://margince.com/help/sending-events-to-other-tools/)) | M | Audit events; brief and inbox exist | Slack/Teams app registration for a listed app (optional) | P2, second half |
| 9 | **IMAP capture** | ~48% of EU domains use European mail hosts ([CipherCue](https://ciphercue.com/blog/europe-email-microsoft-google)); Margince ships it | M | Capture engine; send over SMTP is separate | O7-style test mailbox | Later (P3) |
| 10 | **Basic dashboards and a pipeline report**, with "explain this number" on each card | Reporting is 5.5% of switches ([G2](https://learn.g2.com/crm-migration)); Margince has explained report cards ([Analytics](https://margince.com/help/analytics/)) | M | ASK-20..29 pattern | None | Later (P3) |

Just below the line: web forms to leads and booking links (S each, no blockers); a PWA manifest for mobile (S); approved-draft sequences (M, after #3); WhatsApp read-only capture (M, needs a Meta business account); and an own meeting recorder (L). Rivals now bundle recorders for free, so the recorder is parity, not premium ([The Agentic Review on Pipedrive Nova](https://theagenticreview.com/articles/2026-09-18-pipedrive-ships-nova-an-ai-meeting-agent-that-briefs-records-and-updates-crm-for/)).

### Why this order

Items 1 and 2 come first because without them no target buyer can start. Inference: the evidence shows they are the two largest blockers, but no source measures them directly. G2 does not split "fit" into mail provider or hosting. Item 3 is small and makes the follow-up drafts, an existing feature, actually useful. Items 4 and 5 turn a hosted trial into a business an EU customer can sign. Item 6 is cheap and restores honest "done" flags. Items 7 and 8 build on the existing MCP server and audit stream for low cost and visible gain. IMAP and dashboards matter, but fewer buyers need them on day one.

There is a fair counter-argument. Items 1 to 4 are mostly owner-held. A factory waiting on them could instead build 6, 7, 8 and 10 now. The answer is to do both. Start 6 and 8 at once; they need no owner action. Write the Microsoft capture code against recorded Graph fixtures while the Entra app waits. Then raise the four owner actions as one batch, because together they gate about 70% of the ranked value (author's estimate).

## Conclusion

The 9 Dec reports framed the race as trust against trust: evidence, memory and autonomy. On public facts, that race is roughly won. mycrm matches Margince's evidence and audit and goes past it on confidence, memory, per-class autonomy and fields by description. The open race is now plain reach: a URL, a Microsoft mailbox, a working Send button and a way to pay. Margince's biggest weakness, self-hosting only, is also mycrm's biggest opportunity. But mycrm is not hosted yet either, so the opportunity is untaken.

Two cautions. Every Margince fact here is vendor-written, with no reviews to test it. Several homepage claims are missing from the handbook. And no source isolates how often Microsoft, mobile or sequences block a small-business purchase, so the ranking rests on inference from G2's broad switch reasons. The cheapest way to test the ranking is the owner's day-5 walk-through with a real mailbox. A first hosted cohort with Microsoft 365 users would test it next.
