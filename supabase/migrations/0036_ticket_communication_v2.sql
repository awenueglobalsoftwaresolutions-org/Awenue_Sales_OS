-- Ticket communication, round two: editable email templates per workspace, saved drafts (only their author sees them),
-- and read access to the email log from contact profiles.

-- ============ 1. templates the administrators can edit. The Worker reads the event type from here.
create table public.ticket_email_templates (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  key text not null check (key in ('acknowledgement', 'assignment', 'in_progress', 'info_request', 'followup', 'resolution', 'closed', 'reopened')),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  event_type text not null check (event_type in ('ticket_created', 'ticket_assigned', 'ticket_status_changed', 'ticket_reply', 'ticket_resolved', 'ticket_closed', 'ticket_reopened')),
  subject text not null check (char_length(btrim(subject)) between 1 and 300),
  body text not null check (char_length(body) between 1 and 60000),
  is_active boolean not null default true,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, key)
);
alter table public.ticket_email_templates enable row level security;
create policy ticket_templates_view on public.ticket_email_templates for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('tickets', 'view')));
create policy ticket_templates_write on public.ticket_email_templates for update to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('settings', 'manage')))
  with check (workspace_id = (select public.current_workspace_id()) and (select public.can_do('settings', 'manage')));
create trigger ticket_templates_audit after update on public.ticket_email_templates for each row execute function public.audit_row_change('tickets');

create or replace function public.seed_ticket_templates(p_ws uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  insert into ticket_email_templates (workspace_id, key, label, event_type, subject, body) values
  (p_ws, 'acknowledgement', 'Ticket acknowledgement', 'ticket_created', 'We have received {{ticket_id}}: {{ticket_subject}}',
   '<p>Hello {{client_name}},</p><p>Thank you for contacting {{support_team_name}}. We have received your request <strong>{{ticket_id}}</strong> about “{{ticket_subject}}”. It is currently {{ticket_status}}.</p><p>We will keep you updated.</p>'),
  (p_ws, 'assignment', 'Assignment notification', 'ticket_assigned', '{{ticket_id}} is now with {{assigned_to}}',
   '<p>Hello {{client_name}},</p><p>Your request <strong>{{ticket_id}}</strong> ({{ticket_subject}}) has been assigned to <strong>{{assigned_to}}</strong>.</p>'),
  (p_ws, 'in_progress', 'Work in progress', 'ticket_status_changed', 'Update on {{ticket_id}}: work in progress',
   '<p>Hello {{client_name}},</p><p>We are working on <strong>{{ticket_id}}</strong> ({{ticket_subject}}). Current status: {{ticket_status}}.</p>'),
  (p_ws, 'info_request', 'Additional information required', 'ticket_status_changed', 'We need more information for {{ticket_id}}',
   '<p>Hello {{client_name}},</p><p>To continue with <strong>{{ticket_id}}</strong> ({{ticket_subject}}) we need some more information from you. Please reply to this email with the details.</p>'),
  (p_ws, 'followup', 'Follow-up', 'ticket_reply', 'Update on {{ticket_id}}: {{ticket_subject}}',
   '<p>Hello {{client_name}},</p><p>Here is an update on <strong>{{ticket_id}}</strong>.</p>'),
  (p_ws, 'resolution', 'Resolution', 'ticket_resolved', 'Resolved: {{ticket_id}} ({{ticket_subject}})',
   '<p>Hello {{client_name}},</p><p>We have resolved <strong>{{ticket_id}}</strong> ({{ticket_subject}}).</p><p><strong>Resolution:</strong><br>{{resolution}}</p><p>If anything is still not right, reply to this email and we will reopen the ticket.</p>'),
  (p_ws, 'closed', 'Closure confirmation', 'ticket_closed', 'Closed: {{ticket_id}} ({{ticket_subject}})',
   '<p>Hello {{client_name}},</p><p>Ticket <strong>{{ticket_id}}</strong> ({{ticket_subject}}) is now closed.</p><p><strong>Resolution:</strong><br>{{resolution}}</p><p>Thank you for your patience.</p>'),
  (p_ws, 'reopened', 'Reopening notification', 'ticket_reopened', 'Reopened: {{ticket_id}} ({{ticket_subject}})',
   '<p>Hello {{client_name}},</p><p>We have reopened <strong>{{ticket_id}}</strong> ({{ticket_subject}}) and are looking at it again.</p>')
  on conflict (workspace_id, key) do nothing;
end $$;
revoke all on function public.seed_ticket_templates(uuid) from public, anon, authenticated;
select public.seed_ticket_templates(id) from public.workspaces;
create or replace function public.workspaces_seed_ticket_templates() returns trigger language plpgsql security definer set search_path = public as $$
begin perform public.seed_ticket_templates(new.id); return null; end $$;
create trigger workspaces_seed_ticket_templates after insert on public.workspaces for each row execute function public.workspaces_seed_ticket_templates();

-- ============ 2. drafts. Only the person who wrote one can see or change it.
create table public.email_drafts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  template_key text,
  to_addresses text check (char_length(to_addresses) <= 2000),
  cc_addresses text check (char_length(cc_addresses) <= 2000),
  bcc_addresses text check (char_length(bcc_addresses) <= 2000),
  subject text check (char_length(subject) <= 300),
  body text check (char_length(body) <= 60000),
  include_signature boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (user_id, ticket_id)
);
alter table public.email_drafts enable row level security;
create policy drafts_own on public.email_drafts for all to authenticated
  using (user_id = (select auth.uid()) and workspace_id = (select public.current_workspace_id()))
  with check (user_id = (select auth.uid()) and workspace_id = (select public.current_workspace_id()));
create trigger email_drafts_updated before update on public.email_drafts for each row execute function public.set_updated_at();

-- ============ 3. contact profiles can read the emails sent to that contact (matched by address).
create policy email_logs_contact_history on public.email_notification_logs for select to authenticated
  using (workspace_id = (select public.current_workspace_id())
         and (select public.can_do('contacts', 'view')));
