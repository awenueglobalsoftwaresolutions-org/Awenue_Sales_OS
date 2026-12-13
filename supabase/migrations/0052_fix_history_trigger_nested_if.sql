-- Fix history_is_permanent() so PL/pgSQL does not evaluate old.project_id on ticket_events
-- or old.ticket_id on project_updates.

create or replace function public.history_is_permanent() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if tg_table_name = 'project_updates' then
      if not exists (select 1 from public.projects where id = old.project_id) then
        return old;
      end if;
    elsif tg_table_name = 'ticket_events' then
      if not exists (select 1 from public.support_tickets where id = old.ticket_id) then
        return old;
      end if;
    end if;
  end if;
  raise exception 'History records can''t be changed or deleted.' using errcode = 'P0001';
end $$;
