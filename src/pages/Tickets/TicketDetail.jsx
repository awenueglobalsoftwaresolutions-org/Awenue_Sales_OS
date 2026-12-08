import { useState } from 'react'
import { toast } from 'sonner'
import { useAuth } from '../../contexts/AuthContext'
import { useFetch } from '../../hooks/useFetch'
import { friendlyError } from '../../lib/errors'
import { fmtDateTime } from '../../lib/format'
import { addTicketComment, getTicket, listTicketComments, listTicketEvents, PRIORITY_OPTIONS, TICKET_CATEGORIES, TICKET_STATUSES, updateTicket } from '../../services/projects'
import { listProfiles } from '../../services/lookups'
import Modal from '../../components/common/Modal'
import Badge from '../../components/common/Badge'
import Spinner from '../../components/common/Spinner'
import ErrorState from '../../components/common/ErrorState'
import TicketCommunication from '../../components/tickets/TicketCommunication'

const label = (list, v) => list.find((x) => x.value === v)?.label || v
const SECTIONS = [['overview', 'Overview'], ['resolution', 'Resolution'], ['communication', 'Communication'], ['timeline', 'Timeline']]

// The ticket workspace: four sections, so the issue, the fix, the emails and the history each have their own place.
export default function TicketDetail({ ticketId, onClose, onChanged }) {
  const { profile, can } = useAuth()
  const [section, setSection] = useState('overview')
  const ticket = useFetch(() => getTicket(ticketId), [ticketId])
  const events = useFetch(() => listTicketEvents(ticketId), [ticketId])
  const comments = useFetch(() => listTicketComments(ticketId), [ticketId])
  const users = useFetch(listProfiles, [])
  const [resolution, setResolution] = useState('')
  const [remark, setRemark] = useState('')
  const [toClient, setToClient] = useState(true)
  const [busy, setBusy] = useState(false)
  const refresh = () => { ticket.reload(); events.reload(); comments.reload(); onChanged?.() }
  const save = async (patch, msg) => {
    setBusy(true)
    try { await updateTicket(ticketId, patch); toast.success(msg); refresh() } catch (e) { toast.error(friendlyError(e)) } finally { setBusy(false) }
  }
  const postRemark = async (e) => {
    e.preventDefault(); if (!remark.trim()) return
    setBusy(true)
    try {
      await addTicketComment({ ticketId, workspaceId: profile.workspace_id, userId: profile.id, body: remark, visibility: toClient ? 'client' : 'internal' })
      setRemark(''); toast.success(toClient ? 'Added and emailed to the client' : 'Internal note added'); comments.reload(); onChanged?.()
    } catch (err) { toast.error(friendlyError(err)) } finally { setBusy(false) }
  }

  const t = ticket.data
  const closed = t?.status === 'closed'
  const days = t?.sla_due_at ? Math.ceil((new Date(t.sla_due_at) - Date.now()) / 864e5) : null
  const deadline = t && !closed && t.status !== 'resolved' && days !== null
    ? (days < 0 ? { text: `Overdue by ${-days} day${-days === 1 ? '' : 's'}`, tone: 'red' } : { text: `Resolve by ${fmtDateTime(t.sla_due_at)} (${days} day${days === 1 ? '' : 's'} left)`, tone: days <= 2 ? 'amber' : 'gray' })
    : null
  const timeline = [
    ...(comments.data || []).map((c) => ({ key: `c${c.id}`, at: c.created_at, who: c.author?.full_name, kind: 'remark', text: c.body })),
    ...(events.data || []).map((e) => ({ key: `e${e.id}`, at: e.created_at, who: e.actor?.full_name, kind: e.event_type, text: e.description })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at))

  return (
    <Modal open title={t ? `TKT-${String(t.ticket_number).padStart(4, '0')} · ${t.subject}` : 'Ticket'} onClose={onClose} size="xl">
      {ticket.loading && !t ? <Spinner className="py-10" /> : ticket.error ? <ErrorState message={ticket.error} onRetry={ticket.reload} /> : !t ? null : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="blue">{label(TICKET_STATUSES, t.status)}</Badge>
            <Badge tone={t.priority === 'urgent' ? 'red' : t.priority === 'high' ? 'amber' : 'gray'}>{label(PRIORITY_OPTIONS, t.priority)}</Badge>
            {deadline && <Badge tone={deadline.tone}>{deadline.text}</Badge>}
            <span className="ml-auto text-xs text-ink-500">{t.organization?.name} · {t.project?.name} · updated {fmtDateTime(t.updated_at)}</span>
          </div>

          <div role="tablist" aria-label="Ticket sections" className="flex gap-1 overflow-x-auto border-b border-ink-200">
            {SECTIONS.map(([k, l]) => (
              <button key={k} role="tab" aria-selected={section === k} onClick={() => setSection(k)}
                className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium ${section === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-900'}`}>{l}</button>))}
          </div>

          {section === 'overview' && (
            <div className="grid gap-5 md:grid-cols-3">
              <div className="space-y-4 md:col-span-2">
                <div><p className="text-xs font-medium text-ink-500">Issue</p><p className="mt-1 whitespace-pre-wrap rounded-xl bg-ink-50 p-3 text-sm text-ink-800">{t.description}</p></div>
                <div className="grid gap-3 text-sm sm:grid-cols-2">
                  <p><span className="text-ink-500">Type:</span> {label(TICKET_CATEGORIES, t.category)}</p>
                  <p><span className="text-ink-500">Raised by:</span> {t.creator?.full_name || 'someone'} · {fmtDateTime(t.created_at)}</p>
                  <p><span className="text-ink-500">Client email:</span> {t.client_email || <span className="text-amber-700">not set, so no client emails are sent</span>}</p>
                </div>
              </div>
              <div className="space-y-3 rounded-2xl border border-ink-100 p-4">
                <label className="block"><span className="label">Status</span>
                  <select className="input" value={t.status} disabled={!can('tickets.edit') || busy || closed} onChange={(e) => save({ status: e.target.value }, 'Status updated')}>
                    {TICKET_STATUSES.filter((s) => s.value !== 'closed' || can('tickets.approve')).map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></label>
                <label className="block"><span className="label">Priority</span>
                  <select className="input" value={t.priority} disabled={!can('tickets.edit') || busy || closed} onChange={(e) => save({ priority: e.target.value }, 'Priority updated')}>
                    {PRIORITY_OPTIONS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select></label>
                <label className="block"><span className="label">Assigned to</span>
                  <select className="input" value={t.assigned_to || ''} disabled={!can('tickets.assign') || busy || closed} onChange={(e) => save({ assigned_to: e.target.value || null }, 'Assignee updated')}>
                    <option value="">Unassigned</option>{(users.data || []).map((u) => <option key={u.id} value={u.id}>{u.full_name || u.email}</option>)}</select></label>
                {closed && <p className="text-xs text-ink-500">Closed {fmtDateTime(t.closed_at)}. The history stays for reference.</p>}
              </div>
            </div>)}

          {section === 'resolution' && (
            <div className="space-y-4">
              {t.resolution ? (
                <div className="rounded-xl bg-brand-50 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Resolution</p><p className="mt-1 whitespace-pre-wrap text-sm text-ink-900">{t.resolution}</p><p className="mt-1 text-xs text-ink-500">Resolved {fmtDateTime(t.resolved_at)}</p></div>
              ) : <p className="rounded-xl bg-ink-50 p-4 text-sm text-ink-600">No resolution yet. Describe what was fixed, then mark the ticket resolved. Closing needs a resolution.</p>}
              {can('tickets.edit') && !closed && (
                <div className="space-y-2">
                  <label className="block"><span className="label">{t.resolution ? 'Update the resolution' : 'Resolution'}</span><textarea rows={4} className="input" value={resolution} onChange={(e) => setResolution(e.target.value)} placeholder="What was changed or fixed, and how it was checked" /></label>
                  <div className="flex flex-wrap gap-2">
                    <button className="btn-primary" disabled={busy || !resolution.trim()} onClick={() => save({ status: 'resolved', resolution: resolution.trim() }, 'Ticket resolved')}>Mark as resolved</button>
                  </div>
                </div>)}
              {t.status === 'resolved' && can('tickets.approve') && <button className="btn-outline" disabled={busy} onClick={() => save({ status: 'closed' }, 'Ticket closed')}>Close ticket</button>}
            </div>)}

          {section === 'communication' && <TicketCommunication ticket={t} events={events.data || []} onSent={refresh} />}

          {section === 'timeline' && (
            <div className="space-y-5">
              <ol className="space-y-3 border-l-2 border-ink-100 pl-4">
                {timeline.map((x) => (
                  <li key={x.key} className="text-sm">
                    <p className={x.kind === 'remark' ? 'whitespace-pre-wrap rounded-xl bg-ink-50 p-3 text-ink-900' : 'text-ink-700'}>{x.text}</p>
                    <p className="mt-0.5 text-xs text-ink-500">{x.who || 'System'} · {fmtDateTime(x.at)}{x.kind === 'remark' ? ' · remark' : ''}</p>
                  </li>))}
                {!timeline.length && <li className="text-sm text-ink-500">Nothing has happened on this ticket yet.</li>}
              </ol>
              {(can('tickets.edit') || can('tickets.create')) && (
                <form onSubmit={postRemark} className="space-y-2 rounded-2xl border border-ink-100 p-4">
                  <textarea rows={2} className="input" value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="Add a remark for the team, or a follow-up for the client" aria-label="Add a remark" />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2 text-sm text-ink-700"><input type="checkbox" className="accent-brand-600" checked={toClient} onChange={(e) => setToClient(e.target.checked)} />Send to the client by email</label>
                    <button className="btn-primary !py-2" disabled={busy || !remark.trim()}>{toClient ? 'Send update' : 'Add internal note'}</button>
                  </div>
                </form>)}
            </div>)}
        </div>)}
    </Modal>)
}
