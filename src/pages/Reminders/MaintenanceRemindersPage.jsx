import { useMemo, useState } from 'react'
import { CheckCircle2, Plus, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../contexts/AuthContext'
import { useFetch } from '../../hooks/useFetch'
import { friendlyError } from '../../lib/errors'
import { fmtDay } from '../../lib/format'
import { listOrganizationOptions, listProfiles, listProjectOptions } from '../../services/lookups'
import { listSubscriptions } from '../../services/subscriptions'
import { completeMaintenanceReminder, listMaintenanceReminders, saveMaintenanceReminder } from '../../services/reminders'
import Gate from '../../components/layout/Gate'
import PageHeader from '../../components/common/PageHeader'
import Badge from '../../components/common/Badge'
import Modal from '../../components/common/Modal'
import Spinner from '../../components/common/Spinner'
import ErrorState from '../../components/common/ErrorState'

const TONE = { pending: 'amber', in_progress: 'blue', completed: 'green', overdue: 'red', cancelled: 'gray' }
const label = (s = '') => s.replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())

function MaintenanceModal({ orgs, projects, subs, users, onClose, onSave }) {
  const activeSubs = subs.filter((s) => s.status === 'active')
  const [form, setForm] = useState({
    organization_id: activeSubs[0]?.organization_id || '',
    project_id: '',
    subscription_id: activeSubs[0]?.id || '',
    service_id: activeSubs[0]?.service_id || '',
    task_title: '',
    task_description: '',
    due_date: new Date().toISOString().slice(0, 10),
    recurrence: 'monthly',
    assigned_to: '',
    priority: 'medium',
    notes: '',
  })
  const [busy, setBusy] = useState(false)
  const clientSubs = activeSubs.filter((s) => s.organization_id === form.organization_id)
  const set = (k) => (e) => {
    const v = e.target.value
    setForm((f) => {
      const next = { ...f, [k]: v }
      if (k === 'organization_id') {
        const firstSub = activeSubs.find((s) => s.organization_id === v)
        next.subscription_id = firstSub?.id || ''
        next.service_id = firstSub?.service_id || ''
      }
      if (k === 'subscription_id') {
        const sub = activeSubs.find((s) => s.id === v)
        if (sub) next.service_id = sub.service_id
      }
      return next
    })
  }
  const submit = async (e) => {
    e.preventDefault(); setBusy(true)
    try {
      await onSave({ ...form, project_id: form.project_id || null, subscription_id: form.subscription_id || null, assigned_to: form.assigned_to || null })
      onClose()
    } catch (err) { toast.error(friendlyError(err)) } finally { setBusy(false) }
  }
  return (
    <Modal open title="New maintenance audit reminder" onClose={onClose} size="lg">
      <form onSubmit={submit} className="space-y-3">
        <p className="rounded-lg bg-brand-50 p-2.5 text-xs text-brand-800">Maintenance reminders can only be created for services the client has an active subscription or service agreement for.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className="label">Client *</span><select className="input" required value={form.organization_id} onChange={set('organization_id')}><option value="">Select client…</option>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          <label className="block"><span className="label">Subscribed service *</span><select className="input" required value={form.subscription_id} onChange={set('subscription_id')}><option value="">Select active subscription…</option>{clientSubs.map((s) => <option key={s.id} value={s.id}>{s.service?.name || 'Service'}</option>)}</select></label>
          <label className="block"><span className="label">Project</span><select className="input" value={form.project_id} onChange={set('project_id')}><option value="">None</option>{projects.filter((p) => !form.organization_id || p.organization_id === form.organization_id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className="block"><span className="label">Recurrence</span><select className="input" value={form.recurrence} onChange={set('recurrence')}>{['weekly', 'monthly', 'quarterly', 'yearly', 'custom'].map((r) => <option key={r} value={r}>{label(r)}</option>)}</select></label>
          <label className="block sm:col-span-2"><span className="label">Audit task title *</span><input required className="input" value={form.task_title} onChange={set('task_title')} placeholder="e.g. Monthly Website & SSL Health Check" /></label>
          <label className="block"><span className="label">Due date *</span><input type="date" required className="input" value={form.due_date} onChange={set('due_date')} /></label>
          <label className="block"><span className="label">Priority</span><select className="input" value={form.priority} onChange={set('priority')}>{['low', 'medium', 'high', 'urgent'].map((p) => <option key={p} value={p}>{label(p)}</option>)}</select></label>
          <label className="block sm:col-span-2"><span className="label">Assigned employee</span><select className="input" value={form.assigned_to} onChange={set('assigned_to')}><option value="">Unassigned</option>{users.map((u) => <option key={u.id} value={u.id}>{u.full_name || u.email}</option>)}</select></label>
          <label className="block sm:col-span-2"><span className="label">Task description</span><textarea rows={2} className="input" value={form.task_description} onChange={set('task_description')} /></label>
        </div>
        <div className="flex justify-end gap-2 pt-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !form.subscription_id}>{busy ? 'Saving…' : 'Create reminder'}</button></div>
      </form>
    </Modal>
  )
}

export default function MaintenanceRemindersPage() {
  const { profile, can } = useAuth()
  const editable = can('maintenance.manage')
  const [status, setStatus] = useState('all')
  const [adding, setAdding] = useState(false)
  const list = useFetch(listMaintenanceReminders, [])
  const orgs = useFetch(listOrganizationOptions, [])
  const projects = useFetch(listProjectOptions, [])
  const subs = useFetch(() => listSubscriptions(false), [])
  const users = useFetch(listProfiles, [])
  const visible = useMemo(() => (list.data || []).filter((r) => status === 'all' || r.status === status), [list.data, status])

  return (
    <Gate perm="maintenance.view">
      <div className="w-full space-y-5 animate-fade-up">
        <PageHeader title="Service & Maintenance Audit Reminders" subtitle="Recurring health checks, backups, security & performance audits for subscribed client services." icon={ShieldCheck}
          actions={editable && <button className="btn-primary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />New maintenance task</button>} />

        <div className="flex flex-wrap gap-1.5">
          {['all', 'pending', 'in_progress', 'overdue', 'completed', 'cancelled'].map((s) => (
            <button key={s} onClick={() => setStatus(s)} className={`rounded-full px-3 py-1 text-xs font-medium ${status === s ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-600'}`}>{s === 'all' ? 'All' : label(s)}</button>
          ))}
        </div>

        <section className="rounded-xl border border-ink-100 bg-white shadow-card overflow-hidden">
          {list.loading && !list.data ? <Spinner className="py-10" /> : list.error ? <ErrorState message={list.error} onRetry={list.reload} /> : !visible.length ? (
            <p className="p-10 text-center text-sm text-ink-500">No maintenance audit reminders found.</p>
          ) : (
            <div className="divide-y divide-ink-100">
              {visible.map((r) => (
                <div key={r.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-ink-900">{r.task_title}</span>
                      <Badge tone={TONE[r.status] || 'gray'}>{label(r.status)}</Badge>
                      <Badge>{label(r.recurrence)}</Badge>
                    </div>
                    <p className="text-xs text-ink-500 mt-0.5">
                      {r.organization?.name} · {r.service?.name}{r.project?.name ? ` · ${r.project.name}` : ''} · Due {fmtDay(r.due_date)}
                      {r.assignee?.full_name ? ` · Assigned: ${r.assignee.full_name}` : ''}
                    </p>
                  </div>
                  {editable && r.status !== 'completed' && r.status !== 'cancelled' && (
                    <button className="btn-outline !py-1.5 text-xs shrink-0" onClick={() => completeMaintenanceReminder(r, 'Completed', profile.workspace_id, profile.id).then(() => { toast.success('Marked completed'); list.reload() }).catch((e) => toast.error(friendlyError(e)))}>
                      <CheckCircle2 className="h-3.5 w-3.5" />Mark completed
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
        {adding && <MaintenanceModal orgs={orgs.data || []} projects={projects.data || []} subs={subs.data || []} users={users.data || []} onClose={() => setAdding(false)} onSave={(v) => saveMaintenanceReminder(v, null, profile.workspace_id, profile.id).then(() => { toast.success('Maintenance reminder created'); list.reload() })} />}
      </div>
    </Gate>
  )
}
