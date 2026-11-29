-- Billing Phase 3: invoice entry. Catalogue links and snapshots on lines, an overall invoice discount, and catalogue search.
-- Existing invoices, lines and totals are preserved; new columns default to values that leave old invoices unchanged.

-- ============ 1. columns
alter table public.invoice_items
  add column if not exists item_title text check (char_length(item_title) <= 200),
  add column if not exists service_id uuid references public.services(id) on delete set null,
  add column if not exists plan_id uuid references public.service_plans(id) on delete set null,
  add column if not exists catalogue_snapshot jsonb,              -- the catalogue values this line was created from (kept even if the catalogue changes)
  add column if not exists line_overall_discount numeric(14, 2) not null default 0 check (line_overall_discount >= 0);
alter table public.invoices
  add column if not exists overall_discount_type text not null default 'amount' check (overall_discount_type in ('percent', 'amount')),
  add column if not exists overall_discount_value numeric(14, 2) not null default 0 check (overall_discount_value >= 0),
  add column if not exists overall_discount_amount numeric(14, 2) not null default 0,
  add column if not exists taxable_total numeric(14, 2) not null default 0;

-- ============ 2. integer-cent helpers. Same rounding as the browser (halves go up), so screen, PDF and database agree.
create or replace function public.round_half_up(a bigint, b bigint) returns bigint language sql immutable as $$
  select floor((2 * a + b)::numeric / (2 * b))::bigint
$$;

-- ============ 3. the overall discount is shared across lines in proportion to each line's net amount.
-- The last line takes the remainder, so the shares always add up exactly. Tax is then charged on each line's net amount.
create or replace function public.invoice_allocate(p_inv uuid) returns void language plpgsql security definer set search_path = public as $$
declare inv record; net_total bigint; d bigint; alloc bigint; running bigint := 0; rec record;
begin
  if current_setting('app.overall_alloc', true) = 'on' then return; end if;   -- our own updates re-enter here; stop
  select * into inv from invoices where id = p_inv;
  if not found then return; end if;
  select coalesce(sum(round((line_subtotal - line_discount) * 100))::bigint, 0) into net_total from invoice_items where invoice_id = p_inv;
  if inv.overall_discount_type = 'percent' then
    d := public.round_half_up(net_total * round(inv.overall_discount_value * 100)::bigint, 10000);
  else
    d := least(round(inv.overall_discount_value * 100)::bigint, net_total);
  end if;
  perform set_config('app.overall_alloc', 'on', true);
  for rec in
    select id, round((line_subtotal - line_discount) * 100)::bigint as net,
           row_number() over (order by position) as rn, count(*) over () as cnt
      from invoice_items where invoice_id = p_inv order by position
  loop
    if rec.rn = rec.cnt then alloc := d - running;
    elsif net_total = 0 then alloc := 0;
    else alloc := public.round_half_up(d * rec.net, net_total); end if;
    running := running + alloc;
    update invoice_items set line_overall_discount = alloc / 100.0 where id = rec.id;
  end loop;
  perform set_config('app.overall_alloc', 'off', true);
end $$;
revoke all on function public.invoice_allocate(uuid) from public, anon;

-- Each line's tax and total are worked out after its share of the overall discount.
create or replace function public.invoice_items_overall_tax() returns trigger language plpgsql as $$
begin
  new.line_tax := round((new.line_subtotal - new.line_discount - new.line_overall_discount) * new.tax_rate / 100, 2);
  new.line_total := new.line_subtotal - new.line_discount - new.line_overall_discount + new.line_tax;
  return new;
end $$;
create trigger invoice_items_zz_overall_tax before insert or update on public.invoice_items
  for each row execute function public.invoice_items_overall_tax();

create or replace function public.invoice_items_allocate() returns trigger language plpgsql security definer set search_path = public as $$
declare inv uuid := coalesce(new.invoice_id, old.invoice_id);
begin
  perform public.invoice_allocate(inv);
  return null;
end $$;
create trigger invoice_items_allocate after insert or update or delete on public.invoice_items
  for each row execute function public.invoice_items_allocate();

-- Header totals now include the overall discount.
create or replace function public.invoice_items_totals() returns trigger language plpgsql security definer set search_path = public as $$
declare inv uuid := coalesce(new.invoice_id, old.invoice_id);
begin
  perform set_config('app.invoice_internal', 'on', true);
  update invoices i set subtotal = t.s, discount_total = t.d, overall_discount_amount = t.o, taxable_total = t.s - t.d - t.o,
                        tax_total = t.x, total = t.s - t.d - t.o + t.x
    from (select coalesce(sum(line_subtotal), 0) s, coalesce(sum(line_discount), 0) d, coalesce(sum(line_overall_discount), 0) o,
                 coalesce(sum(line_tax), 0) x from invoice_items where invoice_id = inv) t
   where i.id = inv;
  perform set_config('app.invoice_internal', 'off', true);
  return null;
end $$;

-- Validation and recalculation when the overall discount changes (drafts only; the existing guard blocks issued invoices).
create or replace function public.invoices_overall_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare net bigint;
begin
  if new.overall_discount_type = 'percent' and (new.overall_discount_value < 0 or new.overall_discount_value > 100) then
    raise exception 'An overall percentage discount must be between 0 and 100.' using errcode = 'P0001';
  end if;
  if new.overall_discount_type = 'amount' then
    select coalesce(sum(round((line_subtotal - line_discount) * 100))::bigint, 0) into net from invoice_items where invoice_id = new.id;
    if round(new.overall_discount_value * 100)::bigint > net then
      raise exception 'The overall discount is more than the amount it applies to.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger invoices_overall_guard before update of overall_discount_type, overall_discount_value on public.invoices
  for each row execute function public.invoices_overall_guard();
create trigger invoices_overall_allocate after update of overall_discount_type, overall_discount_value on public.invoices
  for each row execute function public.invoice_items_allocate();

-- Applies the catalogue links, snapshots and the overall discount to a draft. Called right after save_invoice.
create or replace function public.apply_invoice_extras(p_id uuid, p_overall jsonb, p_items jsonb) returns void
language plpgsql security invoker set search_path = public as $$
declare e record; n int;
begin
  update invoices set overall_discount_type = coalesce(nullif(p_overall->>'type', ''), 'amount'),
                      overall_discount_value = coalesce(nullif(p_overall->>'value', '')::numeric, 0)
   where id = p_id and status = 'draft';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Only draft invoices can be changed.' using errcode = 'P0001'; end if;
  for e in select (x.item->>'position')::int as pos, x.item from jsonb_array_elements(p_items) x(item) loop
    update invoice_items set item_title = nullif(btrim(e.item->>'item_title'), ''),
                             service_id = nullif(e.item->>'service_id', '')::uuid,
                             plan_id = nullif(e.item->>'plan_id', '')::uuid,
                             catalogue_snapshot = case when e.item ? 'catalogue_snapshot' then e.item->'catalogue_snapshot' end
     where invoice_id = p_id and position = e.pos;
  end loop;
end $$;
grant execute on function public.apply_invoice_extras(uuid, jsonb, jsonb) to authenticated;

-- ============ 4. catalogue search for the invoice screen: server-side, limited, debounced by the caller.
-- Matches title, short description, category, keywords, provider and plan. Returns client-facing values only.
create or replace function public.search_catalogue(p_q text, p_limit int default 8)
returns table (service_id uuid, plan_id uuid, kind text, title text, short_description text, rate numeric, tax_rate numeric,
               currency text, category text, provider_name text, pricing_status text)
language sql stable security invoker set search_path = public as $$
  with q as (select '%' || lower(btrim(p_q)) || '%' as pat)
  select s.id, null::uuid, s.kind, s.name, s.short_description, s.default_price, s.default_tax_rate, null::text, s.category, null::text, null::text
    from services s, q
   where s.is_active and s.kind = 'company' and length(btrim(p_q)) >= 2
     and (lower(s.name) like q.pat or lower(coalesce(s.short_description, '')) like q.pat or lower(coalesce(s.category, '')) like q.pat
          or exists (select 1 from unnest(s.keywords) k where lower(k) like q.pat))
  union all
  select s.id, pl.id, s.kind, s.name || ' — ' || pl.plan_name, s.short_description, pl.selling_price, pl.tax_rate, pl.currency,
         s.category, p.name, ps.pricing_status
    from service_plans pl
    join services s on s.id = pl.service_id and s.is_active and s.kind = 'third_party'
    join service_providers p on p.id = pl.provider_id
    left join service_pricing_status ps on ps.plan_id = pl.id, q
   where pl.is_active and length(btrim(p_q)) >= 2
     and (lower(s.name) like q.pat or lower(coalesce(s.short_description, '')) like q.pat or lower(coalesce(s.category, '')) like q.pat
          or lower(p.name) like q.pat or lower(pl.plan_name) like q.pat or exists (select 1 from unnest(s.keywords) k where lower(k) like q.pat))
  order by 4
  limit least(greatest(coalesce(p_limit, 8), 1), 12)
$$;
grant execute on function public.search_catalogue(text, int) to authenticated;

-- The overall-discount trigger on the invoice row needs its own function (rows of invoices have no invoice_id column).
create or replace function public.invoices_allocate_trigger() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.invoice_allocate(new.id);
  return null;
end $$;
drop trigger if exists invoices_overall_allocate on public.invoices;
create trigger invoices_overall_allocate after update of overall_discount_type, overall_discount_value on public.invoices
  for each row execute function public.invoices_allocate_trigger();
