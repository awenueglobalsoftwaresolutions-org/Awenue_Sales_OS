-- Performance indexes for high-traffic CRM queries in leads, deals, contacts,
-- tasks, activities, and invoices.
-- All statements use IF NOT EXISTS and avoid duplicating existing indexes.

-- ============================================================================
-- LEADS
-- ============================================================================
create index if not exists leads_workspace_created_idx
  on public.leads (workspace_id, created_at desc);

create index if not exists leads_workspace_status_created_idx
  on public.leads (workspace_id, status, created_at desc);

create index if not exists leads_workspace_assigned_idx
  on public.leads (workspace_id, assigned_to)
  where assigned_to is not null;

-- ============================================================================
-- DEALS
-- ============================================================================
create index if not exists deals_workspace_created_idx
  on public.deals (workspace_id, created_at desc);

create index if not exists deals_workspace_stage_created_idx
  on public.deals (workspace_id, stage, created_at desc);

create index if not exists deals_workspace_open_close_date_idx
  on public.deals (workspace_id, expected_close_date)
  where stage not in ('won', 'lost') and expected_close_date is not null;

create index if not exists deals_workspace_assigned_idx
  on public.deals (workspace_id, assigned_to)
  where assigned_to is not null;

-- ============================================================================
-- CONTACTS
-- ============================================================================
create index if not exists contacts_workspace_created_idx
  on public.contacts (workspace_id, created_at desc);

create index if not exists contacts_workspace_phone_idx
  on public.contacts (workspace_id, phone)
  where phone is not null;

-- ============================================================================
-- TASKS
-- ============================================================================
create index if not exists tasks_workspace_created_idx
  on public.tasks (workspace_id, created_at desc);

create index if not exists tasks_workspace_assigned_status_due_idx
  on public.tasks (workspace_id, assigned_to, status, due_date)
  where assigned_to is not null;

-- ============================================================================
-- ACTIVITIES
-- ============================================================================
create index if not exists activities_workspace_type_created_idx
  on public.activities (workspace_id, activity_type, created_at desc);

create index if not exists activities_workspace_user_created_idx
  on public.activities (workspace_id, user_id, created_at desc)
  where user_id is not null;

-- ============================================================================
-- INVOICES
-- ============================================================================
create index if not exists invoices_workspace_created_idx
  on public.invoices (workspace_id, created_at desc);

create index if not exists invoices_workspace_overdue_idx
  on public.invoices (workspace_id, due_date)
  where status in ('sent', 'partially_paid');
