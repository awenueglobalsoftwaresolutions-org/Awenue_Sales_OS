-- 0043: Lead budget_currency (default INR) + Roles DELETE RLS policy

alter table public.leads
  add column if not exists budget_currency text not null default 'INR';

-- Ensure custom (non-system) roles can be deleted by users with roles.manage or super_admin
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'roles' and policyname = 'roles_delete_custom'
  ) then
    create policy roles_delete_custom
      on public.roles
      for delete
      to authenticated
      using (
        is_system = false
        and (
          exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'super_admin')
          or public.can_do('roles.manage')
        )
      );
  end if;
end $$;
