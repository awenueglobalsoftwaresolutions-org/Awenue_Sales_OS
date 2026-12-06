// Ticket email templates, the placeholders they use, the recommendation rules, and the HTML cleaner.
// Shared by the screen (preview) and the Worker (the email that is actually sent), so both show the same result.

export const TEMPLATES = [
  { key: 'acknowledgement', label: 'Ticket acknowledgement', eventType: 'ticket_created',
    subject: 'We have received {{ticket_id}}: {{ticket_subject}}',
    body: '<p>Hello {{client_name}},</p><p>Thank you for contacting {{support_team_name}}. We have received your request <strong>{{ticket_id}}</strong> about “{{ticket_subject}}”. It is currently {{ticket_status}}.</p><p>We will keep you updated.</p>' },
  { key: 'assignment', label: 'Assignment notification', eventType: 'ticket_assigned',
    subject: '{{ticket_id}} is now with {{assigned_to}}',
    body: '<p>Hello {{client_name}},</p><p>Your request <strong>{{ticket_id}}</strong> ({{ticket_subject}}) has been assigned to <strong>{{assigned_to}}</strong>.</p>' },
  { key: 'in_progress', label: 'Work in progress', eventType: 'ticket_status_changed',
    subject: 'Update on {{ticket_id}}: work in progress',
    body: '<p>Hello {{client_name}},</p><p>We are working on <strong>{{ticket_id}}</strong> ({{ticket_subject}}). Current status: {{ticket_status}}.</p>' },
  { key: 'info_request', label: 'Additional information required', eventType: 'ticket_status_changed',
    subject: 'We need more information for {{ticket_id}}',
    body: '<p>Hello {{client_name}},</p><p>To continue with <strong>{{ticket_id}}</strong> ({{ticket_subject}}) we need some more information from you. Please reply to this email with the details.</p>' },
  { key: 'followup', label: 'Follow-up', eventType: 'ticket_reply',
    subject: 'Update on {{ticket_id}}: {{ticket_subject}}',
    body: '<p>Hello {{client_name}},</p><p>Here is an update on <strong>{{ticket_id}}</strong>.</p>' },
  { key: 'resolution', label: 'Resolution', eventType: 'ticket_resolved',
    subject: 'Resolved: {{ticket_id}} ({{ticket_subject}})',
    body: '<p>Hello {{client_name}},</p><p>We have resolved <strong>{{ticket_id}}</strong> ({{ticket_subject}}).</p><p><strong>Resolution:</strong><br>{{resolution}}</p><p>If anything is still not right, reply to this email and we will reopen the ticket.</p>' },
  { key: 'closed', label: 'Closure confirmation', eventType: 'ticket_closed',
    subject: 'Closed: {{ticket_id}} ({{ticket_subject}})',
    body: '<p>Hello {{client_name}},</p><p>Ticket <strong>{{ticket_id}}</strong> ({{ticket_subject}}) is now closed.</p><p><strong>Resolution:</strong><br>{{resolution}}</p><p>Thank you for your patience.</p>' },
  { key: 'reopened', label: 'Reopening notification', eventType: 'ticket_reopened',
    subject: 'Reopened: {{ticket_id}} ({{ticket_subject}})',
    body: '<p>Hello {{client_name}},</p><p>We have reopened <strong>{{ticket_id}}</strong> ({{ticket_subject}}) and are looking at it again.</p>' },
]
export const templateFor = (key) => TEMPLATES.find((t) => t.key === key) || null

const label = (v) => String(v || '').replace(/_/g, ' ')
const day = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '')

// Every placeholder maps to a real field of the ticket. Nothing is typed in by hand.
export const VARIABLES = {
  ticket_id: (t) => `TKT-${String(t.ticket_number).padStart(4, '0')}`,
  ticket_subject: (t) => t.subject || '',
  ticket_description: (t) => t.description || '',
  ticket_status: (t) => label(t.status),
  ticket_priority: (t) => label(t.priority),
  client_name: (t) => t.organization?.name || 'there',
  client_email: (t) => t.client_email || '',
  assigned_to: (t) => t.assignee?.full_name || 'our support team',
  resolution: (t) => t.resolution || '',
  created_at: (t) => day(t.created_at),
  updated_at: (t) => day(t.updated_at),
  organization_name: (t) => t.organization?.name || '',
  support_team_name: () => 'Awenue Support Team',
}
export const VARIABLE_NAMES = Object.keys(VARIABLES)

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Replaces {{name}} with the ticket's value. Unknown names are left as they are and reported, so they can be fixed.
export function renderTicketText(text, ticket, { escape = false } = {}) {
  const unknown = []
  const out = String(text || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, name) => {
    if (!VARIABLES[name]) { unknown.push(name); return m }
    const v = String(VARIABLES[name](ticket) ?? '')
    return escape ? escapeHtml(v) : v
  })
  return { text: out, unknown }
}

// The formatting a staff member's message may keep: text styles, lists, links, images from https, colours, sizes and alignment.
const ALLOWED = new Set(['p', 'br', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'a', 'h2', 'h3', 'span', 'div', 'blockquote', 'font', 'img'])
const DANGEROUS = 'script|style|iframe|object|embed|form|input|button|textarea|select|svg|math|link|meta|base'
const COLOUR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]{3,20})$/i
const ALIGN = /^(left|center|right|justify)$/i
const FONT_SIZE = /^(\d{1,2}(px|pt)?|x-small|small|medium|large|x-large|xx-large)$/i
const attr = (attrs, name) => (new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(attrs) || [])[1]
const esc = (v) => String(v).replace(/"/g, '&quot;')
function styleOf(attrs) {
  const style = attr(attrs, 'style') || ''
  const out = []
  const color = /color\s*:\s*([^;]+)/i.exec(style)?.[1]?.trim()
  const size = /font-size\s*:\s*([^;]+)/i.exec(style)?.[1]?.trim()
  const align = /text-align\s*:\s*([^;]+)/i.exec(style)?.[1]?.trim()
  if (color && COLOUR.test(color)) out.push(`color:${color}`)
  if (size && FONT_SIZE.test(size)) out.push(`font-size:${size}`)
  if (align && ALIGN.test(align)) out.push(`text-align:${align.toLowerCase()}`)
  return out.join(';')
}
export function sanitizeHtml(html) {
  let s = String(html || '')
  s = s.replace(/<!--[\s\S]*?-->/g, '')
  s = s.replace(new RegExp(`<(${DANGEROUS})\\b[\\s\\S]*?<\\/\\1\\s*>`, 'gi'), '')
  s = s.replace(new RegExp(`<\\/?(${DANGEROUS})\\b[^>]*>`, 'gi'), '')
  return s.replace(/<\/?([a-z][a-z0-9]*)\b([^>]*)>/gi, (m, tag, attrs) => {
    const t = tag.toLowerCase()
    if (!ALLOWED.has(t)) return ''
    if (m.startsWith('</')) return `</${t}>`
    if (t === 'a') {
      const href = (attr(attrs, 'href') || '').trim()
      if (!/^(https?:\/\/|mailto:)/i.test(href)) return '<a>'
      return `<a href="${esc(href)}" rel="noopener noreferrer">`
    }
    if (t === 'img') {
      const src = (attr(attrs, 'src') || '').trim()
      if (!/^https:\/\//i.test(src)) return ''
      const alt = esc(attr(attrs, 'alt') || '')
      const w = /^\d{1,4}$/.test(attr(attrs, 'width') || '') ? ` width="${attr(attrs, 'width')}"` : ''
      return `<img src="${esc(src)}" alt="${alt}"${w}>`
    }
    if (t === 'font') {
      const color = attr(attrs, 'color') || ''; const size = attr(attrs, 'size') || ''
      return `<font${COLOUR.test(color) ? ` color="${esc(color)}"` : ''}${/^[1-7]$/.test(size) ? ` size="${size}"` : ''}>`
    }
    if (t === 'span' || t === 'p' || t === 'div' || t === 'h2' || t === 'h3' || t === 'li' || t === 'blockquote') {
      const st = styleOf(attrs)
      return st ? `<${t} style="${st}">` : `<${t}>`
    }
    return `<${t}>`
  })
}

// The signature is plain text from the profile, escaped and placed after the message.
export function withSignature(html, signature) {
  const sig = String(signature || '').trim()
  if (!sig) return html
  const escaped = sig.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').split(/\r?\n/).join('<br>')
  return `${html}<p style="color:#6b7280">--<br>${escaped}</p>`
}

// Maps Resend's last event for an email to the status shown in the history.
export const DELIVERY_STATES = ['queued', 'processing', 'sent', 'delivered', 'bounced', 'complained', 'delivery_delayed', 'failed']
export function statusFromResendEvent(event) {
  const e = String(event || '').toLowerCase().replace(/^email\./, '').replace(/\./g, '_')
  if (e === 'delivered') return 'delivered'
  if (e === 'bounced') return 'bounced'
  if (e === 'complained') return 'complained'
  if (e === 'delivery_delayed') return 'delivery_delayed'
  if (e === 'sent' || e === 'scheduled') return 'sent'
  if (e === 'failed' || e === 'suppressed' || e === 'canceled') return 'failed'
  return null
}

export function plainTextFromHtml(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|h2|h3|blockquote)>/gi, '\n\n').replace(/<\/(div|li)>/gi, '\n')
    .replace(/<li>/gi, '• ').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim()
}

// Which template fits the ticket's current situation. Staff can always choose a different one.
export function recommendTemplate({ status, lastAction = null, fromStatus = null }) {
  if (status === 'closed') return 'closed'
  if (status === 'resolved') return 'resolution'
  if (lastAction === 'status_changed' && fromStatus === 'closed') return 'reopened'
  if (lastAction === 'assigned') return 'assignment'
  if (lastAction === 'created') return 'acknowledgement'
  if (status === 'waiting_client') return 'info_request'
  if (status === 'in_progress' || status === 'under_review') return 'in_progress'
  return 'followup'
}
