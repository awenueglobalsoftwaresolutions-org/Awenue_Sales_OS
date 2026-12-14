-- Safe, idempotent performance indexes for core CRM queries
-- Preserves all existing data, constraints, and RLS policies.

CREATE INDEX IF NOT EXISTS idx_leads_status_created_at
  ON public.leads (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_deals_stage_created_at
  ON public.deals (stage, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_projects_status_created_at
  ON public.projects (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_activities_created_at
  ON public.activities (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_tickets_status_created_at
  ON public.support_tickets (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_invoices_status_due_date
  ON public.invoices (status, due_date ASC);
