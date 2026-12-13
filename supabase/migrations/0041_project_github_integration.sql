-- Phase 3: GitHub Integration (Additive & Rollback-Safe)
-- Covers:
--   1. project_github_repositories (no tokens exposed to frontend)
--   2. project_github_user_mappings (crm_user_id <-> github_username / github_email)
--   3. project_github_commits, project_github_branches, project_github_pull_requests, project_github_deployments
--      with linked_task_id FK to project_tasks, delivery_id unique for webhook idempotency,
--      and RLS hiding repo details from Sales/Viewer roles.

-- ============================================================================
-- 1. PROJECT GITHUB REPOSITORIES
-- ============================================================================
create table if not exists public.project_github_repositories (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  repo_owner text not null check (char_length(btrim(repo_owner)) between 1 and 120),
  repo_name text not null check (char_length(btrim(repo_name)) between 1 and 120),
  repo_url text not null check (char_length(btrim(repo_url)) between 1 and 500),
  default_branch text not null default 'main',
  connection_status text not null default 'connected'
    check (connection_status in ('connected', 'disconnected', 'error')),
  is_private boolean not null default true,
  last_synced_at timestamptz,
  connected_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, repo_owner, repo_name)
);

create index if not exists project_github_repos_project_idx
  on public.project_github_repositories (project_id, connection_status);

-- ============================================================================
-- 2. PROJECT GITHUB USER MAPPINGS
-- ============================================================================
create table if not exists public.project_github_user_mappings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  crm_user_id uuid not null references public.profiles(id) on delete cascade,
  github_username text not null check (char_length(btrim(github_username)) between 1 and 120),
  github_email text check (github_email is null or char_length(github_email) <= 255),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, github_username)
);

create index if not exists project_github_mappings_user_idx
  on public.project_github_user_mappings (crm_user_id);

-- ============================================================================
-- 3. COMMITS, BRANCHES, PULL REQUESTS, DEPLOYMENTS
-- ============================================================================
create table if not exists public.project_github_commits (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  repository_id uuid references public.project_github_repositories(id) on delete cascade,
  commit_sha text not null check (char_length(btrim(commit_sha)) between 7 and 64),
  branch_name text,
  message text not null,
  author_github_username text,
  author_email text,
  author_crm_user_id uuid references public.profiles(id) on delete set null,
  commit_url text,
  committed_at timestamptz not null default now(),
  linked_task_id uuid references public.project_tasks(id) on delete set null,
  delivery_id text unique,
  created_at timestamptz not null default now(),
  unique (project_id, commit_sha)
);

create index if not exists project_github_commits_project_idx
  on public.project_github_commits (project_id, committed_at desc);
create index if not exists project_github_commits_task_idx
  on public.project_github_commits (linked_task_id);

create table if not exists public.project_github_branches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  repository_id uuid references public.project_github_repositories(id) on delete cascade,
  branch_name text not null check (char_length(btrim(branch_name)) between 1 and 255),
  creator_github_username text,
  creator_crm_user_id uuid references public.profiles(id) on delete set null,
  head_sha text,
  is_deleted boolean not null default false,
  linked_task_id uuid references public.project_tasks(id) on delete set null,
  delivery_id text unique,
  last_updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (project_id, repository_id, branch_name)
);

create index if not exists project_github_branches_project_idx
  on public.project_github_branches (project_id, last_updated_at desc);

create table if not exists public.project_github_pull_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  repository_id uuid references public.project_github_repositories(id) on delete cascade,
  pr_number int not null,
  title text not null,
  author_github_username text,
  author_crm_user_id uuid references public.profiles(id) on delete set null,
  source_branch text,
  target_branch text,
  status text not null default 'open' check (status in ('open', 'closed', 'merged', 'draft')),
  reviewer_github_username text,
  review_state text check (review_state is null or review_state in ('approved', 'changes_requested', 'commented', 'pending')),
  pr_url text,
  linked_task_id uuid references public.project_tasks(id) on delete set null,
  delivery_id text unique,
  merged_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, repository_id, pr_number)
);

create index if not exists project_github_prs_project_idx
  on public.project_github_pull_requests (project_id, updated_at desc);
create index if not exists project_github_prs_task_idx
  on public.project_github_pull_requests (linked_task_id);

create table if not exists public.project_github_deployments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  repository_id uuid references public.project_github_repositories(id) on delete cascade,
  environment text not null default 'production',
  workflow_name text,
  status text not null default 'queued'
    check (status in ('queued', 'in_progress', 'success', 'failure', 'cancelled')),
  commit_sha text,
  deployment_url text,
  triggered_by_github text,
  linked_task_id uuid references public.project_tasks(id) on delete set null,
  delivery_id text unique,
  deployed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists project_github_deployments_project_idx
  on public.project_github_deployments (project_id, deployed_at desc);

-- ============================================================================
-- RLS POLICIES (Hide repo details from Sales/Viewer)
-- ============================================================================
alter table public.project_github_repositories enable row level security;
alter table public.project_github_user_mappings enable row level security;
alter table public.project_github_commits enable row level security;
alter table public.project_github_branches enable row level security;
alter table public.project_github_pull_requests enable row level security;
alter table public.project_github_deployments enable row level security;

-- Helper macro pattern: only Project Lead, Developer, or projects.manage can view GitHub data
drop policy if exists github_repos_select on public.project_github_repositories;
create policy github_repos_select on public.project_github_repositories
  for select to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_view_internal_project_items(project_id))
  );

drop policy if exists github_repos_write on public.project_github_repositories;
create policy github_repos_write on public.project_github_repositories
  for all to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (
      (select public.can_do('projects', 'manage'))
      or (select public.can_access_project(project_id, array['Project Lead']))
    )
  )
  with check (workspace_id = (select public.current_workspace_id()));

drop policy if exists github_mappings_select on public.project_github_user_mappings;
create policy github_mappings_select on public.project_github_user_mappings
  for select to authenticated
  using (workspace_id = (select public.current_workspace_id()));

drop policy if exists github_mappings_write on public.project_github_user_mappings;
create policy github_mappings_write on public.project_github_user_mappings
  for all to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (
      crm_user_id = (select auth.uid())
      or (select public.can_do('projects', 'manage'))
    )
  )
  with check (workspace_id = (select public.current_workspace_id()));

drop policy if exists github_commits_select on public.project_github_commits;
create policy github_commits_select on public.project_github_commits
  for select to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_view_internal_project_items(project_id))
  );

drop policy if exists github_commits_update on public.project_github_commits;
create policy github_commits_update on public.project_github_commits
  for update to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_view_internal_project_items(project_id))
  )
  with check (workspace_id = (select public.current_workspace_id()));

drop policy if exists github_branches_select on public.project_github_branches;
create policy github_branches_select on public.project_github_branches
  for select to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_view_internal_project_items(project_id))
  );

drop policy if exists github_prs_select on public.project_github_pull_requests;
create policy github_prs_select on public.project_github_pull_requests
  for select to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_view_internal_project_items(project_id))
  );

drop policy if exists github_prs_update on public.project_github_pull_requests;
create policy github_prs_update on public.project_github_pull_requests
  for update to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_view_internal_project_items(project_id))
  )
  with check (workspace_id = (select public.current_workspace_id()));

drop policy if exists github_deployments_select on public.project_github_deployments;
create policy github_deployments_select on public.project_github_deployments
  for select to authenticated
  using (
    workspace_id = (select public.current_workspace_id())
    and (select public.can_view_internal_project_items(project_id))
  );
