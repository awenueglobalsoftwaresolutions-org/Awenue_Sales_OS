// Brings delivery status up to date by asking Resend for each ticket email's latest event.
// Works without the webhook; the webhook still updates statuses when it is set up.
import { HttpError, mustUuid } from '../lib/http.js'
import { authenticate, requirePermission } from '../lib/supabase.js'
import { adminClient } from '../lib/supabase.js'
import { statusFromResendEvent } from '../../../src/lib/ticketEmailTemplates.js'

export async function refreshTicketEmailStatus(request, env, { fetchImpl = fetch } = {}) {
  const ctx = await authenticate(request, env)
  await requirePermission(ctx, 'tickets.view')
  const b = await request.json().catch(() => ({}))
  const ticketId = mustUuid(b.ticket_id, 'ticket')
  if (!env.RESEND_API_KEY) throw new HttpError(500, 'Email delivery isn’t configured on the server (RESEND_API_KEY).')

  // Only emails that Resend hasn't finished with yet. The row level security of the log applies to this read.
  const rows = await ctx.sb(`email_notification_logs?related_ticket_id=eq.${ticketId}&resend_email_id=not.is.null&status=in.(queued,processing,sent,delivery_delayed)&select=id,resend_email_id,status`)
  const list = rows.ok ? await rows.json() : []
  const admin = adminClient(env)
  let updated = 0, failed = 0
  for (const row of list) {
    try {
      const res = await fetchImpl(`https://api.resend.com/emails/${encodeURIComponent(row.resend_email_id)}`, { headers: { Authorization: `Bearer ${env.RESEND_API_KEY}` } })
      if (!res.ok) { failed++; continue }
      const data = await res.json()
      const next = statusFromResendEvent(data.last_event)
      if (next && next !== row.status) {
        const patch = { status: next, ...(next === 'delivered' ? { delivered_at: new Date().toISOString() } : {}) }
        const up = await admin.rest(`email_notification_logs?id=eq.${row.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patch) })
        if (up.ok) updated++; else failed++
      }
    } catch { failed++ }
  }
  return { checked: list.length, updated, failed }
}
