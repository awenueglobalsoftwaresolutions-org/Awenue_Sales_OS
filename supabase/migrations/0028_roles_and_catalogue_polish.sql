-- Phase 2 & 3 Polish: Seed Billing / Finance and Project / Operations roles (Module 11)
-- Preserves all existing roles, permissions, and user assignments.

create or replace function public.seed_billing_and_ops_roles(p_ws uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  r_fin uuid;
  r_ops uuid;
begin
  insert into public.roles (workspace_id, key, name, description, is_system) values
    (p_ws, 'billing_finance',    'Billing & Finance',    'Creates and manages invoices, discounts, payments, and recurring billing', true),
    (p_ws, 'project_operations', 'Project & Operations', 'Manages projects, support tickets, change requests, and maintenance tasks', true)
  on conflict (workspace_id, key) do nothing;

  select id into r_fin from public.roles where workspace_id = p_ws and key = 'billing_finance';
  select id into r_ops from public.roles where workspace_id = p_ws and key = 'project_operations';

  if r_fin is not null then
    insert into public.role_permissions (role_id, permission)
    select r_fin, p.key from public.permissions p
     where p.key in (
       'dashboard.view',
       'services.view',
       'invoices.view', 'invoices.create', 'invoices.edit', 'invoices.approve', 'invoices.export',
       'organizations.view', 'contacts.view', 'deals.view', 'projects.view',
       'reports.view', 'files.view', 'files.create', 'communications.view', 'communications.create'
     )
    on conflict do nothing;
  end if;

  if r_ops is not null then
    insert into public.role_permissions (role_id, permission)
    select r_ops, p.key from public.permissions p
     where p.key in (
       'dashboard.view',
       'services.view',
       'projects.view', 'projects.create', 'projects.edit', 'projects.manage',
       'tickets.view', 'tickets.create', 'tickets.edit', 'tickets.assign', 'tickets.approve',
       'tasks.view', 'tasks.create', 'tasks.edit',
       'organizations.view', 'contacts.view', 'deals.view',
       'activities.view', 'activities.create', 'files.view', 'files.create'
     )
    on conflict do nothing;
  end if;
end $$;
revoke all on function public.seed_billing_and_ops_roles(uuid) from public, anon, authenticated;

select public.seed_billing_and_ops_roles(id) from public.workspaces;

create or replace function public.workspaces_seed_billing_ops_roles() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.seed_billing_and_ops_roles(new.id);
  return null;
end $$;

drop trigger if exists workspaces_seed_billing_ops_roles on public.workspaces;
create trigger workspaces_seed_billing_ops_roles
  after insert on public.workspaces
  for each row execute function public.workspaces_seed_billing_ops_roles();
