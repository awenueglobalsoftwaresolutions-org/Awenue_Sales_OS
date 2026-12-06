-- Ticket communication history: people who can view tickets can read the emails sent about them.
-- Only the email log's ticket link is exposed; other email logs stay with the server.
create policy email_logs_ticket_history on public.email_notification_logs for select to authenticated
  using (related_ticket_id is not null
         and workspace_id = (select public.current_workspace_id())
         and (select public.can_do('tickets', 'view')));
