-- Billing Phase 2: one service catalogue for Awenue's own services and the third-party services it resells or uses.
-- Reuses the existing services table (default_price = client selling price, default_tax_rate). Nothing is removed or renamed.

-- ============ 1. permissions
insert into public.permissions (key, module, action) values
  ('services.view', 'services', 'view'), ('services.manage', 'services', 'manage')
on conflict do nothing;
insert into public.role_permissions (role_id, permission)
select r.id, p.key from public.roles r join public.permissions p on p.module = 'services'
 where r.key in ('super_admin', 'admin') on conflict do nothing;
insert into public.role_permissions (role_id, permission)
select r.id, 'services.view' from public.roles r where r.key in ('sales_manager', 'sales_executive') on conflict do nothing;

-- ============ 2. catalogue entries (company services and third-party services)
alter table public.services
  add column if not exists kind text not null default 'company' check (kind in ('company', 'third_party')),
  add column if not exists category text check (char_length(category) <= 80),
  add column if not exists short_description text check (char_length(short_description) <= 300),
  add column if not exists long_description text check (char_length(long_description) <= 5000),
  add column if not exists pricing_model text not null default 'fixed' check (pricing_model in ('fixed', 'hourly', 'daily', 'weekly', 'monthly', 'quarterly', 'half_yearly', 'yearly', 'custom')),
  add column if not exists internal_cost numeric(14, 2) check (internal_cost is null or internal_cost >= 0),
  add column if not exists keywords text[] not null default '{}',
  add column if not exists updated_by uuid references public.profiles(id) on delete set null,
  add column if not exists updated_at timestamptz not null default now();
create index if not exists services_search_idx on public.services using gin (to_tsvector('simple', coalesce(name, '') || ' ' || coalesce(short_description, '') || ' ' || coalesce(category, '')));

-- ============ 3. providers and their plans (third-party services)
create table public.service_providers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  website text check (char_length(website) <= 300),
  notes text check (char_length(notes) <= 2000),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, name)
);

create table public.service_plans (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  service_id uuid not null references public.services(id) on delete restrict,
  provider_id uuid not null references public.service_providers(id) on delete restrict,
  plan_name text not null check (char_length(btrim(plan_name)) between 1 and 120),
  pricing_page_url text check (char_length(pricing_page_url) <= 500),
  pricing_model text not null default 'fixed' check (pricing_model in ('fixed', 'variable', 'usage_based', 'custom')),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  procurement_cost numeric(14, 2) not null default 0 check (procurement_cost >= 0),   -- what Awenue pays the provider. Never shown to clients.
  selling_price numeric(14, 2) check (selling_price is null or selling_price >= 0),     -- what the client pays for the recurring charge (Option 1: actual cost = selling_price)
  one_time_setup_charge numeric(14, 2) not null default 0 check (one_time_setup_charge >= 0),
  recurring_charge numeric(14, 2) not null default 0 check (recurring_charge >= 0),
  billing_cycle text not null default 'monthly' check (billing_cycle in ('one_time', 'monthly', 'quarterly', 'half_yearly', 'yearly', 'usage_based', 'custom')),
  usage_notes text check (char_length(usage_notes) <= 1000),
  tax_rate numeric(5, 2) not null default 0 check (tax_rate between 0 and 100),
  source_url text check (char_length(source_url) <= 500),
  last_verified_at timestamptz,
  verified_by uuid references public.profiles(id) on delete set null,
  verification_status text not null default 'unverified' check (verification_status in ('unverified', 'verified')),
  internal_notes text check (char_length(internal_notes) <= 2000),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, service_id, provider_id, plan_name),
  -- A price can only be marked verified with the source it came from and when.
  check (verification_status = 'unverified' or (source_url is not null and last_verified_at is not null and verified_by is not null))
);
create index service_plans_service_idx on public.service_plans (service_id) where is_active;

-- Third-party plans can only hang off third-party catalogue entries; company services can't have providers.
create or replace function public.service_plans_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from services s where s.id = new.service_id and s.workspace_id = new.workspace_id and s.kind = 'third_party') then
    raise exception 'Plans belong to third-party services. Choose a third-party service.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from service_providers p where p.id = new.provider_id and p.workspace_id = new.workspace_id) then
    raise exception 'That provider isn''t in this workspace.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger service_plans_guard before insert or update on public.service_plans for each row execute function public.service_plans_guard();
create trigger set_updated_at before update on public.service_plans for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.service_providers for each row execute function public.set_updated_at();

-- ============ 4. price history: every change to a price is recorded and can't be edited
create table public.service_price_history (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  service_id uuid references public.services(id) on delete set null,
  plan_id uuid references public.service_plans(id) on delete set null,
  field text not null,
  old_value text,
  new_value text,
  source_url text,
  changed_by uuid references public.profiles(id) on delete set null,
  changed_at timestamptz not null default now()
);
create index service_price_history_idx on public.service_price_history (service_id, plan_id, changed_at);
alter table public.service_price_history enable row level security;
create or replace function public.service_history_immutable() returns trigger language plpgsql as $$
begin raise exception 'Price history can''t be changed or deleted.' using errcode = 'P0001'; end $$;
create trigger service_price_history_immutable before update or delete on public.service_price_history for each row execute function public.service_history_immutable();

create or replace function public.log_service_prices() returns trigger language plpgsql security definer set search_path = public as $$
declare f text;
begin
  if tg_table_name = 'services' then
    if new.default_price is distinct from old.default_price then
      insert into service_price_history (workspace_id, service_id, field, old_value, new_value, changed_by)
      values (new.workspace_id, new.id, 'selling_price', old.default_price::text, new.default_price::text, auth.uid());
    end if;
    if new.internal_cost is distinct from old.internal_cost then
      insert into service_price_history (workspace_id, service_id, field, old_value, new_value, changed_by)
      values (new.workspace_id, new.id, 'internal_cost', old.internal_cost::text, new.internal_cost::text, auth.uid());
    end if;
  else
    foreach f in array array['procurement_cost', 'selling_price', 'one_time_setup_charge', 'recurring_charge', 'tax_rate', 'source_url'] loop
      if (to_jsonb(new) ->> f) is distinct from (to_jsonb(old) ->> f) then
        insert into service_price_history (workspace_id, service_id, plan_id, field, old_value, new_value, source_url, changed_by)
        values (new.workspace_id, new.service_id, new.id, f, to_jsonb(old) ->> f, to_jsonb(new) ->> f, new.source_url, auth.uid());
      end if;
    end loop;
  end if;
  return null;
end $$;
create trigger services_log_prices after update of default_price, internal_cost on public.services for each row execute function public.log_service_prices();
create trigger service_plans_log_prices after update on public.service_plans for each row execute function public.log_service_prices();

-- ============ 5. pricing status: stale or unverified prices are flagged, never presented as live
create or replace view public.service_pricing_status with (security_invoker = true) as
select p.id as plan_id, p.workspace_id, p.service_id, p.provider_id, p.plan_name, p.last_verified_at, p.verification_status,
       case when p.verification_status = 'unverified' then 'unverified'
            when p.last_verified_at < now() - interval '90 days' then 'outdated'
            else 'current' end as pricing_status
  from service_plans p where p.is_active;

-- ============ 6. access
alter table public.service_providers enable row level security;
alter table public.service_plans enable row level security;
create policy providers_view on public.service_providers for select to authenticated using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('services', 'view')));
create policy providers_write on public.service_providers for all to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('services', 'manage')))
  with check (workspace_id = (select public.current_workspace_id()) and (select public.can_do('services', 'manage')));
create policy plans_view on public.service_plans for select to authenticated using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('services', 'view')));
create policy plans_write on public.service_plans for all to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('services', 'manage')))
  with check (workspace_id = (select public.current_workspace_id()) and (select public.can_do('services', 'manage')));
create policy history_view on public.service_price_history for select to authenticated using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('services', 'view')));

create trigger audit_row_change after insert or update or delete on public.service_plans for each row execute function public.audit_row_change('services');
create trigger audit_row_change after insert or update or delete on public.service_providers for each row execute function public.audit_row_change('services');

-- ============ 7. the mapping invoices use. It returns client-facing values only.
-- Company service: title, short description, selling price. Third-party: the chosen plan's selling price.
-- Never returns the long description, procurement cost, internal cost or margin.
create or replace function public.invoice_line_for_service(p_service uuid, p_plan uuid default null)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare s record; pl record;
begin
  select * into s from services where id = p_service and is_active;
  if not found then raise exception 'That service isn''t in the catalogue, or it is inactive.' using errcode = 'P0001'; end if;
  if s.kind = 'company' then
    return jsonb_build_object('service_id', s.id, 'title', s.name, 'description', coalesce(s.short_description, ''),
                              'rate', s.default_price, 'tax_rate', s.default_tax_rate, 'kind', 'company');
  end if;
  if p_plan is null then raise exception 'Choose the provider plan for this third-party service.' using errcode = 'P0001'; end if;
  select * into pl from service_plans where id = p_plan and service_id = p_service and is_active;
  if not found then raise exception 'That plan doesn''t belong to this service.' using errcode = 'P0001'; end if;
  return jsonb_build_object('service_id', s.id, 'plan_id', pl.id, 'title', s.name || ' — ' || pl.plan_name,
                            'description', coalesce(s.short_description, ''), 'rate', pl.selling_price,
                            'tax_rate', pl.tax_rate, 'currency', pl.currency, 'kind', 'third_party');
end $$;
grant execute on function public.invoice_line_for_service(uuid, uuid) to authenticated;

-- ============ 8. one write rule for the catalogue. Older write policies (0002 admin-only, 0007 settings.manage) are replaced,
-- because Postgres combines write policies with OR and those let through people who shouldn't change prices.
drop policy if exists services_admin_write on public.services;
drop policy if exists services_write on public.services;
create policy services_manage on public.services for all to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('services', 'manage')))
  with check (workspace_id = (select public.current_workspace_id()) and (select public.can_do('services', 'manage')));

-- A plan can't be used with a company service (the mapping rejects it instead of ignoring it).
create or replace function public.invoice_line_for_service(p_service uuid, p_plan uuid default null)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare s record; pl record;
begin
  select * into s from services where id = p_service and is_active;
  if not found then raise exception 'That service isn''t in the catalogue, or it is inactive.' using errcode = 'P0001'; end if;
  if s.kind = 'company' then
    if p_plan is not null then raise exception 'Plans apply only to third-party services.' using errcode = 'P0001'; end if;
    return jsonb_build_object('service_id', s.id, 'title', s.name, 'description', coalesce(s.short_description, ''),
                              'rate', s.default_price, 'tax_rate', s.default_tax_rate, 'kind', 'company');
  end if;
  if p_plan is null then raise exception 'Choose the provider plan for this third-party service.' using errcode = 'P0001'; end if;
  select * into pl from service_plans where id = p_plan and service_id = p_service and is_active;
  if not found then raise exception 'That plan doesn''t belong to this service.' using errcode = 'P0001'; end if;
  return jsonb_build_object('service_id', s.id, 'plan_id', pl.id, 'title', s.name || ' — ' || pl.plan_name,
                            'description', coalesce(s.short_description, ''), 'rate', pl.selling_price,
                            'tax_rate', pl.tax_rate, 'currency', pl.currency, 'kind', 'third_party');
end $$;
