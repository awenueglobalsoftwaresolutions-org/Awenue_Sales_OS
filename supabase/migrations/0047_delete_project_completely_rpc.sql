-- Atomic, Super-Admin-only project deletion RPC.
-- Preserves immutable global audit_logs and unrelated client/employee/invoice records.

create or replace function public.delete_project_completely(p_project_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid;
  v_proj record;
  v_tasks int := 0;
  v_stages int := 0;
  v_reminders int := 0;
  v_updates int := 0;
  v_docs int := 0;
begin
  v_actor := public.assert_super_admin();

  select id, code, name, organization_id, status
    into v_proj
    from public.projects
   where id = p_project_id;

  if not found then
    raise exception 'Project not found or already deleted.' using errcode = 'P0001';
  end if;

  select count(*) into v_stages from public.project_stages where project_id = p_project_id;
  select count(*) into v_reminders from public.project_reminders where project_id = p_project_id;
  select count(*) into v_updates from public.project_updates where project_id = p_project_id;

  if to_regclass('public.project_tasks') is not null then
    execute 'select count(*) from public.project_tasks where project_id = $1' into v_tasks using p_project_id;
  end if;

  if to_regclass('public.project_documents') is not null then
    execute 'select count(*) from public.project_documents where project_id = $1' into v_docs using p_project_id;
  end if;

  -- Delete the project; ON DELETE CASCADE handles project-owned tables
  -- (history_is_permanent() allows cascade deletes when parent project is removed).
  delete from public.projects where id = p_project_id;

  return jsonb_build_object(
    'success', true,
    'message', 'Project deleted successfully',
    'projectId', p_project_id,
    'projectCode', v_proj.code,
    'deletedRecords', jsonb_build_object(
      'tasks', v_tasks,
      'stages', v_stages,
      'reminders', v_reminders,
      'updates', v_updates,
      'documents', v_docs
    )
  );
end;
$$;
