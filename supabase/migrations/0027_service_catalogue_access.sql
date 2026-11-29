-- Phase 2: expose the centralized catalogue while keeping internal costs behind services.manage.

drop policy if exists services_select on public.services;
create policy services_select on public.services for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('services', 'manage')));

-- Provider plan rows contain procurement costs and internal notes. Only pricing managers can read them directly.
drop policy if exists plans_view on public.service_plans;
create policy plans_view on public.service_plans for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('services', 'manage')));

drop policy if exists providers_view on public.service_providers;
create policy providers_view on public.service_providers for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('services', 'manage')));

drop policy if exists history_view on public.service_price_history;
create policy history_view on public.service_price_history for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('services', 'manage')));

-- Safe catalogue views for staff who can select invoice services but do not manage supplier costs.
create or replace view public.service_catalogue_public as
select id, workspace_id, name, kind, category, short_description, long_description, pricing_model,
       default_price, default_tax_rate, keywords, is_active, sort_order, created_at, updated_at
  from public.services
 where workspace_id = public.current_workspace_id() and public.can_do('services', 'view');

create or replace view public.service_provider_catalogue as
select id, workspace_id, name, website, is_active, created_at, updated_at
  from public.service_providers
 where workspace_id = public.current_workspace_id() and public.can_do('services', 'view');

create or replace view public.service_plan_catalogue as
select p.id, p.workspace_id, p.service_id, s.name as service_name, p.provider_id, v.name as provider_name,
       p.plan_name, p.pricing_page_url, p.pricing_model, p.currency, p.selling_price,
       p.one_time_setup_charge, p.recurring_charge, p.billing_cycle, p.tax_rate,
       p.last_verified_at, p.verification_status, p.is_active, status.pricing_status,
       p.created_at, p.updated_at
  from public.service_plans p
  join public.services s on s.id = p.service_id and s.workspace_id = p.workspace_id
  join public.service_providers v on v.id = p.provider_id and v.workspace_id = p.workspace_id
  left join public.service_pricing_status status on status.plan_id = p.id
 where p.workspace_id = public.current_workspace_id() and public.can_do('services', 'view');

grant select on public.service_catalogue_public, public.service_provider_catalogue, public.service_plan_catalogue to authenticated;
revoke all on public.service_catalogue_public, public.service_provider_catalogue, public.service_plan_catalogue from anon, public;

-- Invoice search may read catalogue data for users with services.view, but returns only client-facing fields.
create or replace function public.search_catalogue(p_q text, p_limit int default 8)
returns table (service_id uuid, plan_id uuid, kind text, title text, short_description text, rate numeric, tax_rate numeric,
               currency text, category text, provider_name text, pricing_status text)
language plpgsql stable security definer set search_path = public as $$
declare v_ws uuid := public.current_workspace_id();
begin
  if not public.can_do('services', 'view') then raise exception 'You do not have permission to view services.' using errcode = '42501'; end if;
  return query
  with q as (select '%' || lower(btrim(p_q)) || '%' as pat)
  select s.id, null::uuid, s.kind, s.name, s.short_description, s.default_price, s.default_tax_rate, null::text, s.category, null::text, null::text
    from services s, q
   where s.workspace_id = v_ws and s.is_active and s.kind = 'company' and length(btrim(p_q)) >= 2
     and (lower(s.name) like q.pat or lower(coalesce(s.short_description, '')) like q.pat or lower(coalesce(s.long_description, '')) like q.pat or lower(coalesce(s.category, '')) like q.pat
          or exists (select 1 from unnest(s.keywords) k where lower(k) like q.pat))
  union all
  select s.id, pl.id, s.kind, s.name || ' — ' || pl.plan_name, s.short_description, pl.selling_price, pl.tax_rate, pl.currency,
         s.category, p.name, ps.pricing_status
    from service_plans pl
    join services s on s.id = pl.service_id and s.workspace_id = pl.workspace_id
    join service_providers p on p.id = pl.provider_id and p.workspace_id = pl.workspace_id
    left join service_pricing_status ps on ps.plan_id = pl.id, q
   where pl.workspace_id = v_ws and pl.is_active and s.is_active and s.kind = 'third_party' and length(btrim(p_q)) >= 2
     and (lower(s.name) like q.pat or lower(coalesce(s.short_description, '')) like q.pat or lower(coalesce(s.long_description, '')) like q.pat or lower(coalesce(s.category, '')) like q.pat
          or lower(p.name) like q.pat or lower(pl.plan_name) like q.pat or exists (select 1 from unnest(s.keywords) k where lower(k) like q.pat))
  order by 4
  limit least(greatest(coalesce(p_limit, 8), 1), 12);
end $$;
revoke all on function public.search_catalogue(text, int) from public, anon;
grant execute on function public.search_catalogue(text, int) to authenticated;

create or replace function public.invoice_line_for_service(p_service uuid, p_plan uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s record; pl record; v_ws uuid := public.current_workspace_id();
begin
  if not public.can_do('services', 'view') then raise exception 'You do not have permission to view services.' using errcode = '42501'; end if;
  select * into s from services where id = p_service and workspace_id = v_ws and is_active;
  if not found then raise exception 'That service is not in the catalogue, or is inactive.' using errcode = 'P0001'; end if;
  if s.kind = 'company' then
    if p_plan is not null then raise exception 'Plans apply only to third-party services.' using errcode = 'P0001'; end if;
    return jsonb_build_object('service_id', s.id, 'title', s.name, 'description', coalesce(s.short_description, ''),
                              'rate', s.default_price, 'tax_rate', s.default_tax_rate, 'kind', 'company');
  end if;
  if p_plan is null then raise exception 'Choose the provider plan for this third-party service.' using errcode = 'P0001'; end if;
  select * into pl from service_plans where id = p_plan and service_id = p_service and workspace_id = v_ws and is_active;
  if not found then raise exception 'That plan doesn''t belong to this service.' using errcode = 'P0001'; end if;
  return jsonb_build_object('service_id', s.id, 'plan_id', pl.id, 'title', s.name || ' — ' || pl.plan_name,
                            'description', coalesce(s.short_description, ''), 'rate', pl.selling_price,
                            'tax_rate', pl.tax_rate, 'currency', pl.currency, 'kind', 'third_party');
end $$;
revoke all on function public.invoice_line_for_service(uuid, uuid) from public, anon;
grant execute on function public.invoice_line_for_service(uuid, uuid) to authenticated;

-- Keep the first entered prices in the append-only history as well as all later edits.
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

drop trigger if exists services_log_prices on public.services;
create trigger services_log_prices after update of default_price, internal_cost on public.services
  for each row execute function public.log_service_prices();
drop trigger if exists service_plans_log_prices on public.service_plans;
create trigger service_plans_log_prices after update on public.service_plans
  for each row execute function public.log_service_prices();
