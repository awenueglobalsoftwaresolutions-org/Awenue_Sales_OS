# Phase 2 — Central service management

## Delivered

- A dedicated **Service management** page reuses the existing `services` catalogue and supports company and third-party service records.
- Company records capture the service name, short invoice description, long internal description, category, keywords, pricing model, selling price, tax, and (for authorized managers) internal cost.
- Providers and third-party plans capture provider and official pricing URLs, procurement and client prices, setup and recurring charges, billing cycle, tax, usage notes, internal notes, and price verification.
- Pricing changes are recorded in append-only history. Prices older than 90 days and unverified prices are flagged.
- Invoice service search stays server-side and limited. It searches service titles, descriptions, categories, keywords, provider names, and plan names, then returns invoice-safe title, short description, client price, tax, currency, and verification status.
- Existing invoice selection snapshots the values used at entry. Internal provider costs, internal service costs, and margins are not returned by invoice search.
- Sales roles can browse the public catalogue and client prices. Only users with `services.manage` can read or edit procurement costs, internal notes, and price history.

## Database rollout

Apply `supabase/migrations/0027_service_catalogue_access.sql` after `0024_service_catalogue.sql` and `0025_invoice_entry.sql`. It tightens catalogue read policies, adds safe catalogue views for service viewers, adds initial-price history, and replaces invoice search with a workspace-scoped function that returns client-facing fields only.

No existing service, invoice, or payment rows are deleted or rewritten. The migration does not create sample data.

## Remaining in the master prompt

Phase 2 covers the centralized catalogue and provider plan management. Client-specific subscription prices, approval of price changes against agreements, and recurring invoice generation belong to the later subscription phase.
