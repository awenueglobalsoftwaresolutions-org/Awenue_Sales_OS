-- Billing Phase 5: Third-Party Service Billing, Client Subscriptions, Provider Payments & Custom Billing Periods (Modules 2 & 9)

-- ============ 1. Permissions
insert into public.permissions (key, module, action) values
  ('subscriptions.view', 'subscriptions', 'view'),
  ('subscriptions.manage', 'subscriptions', 'manage')
on conflict do nothing;

insert into public.role_permissions (role_id, permission)
select r.id, p.key from public.roles r join public.permissions p on p.module = 'subscriptions'
 where r.key in ('super_admin', 'admin', 'billing_finance')
on conflict do nothing;

insert into public.role_permissions (role_id, permission)
select r.id, 'subscriptions.view' from public.roles r
 where r.key in ('sales_manager', 'project_operations')
on conflict do nothing;

-- ============ 2. Client Subscriptions
create table public.client_subscriptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  project_id uuid references public.projects(id) on delete set null,
  service_id uuid not null references public.services(id) on delete restrict,
  provider_id uuid references public.service_providers(id) on delete set null,
  plan_id uuid references public.service_plans(id) on delete set null,
  setup_fee numeric(14, 2) not null default 0 check (setup_fee >= 0),
  setup_fee_billed boolean not null default false,
  setup_fee_invoice_id uuid references public.invoices(id) on delete set null,
  provider_cost numeric(14, 2) not null default 0 check (provider_cost >= 0),
  pricing_method text not null default 'cost_plus_percent'
    check (pricing_method in ('actual_cost', 'cost_plus_fixed', 'cost_plus_percent', 'custom_price')),
  margin_value numeric(14, 2) not null default 0 check (margin_value >= 0),
  agreed_client_price numeric(14, 2) not null check (agreed_client_price >= 0),
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  tax_rate numeric(5, 2) not null default 0 check (tax_rate between 0 and 100),
  billing_cycle text not null default 'monthly'
    check (billing_cycle in ('monthly', 'quarterly', 'half_yearly', 'yearly', 'usage_based', 'custom')),
  start_date date not null default current_date,
  next_billing_date date not null default current_date,
  renewal_date date,
  status text not null default 'active'
    check (status in ('active', 'paused', 'cancelled', 'expired', 'pending_renewal')),
  provider_payment_status text not null default 'unpaid'
    check (provider_payment_status in ('unpaid', 'paid', 'overdue')),
  client_payment_status text not null default 'unpaid'
    check (client_payment_status in ('unpaid', 'invoiced', 'paid', 'overdue')),
  pending_provider_cost numeric(14, 2) check (pending_provider_cost is null or pending_provider_cost >= 0),
  pending_client_price numeric(14, 2) check (pending_client_price is null or pending_client_price >= 0),
  price_change_status text not null default 'none'
    check (price_change_status in ('none', 'pending_approval', 'approved', 'rejected')),
  notes text check (char_length(notes) <= 2000),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index client_subs_ws_status_idx on public.client_subscriptions (workspace_id, status, next_billing_date);
create index client_subs_org_idx on public.client_subscriptions (organization_id);
create index client_subs_project_idx on public.client_subscriptions (project_id);
create trigger set_updated_at before update on public.client_subscriptions for each row execute function public.set_updated_at();
create trigger audit_row_change after insert or update or delete on public.client_subscriptions for each row execute function public.audit_row_change('subscriptions');

-- ============ 3. Separate Provider Payments
create table public.provider_payments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  subscription_id uuid not null references public.client_subscriptions(id) on delete cascade,
  amount numeric(14, 2) not null check (amount > 0),
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  paid_on date not null default current_date,
  payment_method text,
  reference text,
  receipt_url text check (char_length(receipt_url) <= 500),
  billing_period_start date,
  billing_period_end date,
  notes text check (char_length(notes) <= 1000),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index provider_payments_sub_idx on public.provider_payments (subscription_id, paid_on desc);
create trigger audit_row_change after insert or update or delete on public.provider_payments for each row execute function public.audit_row_change('subscriptions');

-- ============ 4. Recurring Invoice Run Idempotency Log
create table public.subscription_invoice_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  subscription_id uuid not null references public.client_subscriptions(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  included_setup_fee boolean not null default false,
  created_at timestamptz not null default now(),
  unique (subscription_id, period_start, period_end)
);

-- ============ 5. Custom Billing Periods (Module 9)
create table public.custom_billing_periods (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  project_id uuid references public.projects(id) on delete set null,
  subscription_id uuid references public.client_subscriptions(id) on delete set null,
  service_id uuid references public.services(id) on delete set null,
  billing_start_date date not null,
  billing_end_date date not null,
  billing_description text not null check (char_length(btrim(billing_description)) between 1 and 400),
  billing_mode text not null default 'one_time' check (billing_mode in ('one_time', 'recurring')),
  amount numeric(14, 2) not null check (amount >= 0),
  discount_type text not null default 'percent' check (discount_type in ('percent', 'amount')),
  discount_value numeric(14, 2) not null default 0 check (discount_value >= 0),
  tax_rate numeric(5, 2) not null default 0 check (tax_rate between 0 and 100),
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'pending' check (status in ('pending', 'invoiced', 'cancelled')),
  invoice_id uuid references public.invoices(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (billing_end_date >= billing_start_date)
);
create index custom_billing_ws_idx on public.custom_billing_periods (workspace_id, status);
create trigger set_updated_at before update on public.custom_billing_periods for each row execute function public.set_updated_at();
create trigger audit_row_change after insert or update or delete on public.custom_billing_periods for each row execute function public.audit_row_change('subscriptions');

-- ============ 6. RLS & Safe Client View (never expose provider_cost or margin to non-managers)
alter table public.client_subscriptions enable row level security;
alter table public.provider_payments enable row level security;
alter table public.subscription_invoice_runs enable row level security;
alter table public.custom_billing_periods enable row level security;

create policy subs_select_manage on public.client_subscriptions for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('subscriptions', 'manage')));
create policy subs_write on public.client_subscriptions for all to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('subscriptions', 'manage')))
  with check (workspace_id = (select public.current_workspace_id()) and (select public.can_do('subscriptions', 'manage')));

create policy provider_pay_all on public.provider_payments for all to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('subscriptions', 'manage')))
  with check (workspace_id = (select public.current_workspace_id()) and (select public.can_do('subscriptions', 'manage')));

create policy sub_runs_select on public.subscription_invoice_runs for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('subscriptions', 'view')));

create policy custom_bp_select on public.custom_billing_periods for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('subscriptions', 'view')));
create policy custom_bp_write on public.custom_billing_periods for all to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('subscriptions', 'manage')))
  with check (workspace_id = (select public.current_workspace_id()) and (select public.can_do('subscriptions', 'manage')));

create or replace view public.client_subscription_public as
select s.id, s.workspace_id, s.organization_id, s.project_id, s.service_id, s.provider_id, s.plan_id,
       s.setup_fee, s.setup_fee_billed, s.agreed_client_price, s.currency, s.tax_rate,
       s.billing_cycle, s.start_date, s.next_billing_date, s.renewal_date, s.status,
       s.client_payment_status, s.notes, s.created_at, s.updated_at
  from public.client_subscriptions s
 where s.workspace_id = public.current_workspace_id() and public.can_do('subscriptions', 'view');

grant select on public.client_subscription_public to authenticated;
revoke all on public.client_subscription_public from anon, public;

-- ============ 7. Helper: Advance billing date & generate draft invoice safely
create or replace function public.advance_billing_date(p_date date, p_cycle text) returns date
language sql immutable as $$
  select case p_cycle
    when 'monthly' then (p_date + interval '1 month')::date
    when 'quarterly' then (p_date + interval '3 months')::date
    when 'half_yearly' then (p_date + interval '6 months')::date
    when 'yearly' then (p_date + interval '1 year')::date
    else (p_date + interval '1 month')::date
  end
$$;

create or replace function public.generate_subscription_invoice(p_subscription_id uuid, p_period_start date default null, p_period_end date default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  sub record;
  org record;
  svc record;
  pl record;
  v_start date;
  v_end date;
  v_inv_id uuid;
  v_due_days int := 14;
  v_title text;
  v_desc text;
  v_pos int := 1;
  v_include_setup boolean := false;
begin
  if auth.uid() is not null and not public.can_do('subscriptions', 'manage') and not public.can_do('invoices', 'create') then
    raise exception 'You do not have permission to generate subscription invoices.' using errcode = '42501';
  end if;

  select * into sub from client_subscriptions where id = p_subscription_id for update;
  if not found then raise exception 'Subscription not found.' using errcode = 'P0001'; end if;
  if sub.status <> 'active' then
    raise exception 'Only active subscriptions can generate recurring invoices (current status: %).', sub.status using errcode = 'P0001';
  end if;

  v_start := coalesce(p_period_start, sub.next_billing_date);
  v_end := coalesce(p_period_end, (public.advance_billing_date(v_start, sub.billing_cycle) - interval '1 day')::date);

  -- Idempotency: prevent duplicate invoices for the same subscription and billing period
  if exists (select 1 from subscription_invoice_runs where subscription_id = sub.id and period_start = v_start and period_end = v_end) then
    raise exception 'An invoice has already been generated for this billing period (% to %).', v_start, v_end using errcode = 'P0001';
  end if;

  -- Prevent conflict with an already-invoiced custom billing period covering the same dates
  if exists (
    select 1 from custom_billing_periods
     where subscription_id = sub.id and status = 'invoiced'
       and billing_start_date <= v_end and billing_end_date >= v_start
  ) then
    raise exception 'A custom billing period already covers % to % for this subscription.', v_start, v_end using errcode = 'P0001';
  end if;

  select * into org from organizations where id = sub.organization_id;
  select * into svc from services where id = sub.service_id;
  if sub.plan_id is not null then select * into pl from service_plans where id = sub.plan_id; end if;
  select coalesce(default_due_days, 14) into v_due_days from invoice_settings where workspace_id = sub.workspace_id;

  v_title := svc.name || coalesce(' — ' || pl.plan_name, '');
  v_desc := coalesce(nullif(svc.short_description, ''), svc.name) || ' (' || to_char(v_start, 'DD Mon YYYY') || ' – ' || to_char(v_end, 'DD Mon YYYY') || ')';

  insert into invoices (
    workspace_id, status, organization_id, bill_to_name, bill_to_email, bill_to_phone, bill_to_address,
    issue_date, due_date, currency, notes, created_by
  ) values (
    sub.workspace_id, 'draft', sub.organization_id, org.name, org.email, org.phone, org.address,
    current_date, (current_date + v_due_days), sub.currency,
    'Generated from subscription (' || replace(sub.billing_cycle, '_', ' ') || ')',
    coalesce(auth.uid(), sub.created_by)
  ) returning id into v_inv_id;

  insert into invoice_items (
    invoice_id, position, item_title, description, quantity, unit_price, discount_type, discount_value, tax_rate,
    service_id, plan_id, catalogue_snapshot
  ) values (
    v_inv_id, v_pos, v_title, v_desc, 1, sub.agreed_client_price, 'percent', 0, sub.tax_rate,
    sub.service_id, sub.plan_id,
    jsonb_build_object('title', v_title, 'description', v_desc, 'rate', sub.agreed_client_price, 'tax_rate', sub.tax_rate, 'currency', sub.currency, 'kind', svc.kind)
  );

  if sub.setup_fee > 0 and not sub.setup_fee_billed then
    v_pos := v_pos + 1;
    v_include_setup := true;
    insert into invoice_items (
      invoice_id, position, item_title, description, quantity, unit_price, discount_type, discount_value, tax_rate, service_id
    ) values (
      v_inv_id, v_pos, svc.name || ' — One-Time Setup', 'Initial setup & configuration', 1, sub.setup_fee, 'percent', 0, sub.tax_rate, sub.service_id
    );
    update client_subscriptions set setup_fee_billed = true, setup_fee_invoice_id = v_inv_id where id = sub.id;
  end if;

  insert into subscription_invoice_runs (workspace_id, subscription_id, invoice_id, period_start, period_end, included_setup_fee)
  values (sub.workspace_id, sub.id, v_inv_id, v_start, v_end, v_include_setup);

  update client_subscriptions
     set next_billing_date = public.advance_billing_date(v_start, sub.billing_cycle),
         client_payment_status = 'invoiced'
   where id = sub.id;

  return v_inv_id;
end $$;
grant execute on function public.generate_subscription_invoice(uuid, date, date) to authenticated;

create or replace function public.approve_subscription_price_change(p_subscription_id uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare sub record;
begin
  if not public.can_do('subscriptions', 'manage') then
    raise exception 'Only authorized managers can approve subscription price changes.' using errcode = '42501';
  end if;
  select * into sub from client_subscriptions where id = p_subscription_id and workspace_id = public.current_workspace_id();
  if not found then raise exception 'Subscription not found.' using errcode = 'P0001'; end if;
  if sub.price_change_status <> 'pending_approval' then
    raise exception 'No pending price change on this subscription.' using errcode = 'P0001';
  end if;
  if p_approve then
    update client_subscriptions
       set provider_cost = coalesce(pending_provider_cost, provider_cost),
           agreed_client_price = coalesce(pending_client_price, agreed_client_price),
           pending_provider_cost = null,
           pending_client_price = null,
           price_change_status = 'approved'
     where id = sub.id;
  else
    update client_subscriptions
       set pending_provider_cost = null,
           pending_client_price = null,
           price_change_status = 'rejected'
     where id = sub.id;
  end if;
end $$;
grant execute on function public.approve_subscription_price_change(uuid, boolean) to authenticated;

create or replace function public.generate_custom_period_invoice(p_period_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  cp record;
  org record;
  svc record;
  v_inv_id uuid;
  v_due_days int := 14;
  v_title text;
begin
  if auth.uid() is not null and not public.can_do('subscriptions', 'manage') and not public.can_do('invoices', 'create') then
    raise exception 'You do not have permission to generate custom period invoices.' using errcode = '42501';
  end if;
  select * into cp from custom_billing_periods where id = p_period_id for update;
  if not found then raise exception 'Custom billing period not found.' using errcode = 'P0001'; end if;
  if cp.status <> 'pending' then
    raise exception 'Only pending custom billing periods can be invoiced.' using errcode = 'P0001';
  end if;

  select * into org from organizations where id = cp.organization_id;
  if cp.service_id is not null then select * into svc from services where id = cp.service_id; end if;
  select coalesce(default_due_days, 14) into v_due_days from invoice_settings where workspace_id = cp.workspace_id;
  v_title := coalesce(svc.name, 'Custom Billing Period');

  insert into invoices (
    workspace_id, status, organization_id, bill_to_name, bill_to_email, bill_to_phone, bill_to_address,
    issue_date, due_date, currency, notes, created_by
  ) values (
    cp.workspace_id, 'draft', cp.organization_id, org.name, org.email, org.phone, org.address,
    current_date, (current_date + v_due_days), cp.currency,
    'Custom billing period: ' || to_char(cp.billing_start_date, 'DD Mon YYYY') || ' – ' || to_char(cp.billing_end_date, 'DD Mon YYYY'),
    coalesce(auth.uid(), cp.created_by)
  ) returning id into v_inv_id;

  insert into invoice_items (
    invoice_id, position, item_title, description, quantity, unit_price, discount_type, discount_value, tax_rate, service_id
  ) values (
    v_inv_id, 1, v_title, cp.billing_description || ' (' || to_char(cp.billing_start_date, 'DD Mon YYYY') || ' – ' || to_char(cp.billing_end_date, 'DD Mon YYYY') || ')',
    1, cp.amount, cp.discount_type, cp.discount_value, cp.tax_rate, cp.service_id
  );

  update custom_billing_periods set status = 'invoiced', invoice_id = v_inv_id where id = cp.id;
  return v_inv_id;
end $$;
grant execute on function public.generate_custom_period_invoice(uuid) to authenticated;
