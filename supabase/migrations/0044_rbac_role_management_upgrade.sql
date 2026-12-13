-- 0044: Complete RBAC Role & Permission Management Upgrade (additive, rollback-safe)

-- 1. Extend public.roles with category, is_active, updated_at, created_by
alter table public.roles
  add column if not exists category text,
  add column if not exists is_active boolean not null default true,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists created_by uuid references public.profiles(id);

-- 2. Append-only RBAC Audit Logs
create table if not exists public.rbac_audit_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  actor_id uuid references public.profiles(id),
  action text not null,
  target_role_id uuid,
  target_role_key text,
  previous_values jsonb,
  new_values jsonb,
  metadata jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_rbac_audit_logs_workspace_created
  on public.rbac_audit_logs (workspace_id, created_at desc);

alter table public.rbac_audit_logs enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'rbac_audit_logs' and policyname = 'rbac_audit_logs_super_admin_select'
  ) then
    create policy rbac_audit_logs_super_admin_select
      on public.rbac_audit_logs
      for select
      to authenticated
      using (
        exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'super_admin')
      );
  end if;
end $$;

-- 3. Helper: assert_super_admin
create or replace function public.assert_super_admin()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;
  select role into v_role from public.profiles where id = v_uid and is_active = true;
  if v_role is distinct from 'super_admin' then
    raise exception 'Forbidden: Super Admin access required';
  end if;
  return v_uid;
end;
$$;

-- 4. Transactional Reassign & Delete Role RPC
create or replace function public.reassign_and_delete_role(
  p_role_id uuid,
  p_target_role_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid;
  v_role record;
  v_user_count int;
  v_target record;
begin
  v_actor := public.assert_super_admin();

  select * into v_role from public.roles where id = p_role_id;
  if not found then
    raise exception 'Role not found';
  end if;

  if v_role.is_system = true or v_role.key = 'super_admin' then
    raise exception 'Built-in or Super Admin roles cannot be deleted';
  end if;

  select count(*) into v_user_count from public.profiles where role = v_role.key;

  if v_user_count > 0 then
    if p_target_role_key is null or trim(p_target_role_key) = '' then
      raise exception 'Role has % assigned user(s). Select a target role for reassignment.', v_user_count;
    end if;
    if p_target_role_key = v_role.key then
      raise exception 'Target role must be different from the role being deleted';
    end if;
    select * into v_target from public.roles where key = p_target_role_key and is_active = true;
    if not found then
      raise exception 'Target reassignment role not found or inactive';
    end if;

    update public.profiles
       set role = p_target_role_key
     where role = v_role.key;
  end if;

  delete from public.role_permissions where role_id = p_role_id;
  delete from public.roles where id = p_role_id;

  insert into public.rbac_audit_logs (
    workspace_id, actor_id, action, target_role_id, target_role_key,
    previous_values, metadata
  ) values (
    v_role.workspace_id, v_actor, 'role_deleted', p_role_id, v_role.key,
    jsonb_build_object('name', v_role.name, 'description', v_role.description),
    jsonb_build_object('reassigned_users', v_user_count, 'target_role_key', p_target_role_key)
  );

  return jsonb_build_object('deleted', true, 'reassigned_users', v_user_count);
end;
$$;

-- 5. Duplicate Role RPC
create or replace function public.duplicate_role(
  p_source_role_id uuid,
  p_new_name text,
  p_description text default null
)
returns public.roles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid;
  v_src record;
  v_slug text;
  v_new public.roles;
begin
  v_actor := public.assert_super_admin();

  select * into v_src from public.roles where id = p_source_role_id;
  if not found then
    raise exception 'Source role not found';
  end if;

  if trim(coalesce(p_new_name, '')) = '' then
    raise exception 'New role name is required';
  end if;

  v_slug := regexp_replace(lower(trim(p_new_name)), '[^a-z0-9]+', '_', 'g');
  v_slug := trim(both '_' from left(v_slug, 40));
  if v_slug !~ '^[a-z]' then
    v_slug := 'r_' || v_slug;
  end if;

  insert into public.roles (workspace_id, key, name, description, category, is_system, is_active, created_by)
  values (
    v_src.workspace_id,
    v_slug,
    trim(p_new_name),
    coalesce(nullif(trim(p_description), ''), v_src.description),
    v_src.category,
    false,
    true,
    v_actor
  )
  returning * into v_new;

  insert into public.role_permissions (role_id, permission)
  select v_new.id, permission
    from public.role_permissions
   where role_id = p_source_role_id
  on conflict do nothing;

  insert into public.rbac_audit_logs (
    workspace_id, actor_id, action, target_role_id, target_role_key, new_values, metadata
  ) values (
    v_new.workspace_id, v_actor, 'role_duplicated', v_new.id, v_new.key,
    jsonb_build_object('name', v_new.name, 'description', v_new.description),
    jsonb_build_object('source_role_id', p_source_role_id, 'source_role_key', v_src.key)
  );

  return v_new;
end;
$$;

-- 6. Assign Users to Role RPC (protects last active Super Admin)
create or replace function public.assign_users_to_role(
  p_role_key text,
  p_user_ids uuid[]
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid;
  v_role record;
  v_super_count int;
  v_demoting_supers int;
  v_updated int;
begin
  v_actor := public.assert_super_admin();

  select * into v_role from public.roles where key = p_role_key and is_active = true;
  if not found then
    raise exception 'Target role not found or inactive';
  end if;

  if p_role_key <> 'super_admin' then
    select count(*) into v_super_count from public.profiles where role = 'super_admin' and is_active = true;
    select count(*) into v_demoting_supers from public.profiles where id = any(p_user_ids) and role = 'super_admin' and is_active = true;
    if v_super_count - v_demoting_supers < 1 then
      raise exception 'Cannot remove the last active Super Admin';
    end if;
  end if;

  update public.profiles
     set role = p_role_key
   where id = any(p_user_ids);
  get diagnostics v_updated = row_count;

  insert into public.rbac_audit_logs (
    workspace_id, actor_id, action, target_role_id, target_role_key, metadata
  ) values (
    v_role.workspace_id, v_actor, 'role_assigned_users', v_role.id, v_role.key,
    jsonb_build_object('user_ids', p_user_ids, 'updated_count', v_updated)
  );

  return v_updated;
end;
$$;
