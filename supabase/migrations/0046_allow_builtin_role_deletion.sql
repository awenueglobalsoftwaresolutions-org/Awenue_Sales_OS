-- Enable Super Admin to delete any role (including built-in roles) except super_admin.
-- Automatically reassigns users to 'admin' when no explicit target role is provided and 'admin' is active & eligible.

drop policy if exists roles_delete on public.roles;
create policy roles_delete on public.roles
  for delete
  to authenticated
  using (
    key <> 'super_admin'
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'super_admin'
    )
  );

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
  v_effective_target text;
begin
  v_actor := public.assert_super_admin();

  select * into v_role from public.roles where id = p_role_id;
  if not found then
    raise exception 'Role not found';
  end if;

  if v_role.key = 'super_admin' then
    raise exception 'Super Admin role is protected and cannot be deleted';
  end if;

  select count(*) into v_user_count from public.profiles where role = v_role.key;

  if v_user_count > 0 then
    v_effective_target := nullif(trim(coalesce(p_target_role_key, '')), '');

    -- Default to 'admin' when no explicit target is passed and 'admin' is not the role being deleted
    if v_effective_target is null and v_role.key <> 'admin' then
      select key into v_effective_target
        from public.roles
       where key = 'admin' and is_active = true
       limit 1;
    end if;

    if v_effective_target is null then
      raise exception 'Role has % assigned user(s). Select a target role for reassignment.', v_user_count;
    end if;

    if v_effective_target = v_role.key then
      raise exception 'Target role must be different from the role being deleted';
    end if;

    select * into v_target from public.roles where key = v_effective_target and is_active = true;
    if not found then
      raise exception 'Target reassignment role not found or inactive';
    end if;

    update public.profiles
       set role = v_effective_target
     where role = v_role.key;
  end if;

  delete from public.role_permissions where role_id = p_role_id;
  delete from public.roles where id = p_role_id;

  insert into public.rbac_audit_logs (
    workspace_id, actor_id, action, target_role_id, target_role_key,
    previous_values, metadata
  ) values (
    v_role.workspace_id, v_actor, 'role_deleted', p_role_id, v_role.key,
    jsonb_build_object('name', v_role.name, 'description', v_role.description, 'is_system', v_role.is_system),
    jsonb_build_object('reassigned_users', v_user_count, 'target_role_key', v_effective_target)
  );

  return jsonb_build_object(
    'success', true,
    'deleted', true,
    'deletedRoleId', p_role_id,
    'reassignedUsers', v_user_count,
    'reassigned_users', v_user_count
  );
end;
$$;
