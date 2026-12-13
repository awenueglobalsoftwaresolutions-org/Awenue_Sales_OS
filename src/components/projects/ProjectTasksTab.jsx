import { useMemo, useState } from 'react'
import { Calendar as CalendarIcon, Kanban, List, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useFetch } from '../../hooks/useFetch'
import { listProfiles } from '../../services/lookups'
import { listStages, PRIORITY_OPTIONS } from '../../services/projects'
import {
  createProjectTask,
  deleteProjectTask,
  listProjectTasks,
  PM_TASK_STATUS_TONE,
  PM_TASK_STATUSES,
  TASK_TYPES_PM,
  updateProjectTask,
} from '../../services/projectManagement'
import { friendlyError } from '../../lib/errors'
import { fmtDay } from '../../lib/format'
import Spinner from '../common/Spinner'
import ErrorState from '../common/ErrorState'
import Badge from '../common/Badge'
import Modal from '../common/Modal'
import { Field, FormFooter } from '../forms/FormParts'

const PRIORITY_TONE = { low: 'gray', medium: 'blue', high: 'amber', urgent: 'red' }

export default function ProjectTasksTab({ project, userId, canEdit, canManage }) {
  const tasks = useFetch(() => listProjectTasks(project.id), [project.id])
  const stages = useFetch(() => listStages(project.id), [project.id])
  const profiles = useFetch(listProfiles, [])

  const [view, setView] = useState('list') // 'list' | 'kanban' | 'calendar'
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState(false)

  const [formState, setFormState] = useState({
    title: '',
    description: '',
    task_type: 'feature',
    priority: 'medium',
    status: 'To Do',
    stage_id: '',
    assigned_to: '',
    reviewer_id: '',
    start_date: '',
    due_date: '',
    estimated_hours: '',
    is_mandatory: false,
    blocked_reason: '',
    cancelled_reason: '',
  })

  const openNew = () => {
    setFormState({
      title: '',
      description: '',
      task_type: 'feature',
      priority: 'medium',
      status: 'To Do',
      stage_id: '',
      assigned_to: '',
      reviewer_id: '',
      start_date: '',
      due_date: '',
      estimated_hours: '',
      is_mandatory: false,
      blocked_reason: '',
      cancelled_reason: '',
    })
    setEditing({})
  }

  const openEdit = (t) => {
    setFormState({
      title: t.title || '',
      description: t.description || '',
      task_type: t.task_type || 'feature',
      priority: t.priority || 'medium',
      status: t.status || 'To Do',
      stage_id: t.stage_id || '',
      assigned_to: t.assigned_to || '',
      reviewer_id: t.reviewer_id || '',
      start_date: t.start_date || '',
      due_date: t.due_date || '',
      estimated_hours: t.estimated_hours ?? '',
      is_mandatory: Boolean(t.is_mandatory),
      blocked_reason: t.blocked_reason || '',
      cancelled_reason: t.cancelled_reason || '',
    })
    setEditing(t)
  }

  const handleSave = async (e) => {
    e.preventDefault()
    if (formState.status === 'Blocked' && !formState.blocked_reason.trim()) {
      toast.error('Please provide a blocked reason.')
      return
    }
    if (formState.status === 'Cancelled' && !formState.cancelled_reason.trim()) {
      toast.error('Please provide a cancelled reason.')
      return
    }
    setBusy(true)
    try {
      const payload = {
        ...formState,
        stage_id: formState.stage_id || null,
        assigned_to: formState.assigned_to || null,
        reviewer_id: formState.reviewer_id || null,
        start_date: formState.start_date || null,
        due_date: formState.due_date || null,
        estimated_hours: formState.estimated_hours === '' ? null : Number(formState.estimated_hours),
      }
      if (editing?.id) {
        await updateProjectTask(editing.id, payload)
        toast.success('Task updated')
      } else {
        await createProjectTask(payload, { projectId: project.id, workspaceId: project.workspace_id, userId })
        toast.success('Task created')
      }
      setEditing(null)
      tasks.reload()
    } catch (err) {
      toast.error(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const handleStatusChange = async (t, nextStatus) => {
    if (nextStatus === 'Blocked' || nextStatus === 'Cancelled') {
      openEdit({ ...t, status: nextStatus })
      return
    }
    try {
      await updateProjectTask(t.id, { status: nextStatus })
      toast.success('Task status updated')
      tasks.reload()
    } catch (err) {
      toast.error(friendlyError(err))
    }
  }

  const handleDelete = async (t) => {
    try {
      await deleteProjectTask(t.id)
      toast.success('Task deleted')
      tasks.reload()
    } catch (err) {
      toast.error(friendlyError(err))
    }
  }

  const taskList = tasks.data || []
  const today = new Date().toISOString().slice(0, 10)

  const tasksByDate = useMemo(() => {
    const map = {}
    for (const t of taskList) {
      const d = t.due_date || 'No due date'
      if (!map[d]) map[d] = []
      map[d].push(t)
    }
    return Object.entries(map).sort(([a], [b]) => a.localeCompare(b))
  }, [taskList])

  if (tasks.loading && !tasks.data) return <Spinner className="py-10" />
  if (tasks.error) return <ErrorState message={tasks.error} onRetry={tasks.reload} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-ink-200 bg-white p-0.5">
          {[
            ['list', 'List', List],
            ['kanban', 'Kanban', Kanban],
            ['calendar', 'Calendar', CalendarIcon],
          ].map(([k, l, Icon]) => (
            <button key={k} type="button" onClick={() => setView(k)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${view === k ? 'bg-brand-600 text-white' : 'text-ink-600 hover:text-ink-900'}`}>
              <Icon className="h-3.5 w-3.5" />{l}
            </button>
          ))}
        </div>
        {canEdit && (
          <button className="btn-primary !py-2" onClick={openNew}>
            <Plus className="h-4 w-4" />New task
          </button>
        )}
      </div>

      {view === 'list' && (
        <div className="overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-ink-100 bg-ink-50 text-xs font-medium text-ink-500">
              <tr>
                <th className="px-4 py-3">Task</th>
                <th className="px-4 py-3">Stage</th>
                <th className="px-4 py-3">Assignee / Reviewer</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Due</th>
                {canEdit && <th className="px-4 py-3 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {taskList.map((t) => {
                const overdue = t.due_date && t.due_date < today && !['Completed', 'Cancelled'].includes(t.status)
                return (
                  <tr key={t.id} className="hover:bg-ink-50/50">
                    <td className="px-4 py-3">
                      <button type="button" onClick={() => canEdit && openEdit(t)} className="text-left font-medium text-ink-900 hover:text-brand-700">
                        {t.title}
                      </button>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-500">
                        <span className="capitalize">{t.task_type}</span>
                        {t.is_mandatory && <Badge tone="amber">Mandatory</Badge>}
                        {t.status === 'Blocked' && t.blocked_reason && <span className="text-red-600">· {t.blocked_reason}</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-ink-600">{t.stage ? `${t.stage.position}. ${t.stage.name}` : '—'}</td>
                    <td className="px-4 py-3 text-xs text-ink-600">
                      <p>{t.assignee?.full_name || 'Unassigned'}</p>
                      {t.reviewer?.full_name && <p className="text-ink-400">Rev: {t.reviewer.full_name}</p>}
                    </td>
                    <td className="px-4 py-3"><Badge tone={PRIORITY_TONE[t.priority]}>{t.priority}</Badge></td>
                    <td className="px-4 py-3">
                      {canEdit ? (
                        <select className="input !py-1 text-xs" value={t.status} onChange={(e) => handleStatusChange(t, e.target.value)} aria-label={`Status of ${t.title}`}>
                          {PM_TASK_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                        </select>
                      ) : (
                        <Badge tone={PM_TASK_STATUS_TONE[t.status]}>{t.status}</Badge>
                      )}
                    </td>
                    <td className={`px-4 py-3 text-xs ${overdue ? 'font-semibold text-red-600' : 'text-ink-500'}`}>{t.due_date ? fmtDay(t.due_date) : '—'}</td>
                    {canEdit && (
                      <td className="px-4 py-3 text-right">
                        {canManage && (
                          <button className="btn-ghost !p-1 text-red-600 hover:bg-red-50" onClick={() => handleDelete(t)} aria-label={`Delete ${t.title}`}>
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
              {!taskList.length && (
                <tr><td colSpan={canEdit ? 7 : 6} className="px-4 py-8 text-center text-sm text-ink-500">No project tasks yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {view === 'kanban' && (
        <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-3">
          {PM_TASK_STATUSES.map((col) => {
            const colTasks = taskList.filter((t) => t.status === col.value)
            return (
              <div key={col.value} className="flex w-64 shrink-0 flex-col rounded-2xl border border-ink-100 bg-ink-50/70 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-ink-700">{col.label}</span>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-ink-500">{colTasks.length}</span>
                </div>
                <div className="space-y-2">
                  {colTasks.map((t) => (
                    <div key={t.id} onClick={() => canEdit && openEdit(t)}
                      className="cursor-pointer rounded-xl border border-ink-100 bg-white p-3 shadow-sm hover:border-brand-300">
                      <p className="text-sm font-medium text-ink-900">{t.title}</p>
                      <div className="mt-2 flex items-center justify-between text-[11px] text-ink-500">
                        <Badge tone={PRIORITY_TONE[t.priority]}>{t.priority}</Badge>
                        <span>{t.due_date ? fmtDay(t.due_date) : 'No due'}</span>
                      </div>
                      {t.assignee?.full_name && <p className="mt-1.5 text-[11px] text-ink-500">{t.assignee.full_name}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {view === 'calendar' && (
        <div className="space-y-3">
          {tasksByDate.map(([date, items]) => (
            <div key={date} className="rounded-2xl border border-ink-100 bg-white p-4 shadow-card">
              <p className="text-xs font-semibold text-ink-500">{date === 'No due date' ? date : fmtDay(date)}</p>
              <ul className="mt-2 divide-y divide-ink-100">
                {items.map((t) => (
                  <li key={t.id} className="flex items-center justify-between py-2 text-sm">
                    <button type="button" onClick={() => canEdit && openEdit(t)} className="font-medium text-ink-900 hover:text-brand-700">{t.title}</button>
                    <div className="flex items-center gap-2">
                      <Badge tone={PM_TASK_STATUS_TONE[t.status]}>{t.status}</Badge>
                      <span className="text-xs text-ink-500">{t.assignee?.full_name || 'Unassigned'}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {!tasksByDate.length && <p className="rounded-2xl border border-ink-100 bg-white p-8 text-center text-sm text-ink-500">No tasks scheduled.</p>}
        </div>
      )}

      <Modal open={Boolean(editing)} title={editing?.id ? 'Edit Project Task' : 'New Project Task'} onClose={() => setEditing(null)} size="lg">
        <form onSubmit={handleSave} className="space-y-4">
          <Field label="Title" required>
            <input className="input" value={formState.title} onChange={(e) => setFormState({ ...formState, title: e.target.value })} required />
          </Field>
          <Field label="Description">
            <textarea rows={2} className="input" value={formState.description} onChange={(e) => setFormState({ ...formState, description: e.target.value })} />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Type">
              <select className="input" value={formState.task_type} onChange={(e) => setFormState({ ...formState, task_type: e.target.value })}>
                {TASK_TYPES_PM.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </Field>
            <Field label="Priority">
              <select className="input" value={formState.priority} onChange={(e) => setFormState({ ...formState, priority: e.target.value })}>
                {PRIORITY_OPTIONS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </Field>
            <Field label="Status">
              <select className="input" value={formState.status} onChange={(e) => setFormState({ ...formState, status: e.target.value })}>
                {PM_TASK_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </Field>
          </div>
          {formState.status === 'Blocked' && (
            <Field label="Blocked Reason" required>
              <input className="input" value={formState.blocked_reason} onChange={(e) => setFormState({ ...formState, blocked_reason: e.target.value })} required />
            </Field>
          )}
          {formState.status === 'Cancelled' && (
            <Field label="Cancelled Reason" required>
              <input className="input" value={formState.cancelled_reason} onChange={(e) => setFormState({ ...formState, cancelled_reason: e.target.value })} required />
            </Field>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Stage">
              <select className="input" value={formState.stage_id} onChange={(e) => setFormState({ ...formState, stage_id: e.target.value })}>
                <option value="">No stage</option>
                {(stages.data || []).map((s) => <option key={s.id} value={s.id}>{s.position}. {s.name}</option>)}
              </select>
            </Field>
            <Field label="Assignee">
              <select className="input" value={formState.assigned_to} onChange={(e) => setFormState({ ...formState, assigned_to: e.target.value })}>
                <option value="">Unassigned</option>
                {(profiles.data || []).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
              </select>
            </Field>
            <Field label="Reviewer">
              <select className="input" value={formState.reviewer_id} onChange={(e) => setFormState({ ...formState, reviewer_id: e.target.value })}>
                <option value="">None</option>
                {(profiles.data || []).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Start Date"><input type="date" className="input" value={formState.start_date} onChange={(e) => setFormState({ ...formState, start_date: e.target.value })} /></Field>
            <Field label="Due Date"><input type="date" className="input" value={formState.due_date} onChange={(e) => setFormState({ ...formState, due_date: e.target.value })} /></Field>
            <Field label="Est. Hours"><input type="number" step="0.5" min="0" className="input" value={formState.estimated_hours} onChange={(e) => setFormState({ ...formState, estimated_hours: e.target.value })} /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm text-ink-700">
            <input type="checkbox" checked={formState.is_mandatory} onChange={(e) => setFormState({ ...formState, is_mandatory: e.target.checked })} />
            Mandatory for stage completion
          </label>
          <FormFooter busy={busy} onCancel={() => setEditing(null)} label={editing?.id ? 'Save task' : 'Create task'} />
        </form>
      </Modal>
    </div>
  )
}
