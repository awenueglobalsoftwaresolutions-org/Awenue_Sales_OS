import { useState } from 'react'
import { Check, Plus, Trash2 } from 'lucide-react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { useFetch } from '../../hooks/useFetch'
import { addReminder, deleteReminder, listReminders, PRIORITY_OPTIONS, setReminderDone } from '../../services/projects'
import { friendlyError } from '../../lib/errors'
import { fmtDay } from '../../lib/format'
import Spinner from '../common/Spinner'
import ErrorState from '../common/ErrorState'
import Badge from '../common/Badge'
import Modal from '../common/Modal'
import { Field, FormFooter } from '../forms/FormParts'

export default function ProjectRemindersTab({ projectId, workspaceId, userId, canEdit, canManage }) {
  const rem = useFetch(() => listReminders(projectId), [projectId])
  const [adding, setAdding] = useState(false)
  const [filter, setFilter] = useState('all') // 'all' | 'upcoming' | 'overdue' | 'completed'

  const form = useForm({ defaultValues: { title: '', description: '', due_date: '', priority: 'medium' } })
  const save = form.handleSubmit(async (v) => {
    try {
      await addReminder(
        { title: v.title.trim(), description: v.description || null, due_date: v.due_date || null, priority: v.priority },
        { projectId, workspaceId, userId }
      )
      toast.success('Reminder added')
      setAdding(false)
      form.reset()
      rem.reload()
    } catch (e) {
      toast.error(friendlyError(e))
    }
  })

  const today = new Date().toISOString().slice(0, 10)
  const rows = (rem.data || []).filter((r) => {
    const overdue = !r.is_done && r.due_date && r.due_date < today
    if (filter === 'upcoming') return !r.is_done && !overdue
    if (filter === 'overdue') return overdue
    if (filter === 'completed') return r.is_done
    return true
  })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {[['all', 'All'], ['upcoming', 'Upcoming'], ['overdue', 'Overdue'], ['completed', 'Completed']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => setFilter(k)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${filter === k ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-600 hover:bg-ink-200'}`}>
              {l}
            </button>
          ))}
        </div>
        {canEdit && (
          <button className="btn-primary !py-2" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" />Add reminder
          </button>
        )}
      </div>

      {rem.loading && !rem.data ? <Spinner className="py-6" /> : rem.error ? <ErrorState message={rem.error} onRetry={rem.reload} /> : (
        <ul className="divide-y divide-ink-100 rounded-2xl border border-ink-100 bg-white shadow-card">
          {rows.map((r) => {
            const overdue = !r.is_done && r.due_date && r.due_date < today
            return (
              <li key={r.id} className="flex items-start gap-3 px-4 py-3">
                <button disabled={!canEdit} onClick={() => setReminderDone(r.id, !r.is_done, userId).then(rem.reload).catch((e) => toast.error(friendlyError(e)))}
                  aria-label={r.is_done ? 'Reopen reminder' : 'Mark done'}
                  className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 ${r.is_done ? 'border-brand-600 bg-brand-600 text-white' : 'border-ink-300'}`}>
                  {r.is_done && <Check className="h-3 w-3" />}
                </button>
                <div className="min-w-0 flex-1">
                  <p className={`text-sm font-medium ${r.is_done ? 'text-ink-400 line-through' : 'text-ink-900'}`}>{r.title}</p>
                  {r.description && <p className="text-xs text-ink-600">{r.description}</p>}
                  <p className={`text-xs ${overdue ? 'font-semibold text-red-600' : 'text-ink-500'}`}>
                    {r.due_date ? `Due ${fmtDay(r.due_date)}` : 'No due date'}
                    {r.assignee?.full_name ? ` · ${r.assignee.full_name}` : ''}
                    {overdue ? ' · Overdue' : ''}
                  </p>
                </div>
                <Badge tone={r.priority === 'urgent' || r.priority === 'high' ? 'amber' : 'gray'}>{r.priority}</Badge>
                {canManage && (
                  <button className="btn-ghost !p-1 hover:!text-red-600" aria-label="Delete reminder"
                    onClick={() => deleteReminder(r.id).then(rem.reload).catch((e) => toast.error(friendlyError(e)))}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </li>
            )
          })}
          {!rows.length && <li className="px-4 py-8 text-center text-sm text-ink-500">No reminders match this filter.</li>}
        </ul>
      )}

      <Modal open={adding} title="New reminder" onClose={() => setAdding(false)} size="sm">
        <form onSubmit={save} className="space-y-4">
          <Field label="Title" required><input className="input" {...form.register('title', { required: true })} /></Field>
          <Field label="Description"><textarea rows={2} className="input" {...form.register('description')} /></Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Due date"><input type="date" className="input" {...form.register('due_date')} /></Field>
            <Field label="Priority">
              <select className="input" {...form.register('priority')}>
                {PRIORITY_OPTIONS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </Field>
          </div>
          <FormFooter busy={form.formState.isSubmitting} onCancel={() => setAdding(false)} label="Add reminder" />
        </form>
      </Modal>
    </div>
  )
}
