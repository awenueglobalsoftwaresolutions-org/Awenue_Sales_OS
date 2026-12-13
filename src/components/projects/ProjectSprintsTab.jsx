import { useState } from 'react'
import { Plus, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { useFetch } from '../../hooks/useFetch'
import {
  assignTaskToSprint,
  createProjectSprint,
  listProjectSprints,
  listProjectTasks,
  SPRINT_STATUSES,
  updateProjectSprint,
} from '../../services/projectManagement'
import { friendlyError } from '../../lib/errors'
import { fmtDay } from '../../lib/format'
import Spinner from '../common/Spinner'
import ErrorState from '../common/ErrorState'
import Badge from '../common/Badge'
import Modal from '../common/Modal'
import { Field, FormFooter } from '../forms/FormParts'

const SPRINT_TONE = { Planned: 'gray', Active: 'blue', Completed: 'green' }

export default function ProjectSprintsTab({ project, canEdit }) {
  const sprints = useFetch(() => listProjectSprints(project.id), [project.id])
  const tasks = useFetch(() => listProjectTasks(project.id), [project.id])

  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [goal, setGoal] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [busy, setBusy] = useState(false)

  const handleCreate = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      await createProjectSprint(
        { name: name.trim(), goal: goal.trim() || null, start_date: startDate || null, end_date: endDate || null, status: 'Planned' },
        { projectId: project.id, workspaceId: project.workspace_id }
      )
      toast.success('Sprint created')
      setCreating(false)
      setName('')
      setGoal('')
      setStartDate('')
      setEndDate('')
      sprints.reload()
    } catch (err) {
      toast.error(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  if (sprints.loading && !sprints.data) return <Spinner className="py-10" />
  if (sprints.error) return <ErrorState message={sprints.error} onRetry={sprints.reload} />

  const sprintList = sprints.data || []
  const taskList = tasks.data || []
  const backlogTasks = taskList.filter((t) => !t.sprint_id)

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-ink-900">Agile Sprints ({sprintList.length})</h3>
          <p className="text-xs text-ink-500">Optional sprint planning: group tasks into time-boxed iterations.</p>
        </div>
        {canEdit && (
          <button className="btn-primary !py-2" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" />New sprint
          </button>
        )}
      </div>

      <div className="space-y-4">
        {sprintList.map((sp) => {
          const spTasks = taskList.filter((t) => t.sprint_id === sp.id)
          const doneCount = spTasks.filter((t) => t.status === 'Completed').length
          const pct = spTasks.length ? Math.round((doneCount / spTasks.length) * 100) : 0

          return (
            <div key={sp.id} className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Zap className="h-4 w-4 text-brand-600" />
                    <h4 className="font-semibold text-ink-900">{sp.name}</h4>
                    <Badge tone={SPRINT_TONE[sp.status]}>{sp.status}</Badge>
                  </div>
                  {sp.goal && <p className="mt-1 text-xs text-ink-600">Goal: {sp.goal}</p>}
                  <p className="mt-1 text-xs text-ink-400">{fmtDay(sp.start_date)} → {fmtDay(sp.end_date)} · {doneCount}/{spTasks.length} tasks done ({pct}%)</p>
                </div>
                {canEdit && (
                  <select className="input !w-auto !py-1 text-xs" value={sp.status}
                    onChange={(e) => updateProjectSprint(sp.id, { status: e.target.value }).then(() => { toast.success('Sprint updated'); sprints.reload() }).catch((err) => toast.error(friendlyError(err)))}>
                    {SPRINT_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                )}
              </div>

              <div className="divide-y divide-ink-100 rounded-xl border border-ink-100">
                {spTasks.map((t) => (
                  <div key={t.id} className="flex items-center justify-between px-3 py-2 text-xs">
                    <span className="font-medium text-ink-800">{t.title}</span>
                    <div className="flex items-center gap-2">
                      <Badge tone={t.status === 'Completed' ? 'green' : 'gray'}>{t.status}</Badge>
                      {canEdit && (
                        <button className="text-ink-400 hover:text-red-600" onClick={() => assignTaskToSprint(t.id, null).then(tasks.reload)}>
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {!spTasks.length && <p className="px-3 py-3 text-xs text-ink-400">No tasks in this sprint yet.</p>}
              </div>

              {canEdit && backlogTasks.length > 0 && (
                <div className="flex items-center gap-2">
                  <select className="input !w-auto !py-1 text-xs" value=""
                    onChange={(e) => { if (e.target.value) assignTaskToSprint(e.target.value, sp.id).then(() => { toast.success('Task added to sprint'); tasks.reload() }) }}>
                    <option value="">+ Move backlog task into sprint...</option>
                    {backlogTasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                  </select>
                </div>
              )}

              {canEdit && (
                <div className="pt-2">
                  <label className="mb-1 block text-xs font-medium text-ink-500">Retrospective Notes</label>
                  <textarea rows={2} className="input text-xs" defaultValue={sp.retrospective_notes || ''} placeholder="What went well? What to improve?"
                    onBlur={(e) => {
                      if (e.target.value !== (sp.retrospective_notes || '')) {
                        updateProjectSprint(sp.id, { retrospective_notes: e.target.value.trim() || null }).then(() => toast.success('Retrospective saved'))
                      }
                    }} />
                </div>
              )}
            </div>
          )
        })}
        {!sprintList.length && <p className="rounded-2xl border border-ink-100 bg-white p-8 text-center text-sm text-ink-500">No sprints created yet.</p>}
      </div>

      <Modal open={creating} title="New Sprint" onClose={() => setCreating(false)} size="md">
        <form onSubmit={handleCreate} className="space-y-4">
          <Field label="Sprint Name" required><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sprint 1 - Core Auth" required /></Field>
          <Field label="Sprint Goal"><textarea rows={2} className="input" value={goal} onChange={(e) => setGoal(e.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Start Date"><input type="date" className="input" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></Field>
            <Field label="End Date"><input type="date" className="input" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></Field>
          </div>
          <FormFooter busy={busy} onCancel={() => setCreating(false)} label="Create sprint" />
        </form>
      </Modal>
    </div>
  )
}
