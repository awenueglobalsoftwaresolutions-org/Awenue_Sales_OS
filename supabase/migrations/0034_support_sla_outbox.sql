-- Support tickets, phase 2: 14-day resolution deadline with reminders and escalation, client-visible follow-ups,
-- and a database outbox so every client email is sent (with retries and a log) instead of depending on a browser.

-- ============ 1. client address. Client emails go ONLY to this address (never to staff).
alter table public.organizations add column if not exists support_email text
  check (support_email is null or support_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
alter table public.support_tickets add column if not exists client_email text
  check (client_email is null or client_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
create or replace function public.tickets_client_email() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.client_email is null then
    select support_email into new.client_email from organizations where id = new.organization_id;
  end if;
  return new;
end $$;
drop trigger if exists tickets_client_email on public.support_tickets;
create trigger tickets_client_email before insert on public.support_tickets for each row execute function public.tickets_client_email();

-- ============ 2. the 14-day deadline and reminder state
alter table public.support_tickets
  add column if not exists sla_due_at timestamptz,
  add column if not exists sla_reminded_at timestamptz,
  add column if not exists sla_escalated_at timestamptz;
update public.support_tickets set sla_due_at = created_at + interval '14 days' where sla_due_at is null;
create or replace function public.tickets_sla_default() returns trigger language plpgsql as $$
begin
  if new.sla_due_at is null then new.sla_due_at := coalesce(new.created_at, now()) + interval '14 days'; end if;
  return new;
end $$;
drop trigger if exists tickets_sla_default on public.support_tickets;
create trigger tickets_sla_default before insert on public.support_tickets for each row execute function public.tickets_sla_default();
create index if not exists support_tickets_sla_idx on public.support_tickets (sla_due_at) where status not in ('resolved', 'closed');

-- ============ 3. remarks: only client-visible follow-ups go to the client
alter table public.ticket_comments add column if not exists visibility text not null default 'internal' check (visibility in ('client', 'internal'));

-- New notification types for the deadline.
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in ('ticket_assigned', 'ticket_remark', 'ticket_status', 'ticket_resolved', 'ticket_closed',
  'project_assigned', 'reminder_assigned', 'task_assigned', 'deal_assigned', 'general', 'ticket_sla_due', 'ticket_sla_breached'));

-- ============ 4. the outbox: one row per email to a client. Written in the same transaction as the change.
create table public.support_email_outbox (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  event_type text not null check (event_type in ('ticket_created', 'ticket_reply', 'ticket_status_changed', 'ticket_resolved', 'ticket_closed')),
  comment_id bigint references public.ticket_comments(id) on delete set null,
  idempotency_key text not null unique,
  recipient_email text,
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'skipped')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index support_email_outbox_queue_idx on public.support_email_outbox (status, next_attempt_at) where status = 'queued';
alter table public.support_email_outbox enable row level security;
create policy outbox_select on public.support_email_outbox for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('tickets', 'view')));

create or replace function public.enqueue_ticket_email(p_ticket uuid, p_event text, p_key text, p_comment bigint default null) returns void
language plpgsql security definer set search_path = public as $$
declare t record;
begin
  select * into t from support_tickets where id = p_ticket;
  if not found then return; end if;
  insert into support_email_outbox (workspace_id, ticket_id, event_type, comment_id, idempotency_key, recipient_email, status)
  values (t.workspace_id, t.id, p_event, p_comment, p_key, t.client_email,
          case when t.client_email is null then 'skipped' else 'queued' end)
  on conflict (idempotency_key) do nothing;
end $$;
revoke all on function public.enqueue_ticket_email(uuid, text, text, bigint) from public, anon, authenticated;

create or replace function public.tickets_email_events() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform enqueue_ticket_email(new.id, 'ticket_created', 'ticket:' || new.id || ':created');
  elsif new.status is distinct from old.status then
    if new.status = 'resolved' then perform enqueue_ticket_email(new.id, 'ticket_resolved', 'ticket:' || new.id || ':resolved:' || extract(epoch from clock_timestamp())::bigint);
    elsif new.status = 'closed' then perform enqueue_ticket_email(new.id, 'ticket_closed', 'ticket:' || new.id || ':closed:' || extract(epoch from clock_timestamp())::bigint);
    elsif new.status in ('waiting_client', 'under_review', 'in_progress') then
      perform enqueue_ticket_email(new.id, 'ticket_status_changed', 'ticket:' || new.id || ':status:' || new.status || ':' || extract(epoch from clock_timestamp())::bigint);
    end if;
  end if;
  return null;
end $$;
create trigger tickets_email_events after insert or update of status on public.support_tickets for each row execute function public.tickets_email_events();

create or replace function public.comments_email_events() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.visibility = 'client' then
    perform enqueue_ticket_email(new.ticket_id, 'ticket_reply', 'comment:' || new.id, new.id);
  end if;
  return null;
end $$;
create trigger comments_email_events after insert on public.ticket_comments for each row execute function public.comments_email_events();

-- ============ 5. the Worker's functions (service role only)
create or replace function public.claim_support_emails(p_limit int default 10) returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  with due as (
    select id from support_email_outbox where status = 'queued' and next_attempt_at <= now()
     order by id for update skip locked limit greatest(least(p_limit, 25), 1)
  ), claimed as (
    update support_email_outbox o set attempts = o.attempts + 1, next_attempt_at = now() + interval '10 minutes'
      from due where o.id = due.id returning o.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'workspace_id', c.workspace_id, 'event_type', c.event_type, 'idempotency_key', c.idempotency_key,
      'recipient_email', c.recipient_email, 'attempts', c.attempts,
      'ticket', jsonb_build_object('id', t.id, 'ticket_number', t.ticket_number, 'subject', t.subject, 'description', t.description,
                                   'category', t.category, 'status', t.status, 'resolution', t.resolution, 'sla_due_at', t.sla_due_at),
      'comment', (select body from ticket_comments where id = c.comment_id),
      'agent', (select coalesce(nullif(p.full_name, ''), p.email) from profiles p where p.id = coalesce(t.assigned_to, t.created_by)),
      'client_name', (select name from organizations where id = t.organization_id)
    )), '[]'::jsonb)
    into out
    from claimed c join support_tickets t on t.id = c.ticket_id;
  return out;
end $$;
revoke all on function public.claim_support_emails(int) from public, anon, authenticated;
grant execute on function public.claim_support_emails(int) to service_role;

create or replace function public.finish_support_email(p_id bigint, p_status text, p_error text) returns void
language plpgsql security definer set search_path = public as $$
declare o support_email_outbox;
begin
  select * into o from support_email_outbox where id = p_id;
  if not found then return; end if;
  if p_status = 'sent' then
    update support_email_outbox set status = 'sent', sent_at = now(), last_error = null where id = p_id;
  elsif o.attempts >= 5 then
    update support_email_outbox set status = 'failed', last_error = p_error where id = p_id;
  else
    update support_email_outbox set status = 'queued', last_error = p_error, next_attempt_at = now() + (o.attempts * interval '5 minutes') where id = p_id;
  end if;
end $$;
revoke all on function public.finish_support_email(bigint, text, text) from public, anon, authenticated;
grant execute on function public.finish_support_email(bigint, text, text) to service_role;

-- The deadline sweep. Runs every few minutes from the Worker.
-- Two days before the deadline: the assignee is reminded once. After the deadline: the assignee and their manager are told once.
create or replace function public.support_sla_sweep() returns jsonb language plpgsql security definer set search_path = public as $$
declare t record; target uuid; reminded int := 0; escalated int := 0; mgr uuid;
begin
  for t in select * from support_tickets where status not in ('resolved', 'closed') and sla_due_at <= now() + interval '2 days'
             and sla_reminded_at is null and sla_escalated_at is null loop
    target := coalesce(t.assigned_to, t.created_by);
    perform notify_user(t.workspace_id, target, 'ticket_sla_due', 'Ticket due in 2 days',
      'TKT-' || lpad(t.ticket_number::text, 4, '0') || ' · ' || t.subject || '. Close it with a resolution before the deadline.', '/tickets?q=' || t.id, null);
    update support_tickets set sla_reminded_at = now() where id = t.id;
    reminded := reminded + 1;
  end loop;
  for t in select * from support_tickets where status not in ('resolved', 'closed') and sla_due_at < now()
             and sla_escalated_at is null loop
    target := coalesce(t.assigned_to, t.created_by);
    perform notify_user(t.workspace_id, target, 'ticket_sla_breached', 'Ticket past its 14-day deadline',
      'TKT-' || lpad(t.ticket_number::text, 4, '0') || ' · ' || t.subject || ' is still open. Resolve and close it now.', '/tickets?q=' || t.id, null);
    select manager_id into mgr from profiles where id = target;
    if mgr is not null then
      perform notify_user(t.workspace_id, mgr, 'ticket_sla_breached', 'Ticket past its 14-day deadline',
        'TKT-' || lpad(t.ticket_number::text, 4, '0') || ' · ' || t.subject || ' is past its deadline and still open.', '/tickets?q=' || t.id, null);
    end if;
    update support_tickets set sla_escalated_at = now() where id = t.id;
    escalated := escalated + 1;
  end loop;
  return jsonb_build_object('reminded', reminded, 'escalated', escalated);
end $$;
revoke all on function public.support_sla_sweep() from public, anon, authenticated;
grant execute on function public.support_sla_sweep() to service_role;
