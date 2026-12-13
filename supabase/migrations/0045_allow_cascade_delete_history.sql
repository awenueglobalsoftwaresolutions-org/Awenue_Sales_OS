-- Allow cascade-deleting project_updates and ticket_events when their parent project or ticket is deleted,
-- while still blocking direct updates or direct deletes of history records.

create or replace function public.history_is_permanent() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if tg_table_name = 'project_updates' and not exists (select 1 from public.projects where id = old.project_id) then
      return old;
    end if;
    if tg_table_name = 'ticket_events' and not exists (select 1 from public.support_tickets where id = old.ticket_id) then
      return old;
    end if;
  end if;
  raise exception 'History records can''t be changed or deleted.' using errcode = 'P0001';
end $$;
