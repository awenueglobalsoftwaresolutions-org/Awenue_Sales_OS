-- Phase 4: Insights, Sprints & Time Tracking (Additive & Rollback-Safe)
-- Covers:
--   1. project_sprints + optional sprint_id FK on project_tasks
--   2. project_time_logs (timer / manual) + RLS policies
--   3. Indexes for sprint, time log, and analytics queries

-- ============================================================================
-- 1. PROJECT SPRINTS
-- ============================================================================
create table if not exists public.project_sprints (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  goal text check (char_length(goal) <= 2000),
  start_date date,
  end_date date,
  status text not null default 'Planned'
    check (status in ('Planned', 'Active', 'Completed')),
  retrospective_notes text check (char_length(retrospective_notes) <= 4000),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date)
);

create index if not exists project_sprints_project_status_idx
  on public.project_sprints (project_id, status, start_date);

-- Optional sprint_id FK on project_tasks
alter table public.project_tasks
  add column if not exists sprint_id uuid references public.project_sprints(id) on delete set null;

create index if not exists project_tasks_sprint_idx
  on public.project_tasks (sprint_id, status);

-- ============================================================================
-- 2. PROJECT TIME LOGS
-- ============================================================================
create table if not exists public.project_time_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  task_id uuid not null references public.project_tasks(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  log_type text not null default 'manual' check (log_type in ('timer', 'manual')),
  started_at timestamptz,
  ended_at timestamptz,
  duration_minutes int not null default 0 check (duration_minutes >= 0),
  notes text check (char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ended_at is null or started_at is null or ended_at >= started_at)
);

create index if not exists project_time_logs_project_idx
  on public.project_time_logs (project_id, created_at desc);
create index if not exists project_time_logs_task_idx
  on public.project_time_logs (task_id, user_id);
create index if not exists project_time_logs_user_idx
  on public.project_time_logs (user_id, created_at desc);

-- ============================================================================
-- 3. RLS POLICIES
-- ============================================================================
alter table public.project_sprints enable row level security;
alter table public.project_time_logs enable row level security;

-- project_sprints
drop policy if exists project_sprints_select on public.project_sprints;
create policy project_sprints_select on public.project_sprints
  for select to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_do('projects', 'view'))
  );

drop policy if exists project_sprints_insert on public.project_sprints;
create policy project_sprints_insert on public.project_sprints
  for insert to authenticated
  with check (
    workspace_id = (select public.current_workspace_id())
    and (
      (select public.can_do('projects', 'edit'))
      or (select public.can_access_project(project_id, array['Project Lead', 'Developer']))
    )
  );

drop policy if exists project_sprints_update on public.project_sprints;
create policy project_sprints_update on public.project_sprints
  for update to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (
      (select public.can_do('projects', 'manage'))
      or (select public.can_access_project(project_id, array['Project Lead', 'Developer']))
    )
  )
  with check (workspace_id = (select public.current_workspace_id()));

drop policy if exists project_sprints_delete on public.project_sprints;
create policy project_sprints_delete on public.project_sprints
  for delete to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (
      (select public.can_do('projects', 'delete'))
      or (select public.can_access_project(project_id, array['Project Lead']))
    )
  );

-- project_time_logs
drop policy if exists project_time_logs_select on public.project_time_logs;
create policy project_time_logs_select on public.project_time_logs
  for select to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_do('projects', 'view'))
  );

drop policy if exists project_time_logs_insert on public.project_time_logs;
create policy project_time_logs_insert on public.project_time_logs
  for insert to authenticated
  with check (
    workspace_id = (select public.current_workspace_id())
    and user_id = (select auth.uid())
    and (
      (select public.can_do('projects', 'edit'))
      or (select public.can_access_project(project_id, array['Project Lead', 'Developer']))
    )
  );

drop policy if exists project_time_logs_update on public.project_time_logs;
create policy project_time_logs_update on public.project_time_logs
  for update to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (
      user_id = (select auth.uid())
      or (select public.can_do('projects', 'manage'))
      or (select public.can_access_project(project_id, array['Project Lead']))
    )
  )
  with check (workspace_id = (select public.current_workspace_id()));

drop policy if exists project_time_logs_delete on public.project_time_logs;
create policy project_time_logs_delete on public.project_time_logs
  for delete to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (
      user_id = (select auth.uid())
      or (select public.can_do('projects', 'manage'))
      or (select public.can_access_project(project_id, array['Project Lead']))
    )
  );
