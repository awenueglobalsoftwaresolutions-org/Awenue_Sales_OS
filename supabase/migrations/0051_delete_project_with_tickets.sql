-- Allow Super Admin to delete projects even when support_tickets reference them.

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
  v_tickets int := 0;
begin
  v_actor := public.assert_super_admin();

  select id, name, organization_id, status
    into v_proj
    from public.projects
   where id = p_project_id;

  if not found then
    raise exception 'Project not found or already deleted.' using errcode = 'P0001';
  end if;

  select count(*) into v_stages from public.project_stages where project_id = p_project_id;
  select count(*) into v_reminders from public.project_reminders where project_id = p_project_id;
  select count(*) into v_updates from public.project_updates where project_id = p_project_id;
  select count(*) into v_tickets from public.support_tickets where project_id = p_project_id;

  if to_regclass('public.project_tasks') is not null then
    execute 'select count(*) from public.project_tasks where project_id = $1' into v_tasks using p_project_id;
  end if;

  if to_regclass('public.project_documents') is not null then
    execute 'select count(*) from public.project_documents where project_id = $1' into v_docs using p_project_id;
  end if;

  -- Remove project-linked support tickets first (support_tickets.project_id has ON DELETE RESTRICT)
  delete from public.support_tickets where project_id = p_project_id;

  -- Delete the project; ON DELETE CASCADE handles remaining project-owned tables
  delete from public.projects where id = p_project_id;

  return jsonb_build_object(
    'success', true,
    'message', 'Project deleted successfully',
    'projectId', p_project_id,
    'projectName', v_proj.name,
    'deletedRecords', jsonb_build_object(
      'tasks', v_tasks,
      'stages', v_stages,
      'reminders', v_reminders,
      'updates', v_updates,
      'documents', v_docs,
      'tickets', v_tickets
    )
  );
end;
$$;
