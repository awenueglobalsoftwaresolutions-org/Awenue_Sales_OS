-- Phase 2: Project Collaboration & Operations (Additive & Rollback-Safe)
-- Covers:
--   1. project_updates (manual structured updates) & project_activity_logs (automatic system history)
--   2. project_comments (with task_id, mentions, is_internal + RLS hiding internal from Sales/external)
--   3. Support Ticket Integration (stage_id, converted_task_id on support_tickets)
--   4. Project-linked Reminders (stage_id, task_id, ticket_id on project_reminders)
--   5. project_documents (categorized deliverables with versioning & internal visibility RLS)

-- ============================================================================
-- 1. PROJECT UPDATES (MANUAL) & PROJECT ACTIVITY LOGS (AUTOMATIC)
-- ============================================================================
alter table public.project_updates
  add column if not exists completed text check (char_length(completed) <= 3000),
  add column if not exists in_progress text check (char_length(in_progress) <= 3000),
  add column if not exists next_steps text check (char_length(next_steps) <= 3000),
  add column if not exists blockers text check (char_length(blockers) <= 3000),
  add column if not exists help_required text check (char_length(help_required) <= 3000),
  add column if not exists is_internal boolean not null default false,
  add column if not exists mentions uuid[] not null default '{}';

create index if not exists project_updates_internal_idx
  on public.project_updates (project_id, is_internal, created_at desc);

create table if not exists public.project_activity_logs (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  stage_id uuid references public.project_stages(id) on delete set null,
  task_id uuid references public.project_tasks(id) on delete set null,
  event_type text not null,
  summary text not null check (char_length(btrim(summary)) between 1 and 1000),
  actor_id uuid references public.profiles(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists project_activity_logs_project_idx
  on public.project_activity_logs (project_id, created_at desc);

-- ============================================================================
-- 2. PROJECT COMMENTS (WITH INTERNAL VISIBILITY RLS)
-- ============================================================================
create table if not exists public.project_comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  task_id uuid references public.project_tasks(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  mentions uuid[] not null default '{}',
  is_internal boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists project_comments_project_idx
  on public.project_comments (project_id, created_at desc);
create index if not exists project_comments_task_idx
  on public.project_comments (task_id, created_at desc);

-- Helper: determines whether current user can view internal project collaboration items
-- Hides is_internal = true from sales_executive / Viewer / external roles
create or replace function public.can_view_internal_project_items(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    (select public.can_do('projects', 'manage'))
    or exists (
      select 1
        from public.project_members pm
       where pm.project_id = p_project_id
         and pm.user_id = auth.uid()
         and pm.status = 'Active'
         and pm.role in ('Project Lead', 'Developer')
    );
$$;

-- ============================================================================
-- 3. SUPPORT TICKET INTEGRATION
-- ============================================================================
alter table public.support_tickets
  add column if not exists stage_id uuid references public.project_stages(id) on delete set null,
  add column if not exists converted_task_id uuid references public.project_tasks(id) on delete set null;

create index if not exists support_tickets_stage_idx
  on public.support_tickets (stage_id);
create index if not exists support_tickets_converted_task_idx
  on public.support_tickets (converted_task_id);

-- ============================================================================
-- 4. PROJECT-LINKED REMINDERS
-- ============================================================================
alter table public.project_reminders
  add column if not exists stage_id uuid references public.project_stages(id) on delete set null,
  add column if not exists task_id uuid references public.project_tasks(id) on delete set null,
  add column if not exists ticket_id uuid references public.support_tickets(id) on delete set null;

create index if not exists project_reminders_stage_idx
  on public.project_reminders (stage_id);
create index if not exists project_reminders_task_idx
  on public.project_reminders (task_id);
create index if not exists project_reminders_ticket_idx
  on public.project_reminders (ticket_id);

-- ============================================================================
-- 5. PROJECT DOCUMENTS & DELIVERABLES
-- ============================================================================
create table if not exists public.project_documents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  stage_id uuid references public.project_stages(id) on delete set null,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  category text not null default 'Requirements'
    check (category in (
      'Requirements',
      'Technical Spec',
      'API/DB',
      'UI/UX',
      'QA Evidence',
      'Deployment',
      'Client Handover'
    )),
  version text not null default '1.0' check (char_length(btrim(version)) between 1 and 32),
  file_url text not null check (char_length(btrim(file_url)) between 1 and 2000),
  notes text check (char_length(notes) <= 2000),
  is_internal boolean not null default false,
  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists project_documents_project_cat_idx
  on public.project_documents (project_id, category, created_at desc);

-- ============================================================================
-- RLS POLICIES
-- ============================================================================
alter table public.project_activity_logs enable row level security;
alter table public.project_comments enable row level security;
alter table public.project_documents enable row level security;

-- project_activity_logs
drop policy if exists project_activity_logs_select on public.project_activity_logs;
create policy project_activity_logs_select on public.project_activity_logs
  for select to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_do('projects', 'view'))
  );

drop policy if exists project_activity_logs_insert on public.project_activity_logs;
create policy project_activity_logs_insert on public.project_activity_logs
  for insert to authenticated
  with check (
    workspace_id = (select public.current_workspace_id())
    and (
      (select public.can_do('projects', 'edit'))
      or (select public.can_access_project(project_id, array['Project Lead', 'Developer']))
    )
  );

-- project_comments
drop policy if exists project_comments_select on public.project_comments;
create policy project_comments_select on public.project_comments
  for select to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_do('projects', 'view'))
    and (
      not is_internal
      or (select public.can_view_internal_project_items(project_id))
    )
  );

drop policy if exists project_comments_insert on public.project_comments;
create policy project_comments_insert on public.project_comments
  for insert to authenticated
  with check (
    workspace_id = (select public.current_workspace_id())
    and created_by = (select auth.uid())
    and (
      (select public.can_do('projects', 'edit'))
      or (select public.can_access_project(project_id, array['Project Lead', 'Developer']))
    )
  );

drop policy if exists project_comments_update on public.project_comments;
create policy project_comments_update on public.project_comments
  for update to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (
      created_by = (select auth.uid())
      or (select public.can_do('projects', 'manage'))
    )
  )
  with check (workspace_id = (select public.current_workspace_id()));

drop policy if exists project_comments_delete on public.project_comments;
create policy project_comments_delete on public.project_comments
  for delete to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (
      created_by = (select auth.uid())
      or (select public.can_do('projects', 'manage'))
    )
  );

-- project_documents
drop policy if exists project_documents_select on public.project_documents;
create policy project_documents_select on public.project_documents
  for select to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_do('projects', 'view'))
    and (
      not is_internal
      or (select public.can_view_internal_project_items(project_id))
    )
  );

drop policy if exists project_documents_insert on public.project_documents;
create policy project_documents_insert on public.project_documents
  for insert to authenticated
  with check (
    workspace_id = (select public.current_workspace_id())
    and (
      (select public.can_do('projects', 'edit'))
      or (select public.can_access_project(project_id, array['Project Lead', 'Developer']))
    )
  );

drop policy if exists project_documents_update on public.project_documents;
create policy project_documents_update on public.project_documents
  for update to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (
      (select public.can_do('projects', 'manage'))
      or (select public.can_access_project(project_id, array['Project Lead', 'Developer']))
    )
  )
  with check (workspace_id = (select public.current_workspace_id()));

drop policy if exists project_documents_delete on public.project_documents;
create policy project_documents_delete on public.project_documents
  for delete to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (
      (select public.can_do('projects', 'delete'))
      or (select public.can_access_project(project_id, array['Project Lead']))
    )
  );
