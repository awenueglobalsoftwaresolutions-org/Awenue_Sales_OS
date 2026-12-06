// Sends the queued client emails for support tickets, and runs the 14-day deadline sweep.
// Called from the Worker's scheduled trigger, so emails go out without anyone's browser open.
import { sendBackendNotification } from '../lib/resend.js'
import { renderTicketCreatedEmail, renderTicketReplyEmail, renderTicketStatusEmail, renderTicketResolvedEmail } from '../../../src/lib/email/templates.js'
import { adminClient } from '../lib/supabase.js'

// Clients can't open the CRM, so emails link to the company website (the app's ticket page is internal).
const CLIENT_LINK = 'https://www.awenueglobalsoftwaresolutions.in'

// Builds the email for a queued event from the ticket snapshot the database provided.
export function renderFor(row, portalUrl = CLIENT_LINK) {
  const t = row.ticket, num = t.ticket_number, client = row.client_name || 'Client'
  switch (row.event_type) {
    case 'ticket_created':
      return renderTicketCreatedEmail({ clientName: client, ticketNumber: num, subject: t.subject, description: t.description, category: t.category, status: t.status, portalUrl })
    case 'ticket_reply':
      return renderTicketReplyEmail({ recipientName: client, ticketNumber: num, ticketSubject: t.subject, agentName: row.agent || 'Support Team', replyContent: row.comment || '', status: t.status, portalUrl })
    case 'ticket_status_changed':
      return renderTicketStatusEmail({ clientName: client, ticketNumber: num, ticketSubject: t.subject, oldStatus: '', newStatus: t.status, note: '', portalUrl })
    case 'ticket_resolved':
    case 'ticket_closed':
      return renderTicketResolvedEmail({ clientName: client, ticketNumber: num, ticketSubject: t.subject, resolution: t.resolution || '', portalUrl })
    default:
      throw new Error(`No email is designed for “${row.event_type}”.`)
  }
}

// Sends up to ten queued emails. A failure is recorded and retried by the database (up to five attempts).
export async function processSupportEmails(env, { send = sendBackendNotification, render = renderFor, admin = adminClient(env), limit = 10 } = {}) {
  const rows = (await admin.rpc('claim_support_emails', { p_limit: limit })) || []
  const results = []
  for (const row of rows) {
    let outcome = { ok: false, error: 'Not sent.' }
    try {
      const rendered = render(row, CLIENT_LINK)
      outcome = await send(env, {
        workspaceId: row.workspace_id, eventType: row.event_type, recipientEmail: row.recipient_email, recipientName: row.client_name || '',
        subject: rendered.subject, html: rendered.html, text: rendered.text, idempotencyKey: row.idempotency_key,
        relatedTicketId: row.ticket?.id || null, metadata: { outbox_id: row.id },
      })
    } catch (e) { outcome = { ok: false, error: (e && e.message) || 'The email could not be built.' } }
    const ok = !!(outcome && outcome.ok)
    await admin.rpc('finish_support_email', { p_id: row.id, p_status: ok ? 'sent' : 'failed', p_error: ok ? null : (outcome && outcome.error) || 'Send failed.' })
    results.push({ id: row.id, status: ok ? 'sent' : 'failed' })
  }
  return results
}

// The deadline sweep: reminders two days before, and escalation after the 14-day deadline.
export async function runSlaSweep(env, { admin = adminClient(env) } = {}) {
  return admin.rpc('support_sla_sweep', {})
}
