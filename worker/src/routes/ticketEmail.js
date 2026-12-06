// Sends an email about a ticket that a staff member wrote. The server fills in the placeholders from the real ticket,
// cleans the HTML again, adds the sender's signature if asked, and sends ONE email: the first address is the recipient,
// and the others are copied (so nobody receives several copies). Attachments and blind copies are checked here.
import { HttpError, mustUuid } from '../lib/http.js'
import { authenticate, myProfile, requirePermission } from '../lib/supabase.js'
import { sendBackendNotification } from '../lib/resend.js'
import { TEMPLATES, templateFor, renderTicketText, sanitizeHtml, plainTextFromHtml, withSignature } from '../../../src/lib/ticketEmailTemplates.js'

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const MAX_FILE = 5 * 1024 * 1024
const MAX_TOTAL = 7 * 1024 * 1024
const wrap = (inner) => `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">${inner}</div>`

function addresses(v, max, label) {
  const list = (Array.isArray(v) ? v : String(v || '').split(',')).map((s) => String(s).trim().toLowerCase()).filter(Boolean)
  if (list.length > max || list.some((a) => a.length > 254 || !EMAIL.test(a))) throw new HttpError(400, `${label}: enter up to ${max} valid email addresses.`)
  return list
}

// Attachments arrive as base64. Each file and the total are capped; names must be plain file names.
export function checkAttachments(list) {
  if (!Array.isArray(list)) return []
  if (list.length > 3) throw new HttpError(400, 'Attach up to three files.')
  let total = 0
  return list.map((a) => {
    const filename = String(a?.filename || '').replace(/[\\/:*?"<>|\r\n]/g, '_').trim().slice(0, 200)
    const content = String(a?.content || '')
    if (!filename) throw new HttpError(400, 'Every attachment needs a file name.')
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(content)) throw new HttpError(400, `“${filename}” could not be read.`)
    const bytes = Math.floor((content.length * 3) / 4) - (content.endsWith('==') ? 2 : content.endsWith('=') ? 1 : 0)
    if (bytes > MAX_FILE) throw new HttpError(400, `“${filename}” is larger than 5 MB.`)
    total += bytes
    if (total > MAX_TOTAL) throw new HttpError(400, 'The attachments together are larger than 7 MB.')
    return { filename, content }
  })
}

export async function sendTicketEmail(request, env, { send = sendBackendNotification } = {}) {
  const ctx = await authenticate(request, env)
  const me = await myProfile(ctx)
  await requirePermission(ctx, 'tickets.edit')
  const b = await request.json().catch(() => ({}))
  const ticketId = mustUuid(b.ticket_id, 'ticket')

  const to = addresses(b.to, 5, 'To')
  if (!to.length) throw new HttpError(400, 'Enter at least one recipient.')
  const cc = addresses(b.cc, 5, 'Cc')
  const bcc = addresses(b.bcc, 5, 'Bcc')
  const attachments = checkAttachments(b.attachments)

  // The database's template (editable by administrators) decides the event; the built-in one is the fallback.
  const fallback = templateFor(b.template_key)
  if (!fallback) throw new HttpError(400, 'Choose a template.')
  const tr = await ctx.sb(`ticket_email_templates?key=eq.${encodeURIComponent(fallback.key)}&select=event_type,is_active`)
  const [row] = tr.ok ? await tr.json() : []
  const eventType = row && row.is_active ? row.event_type : fallback.eventType

  const subjectIn = String(b.subject || '').replace(/[\r\n]+/g, ' ').trim()
  if (!subjectIn || subjectIn.length > 300) throw new HttpError(400, 'Enter a subject of up to 300 characters.')
  const html = String(b.html || '')
  if (!html.trim() || html.length > 60000) throw new HttpError(400, 'The message is empty or too long.')
  const key = String(b.idempotency_key || '').slice(0, 100)
  if (key.length < 8) throw new HttpError(400, 'The send request is missing its reference. Refresh and try again.')

  // Row level security applies: people only reach tickets they may see.
  const r = await ctx.sb(`support_tickets?id=eq.${ticketId}&select=id,workspace_id,ticket_number,subject,description,status,priority,resolution,created_at,updated_at,client_email,organization:organizations(name),assignee:profiles!support_tickets_assigned_to_fkey(full_name)`)
  const [ticket] = r.ok ? await r.json() : []
  if (!ticket) throw new HttpError(404, 'Ticket not found.')

  let signature = ''
  if (b.include_signature) {
    const p = await ctx.sb(`profiles?id=eq.${me.id}&select=email_signature`)
    const [own] = p.ok ? await p.json() : []
    signature = own?.email_signature || ''
  }

  const subject = renderTicketText(subjectIn, ticket).text
  const body = wrap(withSignature(renderTicketText(sanitizeHtml(html), ticket, { escape: true }).text, signature))
  const text = plainTextFromHtml(body)

  // One email: the first recipient is the main one; the rest are copied, with any Cc list added.
  const [primary, ...rest] = to
  try {
    const res = await send(env, {
      workspaceId: ticket.workspace_id, eventType, recipientEmail: primary, recipientName: ticket.organization?.name || '',
      subject, html: body, text, attachments, cc: [...new Set([...rest, ...cc])].filter((a) => a !== primary), bcc,
      idempotencyKey: `${key}:primary`, relatedTicketId: ticket.id,
      metadata: { template_key: fallback.key, manual: true, sent_by: me.id, sent_by_name: me.full_name || me.email,
                  body_text: text.slice(0, 5000), cc: [...rest, ...cc], bcc_count: bcc.length, attachments: attachments.map((a) => a.filename), signed: !!signature },
    })
    const ok = !!(res && res.ok)
    return { sent: ok ? 1 : 0, results: [{ to: primary, ok, status: (res && res.status) || 'failed', error: ok ? null : (res && res.error) || 'The email could not be sent.' }] }
  } catch (e) {
    return { sent: 0, results: [{ to: primary, ok: false, status: 'failed', error: (e && e.message) || 'The email could not be sent.' }] }
  }
}
