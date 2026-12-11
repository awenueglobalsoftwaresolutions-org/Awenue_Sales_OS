-- Fix check_abac_scope so users with record_scope = 'all' can see all workspace records
-- they have view permission for, including unassigned/imported/website leads,
-- without requiring the 'manage' permission.

create or replace function public.check_abac_scope(
  p_assigned_to uuid,
  p_created_by uuid,
  p_module text default null
) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_role text;
  v_scope text;
begin
  if v_user is null then return false; end if;

  select role, coalesce(record_scope, 'all') into v_role, v_scope
    from public.profiles where id = v_user and is_active;

  if v_role is null then return false; end if;
  if v_role = 'super_admin' then return true; end if;

  if v_scope = 'all' then
    return true;
  end if;

  if v_scope = 'own' then
    return (p_assigned_to = v_user or p_created_by = v_user);
  end if;

  -- Team scope
  return (p_assigned_to = v_user or p_created_by = v_user or public.is_team_member(p_assigned_to) or public.is_team_member(p_created_by));
end;
$$;
