-- Allow deleting project_updates and ticket_events (e.g. during project/ticket deletion),
-- while keeping them immutable against UPDATEs.

drop trigger if exists project_updates_immutable on public.project_updates;
create trigger project_updates_immutable
  before update on public.project_updates
  for each row execute function public.history_is_permanent();

drop trigger if exists ticket_events_immutable on public.ticket_events;
create trigger ticket_events_immutable
  before update on public.ticket_events
  for each row execute function public.history_is_permanent();
