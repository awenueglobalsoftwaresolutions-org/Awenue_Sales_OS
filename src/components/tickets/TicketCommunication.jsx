import { useEffect, useRef, useState } from 'react'
import { Bold, Italic, Underline, List, ListOrdered, Link as LinkIcon, ImagePlus, AlignLeft, AlignCenter, AlignRight, Eraser, Paperclip, X, Send, Save, Trash2, RefreshCw, ChevronDown, Pencil } from 'lucide-react'
import { toast } from 'sonner'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../contexts/AuthContext'
import { useFetch } from '../../hooks/useFetch'
import { friendlyError } from '../../lib/errors'
import { fmtDateTime } from '../../lib/format'
import { TEMPLATES, recommendTemplate, renderTicketText, sanitizeHtml, withSignature } from '../../lib/ticketEmailTemplates'
import { listTemplates, listTicketEmails, loadDraft, saveDraft, discardDraft, sendTicketEmail, refreshDelivery, readAttachment } from '../../services/ticketComms'
import Badge from '../common/Badge'
import Spinner from '../common/Spinner'
import ErrorState from '../common/ErrorState'
import ConfirmDialog from '../common/ConfirmDialog'
import EmailTemplateEditor from './EmailTemplateEditor'
import { useCan } from './useCan'

const MAX_FILES = 3, MAX_FILE = 5 * 1024 * 1024, MAX_TOTAL = 7 * 1024 * 1024
const FILTERS = [['all', 'All'], ['sent', 'Sent'], ['delivered', 'Delivered'], ['failed', 'Failed'], ['pending', 'Pending']]
const STATUS = {
  queued: ['Queued', 'gray'], processing: ['Sending', 'blue'], sent: ['Sent', 'blue'], delivered: ['Delivered', 'green'],
  failed: ['Failed', 'red'], bounced: ['Bounced', 'red'], complained: ['Marked as spam', 'red'], delivery_delayed: ['Delayed', 'amber'],
}
const bucket = (s) => (s === 'delivered' ? 'delivered' : s === 'failed' || s === 'bounced' || s === 'complained' ? 'failed' : s === 'sent' ? 'sent' : 'pending')
const FONT_SIZES = [['2', 'Small'], ['3', 'Normal'], ['5', 'Large'], ['6', 'Extra large']]
const splitList = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean)

function History({ ticketId }) {
  const [filter, setFilter] = useState('all')
  const [open, setOpen] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const rows = useFetch(() => listTicketEmails(ticketId), [ticketId])
  const shown = (rows.data || []).filter((r) => filter === 'all' || bucket(r.status) === filter)
  const refresh = async () => {
    setRefreshing(true)
    try { const r = await refreshDelivery(ticketId); toast.success(r.updated ? `${r.updated} delivery ${r.updated === 1 ? 'status' : 'statuses'} updated` : 'Delivery status is up to date'); rows.reload() }
    catch (e) { toast.error(friendlyError(e)) } finally { setRefreshing(false) }
  }
  if (rows.loading && !rows.data) return <Spinner className="py-6" />
  if (rows.error) return <ErrorState message={rows.error} onRetry={rows.reload} />
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map(([k, l]) => <button key={k} onClick={() => setFilter(k)} className={`rounded-full px-3 py-1 text-xs font-medium ${filter === k ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-600 hover:text-ink-900'}`}>{l}</button>)}
        </div>
        <button className="btn-ghost !py-1 text-xs" onClick={refresh} disabled={refreshing}><RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />Check delivery</button>
      </div>
      {!shown.length && <p className="py-6 text-center text-sm text-ink-500">No emails {filter === 'all' ? 'sent about this ticket yet' : 'in this group'}.</p>}
      <ul className="divide-y divide-ink-100 rounded-xl border border-ink-100">
        {shown.map((r) => {
          const [text, tone] = STATUS[r.status] || [r.status, 'gray']
          const isOpen = open === r.id
          return (
            <li key={r.id} className="px-4 py-3">
              <button className="flex w-full items-start justify-between gap-3 text-left" onClick={() => setOpen(isOpen ? null : r.id)} aria-expanded={isOpen}>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-ink-900">{r.subject}</span>
                  <span className="block truncate text-xs text-ink-500">To {r.recipient_email}{r.payload?.cc?.length ? ` · cc ${r.payload.cc.join(', ')}` : ''} · from {r.sender_email} · {fmtDateTime(r.sent_at || r.created_at)}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2"><Badge tone={tone}>{text}</Badge><ChevronDown className={`h-4 w-4 text-ink-400 transition ${isOpen ? 'rotate-180' : ''}`} /></span>
              </button>
              {isOpen && (
                <div className="mt-3 space-y-2 border-t border-ink-100 pt-3 text-sm">
                  {r.payload?.template_key && <p className="text-xs text-ink-500">Template: {TEMPLATES.find((t) => t.key === r.payload.template_key)?.label || r.payload.template_key}{r.payload.sent_by_name ? ` · sent by ${r.payload.sent_by_name}` : ''}</p>}
                  {r.payload?.attachments?.length ? <p className="text-xs text-ink-500">Attachments: {r.payload.attachments.join(', ')}</p> : null}
                  <p className="whitespace-pre-wrap rounded-lg bg-ink-50 p-3 text-ink-800">{r.payload?.body_text || 'The message text is not stored for this email.'}</p>
                  <p className="text-xs text-ink-500">Delivered: {r.delivered_at ? fmtDateTime(r.delivered_at) : 'not reported yet'}</p>
                  {r.last_error && <p className="text-xs text-red-600">Problem: {r.last_error}</p>}
                </div>)}
            </li>)
        })}
      </ul>
    </div>)
}

function Composer({ ticket, lastAction, fromStatus, onSent, templates, canEditTemplates, onTemplatesChanged }) {
  const { profile } = useAuth()
  const recommended = recommendTemplate({ status: ticket.status, lastAction, fromStatus })
  const [templateKey, setTemplateKey] = useState(recommended)
  const [to, setTo] = useState(ticket.client_email || '')
  const [cc, setCc] = useState('')
  const [bcc, setBcc] = useState('')
  const [showCopies, setShowCopies] = useState(false)
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [bodyKey, setBodyKey] = useState(0)
  const [tab, setTab] = useState('write')
  const [linkUrl, setLinkUrl] = useState('')
  const [imageUrl, setImageUrl] = useState('')
  const [panel, setPanel] = useState(null)
  const [files, setFiles] = useState([])
  const [withSig, setWithSig] = useState(true)
  const [confirm, setConfirm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [draftAt, setDraftAt] = useState(null)
  const [discarding, setDiscarding] = useState(false)
  const sig = useFetch(async () => { const { data } = await supabase.from('profiles').select('email_signature').eq('id', profile.id).maybeSingle(); return data?.email_signature || '' }, [profile.id])
  const tpl = templates.find((t) => t.key === templateKey)

  const fillFrom = (t) => {
    if (!t) return
    setSubject(renderTicketText(t.subject, ticket).text)
    setBody(renderTicketText(t.body, ticket, { escape: true }).text)
    setBodyKey((k) => k + 1)
  }
  const chooseTemplate = (key) => { setTemplateKey(key); fillFrom(templates.find((t) => t.key === key)) }

  // On open: restore this person's draft if there is one, otherwise fill the recommended template.
  useEffect(() => {
    let alive = true
    loadDraft(ticket.id).then((d) => {
      if (!alive) return
      if (d) {
        setTemplateKey(d.template_key || recommended); setTo(d.to_addresses || ticket.client_email || ''); setCc(d.cc_addresses || ''); setBcc(d.bcc_addresses || '')
        setShowCopies(!!(d.cc_addresses || d.bcc_addresses)); setSubject(d.subject || ''); setBody(d.body || ''); setBodyKey((k) => k + 1)
        setWithSig(d.include_signature !== false); setDraftAt(d.updated_at)
        toast.success('Your saved draft was restored')
      } else fillFrom(templates.find((t) => t.key === recommended))
    }).catch(() => fillFrom(templates.find((t) => t.key === recommended)))
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket.id])

  const editorHtml = () => document.getElementById(`ticket-body-${ticket.id}`)?.innerHTML ?? body
  const exec = (cmd, arg) => { document.execCommand(cmd, false, arg ?? null) }
  const recipients = splitList(to)
  const ccList = splitList(cc), bccList = splitList(bcc)
  const cleanBody = sanitizeHtml(editorHtml())
  const sigText = withSig ? (sig.data || '') : ''
  const previewBody = withSignature(cleanBody, sigText)
  const previewDoc = `<html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937;margin:16px">${previewBody}${files.length ? `<p style="color:#6b7280">Attachments: ${files.map((f) => f.filename.replace(/</g, '&lt;')).join(', ')}</p>` : ''}</body></html>`

  const addFiles = async (list) => {
    const picked = Array.from(list || [])
    try {
      const next = [...files]
      for (const f of picked) {
        if (next.length >= MAX_FILES) throw new Error(`Attach up to ${MAX_FILES} files.`)
        if (f.size > MAX_FILE) throw new Error(`“${f.name}” is larger than 5 MB.`)
        next.push(await readAttachment(f))
      }
      if (next.reduce((n, f) => n + (f.size || 0), 0) > MAX_TOTAL) throw new Error('The attachments together are larger than 7 MB.')
      setFiles(next)
    } catch (e) { toast.error(e.message || friendlyError(e)) }
  }

  const saveDraftNow = async () => {
    setBusy(true)
    try {
      await saveDraft(ticket.id, profile.workspace_id, profile.id, { template_key: templateKey, to, cc, bcc, subject, body: editorHtml(), include_signature: withSig })
      setDraftAt(new Date().toISOString()); toast.success('Draft saved')
    } catch (e) { toast.error(friendlyError(e)) } finally { setBusy(false) }
  }
  const discard = async () => {
    setDiscarding(true)
    try { await discardDraft(ticket.id, profile.id); setDraftAt(null); toast.success('Draft discarded') }
    catch (e) { toast.error(friendlyError(e)) } finally { setDiscarding(false) }
  }

  const send = async () => {
    setBusy(true)
    try {
      const res = await sendTicketEmail({
        ticket_id: ticket.id, to: recipients, cc: ccList, bcc: bccList, template_key: templateKey, subject, html: editorHtml(),
        include_signature: withSig, attachments: files.map((f) => ({ filename: f.filename, content: f.content })),
        idempotency_key: `${ticket.id}-${crypto.randomUUID()}`,
      })
      const failed = (res.results || []).filter((r) => !r.ok)
      if (!failed.length) toast.success(`Sent to ${recipients[0]}${ccList.length + recipients.length > 1 ? ' and copies' : ''}`)
      else toast.error(`Not sent: ${failed[0].error || 'delivery was refused'}`)
      if (!failed.length) { await discardDraft(ticket.id, profile.id).catch(() => {}); setDraftAt(null); setFiles([]); onSent?.() }
      setConfirm(null)
    } catch (e) { toast.error(friendlyError(e)) } finally { setBusy(false) }
  }
  const askOrSend = () => {
    if (!recipients.length || !subject.trim()) return toast.error('Add a recipient and a subject.')
    const outside = [...recipients, ...ccList, ...bccList].filter((r) => r.toLowerCase() !== (ticket.client_email || '').toLowerCase())
    if (outside.length) setConfirm({ outside })
    else send()
  }
  const toolBtn = (Icon, label, onClick) => (
    <button key={label} type="button" title={label} aria-label={label} onMouseDown={(e) => { e.preventDefault(); onClick() }} className="rounded-lg p-2 text-ink-600 hover:bg-white hover:text-ink-900"><Icon className="h-4 w-4" /></button>)

  return (
    <div className="space-y-4 rounded-2xl border border-ink-100 bg-white p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">Template</span>
          <select className="input" value={templateKey} onChange={(e) => chooseTemplate(e.target.value)} aria-label="Email template">
            {templates.map((t) => <option key={t.key} value={t.key}>{t.label}{t.key === recommended ? ' (recommended)' : ''}</option>)}
          </select>
          <span className="mt-1 flex items-center justify-between text-xs text-ink-500">
            <span>{tpl?.key === recommended ? 'Recommended for the ticket’s current status.' : `Recommended: ${templates.find((t) => t.key === recommended)?.label || ''}`}</span>
            {canEditTemplates && tpl && <button type="button" className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline" onClick={() => setPanel({ editTemplate: tpl })}><Pencil className="h-3 w-3" />Edit template</button>}
          </span>
        </label>
        <div className="block">
          <span className="label">To</span>
          <input className="input" value={to} onChange={(e) => setTo(e.target.value)} placeholder="client@company.com" aria-label="Recipients" />
          <button type="button" className="mt-1 text-xs font-medium text-brand-700 hover:underline" onClick={() => setShowCopies((v) => !v)}>{showCopies ? 'Hide Cc and Bcc' : 'Add Cc or Bcc'}</button>
        </div>
      </div>
      {showCopies && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className="label">Cc</span><input className="input" value={cc} onChange={(e) => setCc(e.target.value)} placeholder="Copied, visible to all" aria-label="Copy recipients" /></label>
          <label className="block"><span className="label">Bcc</span><input className="input" value={bcc} onChange={(e) => setBcc(e.target.value)} placeholder="Hidden from others" aria-label="Blind copy recipients" /></label>
        </div>)}
      <label className="block"><span className="label">Subject</span><input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={300} aria-label="Subject" /></label>

      <div role="tablist" className="flex gap-1 border-b border-ink-200">
        {[['write', 'Write'], ['preview', 'Preview']].map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500'}`}>{l}</button>))}
      </div>

      {tab === 'write' ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-ink-200 bg-ink-50 p-1">
            {toolBtn(Bold, 'Bold', () => exec('bold'))}{toolBtn(Italic, 'Italic', () => exec('italic'))}{toolBtn(Underline, 'Underline', () => exec('underline'))}
            {toolBtn(List, 'Bulleted list', () => exec('insertUnorderedList'))}{toolBtn(ListOrdered, 'Numbered list', () => exec('insertOrderedList'))}
            <span className="mx-1 h-5 w-px bg-ink-200" aria-hidden />
            {toolBtn(AlignLeft, 'Align left', () => exec('justifyLeft'))}{toolBtn(AlignCenter, 'Align centre', () => exec('justifyCenter'))}{toolBtn(AlignRight, 'Align right', () => exec('justifyRight'))}
            <span className="mx-1 h-5 w-px bg-ink-200" aria-hidden />
            <select aria-label="Font size" className="rounded-lg border border-ink-200 bg-white px-2 py-1 text-xs" defaultValue="" onChange={(e) => { if (e.target.value) exec('fontSize', e.target.value); e.target.value = '' }}>
              <option value="">Size</option>{FONT_SIZES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <label className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-ink-600" title="Text colour"><span>Colour</span><input type="color" aria-label="Text colour" defaultValue="#1f2937" className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0" onMouseDown={(e) => e.preventDefault()} onChange={(e) => exec('foreColor', e.target.value)} /></label>
            <span className="mx-1 h-5 w-px bg-ink-200" aria-hidden />
            {toolBtn(LinkIcon, 'Add link', () => setPanel(panel === 'link' ? null : 'link'))}
            {toolBtn(ImagePlus, 'Add image by address', () => setPanel(panel === 'image' ? null : 'image'))}
            {toolBtn(Eraser, 'Clear formatting', () => exec('removeFormat'))}
          </div>
          {panel === 'link' && <div className="flex items-center gap-2"><input className="input !py-1 text-xs" placeholder="https://" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} aria-label="Link address" />
            <button type="button" className="btn-outline !py-1 text-xs" onMouseDown={(e) => { e.preventDefault(); if (/^(https?:\/\/|mailto:)/i.test(linkUrl.trim())) { exec('createLink', linkUrl.trim()); setPanel(null); setLinkUrl('') } else toast.error('Links must start with https:// or mailto:') }}>Add link</button></div>}
          {panel === 'image' && <div className="flex items-center gap-2"><input className="input !py-1 text-xs" placeholder="https://… image address" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} aria-label="Image address" />
            <button type="button" className="btn-outline !py-1 text-xs" onMouseDown={(e) => { e.preventDefault(); if (/^https:\/\//i.test(imageUrl.trim())) { exec('insertImage', imageUrl.trim()); setPanel(null); setImageUrl('') } else toast.error('Images must use an https:// address. Upload the image somewhere public and paste its address.') }}>Insert image</button></div>}
          <div id={`ticket-body-${ticket.id}`} key={bodyKey} contentEditable suppressContentEditableWarning role="textbox" aria-label="Message" aria-multiline="true"
            className="min-h-[200px] rounded-xl border border-ink-200 bg-white p-4 text-sm leading-6 text-ink-900 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-50"
            dangerouslySetInnerHTML={{ __html: body }} onInput={(e) => setBody(e.currentTarget.innerHTML)} />
          <p className="text-xs text-ink-500">Placeholders such as {'{{ticket_id}}'} are filled from the ticket when you choose a template.</p>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-ink-500"><span className="font-medium text-ink-700">To:</span> {recipients.join(', ') || '—'}{ccList.length ? <> · <span className="font-medium text-ink-700">Cc:</span> {ccList.join(', ')}</> : null} · <span className="font-medium text-ink-700">Subject:</span> {subject || '—'}</p>
          <iframe title="Email preview" sandbox="" srcDoc={previewDoc} className="h-80 w-full rounded-xl border border-ink-200 bg-white" />
        </div>)}

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-ink-300 px-3 py-2 text-xs text-ink-600 hover:border-brand-400"><Paperclip className="h-3.5 w-3.5" />Attach files (up to 3, 5 MB each)
            <input type="file" multiple className="sr-only" onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} /></label>
          {files.map((f, i) => <span key={i} className="inline-flex items-center gap-1 rounded-full bg-ink-100 px-2.5 py-1 text-xs text-ink-700">{f.filename}<button type="button" aria-label={`Remove ${f.filename}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X className="h-3 w-3" /></button></span>)}
          <label className="ml-auto inline-flex items-center gap-2 text-sm text-ink-700"><input type="checkbox" className="accent-[#087a50]" checked={withSig} onChange={(e) => setWithSig(e.target.checked)} disabled={!sig.data} />
            {sig.data ? 'Add my signature' : 'No signature set (add one in your profile)'}</label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 pt-3">
          <p className="text-xs text-ink-500">{draftAt ? `Draft saved ${fmtDateTime(draftAt)}. ` : ''}Each recipient gets their own message; Cc and Bcc recipients get one copy. Only you can see your drafts.</p>
          <div className="flex gap-2">
            <button className="btn-ghost" onClick={() => setConfirm({ discard: true })} disabled={busy || discarding || !draftAt}><Trash2 className="h-4 w-4" />Discard draft</button>
            <button className="btn-outline" onClick={saveDraftNow} disabled={busy}><Save className="h-4 w-4" />Save draft</button>
            <button className="btn-primary" disabled={busy} onClick={askOrSend}><Send className="h-4 w-4" />{busy ? 'Sending…' : 'Send email'}</button>
          </div>
        </div>
      </div>

      <ConfirmDialog open={!!confirm?.outside} title="Send outside the client's address?" confirmLabel="Send" onClose={() => setConfirm(null)} onConfirm={send}
        message={`This email goes to ${confirm?.outside?.join(', ')}, which isn't the client address on this ticket (${ticket.client_email || 'none set'}).`} />
      <ConfirmDialog open={!!confirm?.discard} title="Discard this draft?" confirmLabel="Discard" onClose={() => setConfirm(null)} onConfirm={async () => { await discard(); setConfirm(null) }}
        message="Your saved draft for this ticket will be deleted. Nothing else changes." />
      {panel?.editTemplate && <EmailTemplateEditor template={panel.editTemplate} onClose={() => setPanel(null)} onSaved={() => { setPanel(null); onTemplatesChanged?.() }} />}
    </div>)
}

// The communication section: compose and send, or see the history of emails about the ticket.
export default function TicketCommunication({ ticket, events = [], onSent }) {
  const can = useCan()
  const latest = events.length ? events[events.length - 1] : null
  const [section, setSection] = useState('compose')
  const tpls = useFetch(listTemplates, [])
  const canEditTemplates = can('settings.manage')
  if (tpls.loading && !tpls.data) return <Spinner className="py-6" />
  if (tpls.error) return <ErrorState message={tpls.error} onRetry={tpls.reload} />
  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-ink-900">Communication</h3>
        <div className="flex gap-1">
          {[['compose', 'Compose'], ['history', 'History']].map(([k, l]) => (
            <button key={k} onClick={() => setSection(k)} className={`rounded-full px-3 py-1 text-xs font-medium ${section === k ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-600'}`}>{l}</button>))}
        </div>
      </div>
      {section === 'compose'
        ? <Composer ticket={ticket} lastAction={latest?.event_type || null} fromStatus={latest?.from_status || null} templates={tpls.data || []} canEditTemplates={canEditTemplates}
            onTemplatesChanged={tpls.reload} onSent={() => { onSent?.(); setSection('history') }} />
        : <History ticketId={ticket.id} />}
    </section>)
}
