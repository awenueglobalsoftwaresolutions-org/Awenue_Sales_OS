-- Billing Phase 6: Separate Service & Maintenance Audit Reminders (Module 6),
-- Billing Audit Reminders (Module 7), and Server-Side Automation Job Logs.

-- ============ 1. Permissions
insert into public.permissions (key, module, action) values
  ('maintenance.view', 'maintenance', 'view'),
  ('maintenance.manage', 'maintenance', 'manage'),
  ('billing_reminders.view', 'billing_reminders', 'view'),
  ('billing_reminders.manage', 'billing_reminders', 'manage')
on conflict do nothing;

insert into public.role_permissions (role_id, permission)
select r.id, p.key from public.roles r join public.permissions p on p.module = 'maintenance'
 where r.key in ('super_admin', 'admin', 'project_operations')
on conflict do nothing;

insert into public.role_permissions (role_id, permission)
select r.id, p.key from public.roles r join public.permissions p on p.module = 'billing_reminders'
 where r.key in ('super_admin', 'admin', 'billing_finance')
on conflict do nothing;

insert into public.role_permissions (role_id, permission)
select r.id, p.key from public.roles r join public.permissions p on p.key in ('maintenance.view', 'billing_reminders.view')
 where r.key = 'sales_manager'
on conflict do nothing;

-- ============ 2. Service & Maintenance Audit Reminders (Module 6)
create table public.maintenance_reminders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  project_id uuid references public.projects(id) on delete set null,
  subscription_id uuid references public.client_subscriptions(id) on delete set null,
  service_id uuid not null references public.services(id) on delete restrict,
  task_title text not null check (char_length(btrim(task_title)) between 1 and 200),
  task_description text check (char_length(task_description) <= 2000),
  due_date date not null,
  recurrence text not null default 'monthly' check (recurrence in ('weekly', 'monthly', 'quarterly', 'yearly', 'custom')),
  custom_interval_days int check (custom_interval_days is null or custom_interval_days > 0),
  assigned_to uuid references public.profiles(id) on delete set null,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  status text not null default 'pending' check (status in ('pending', 'in_progress', 'completed', 'overdue', 'cancelled')),
  notes text check (char_length(notes) <= 2000),
  last_completed_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index maintenance_reminders_ws_idx on public.maintenance_reminders (workspace_id, status, due_date);
create trigger set_updated_at before update on public.maintenance_reminders for each row execute function public.set_updated_at();
create trigger audit_row_change after insert or update or delete on public.maintenance_reminders for each row execute function public.audit_row_change('maintenance');

-- Enforce: Maintenance reminders can ONLY be created for services the client has an active subscription/agreement for.
create or replace function public.maintenance_reminders_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.client_subscriptions cs
     where cs.workspace_id = new.workspace_id
       and cs.organization_id = new.organization_id
       and cs.service_id = new.service_id
       and cs.status = 'active'
       and (new.subscription_id is null or cs.id = new.subscription_id)
  ) then
    raise exception 'Maintenance reminders can only be created for active subscribed or agreed services for this client.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger maintenance_reminders_guard before insert on public.maintenance_reminders for each row execute function public.maintenance_reminders_guard();

create table public.maintenance_reminder_logs (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  reminder_id uuid not null references public.maintenance_reminders(id) on delete cascade,
  completed_by uuid references public.profiles(id) on delete set null,
  completed_at timestamptz not null default now(),
  notes text check (char_length(notes) <= 1000)
);

-- ============ 3. Billing Audit Reminders (Module 7 — strictly separate)
create table public.billing_reminders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  invoice_id uuid references public.invoices(id) on delete set null,
  subscription_id uuid references public.client_subscriptions(id) on delete set null,
  service_id uuid references public.services(id) on delete set null,
  reminder_type text not null check (reminder_type in (
    'upcoming_recurring', 'monthly_maintenance', 'third_party_billing', 'provider_renewal',
    'invoice_due', 'unpaid_invoice', 'overdue_invoice', 'payment_verification',
    'payment_reconciliation', 'subscription_expiry', 'subscription_renewal'
  )),
  due_date date not null,
  lead_days int not null default 3 check (lead_days between 0 and 90),
  assigned_to uuid references public.profiles(id) on delete set null,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  status text not null default 'pending' check (status in ('pending', 'in_progress', 'completed', 'overdue', 'cancelled')),
  notes text check (char_length(notes) <= 2000),
  history jsonb not null default '[]'::jsonb,
  dedupe_key text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, dedupe_key)
);
create index billing_reminders_ws_idx on public.billing_reminders (workspace_id, status, due_date);
create trigger set_updated_at before update on public.billing_reminders for each row execute function public.set_updated_at();
create trigger audit_row_change after insert or update or delete on public.billing_reminders for each row execute function public.audit_row_change('billing_reminders');

-- ============ 4. Automation Job Runs (Server-side idempotency & failure log)
create table public.automation_job_runs (
  id uuid primary key default gen_random_uuid(),
  job_name text not null,
  run_key text not null unique,
  timezone text not null default 'Asia/Kolkata',
  status text not null default 'running' check (status in ('running', 'completed', 'failed')),
  invoices_generated int not null default 0,
  reminders_created int not null default 0,
  failures_count int not null default 0,
  failure_details jsonb not null default '[]'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

-- ============ 5. RLS
alter table public.maintenance_reminders enable row level security;
alter table public.maintenance_reminder_logs enable row level security;
alter table public.billing_reminders enable row level security;
alter table public.automation_job_runs enable row level security;

create policy maint_select on public.maintenance_reminders for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('maintenance', 'view')));
create policy maint_write on public.maintenance_reminders for all to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('maintenance', 'manage')))
  with check (workspace_id = (select public.current_workspace_id()) and (select public.can_do('maintenance', 'manage')));

create policy maint_logs_select on public.maintenance_reminder_logs for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('maintenance', 'view')));
create policy maint_logs_insert on public.maintenance_reminder_logs for insert to authenticated
  with check (workspace_id = (select public.current_workspace_id()) and (select public.can_do('maintenance', 'manage')));

create policy bill_rem_select on public.billing_reminders for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('billing_reminders', 'view')));
create policy bill_rem_write on public.billing_reminders for all to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('billing_reminders', 'manage')))
  with check (workspace_id = (select public.current_workspace_id()) and (select public.can_do('billing_reminders', 'manage')));

create policy job_runs_select on public.automation_job_runs for select to authenticated
  using ((select public.can_do('billing_reminders', 'view')) or (select public.can_do('settings', 'manage')));

-- ============ 6. Server-side Idempotent Runner
create or replace function public.run_scheduled_billing_and_reminders(p_run_date date default current_date, p_timezone text default 'Asia/Kolkata')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_key text := 'daily_billing_reminders_' || to_char(p_run_date, 'YYYY-MM-DD');
  v_job_id uuid;
  v_inv_count int := 0;
  v_rem_count int := 0;
  v_fail_count int := 0;
  v_failures jsonb := '[]'::jsonb;
  sub record;
  inv record;
begin
  -- Idempotency check: if already completed for this date, return cleanly
  if exists (select 1 from automation_job_runs where run_key = v_key and status = 'completed') then
    return jsonb_build_object('skipped', true, 'run_key', v_key);
  end if;

  insert into automation_job_runs (job_name, run_key, timezone, status)
  values ('daily_billing_and_reminders', v_key, p_timezone, 'running')
  on conflict (run_key) do update set status = 'running', started_at = now(), finished_at = null
  returning id into v_job_id;

  -- 1. Generate recurring draft invoices for active due subscriptions
  for sub in
    select id, workspace_id, organization_id, service_id, next_billing_date
      from client_subscriptions
     where status = 'active' and next_billing_date <= p_run_date
  loop
    begin
      perform public.generate_subscription_invoice(sub.id, sub.next_billing_date, null);
      v_inv_count := v_inv_count + 1;
    exception when others then
      v_fail_count := v_fail_count + 1;
      v_failures := v_failures || jsonb_build_array(jsonb_build_object('subscription_id', sub.id, 'error', sqlerrm));
    end;
  end loop;

  -- 2. Create deduplicated billing reminders for overdue invoices
  for inv in
    select id, workspace_id, organization_id, due_date, invoice_number
      from invoices
     where status in ('sent', 'partially_paid') and due_date < p_run_date and organization_id is not null
  loop
    insert into billing_reminders (workspace_id, organization_id, invoice_id, reminder_type, due_date, priority, status, notes, dedupe_key)
    values (inv.workspace_id, inv.organization_id, inv.id, 'overdue_invoice', inv.due_date, 'high', 'overdue',
            'Invoice ' || inv.invoice_number || ' is overdue.', 'overdue_inv_' || inv.id)
    on conflict (workspace_id, dedupe_key) do nothing;
    if found then v_rem_count := v_rem_count + 1; end if;
  end loop;

  -- 3. Mark overdue reminders
  update maintenance_reminders set status = 'overdue'
   where status in ('pending', 'in_progress') and due_date < p_run_date;
  update billing_reminders set status = 'overdue'
   where status in ('pending', 'in_progress') and due_date < p_run_date;

  update automation_job_runs
     set status = case when v_fail_count > 0 then 'failed' else 'completed' end,
         invoices_generated = v_inv_count,
         reminders_created = v_rem_count,
         failures_count = v_fail_count,
         failure_details = v_failures,
         finished_at = now()
   where id = v_job_id;

  return jsonb_build_object('job_id', v_job_id, 'invoices_generated', v_inv_count, 'reminders_created', v_rem_count, 'failures', v_fail_count);
end $$;
