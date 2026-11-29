-- Lead overview: every number is calculated from records the caller can see (security invoker, so row level security applies).
-- Metrics the data model doesn't capture yet return null, so the screen can say "not tracked yet" rather than show a false zero.

create or replace function public.lead_overview(
  p_from date default null, p_to date default null, p_source text default null, p_industry text default null,
  p_city text default null, p_country text default null, p_assigned uuid default null,
  p_status text default null, p_priority text default null, p_size text default null)
returns jsonb language sql stable security invoker set search_path = public as $$
with base as (
  select l.id, l.workspace_id, l.status, l.assigned_to, l.phone
    from leads l left join organizations o on o.id = l.organization_id
   where (p_from is null or l.created_at >= p_from::timestamptz)
     and (p_to is null or l.created_at < (p_to + 1)::timestamptz)
     and (p_source is null or l.source = p_source)
     and (p_industry is null or coalesce(l.industry, o.industry) ilike '%' || p_industry || '%')
     and (p_city is null or l.city ilike '%' || p_city || '%')
     and (p_country is null or l.country ilike '%' || p_country || '%')
     and (p_assigned is null or l.assigned_to = p_assigned)
     and (p_status is null or l.status = p_status)
     and (p_priority is null or l.priority = p_priority)
     and (p_size is null or o.company_size = p_size)
),
ids as (select id from base),
-- Same phone number (ignoring punctuation) on another lead the caller can see.
dupes as (
  select b.id from base b
   where b.phone is not null and length(regexp_replace(b.phone, '\D', '', 'g')) >= 6
     and exists (select 1 from leads x where x.workspace_id = b.workspace_id and x.id <> b.id
                   and regexp_replace(x.phone, '\D', '', 'g') = regexp_replace(b.phone, '\D', '', 'g'))
)
select jsonb_build_object(
  'total', (select count(*)::int from base),
  'new', (select count(*)::int from base where status = 'new'),
  'unassigned', (select count(*)::int from base where assigned_to is null),
  'assigned', (select count(*)::int from base where assigned_to is not null),
  'contacted', (select count(*)::int from base where status = 'contacted'),
  'qualified', (select count(*)::int from base where status = 'qualified'),
  'unqualified', (select count(*)::int from base where status = 'unqualified'),
  'converted', (select count(*)::int from base where status = 'converted'),
  'lost', (select count(*)::int from base where status = 'lost'),
  'duplicates', (select count(*)::int from dupes),
  'followups_due', (select count(*)::int from tasks t where t.status in ('pending', 'in_progress')
                      and t.task_type in ('follow_up', 'phone_call', 'email') and t.due_date = current_date and t.lead_id in (select id from ids)),
  'followups_overdue', (select count(*)::int from tasks t where t.status in ('pending', 'in_progress')
                      and t.task_type in ('follow_up', 'phone_call', 'email') and t.due_date < current_date and t.lead_id in (select id from ids)),
  'meetings_scheduled', (select count(*)::int from tasks t where t.status in ('pending', 'in_progress')
                      and t.task_type = 'meeting' and t.due_date >= current_date and t.lead_id in (select id from ids)),
  'interested', null,
  'unverified_contacts', null
)
$$;
grant execute on function public.lead_overview(date, date, text, text, text, text, uuid, text, text, text) to authenticated;

-- Live refresh of the overview: leads and tasks are published to Realtime when it's enabled for the project.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.leads; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.tasks; exception when duplicate_object then null; end;
  end if;
end $$;
