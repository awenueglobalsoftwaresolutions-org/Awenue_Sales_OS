-- Phase 2: structured lead data, qualification, configurable scoring, duplicate detection and merge with history.

-- ============ 1. normalisation helpers
create or replace function public.norm_domain(p text) returns text language sql immutable as $$
  select nullif(lower(regexp_replace(regexp_replace(regexp_replace(btrim(coalesce(p, '')), '^[a-zA-Z][a-zA-Z0-9+.-]*://', ''), '^www\.', '', 'i'), '[/?#:].*$', '')), '')
$$;
-- "Acme Pvt. Ltd." and "ACME Limited" both become "acme".
create or replace function public.norm_name(p text) returns text language sql immutable as $$
  select nullif(btrim(regexp_replace(regexp_replace(lower(coalesce(p, '')), '\m(pvt|private|ltd|limited|llc|llp|inc|incorporated|corp|corporation|co|company|gmbh|plc)\M\.?', ' ', 'g'), '[^a-z0-9]+', ' ', 'g')), '')
$$;

-- ============ 2. companies (organizations): domain, public contact details, source
alter table public.organizations
  add column if not exists domain text,
  add column if not exists name_key text,
  add column if not exists public_phone text check (char_length(public_phone) <= 40),
  add column if not exists public_email text check (public_email is null or public_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add column if not exists source text check (char_length(source) <= 80);

create or replace function public.organizations_keys() returns trigger language plpgsql as $$
begin
  new.domain := coalesce(public.norm_domain(new.website), public.norm_domain(new.domain));
  new.name_key := public.norm_name(new.name);
  return new;
end $$;
drop trigger if exists organizations_keys on public.organizations;
create trigger organizations_keys before insert or update on public.organizations for each row execute function public.organizations_keys();
update public.organizations set name = name;     -- fills the keys for existing rows
create index if not exists organizations_domain_idx on public.organizations (workspace_id, domain) where domain is not null;
create index if not exists organizations_name_key_idx on public.organizations (workspace_id, name_key) where name_key is not null;

-- ============ 3. contacts: department, verification, last contact, source, owner
alter table public.contacts
  add column if not exists department text check (char_length(department) <= 100),
  add column if not exists email_status text not null default 'unverified' check (email_status in ('unverified', 'valid', 'invalid', 'risky')),
  add column if not exists last_contacted_at timestamptz,
  add column if not exists source text check (char_length(source) <= 80),
  add column if not exists assigned_to uuid references public.profiles(id) on delete set null;

-- ============ 4. leads: qualification
alter table public.leads
  add column if not exists email_status text not null default 'unverified' check (email_status in ('unverified', 'valid', 'invalid', 'risky')),
  add column if not exists lead_score smallint not null default 0 check (lead_score between 0 and 100),
  add column if not exists score_updated_at timestamptz,
  add column if not exists business_relevance text check (business_relevance in ('low', 'medium', 'high')),
  add column if not exists potential_opportunity numeric(14, 2) check (potential_opportunity is null or potential_opportunity >= 0),
  add column if not exists decision_maker text not null default 'unknown' check (decision_maker in ('unknown', 'yes', 'no', 'influencer')),
  add column if not exists qualification_notes text check (char_length(qualification_notes) <= 5000);

-- ============ 5. configurable lead scoring
create table public.lead_scoring_rules (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  field text not null check (field in ('source', 'priority', 'industry', 'country', 'state', 'city', 'interested_service', 'decision_maker', 'business_relevance',
                                        'estimated_budget', 'potential_opportunity', 'email', 'phone', 'website', 'job_title', 'email_status', 'status')),
  operator text not null check (operator in ('equals', 'contains', 'gte', 'lte', 'not_empty', 'is_empty')),
  value text check (char_length(value) <= 200),
  points smallint not null check (points between -100 and 100),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index lead_scoring_rules_ws_idx on public.lead_scoring_rules (workspace_id) where is_active;
create trigger set_updated_at before update on public.lead_scoring_rules for each row execute function public.set_updated_at();
alter table public.lead_scoring_rules enable row level security;
create policy scoring_select on public.lead_scoring_rules for select to authenticated using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('leads', 'view')));
create policy scoring_write on public.lead_scoring_rules for all to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.has_permission('leads.manage')))
  with check (workspace_id = (select public.current_workspace_id()) and (select public.has_permission('leads.manage')));
create trigger audit_row_change after insert or update or delete on public.lead_scoring_rules for each row execute function public.audit_row_change('leads');

create or replace function public.lead_score_for(p_lead public.leads) returns smallint language plpgsql stable security definer set search_path = public as $$
declare j jsonb := to_jsonb(p_lead); r record; v text; hit boolean; total int := 0;
begin
  for r in select field, operator, value, points from lead_scoring_rules where workspace_id = p_lead.workspace_id and is_active loop
    v := j ->> r.field;
    hit := case r.operator
      when 'equals' then lower(coalesce(v, '')) = lower(coalesce(r.value, ''))
      when 'contains' then v is not null and r.value is not null and position(lower(r.value) in lower(v)) > 0
      when 'gte' then case when v ~ '^-?[0-9]+(\.[0-9]+)?$' and r.value ~ '^-?[0-9]+(\.[0-9]+)?$' then v::numeric >= r.value::numeric else false end
      when 'lte' then case when v ~ '^-?[0-9]+(\.[0-9]+)?$' and r.value ~ '^-?[0-9]+(\.[0-9]+)?$' then v::numeric <= r.value::numeric else false end
      when 'not_empty' then btrim(coalesce(v, '')) <> ''
      when 'is_empty' then btrim(coalesce(v, '')) = ''
      else false end;
    if hit then total := total + r.points; end if;
  end loop;
  return greatest(0, least(100, total));
end $$;

create or replace function public.leads_score_trigger() returns trigger language plpgsql as $$
begin new.lead_score := public.lead_score_for(new); new.score_updated_at := now(); return new; end $$;
create trigger leads_score before insert or update on public.leads for each row execute function public.leads_score_trigger();

-- Recalculates every lead's score after the rules change.
create or replace function public.rescore_leads() returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not has_permission('leads.manage') then raise exception 'You need permission to manage leads to recalculate scores.' using errcode = 'P0001'; end if;
  update leads l set score_updated_at = now() where l.workspace_id = current_workspace_id();   -- the score trigger recomputes each row
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function public.rescore_leads() to authenticated;

-- Starting rules for each workspace. Editable afterwards.
create or replace function public.seed_lead_scoring(p_ws uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from lead_scoring_rules where workspace_id = p_ws) then return; end if;
  insert into lead_scoring_rules (workspace_id, name, field, operator, value, points) values
    (p_ws, 'Decision maker', 'decision_maker', 'equals', 'yes', 20), (p_ws, 'Influencer', 'decision_maker', 'equals', 'influencer', 10),
    (p_ws, 'High business relevance', 'business_relevance', 'equals', 'high', 20), (p_ws, 'Medium business relevance', 'business_relevance', 'equals', 'medium', 10),
    (p_ws, 'Budget of 5,000 or more', 'estimated_budget', 'gte', '5000', 15), (p_ws, 'Budget of 1,000 or more', 'estimated_budget', 'gte', '1000', 8),
    (p_ws, 'Has an email address', 'email', 'not_empty', null, 5), (p_ws, 'Email verified', 'email_status', 'equals', 'valid', 10),
    (p_ws, 'Email invalid', 'email_status', 'equals', 'invalid', -15), (p_ws, 'Has a phone number', 'phone', 'not_empty', null, 5),
    (p_ws, 'Came from a referral', 'source', 'equals', 'referral', 15), (p_ws, 'High priority', 'priority', 'equals', 'high', 10);
end $$;
revoke all on function public.seed_lead_scoring(uuid) from public, anon, authenticated;
create or replace function public.workspaces_seed_scoring() returns trigger language plpgsql security definer set search_path = public as $$
begin perform public.seed_lead_scoring(new.id); return null; end $$;
create trigger workspaces_seed_scoring after insert on public.workspaces for each row execute function public.workspaces_seed_scoring();
select public.seed_lead_scoring(id) from public.workspaces;
update public.leads set score_updated_at = now();       -- score existing leads once

-- ============ 6. duplicate detection (never changes anything; people review and merge)
create or replace function public.duplicate_groups(p_entity text)
returns table (group_key text, match_type text, record_id uuid, label text, detail text, created_at timestamptz)
language plpgsql stable security invoker set search_path = public as $$
begin
  if p_entity = 'leads' then
    return query
    with m as (
      select 'email'::text mt, lower(l.email) k, l.id from leads l where l.email is not null
      union all select 'phone', regexp_replace(l.phone, '\D', '', 'g'), l.id from leads l where length(regexp_replace(coalesce(l.phone, ''), '\D', '', 'g')) >= 7
      union all select 'person', lower(btrim(l.first_name || ' ' || coalesce(l.last_name, ''))) || '|' ||
                  case when l.organization_id is not null then 'org:' || l.organization_id else 'city:' || lower(l.city) end, l.id
                from leads l where l.organization_id is not null or l.city is not null),
    g as (select mt, k from m group by mt, k having count(*) > 1)
    select g.mt || ':' || g.k, g.mt, l.id, btrim(l.first_name || ' ' || coalesce(l.last_name, '')), concat_ws(' · ', l.email, l.phone, l.city), l.created_at
      from g join m on m.mt = g.mt and m.k = g.k join leads l on l.id = m.id order by 1, l.created_at;
  elsif p_entity = 'organizations' then
    return query
    with m as (
      select 'domain'::text mt, o.domain k, o.id from organizations o where o.domain is not null
      union all select 'name', o.name_key, o.id from organizations o where o.name_key is not null),
    g as (select mt, k from m group by mt, k having count(*) > 1)
    select g.mt || ':' || g.k, g.mt, o.id, o.name, concat_ws(' · ', o.domain, o.city), o.created_at
      from g join m on m.mt = g.mt and m.k = g.k join organizations o on o.id = m.id order by 1, o.created_at;
  elsif p_entity = 'contacts' then
    return query
    with m as (
      select 'email'::text mt, lower(c.email) k, c.id from contacts c where c.email is not null
      union all select 'person', lower(btrim(c.first_name || ' ' || coalesce(c.last_name, ''))) || '|org:' || c.organization_id, c.id from contacts c where c.organization_id is not null),
    g as (select mt, k from m group by mt, k having count(*) > 1)
    select g.mt || ':' || g.k, g.mt, c.id, btrim(c.first_name || ' ' || coalesce(c.last_name, '')), concat_ws(' · ', c.email, c.designation), c.created_at
      from g join m on m.mt = g.mt and m.k = g.k join contacts c on c.id = m.id order by 1, c.created_at;
  else
    raise exception 'Unknown record type.' using errcode = 'P0001';
  end if;
end $$;
grant execute on function public.duplicate_groups(text) to authenticated;

-- ============ 7. merge with conflict resolution and permanent history
create table public.merge_history (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  entity text not null check (entity in ('leads', 'organizations', 'contacts')),
  kept_id uuid not null,
  removed_id uuid not null,
  removed_snapshot jsonb not null,                  -- the full removed record, so nothing is lost
  field_choices jsonb not null default '{}'::jsonb, -- which fields took the removed record's value
  reassigned jsonb not null default '{}'::jsonb,    -- how many linked records moved, by table
  merged_by uuid references public.profiles(id) on delete set null,
  merged_at timestamptz not null default now()
);
create index merge_history_kept_idx on public.merge_history (entity, kept_id);
alter table public.merge_history enable row level security;
create policy merge_history_select on public.merge_history for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.has_permission(entity || '.manage')));
create trigger merge_history_immutable before update or delete on public.merge_history for each row execute function public.history_is_permanent();

-- Merges p_remove into p_keep. Blank fields on the kept record are filled from the removed one; p_choices {"city": "remove"} takes the removed value instead.
-- Linked records (activities, tasks, deals, emails, contacts...) move to the kept record. Needs the Manage permission for the record type.
create or replace function public.merge_records(p_entity text, p_keep uuid, p_remove uuid, p_choices jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k jsonb; r jsonb; ch jsonb := '{}'::jsonb; col text; moved jsonb := '{}'::jsonb; fk record; n int; cols text; ws uuid := current_workspace_id();
begin
  if p_entity not in ('leads', 'organizations', 'contacts') then raise exception 'Unknown record type.' using errcode = 'P0001'; end if;
  if p_keep = p_remove then raise exception 'Choose two different records to merge.' using errcode = 'P0001'; end if;
  if not has_permission(p_entity || '.manage') then raise exception 'You need permission to manage % to merge records.', p_entity using errcode = 'P0001'; end if;
  execute format('select to_jsonb(t) from public.%I t where id = $1', p_entity) into k using p_keep;
  execute format('select to_jsonb(t) from public.%I t where id = $1', p_entity) into r using p_remove;
  if k is null or r is null then raise exception 'One of the records no longer exists.' using errcode = 'P0001'; end if;
  if (k ->> 'workspace_id')::uuid <> ws or (r ->> 'workspace_id')::uuid <> ws then raise exception 'Both records must be in your workspace.' using errcode = 'P0001'; end if;

  for col in select column_name from information_schema.columns where table_schema = 'public' and table_name = p_entity
              and column_name not in ('id', 'workspace_id', 'created_at', 'created_by', 'updated_at', 'lead_number', 'name_key', 'domain', 'lead_score', 'score_updated_at',
                                      'converted_contact_id', 'converted_deal_id', 'converted_at') loop
    if r ->> col is not null and (p_choices ->> col = 'remove' or btrim(coalesce(k ->> col, '')) = '' or (col in ('email_status', 'decision_maker') and k ->> col in ('unverified', 'unknown'))) then
      ch := ch || jsonb_build_object(col, r -> col);
    end if;
  end loop;

  begin
    for fk in select c.conrelid::regclass::text as tbl, a.attname as colname
                from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
               where c.contype = 'f' and c.confrelid = ('public.' || p_entity)::regclass and array_length(c.conkey, 1) = 1 loop
      execute format('update %s set %I = $1 where %I = $2', fk.tbl, fk.colname, fk.colname) using p_keep, p_remove;
      get diagnostics n = row_count;
      if n > 0 then moved := moved || jsonb_build_object(fk.tbl, n); end if;
    end loop;
  exception when unique_violation then
    raise exception 'Both records are linked to something that can only be linked once (for example, both leads already have a deal). Resolve that first, then merge.' using errcode = 'P0001';
  end;

  execute format('delete from public.%I where id = $1', p_entity) using p_remove;
  if ch <> '{}'::jsonb then
    select string_agg(quote_ident(key), ', ') into cols from jsonb_object_keys(ch) as key;
    execute format('update public.%I set (%s) = (select %s from jsonb_populate_record(null::public.%I, $1)) where id = $2', p_entity, cols, cols, p_entity) using ch, p_keep;
  end if;

  insert into merge_history (workspace_id, entity, kept_id, removed_id, removed_snapshot, field_choices, reassigned, merged_by)
  values (ws, p_entity, p_keep, p_remove, r, p_choices, moved, auth.uid());
  insert into activities (workspace_id, activity_type, title, description, lead_id, contact_id, organization_id, user_id)
  values (ws, 'status_update', 'Merged with a duplicate', 'A duplicate record was merged into this one. Fields updated: ' || coalesce((select string_agg(key, ', ') from jsonb_object_keys(ch) key), 'none') || '.',
          case when p_entity = 'leads' then p_keep end, case when p_entity = 'contacts' then p_keep end, case when p_entity = 'organizations' then p_keep end, auth.uid());
  return jsonb_build_object('kept', p_keep, 'removed', p_remove, 'fields_updated', coalesce((select jsonb_agg(key) from jsonb_object_keys(ch) key), '[]'::jsonb), 'moved', moved);
end $$;
grant execute on function public.merge_records(text, uuid, uuid, jsonb) to authenticated;
