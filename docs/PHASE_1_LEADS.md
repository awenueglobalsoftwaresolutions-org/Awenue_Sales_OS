# Phase 1 — Leads section reorganization

## What changed
- **Leads page now has two tabs:** *Overview* (new, default) and *All leads* (the existing list, unchanged). Links from the dashboard such as `/leads?status=qualified` and `/leads?new=1` still open the list.
- **Lead overview** shows 14 metrics: total, new, unassigned, assigned, contacted, interested, follow-ups due today, overdue follow-ups, meetings scheduled, qualified, converted, lost, possible duplicates, unverified contacts.
- **Filters:** created date range, source, industry, city, country, assigned employee, status, priority, company size.
- **Every number is calculated in the database** by `lead_overview()` from the leads the signed-in person may see (row level security applies, so representatives see their own numbers and managers/admins see more).
- **Live:** the overview refreshes when leads or tasks change, when Supabase Realtime is enabled for the project (migration `0022` publishes the two tables).
- **Honest gaps:** *Interested* and *Unverified contacts* show "Not tracked yet". They need the pipeline statuses (Phase 5) and contact verification fields (Phase 2). They are not shown as zero.

## Definitions
- Follow-ups due / overdue: open tasks of type follow-up, phone call or email, linked to a lead in the filtered set, due today / before today.
- Meetings scheduled: open meeting tasks linked to a lead, due today or later.
- Possible duplicates: leads that share a phone number (punctuation ignored) with another lead the person can see.

## Files
- New: `supabase/migrations/0022_lead_overview.sql`, `supabase/tests/lead_overview.test.mjs`, `src/components/leads/LeadOverview.jsx`
- Changed: `src/pages/Leads/LeadsPage.jsx`, `src/services/leads.js`, `package.json`

## Database
- Function `lead_overview(...)` (security invoker). No tables changed. Realtime publication for `leads` and `tasks`, only if the publication exists.
- Rollback: `drop function public.lead_overview(date, date, text, text, text, text, uuid, text, text, text);`

## Not changed
The lead list, lead form, CSV tools, website sync, lead detail page, conversion, and all other modules.

## Remaining for the next phase
Phase 2: company and contact fields, lead qualification, duplicate detection and merge, import preview.
