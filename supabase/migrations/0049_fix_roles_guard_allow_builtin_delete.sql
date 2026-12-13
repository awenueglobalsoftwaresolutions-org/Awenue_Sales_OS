-- Allow deleting built-in roles (except super_admin) in roles_guard() trigger.

create or replace function public.roles_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return coalesce(new, old); end if;            -- migrations / service role
  if tg_op = 'DELETE' then
    if old.key = 'super_admin' then raise exception 'Super Admin role can''t be deleted.' using errcode = 'P0001'; end if;
    return old;
  elsif tg_op = 'UPDATE' then
    if new.key <> old.key or new.is_system <> old.is_system then raise exception 'A role''s key can''t be changed.' using errcode = 'P0001'; end if;
  elsif new.is_system then
    raise exception 'Custom roles can''t be marked built-in.' using errcode = 'P0001';
  end if;
  return new;
end $$;
