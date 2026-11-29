import { useMemo, useState } from 'react'
import { AlertTriangle, BellRing, CheckCircle2, Play, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../contexts/AuthContext'
import { useFetch } from '../../hooks/useFetch'
import { friendlyError } from '../../lib/errors'
import { fmtDateTime, fmtDay } from '../../lib/format'
import { listOrganizationOptions, listProfiles } from '../../services/lookups'
import { listAutomationJobRuns, listBillingReminders, runScheduledBillingAndReminders, saveBillingReminder } from '../../services/reminders'
import Gate from '../../components/layout/Gate'
import PageHeader from '../../components/common/PageHeader'
import Badge from '../../components/common/Badge'
import Modal from '../../components/common/Modal'
import Spinner from '../../components/common/Spinner'
import ErrorState from '../../components/common/ErrorState'

const TONE = { pending: 'amber', in_progress: 'blue', completed: 'green', overdue: 'red', cancelled: 'gray' }
const TYPES = ['upcoming_recurring', 'monthly_maintenance', 'third_party_billing', 'provider_renewal', 'invoice_due', 'unpaid_invoice', 'overdue_invoice', 'payment_verification', 'payment_reconciliation', 'subscription_expiry', 'subscription_renewal']
const label = (s = '') => s.replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())

function BillingReminderModal({ orgs, users, onClose, onSave }) {
  const [form, setForm] = useState({ organization_id: orgs[0]?.id || '', reminder_type: 'invoice_due', due_date: new Date().toISOString().slice(0, 10), lead_days: '3', assigned_to: '', priority: 'medium', notes: '' })
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const submit = async (e) => {
    e.preventDefault(); setBusy(true)
    try { await onSave({ ...form, assigned_to: form.assigned_to || null, lead_days: Number(form.lead_days) || 3 }); onClose() }
    catch (err) { toast.error(friendlyError(err)) } finally { setBusy(false) }
  }
  return (
    <Modal open title="New billing audit reminder" onClose={onClose} size="md">
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className="label">Client *</span><select className="input" required value={form.organization_id} onChange={set('organization_id')}>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          <label className="block"><span className="label">Reminder type *</span><select className="input" value={form.reminder_type} onChange={set('reminder_type')}>{TYPES.map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></label>
          <label className="block"><span className="label">Due date *</span><input type="date" required className="input" value={form.due_date} onChange={set('due_date')} /></label>
          <label className="block"><span className="label">Lead time (days)</span><input type="number" min="0" max="90" className="input" value={form.lead_days} onChange={set('lead_days')} /></label>
          <label className="block"><span className="label">Priority</span><select className="input" value={form.priority} onChange={set('priority')}>{['low', 'medium', 'high', 'urgent'].map((p) => <option key={p} value={p}>{label(p)}</option>)}</select></label>
          <label className="block"><span className="label">Assigned employee</span><select className="input" value={form.assigned_to} onChange={set('assigned_to')}><option value="">Unassigned</option>{users.map((u) => <option key={u.id} value={u.id}>{u.full_name || u.email}</option>)}</select></label>
          <label className="block sm:col-span-2"><span className="label">Notes</span><textarea rows={2} className="input" value={form.notes} onChange={set('notes')} /></label>
        </div>
        <div className="flex justify-end gap-2 pt-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save reminder'}</button></div>
      </form>
    </Modal>
  )
}

export default function BillingRemindersPage() {
  const { profile, can } = useAuth()
  const editable = can('billing_reminders.manage')
  const [tab, setTab] = useState('reminders')
  const [status, setStatus] = useState('all')
  const [adding, setAdding] = useState(false)
  const [runningJob, setRunningJob] = useState(false)
  const list = useFetch(listBillingReminders, [])
  const jobs = useFetch(listAutomationJobRuns, [])
  const orgs = useFetch(listOrganizationOptions, [])
  const users = useFetch(listProfiles, [])
  const visible = useMemo(() => (list.data || []).filter((r) => status === 'all' || r.status === status), [list.data, status])

  const triggerAutomation = async () => {
    setRunningJob(true)
    try {
      const res = await runScheduledBillingAndReminders()
      toast.success(res?.skipped ? 'Daily automation already completed for today' : `Processed: ${res?.invoices_generated || 0} invoices, ${res?.reminders_created || 0} reminders`)
      list.reload(); jobs.reload()
    } catch (e) { toast.error(friendlyError(e)) } finally { setRunningJob(false) }
  }

  return (
    <Gate perm="billing_reminders.view">
      <div className="w-full space-y-5 animate-fade-up">
        <PageHeader title="Billing Audit Reminders & Automation" subtitle="Track recurring billing, renewals, overdue invoices, and server-side automation job runs." icon={BellRing}
          actions={editable && (
            <div className="flex gap-2">
              <button className="btn-outline" disabled={runningJob} onClick={triggerAutomation}><Play className="h-4 w-4" />{runningJob ? 'Running…' : 'Run daily check'}</button>
              <button className="btn-primary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />New billing reminder</button>
            </div>
          )} />

        <div className="flex gap-1 rounded-xl border border-ink-100 bg-white p-1.5">
          {[['reminders', 'Billing Reminders'], ['jobs', 'Automation Job Runs']].map(([k, lbl]) => (
            <button key={k} onClick={() => setTab(k)} className={`rounded-lg px-3 py-2 text-sm font-medium ${tab === k ? 'bg-brand-50 text-brand-700' : 'text-ink-600'}`}>{lbl}</button>
          ))}
        </div>

        {tab === 'reminders' && (
          <>
            <div className="flex flex-wrap gap-1.5">
              {['all', 'pending', 'in_progress', 'overdue', 'completed', 'cancelled'].map((s) => (
                <button key={s} onClick={() => setStatus(s)} className={`rounded-full px-3 py-1 text-xs font-medium ${status === s ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-600'}`}>{s === 'all' ? 'All' : label(s)}</button>
              ))}
            </div>
            <section className="rounded-xl border border-ink-100 bg-white shadow-card overflow-hidden">
              {list.loading && !list.data ? <Spinner className="py-10" /> : list.error ? <ErrorState message={list.error} onRetry={list.reload} /> : !visible.length ? (
                <p className="p-10 text-center text-sm text-ink-500">No billing audit reminders found.</p>
              ) : (
                <div className="divide-y divide-ink-100">
                  {visible.map((r) => (
                    <div key={r.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-ink-900">{label(r.reminder_type)}</span>
                          <Badge tone={TONE[r.status] || 'gray'}>{label(r.status)}</Badge>
                        </div>
                        <p className="text-xs text-ink-500 mt-0.5">{r.organization?.name}{r.invoice?.invoice_number ? ` · ${r.invoice.invoice_number}` : ''} · Due {fmtDay(r.due_date)} (Lead: {r.lead_days}d){r.assignee?.full_name ? ` · ${r.assignee.full_name}` : ''}</p>
                        {r.notes && <p className="text-xs text-ink-600 mt-1">{r.notes}</p>}
                      </div>
                      {editable && r.status !== 'completed' && (
                        <button className="btn-outline !py-1.5 text-xs shrink-0" onClick={() => saveBillingReminder({ status: 'completed' }, r.id, profile.workspace_id, profile.id).then(() => { toast.success('Marked completed'); list.reload() })}>
                          <CheckCircle2 className="h-3.5 w-3.5" />Complete
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {tab === 'jobs' && (
          <section className="rounded-xl border border-ink-100 bg-white shadow-card overflow-hidden">
            {jobs.loading && !jobs.data ? <Spinner className="py-10" /> : !jobs.data?.length ? (
              <p className="p-10 text-center text-sm text-ink-500">No server-side automation runs recorded yet.</p>
            ) : (
              <div className="divide-y divide-ink-100">
                {jobs.data.map((j) => (
                  <div key={j.id} className="p-4 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-ink-800">{j.run_key}</span>
                        <Badge tone={j.status === 'completed' ? 'green' : j.status === 'failed' ? 'red' : 'amber'}>{label(j.status)}</Badge>
                      </div>
                      <span className="text-xs text-ink-500">{fmtDateTime(j.started_at)} ({j.timezone})</span>
                    </div>
                    <p className="text-xs text-ink-600 mt-1">Invoices generated: {j.invoices_generated} · Reminders created: {j.reminders_created} · Failures: {j.failures_count}</p>
                    {j.failures_count > 0 && Array.isArray(j.failure_details) && (
                      <div className="mt-2 rounded-lg bg-red-50 p-2 text-xs text-red-700 flex items-start gap-1.5">
                        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                        <pre className="whitespace-pre-wrap font-mono text-[11px]">{JSON.stringify(j.failure_details, null, 2)}</pre>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {adding && <BillingReminderModal orgs={orgs.data || []} users={users.data || []} onClose={() => setAdding(false)} onSave={(v) => saveBillingReminder(v, null, profile.workspace_id, profile.id).then(() => { toast.success('Billing reminder saved'); list.reload() })} />}
      </div>
    </Gate>
  )
}
