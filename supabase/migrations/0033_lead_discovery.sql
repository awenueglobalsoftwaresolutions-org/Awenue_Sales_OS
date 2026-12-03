-- Phase 3: lead discovery. Providers are configured per workspace with a credit limit. Jobs run in the Worker
-- (service role). Every discovered record is recorded with its source, and duplicates are never imported twice.

-- ============ 1. provider configuration per workspace (no API keys here; keys are Worker secrets)
create table public.lead_discovery_providers (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  key text not null check (key in ('apollo', 'hunter', 'prospeo', 'people_data_labs')),
  enabled boolean not null default false,
  credit_limit int not null default 0 check (credit_limit >= 0),
  credits_used int not null default 0 check (credits_used >= 0),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, key)
);
alter table public.lead_discovery_providers enable row level security;
create policy discovery_providers_select on public.lead_discovery_providers for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('leads', 'view')));
create trigger audit_row_change after insert or update or delete on public.lead_discovery_providers for each row execute function public.audit_row_change('leads');

create or replace function public.seed_discovery_providers(p_ws uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  insert into lead_discovery_providers (workspace_id, key) values (p_ws, 'apollo'), (p_ws, 'hunter'), (p_ws, 'prospeo'), (p_ws, 'people_data_labs')
  on conflict do nothing;
end $$;
revoke all on function public.seed_discovery_providers(uuid) from public, anon, authenticated;
select public.seed_discovery_providers(id) from public.workspaces;
create or replace function public.workspaces_seed_discovery() returns trigger language plpgsql security definer set search_path = public as $$
begin perform public.seed_discovery_providers(new.id); return null; end $$;
create trigger workspaces_seed_discovery after insert on public.workspaces for each row execute function public.workspaces_seed_discovery();

-- ============ 2. jobs and results
create table public.lead_discovery_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  provider text not null check (provider in ('apollo', 'hunter', 'prospeo', 'people_data_labs')),
  params jsonb not null default '{}'::jsonb,
  requested_count int not null check (requested_count between 1 and 500),
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed', 'cancelled')),
  cursor text,                                   -- where a long job resumes
  requested_by uuid references public.profiles(id) on delete set null,
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  records_found int not null default 0, imported int not null default 0, rejected int not null default 0, duplicates int not null default 0,
  credits_used int not null default 0,
  error_message text check (char_length(error_message) <= 1000),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index lead_discovery_jobs_queue_idx on public.lead_discovery_jobs (status, next_attempt_at) where status in ('queued', 'running');
create index lead_discovery_jobs_ws_idx on public.lead_discovery_jobs (workspace_id, created_at desc);
alter table public.lead_discovery_jobs enable row level security;
create policy discovery_jobs_select on public.lead_discovery_jobs for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('leads', 'view')));

create table public.lead_discovery_results (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.lead_discovery_jobs(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  provider_ref text not null,
  status text not null check (status in ('imported', 'rejected', 'duplicate')),
  reason text check (char_length(reason) <= 300),
  lead_id uuid references public.leads(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (job_id, provider_ref)
);
alter table public.lead_discovery_results enable row level security;
create policy discovery_results_select on public.lead_discovery_results for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('leads', 'view')));

-- Where a lead came from. A provider's record can only create one lead in a workspace.
alter table public.leads add column if not exists source_provider text,
  add column if not exists source_ref text,
  add column if not exists discovery_job_id uuid references public.lead_discovery_jobs(id) on delete set null;
create unique index if not exists leads_source_ref_uq on public.leads (workspace_id, source_provider, source_ref) where source_ref is not null;

-- ============ 3. people start jobs, change settings, and cancel queued jobs (managers only).
-- These run with owner rights because providers and jobs have no write policies; each one checks leads.manage itself.
create or replace function public.set_discovery_provider(p_key text, p_enabled boolean, p_credit_limit int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_permission('leads.manage') then raise exception 'You need permission to manage leads to change discovery providers.' using errcode = 'P0001'; end if;
  if p_credit_limit < 0 then raise exception 'The credit limit can''t be negative.' using errcode = 'P0001'; end if;
  update lead_discovery_providers set enabled = p_enabled, credit_limit = p_credit_limit, updated_by = auth.uid(), updated_at = now()
   where workspace_id = current_workspace_id() and key = p_key;
  if not found then raise exception 'Unknown provider.' using errcode = 'P0001'; end if;
end $$;
grant execute on function public.set_discovery_provider(text, boolean, int) to authenticated;

create or replace function public.create_discovery_job(p_provider text, p_params jsonb, p_count int) returns uuid
language plpgsql security definer set search_path = public as $$
declare p record; v_id uuid;
begin
  if not has_permission('leads.manage') then raise exception 'You need permission to manage leads to start a discovery search.' using errcode = 'P0001'; end if;
  select * into p from lead_discovery_providers where workspace_id = current_workspace_id() and key = p_provider;
  if not found then raise exception 'Unknown provider.' using errcode = 'P0001'; end if;
  if not p.enabled then raise exception 'This provider is switched off. Turn it on in discovery settings first.' using errcode = 'P0001'; end if;
  if p.credit_limit - p.credits_used < p_count then
    raise exception 'Not enough credits: % left, % needed. Ask an administrator to raise the limit.', greatest(p.credit_limit - p.credits_used, 0), p_count using errcode = 'P0001';
  end if;
  insert into lead_discovery_jobs (workspace_id, provider, params, requested_count, requested_by)
  values (current_workspace_id(), p_provider, coalesce(p_params, '{}'::jsonb), p_count, auth.uid())
  returning id into v_id;
  return v_id;
end $$;
grant execute on function public.create_discovery_job(text, jsonb, int) to authenticated;

create or replace function public.cancel_discovery_job(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_permission('leads.manage') then raise exception 'You need permission to manage leads to cancel a search.' using errcode = 'P0001'; end if;
  update lead_discovery_jobs set status = 'cancelled', finished_at = now() where id = p_id and status = 'queued';
  if not found then raise exception 'Only queued searches can be cancelled.' using errcode = 'P0001'; end if;
end $$;
grant execute on function public.cancel_discovery_job(uuid) to authenticated;

-- ============ 4. the Worker's functions (service role only)
create or replace function public.claim_discovery_jobs(p_limit int default 3) returns setof lead_discovery_jobs
language plpgsql security definer set search_path = public as $$
begin
  return query
  update lead_discovery_jobs j set status = 'running', started_at = coalesce(j.started_at, now()), attempts = j.attempts + 1
   where j.id in (select id from lead_discovery_jobs where next_attempt_at <= now()
                     and (status = 'queued' or (status = 'running' and started_at < now() - interval '10 minutes'))
                   order by created_at for update skip locked limit greatest(p_limit, 1))
  returning j.*;
end $$;
revoke all on function public.claim_discovery_jobs(int) from public, anon, authenticated;

-- Imports one candidate from a provider. Duplicates are matched on email, phone, or the provider's own id; nothing existing is overwritten.
create or replace function public.discovery_import_candidate(p_job uuid, p_cand jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare j lead_discovery_jobs; ref text := nullif(btrim(p_cand->>'provider_ref'), ''); em text := lower(nullif(btrim(p_cand->>'email'), ''));
  ph text := regexp_replace(coalesce(p_cand->>'phone', ''), '\D', '', 'g'); org_id uuid; lead_id uuid; reason text; status text;
  org_name text := nullif(btrim(p_cand->>'company'), ''); first_nm text := nullif(btrim(p_cand->>'first_name'), '');
begin
  select * into j from lead_discovery_jobs where id = p_job;
  if not found then raise exception 'Unknown job.' using errcode = 'P0001'; end if;
  if ref is null then status := 'rejected'; reason := 'The provider didn''t give a record id';
  elsif first_nm is null then status := 'rejected'; reason := 'No name';
  elsif em is null and length(ph) < 7 then status := 'rejected'; reason := 'No usable email or phone number';
  elsif em is not null and em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then status := 'rejected'; reason := 'Invalid email address';
  elsif exists (select 1 from leads where workspace_id = j.workspace_id and source_provider = j.provider and source_ref = ref) then
    status := 'duplicate'; reason := 'This record was already imported';
  elsif em is not null and exists (select 1 from leads where workspace_id = j.workspace_id and lower(email) = em) then
    status := 'duplicate'; reason := 'A lead with this email already exists';
  elsif length(ph) >= 7 and exists (select 1 from leads where workspace_id = j.workspace_id and regexp_replace(coalesce(phone, ''), '\D', '', 'g') = ph) then
    status := 'duplicate'; reason := 'A lead with this phone number already exists';
  end if;

  if status is null then
    if org_name is not null then
      select id into org_id from organizations where workspace_id = j.workspace_id
        and (name_key = public.norm_name(org_name) or (nullif(btrim(p_cand->>'website'), '') is not null and domain = public.norm_domain(p_cand->>'website'))) limit 1;
      if org_id is null then
        insert into organizations (workspace_id, name, website, industry, city, country, source, created_by)
        values (j.workspace_id, org_name, nullif(btrim(p_cand->>'website'), ''), nullif(btrim(p_cand->>'industry'), ''), nullif(btrim(p_cand->>'city'), ''),
                nullif(btrim(p_cand->>'country'), ''), j.provider, j.requested_by)
        returning id into org_id;
      end if;
    end if;
    insert into leads (workspace_id, first_name, last_name, job_title, email, phone, website, industry, city, country, organization_id,
                       source, source_provider, source_ref, discovery_job_id, status, priority, created_by)
    values (j.workspace_id, first_nm, nullif(btrim(p_cand->>'last_name'), ''), nullif(btrim(p_cand->>'job_title'), ''), em,
            nullif(btrim(p_cand->>'phone'), ''), nullif(btrim(p_cand->>'website'), ''), nullif(btrim(p_cand->>'industry'), ''),
            nullif(btrim(p_cand->>'city'), ''), nullif(btrim(p_cand->>'country'), ''), org_id, 'other', j.provider, ref, j.id, 'new', 'medium', j.requested_by)
    returning id into lead_id;
    status := 'imported'; reason := null;
  else
    lead_id := null;
  end if;

  insert into lead_discovery_results (job_id, workspace_id, provider_ref, status, reason, lead_id)
  values (j.id, j.workspace_id, coalesce(ref, 'unknown-' || j.records_found::text), status, reason, lead_id)
  on conflict (job_id, provider_ref) do nothing;
  return status;
end $$;
revoke all on function public.discovery_import_candidate(uuid, jsonb) from public, anon, authenticated;

-- Records the outcome of a run. The run's credits are taken from the workspace provider allowance.
create or replace function public.complete_discovery_job(p_job uuid, p_status text, p_add_found int, p_add_imported int, p_add_rejected int,
  p_add_duplicates int, p_add_credits int, p_cursor text, p_error text) returns void
language plpgsql security definer set search_path = public as $$
declare j lead_discovery_jobs;
begin
  if p_status not in ('queued', 'completed', 'failed') then raise exception 'Invalid status.' using errcode = 'P0001'; end if;
  update lead_discovery_jobs set records_found = records_found + p_add_found, imported = imported + p_add_imported, rejected = rejected + p_add_rejected,
      duplicates = duplicates + p_add_duplicates, credits_used = credits_used + p_add_credits, cursor = p_cursor, error_message = p_error,
      status = p_status, next_attempt_at = case when p_status = 'queued' then now() + interval '1 minute' else next_attempt_at end,
      finished_at = case when p_status in ('completed', 'failed') then now() else null end
   where id = p_job returning * into j;
  if not found then raise exception 'Unknown job.' using errcode = 'P0001'; end if;
  if p_add_credits > 0 then
    update lead_discovery_providers set credits_used = credits_used + p_add_credits, updated_at = now()
     where workspace_id = j.workspace_id and key = j.provider;
  end if;
end $$;
revoke all on function public.complete_discovery_job(uuid, text, int, int, int, int, int, text, text) from public, anon, authenticated;
