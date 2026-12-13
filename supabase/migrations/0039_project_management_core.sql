-- Phase 1: Project Management Core (Additive & Rollback-Safe)
-- Covers:
--   1. Project membership & team assignment (project_members)
--   2. 7-stage workflow enhancements (project_stages extensions + project_stage_history)
--   3. Task management enhancements (project_tasks)
--   4. 3-layer RBAC helper functions, RLS policies, and project_audit_logs

-- ============================================================================
-- 1. PROJECT MEMBERSHIP & TEAM ASSIGNMENT
-- ============================================================================
create table if not exists public.project_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'Developer'
    check (role in ('Project Lead', 'Developer', 'Viewer')),
  responsibility text check (char_length(responsibility) <= 500),
  status text not null default 'Active'
    check (status in ('Invited', 'Active', 'Suspended', 'Removed')),
  assigned_by uuid references public.profiles(id) on delete set null,
  assigned_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, user_id)
);

create index if not exists project_members_ws_project_idx
  on public.project_members (workspace_id, project_id, status);
create index if not exists project_members_user_idx
  on public.project_members (user_id, status);

-- Bulk team assignment helper (prevents duplicates via ON CONFLICT DO NOTHING)
create or replace function public.assign_project_team(
  p_project_id uuid,
  p_user_ids uuid[],
  p_role text default 'Developer',
  p_responsibility text default null
) returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws uuid;
  v_uid uuid := auth.uid();
  v_inserted int := 0;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  if p_role not in ('Project Lead', 'Developer', 'Viewer') then
    raise exception 'Invalid project member role: %', p_role;
  end if;

  select workspace_id into v_ws
    from public.projects
   where id = p_project_id;

  if v_ws is null then
    raise exception 'Project not found';
  end if;

  insert into public.project_members (
    workspace_id, project_id, user_id, role, responsibility, status, assigned_by, assigned_at
  )
  select
    v_ws, p_project_id, u_id, p_role, p_responsibility, 'Active', v_uid, now()
  from unnest(p_user_ids) as u_id
  where u_id is not null
  on conflict (project_id, user_id) do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

-- ============================================================================
-- 2. 7-STAGE WORKFLOW ENHANCEMENTS
-- ============================================================================
alter table public.project_stages
  add column if not exists owner_id uuid references public.profiles(id) on delete set null,
  add column if not exists description text check (char_length(description) <= 2000),
  add column if not exists objectives text check (char_length(objectives) <= 2000),
  add column if not exists deliverables text check (char_length(deliverables) <= 2000),
  add column if not exists start_date date,
  add column if not exists due_date date,
  add column if not exists approval_required boolean not null default false,
  add column if not exists approved_by uuid references public.profiles(id) on delete set null,
  add column if not exists approved_at timestamptz,
  add column if not exists reopen_reason text check (char_length(reopen_reason) <= 1000);

-- Safely expand stage status check constraint while preserving existing values
do $$
declare
  v_constraint_name text;
begin
  select c.conname into v_constraint_name
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
   where n.nspname = 'public'
     and t.relname = 'project_stages'
     and c.contype = 'c'
     and pg_get_constraintdef(c.oid) like '%status%';

  if v_constraint_name is not null then
    execute format('alter table public.project_stages drop constraint %I', v_constraint_name);
  end if;

  alter table public.project_stages
    add constraint project_stages_status_check
    check (status in ('pending', 'in_progress', 'in_review', 'done', 'reopened'));
exception
  when duplicate_object then null;
end $$;

create index if not exists project_stages_owner_idx
  on public.project_stages (owner_id);

-- Append-only stage history
create table if not exists public.project_stage_history (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  stage_id uuid not null references public.project_stages(id) on delete cascade,
  action text not null
    check (action in ('created', 'status_changed', 'owner_changed', 'approved', 'reopened', 'updated')),
  from_status text,
  to_status text,
  reason text check (char_length(reason) <= 1000),
  changed_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists project_stage_history_stage_idx
  on public.project_stage_history (stage_id, created_at desc);
create index if not exists project_stage_history_project_idx
  on public.project_stage_history (project_id, created_at desc);

-- ============================================================================
-- 3. TASK MANAGEMENT ENHANCEMENTS (project_tasks)
-- ============================================================================
create table if not exists public.project_tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  stage_id uuid references public.project_stages(id) on delete set null,
  task_number bigint generated always as identity,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  description text check (char_length(description) <= 5000),
  task_type text not null default 'feature'
    check (task_type in ('feature', 'bug', 'improvement', 'research', 'documentation', 'testing', 'deployment', 'other')),
  priority text not null default 'medium'
    check (priority in ('low', 'medium', 'high', 'urgent')),
  status text not null default 'Backlog'
    check (status in ('Backlog', 'To Do', 'In Progress', 'Blocked', 'In Review', 'Changes Requested', 'Completed', 'Cancelled')),
  blocked_reason text check (char_length(blocked_reason) <= 1000),
  cancelled_reason text check (char_length(cancelled_reason) <= 1000),
  primary_assignee_id uuid references public.profiles(id) on delete set null,
  additional_assignee_ids uuid[] not null default '{}',
  reviewer_id uuid references public.profiles(id) on delete set null,
  watcher_ids uuid[] not null default '{}',
  start_date date,
  due_date date,
  estimated_hours numeric(8,2) check (estimated_hours is null or estimated_hours >= 0),
  actual_hours numeric(8,2) check (actual_hours is null or actual_hours >= 0),
  dependency_task_ids uuid[] not null default '{}',
  created_by uuid references public.profiles(id) on delete set null,
  completed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'Blocked' or char_length(btrim(coalesce(blocked_reason, ''))) > 0),
  check (status <> 'Cancelled' or char_length(btrim(coalesce(cancelled_reason, ''))) > 0),
  check (due_date is null or start_date is null or due_date >= start_date)
);

create index if not exists project_tasks_project_status_idx
  on public.project_tasks (project_id, status, priority);
create index if not exists project_tasks_stage_idx
  on public.project_tasks (stage_id);
create index if not exists project_tasks_primary_assignee_idx
  on public.project_tasks (primary_assignee_id, status);
create index if not exists project_tasks_ws_due_idx
  on public.project_tasks (workspace_id, due_date);

-- ============================================================================
-- 4. 3-LAYER RBAC HELPERS, AUDIT LOGS & RLS POLICIES
-- ============================================================================
create table if not exists public.project_audit_logs (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  entity_type text not null check (entity_type in ('project', 'member', 'stage', 'task')),
  entity_id text not null,
  action text not null,
  actor_id uuid references public.profiles(id) on delete set null,
  old_data jsonb,
  new_data jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists project_audit_logs_project_idx
  on public.project_audit_logs (project_id, created_at desc);
create index if not exists project_audit_logs_ws_idx
  on public.project_audit_logs (workspace_id, created_at desc);

-- Layer 2 helper: returns active project-level role for current user
create or replace function public.get_project_member_role(p_project_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select pm.role
    from public.project_members pm
   where pm.project_id = p_project_id
     and pm.user_id = auth.uid()
     and pm.status = 'Active'
   limit 1;
$$;

-- Layer 2 helper: checks if current user is an active member or has workspace manage permission
create or replace function public.can_access_project(
  p_project_id uuid,
  p_required_roles text[] default array['Project Lead', 'Developer', 'Viewer']
) returns boolean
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
         and pm.role = any(p_required_roles)
    );
$$;

-- Enable RLS on new tables
alter table public.project_members enable row level security;
alter table public.project_stage_history enable row level security;
alter table public.project_tasks enable row level security;
alter table public.project_audit_logs enable row level security;

-- RLS: project_members
drop policy if exists project_members_select on public.project_members;
create policy project_members_select on public.project_members
  for select to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_do('projects', 'view'))
  );

drop policy if exists project_members_insert on public.project_members;
create policy project_members_insert on public.project_members
  for insert to authenticated
  with check (
    workspace_id = (select public.current_workspace_id())
    and (
      (select public.can_do('projects', 'manage'))
      or (select public.can_access_project(project_id, array['Project Lead']))
    )
  );

drop policy if exists project_members_update on public.project_members;
create policy project_members_update on public.project_members
  for update to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (
      (select public.can_do('projects', 'manage'))
      or (select public.can_access_project(project_id, array['Project Lead']))
    )
  )
  with check (workspace_id = (select public.current_workspace_id()));

drop policy if exists project_members_delete on public.project_members;
create policy project_members_delete on public.project_members
  for delete to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (
      (select public.can_do('projects', 'manage'))
      or (select public.can_access_project(project_id, array['Project Lead']))
    )
  );

-- RLS: project_stage_history (append-only)
drop policy if exists project_stage_history_select on public.project_stage_history;
create policy project_stage_history_select on public.project_stage_history
  for select to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_do('projects', 'view'))
  );

drop policy if exists project_stage_history_insert on public.project_stage_history;
create policy project_stage_history_insert on public.project_stage_history
  for insert to authenticated
  with check (
    workspace_id = (select public.current_workspace_id())
    and (
      (select public.can_do('projects', 'edit'))
      or (select public.can_access_project(project_id, array['Project Lead', 'Developer']))
    )
  );

-- RLS: project_tasks
drop policy if exists project_tasks_select on public.project_tasks;
create policy project_tasks_select on public.project_tasks
  for select to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_do('projects', 'view'))
  );

drop policy if exists project_tasks_insert on public.project_tasks;
create policy project_tasks_insert on public.project_tasks
  for insert to authenticated
  with check (
    workspace_id = (select public.current_workspace_id())
    and (
      (select public.can_do('projects', 'edit'))
      or (select public.can_access_project(project_id, array['Project Lead', 'Developer']))
    )
  );

drop policy if exists project_tasks_update on public.project_tasks;
create policy project_tasks_update on public.project_tasks
  for update to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (
      (select public.can_do('projects', 'manage'))
      or (select public.can_access_project(project_id, array['Project Lead', 'Developer']))
      or primary_assignee_id = (select auth.uid())
      or (select auth.uid()) = any(additional_assignee_ids)
      or reviewer_id = (select auth.uid())
      or created_by = (select auth.uid())
    )
  )
  with check (workspace_id = (select public.current_workspace_id()));

drop policy if exists project_tasks_delete on public.project_tasks;
create policy project_tasks_delete on public.project_tasks
  for delete to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (
      (select public.can_do('projects', 'delete'))
      or (select public.can_access_project(project_id, array['Project Lead']))
    )
  );

-- RLS: project_audit_logs (append-only)
drop policy if exists project_audit_logs_select on public.project_audit_logs;
create policy project_audit_logs_select on public.project_audit_logs
  for select to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_do('projects', 'view'))
  );

drop policy if exists project_audit_logs_insert on public.project_audit_logs;
create policy project_audit_logs_insert on public.project_audit_logs
  for insert to authenticated
  with check (
    workspace_id = (select public.current_workspace_id())
    and actor_id = (select auth.uid())
  );
