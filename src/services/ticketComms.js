import { supabase } from '../lib/supabase'
import { apiPost } from './api'
import { TEMPLATES } from '../lib/ticketEmailTemplates'

const run = async (q) => { const { data, error } = await q; if (error) throw error; return data }
const EMAIL_COLUMNS = 'id,subject,recipient_email,sender_email,status,event_type,sent_at,delivered_at,created_at,last_error,payload'

// Templates from the database; the built-in set is only used if none exist yet.
export async function listTemplates() {
  const rows = await run(supabase.from('ticket_email_templates').select('key,label,event_type,subject,body,is_active,updated_at').order('key'))
  return rows?.length ? rows : TEMPLATES.map((t) => ({ key: t.key, label: t.label, event_type: t.eventType, subject: t.subject, body: t.body, is_active: true }))
}
export const standardTemplate = (key) => TEMPLATES.find((t) => t.key === key) || null
export async function saveTemplate(key, patch) {
  const { error } = await supabase.from('ticket_email_templates').update({ ...patch, updated_at: new Date().toISOString() }).eq('key', key)
  if (error) throw error
}

export const loadDraft = (ticketId) => run(supabase.from('email_drafts').select('*').eq('ticket_id', ticketId).maybeSingle())
export async function saveDraft(ticketId, workspaceId, userId, f) {
  const { error } = await supabase.from('email_drafts').upsert({
    workspace_id: workspaceId, user_id: userId, ticket_id: ticketId, template_key: f.template_key || null,
    to_addresses: f.to || null, cc_addresses: f.cc || null, bcc_addresses: f.bcc || null,
    subject: f.subject || null, body: f.body || null, include_signature: !!f.include_signature,
  }, { onConflict: 'user_id,ticket_id' })
  if (error) throw error
}
export async function discardDraft(ticketId, userId) {
  const { error } = await supabase.from('email_drafts').delete().eq('ticket_id', ticketId).eq('user_id', userId)
  if (error) throw error
}

export const listTicketEmails = (ticketId) => run(supabase.from('email_notification_logs').select(EMAIL_COLUMNS).eq('related_ticket_id', ticketId).order('created_at', { ascending: false }).limit(100))
export const listContactEmails = (address) => run(supabase.from('email_notification_logs').select(EMAIL_COLUMNS).eq('recipient_email', address).order('created_at', { ascending: false }).limit(100))
export const refreshDelivery = (ticketId) => apiPost('/tickets/refresh-email-status', { ticket_id: ticketId })
export const sendTicketEmail = (body) => apiPost('/tickets/send-email', body)

// Reads a file as base64, for attachments.
export function readAttachment(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve({ filename: file.name, size: file.size, content: String(r.result).split(',')[1] || '' })
    r.onerror = () => reject(new Error(`“${file.name}” could not be read.`))
    r.readAsDataURL(file)
  })
}
