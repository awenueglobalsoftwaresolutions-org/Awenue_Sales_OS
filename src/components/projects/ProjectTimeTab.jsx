import { useMemo, useState } from 'react'
import { Clock, Play, Plus, Square, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useFetch } from '../../hooks/useFetch'
import {
  createProjectTimeLog,
  deleteProjectTimeLog,
  listProjectTasks,
  listProjectTimeLogs,
} from '../../services/projectManagement'
import { friendlyError } from '../../lib/errors'
import { fmtDateTime } from '../../lib/format'
import Spinner from '../common/Spinner'
import ErrorState from '../common/ErrorState'
import Modal from '../common/Modal'
import { Field, FormFooter } from '../forms/FormParts'

export default function ProjectTimeTab({ project, userId, canEdit, canManage }) {
  const logs = useFetch(() => listProjectTimeLogs(project.id), [project.id])
  const tasks = useFetch(() => listProjectTasks(project.id), [project.id])

  const [activeTimer, setActiveTimer] = useState(null) // { taskId, startedAt }
  const [timerTaskId, setTimerTaskId] = useState('')
  const [adding, setAdding] = useState(false)
  const [manualTaskId, setManualTaskId] = useState('')
  const [minutes, setMinutes] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)

  const startTimer = () => {
    if (!timerTaskId) {
      toast.error('Select a task first.')
      return
    }
    setActiveTimer({ taskId: timerTaskId, startedAt: new Date() })
    toast.success('Timer started')
  }

  const stopTimer = async () => {
    if (!activeTimer) return
    const endedAt = new Date()
    const durationMinutes = Math.max(1, Math.round((endedAt - activeTimer.startedAt) / 60000))
    try {
      await createProjectTimeLog(
        {
          task_id: activeTimer.taskId,
          log_type: 'timer',
          started_at: activeTimer.startedAt.toISOString(),
          ended_at: endedAt.toISOString(),
          duration_minutes: durationMinutes,
          notes: 'Logged via timer',
        },
        { projectId: project.id, workspaceId: project.workspace_id, userId }
      )
      toast.success(`Logged ${durationMinutes} minute(s)`)
      setActiveTimer(null)
      logs.reload()
    } catch (err) {
      toast.error(friendlyError(err))
    }
  }

  const handleManualSave = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      await createProjectTimeLog(
        {
          task_id: manualTaskId || null,
          log_type: 'manual',
          duration_minutes: Number(minutes),
          notes: notes.trim() || null,
        },
        { projectId: project.id, workspaceId: project.workspace_id, userId }
      )
      toast.success('Time log added')
      setAdding(false)
      setManualTaskId('')
      setMinutes('')
      setNotes('')
      logs.reload()
    } catch (err) {
      toast.error(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const logList = logs.data || []
  const taskList = tasks.data || []

  const totalMinutes = useMemo(() => logList.reduce((acc, l) => acc + (l.duration_minutes || 0), 0), [logList])
  const totalEstimatedHours = useMemo(() => taskList.reduce((acc, t) => acc + (Number(t.estimated_hours) || 0), 0), [taskList])

  const byDeveloper = useMemo(() => {
    const map = {}
    for (const l of logList) {
      const name = l.user?.full_name || 'Unknown'
      map[name] = (map[name] || 0) + (l.duration_minutes || 0)
    }
    return Object.entries(map).sort((a, b) => b[1] - a[1])
  }, [logList])

  if (logs.loading && !logs.data) return <Spinner className="py-10" />
  if (logs.error) return <ErrorState message={logs.error} onRetry={logs.reload} />

  return (
    <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-ink-100 bg-white p-4 shadow-card">
          <p className="text-xs text-ink-500">Total Logged Time</p>
          <p className="mt-1 text-2xl font-bold text-ink-900">{(totalMinutes / 60).toFixed(1)}h <span className="text-xs font-normal text-ink-500">({totalMinutes}m)</span></p>
        </div>
        <div className="rounded-2xl border border-ink-100 bg-white p-4 shadow-card">
          <p className="text-xs text-ink-500">Estimated Hours (All Tasks)</p>
          <p className="mt-1 text-2xl font-bold text-ink-900">{totalEstimatedHours.toFixed(1)}h</p>
        </div>
        <div className="rounded-2xl border border-ink-100 bg-white p-4 shadow-card">
          <p className="text-xs text-ink-500 mb-1">Developer Breakdown</p>
          <div className="space-y-1 text-xs">
            {byDeveloper.slice(0, 3).map(([name, mins]) => (
              <div key={name} className="flex justify-between">
                <span className="text-ink-700">{name}</span>
                <span className="font-semibold text-ink-900">{(mins / 60).toFixed(1)}h</span>
              </div>
            ))}
            {!byDeveloper.length && <span className="text-ink-400">No logs yet.</span>}
          </div>
        </div>
      </div>

      {canEdit && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ink-100 bg-white p-4 shadow-card">
          <div className="flex flex-wrap items-center gap-2">
            <select className="input !w-auto !py-1.5 text-xs" value={timerTaskId} onChange={(e) => setTimerTaskId(e.target.value)} disabled={Boolean(activeTimer)}>
              <option value="">Select task for timer...</option>
              {taskList.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
            {!activeTimer ? (
              <button type="button" onClick={startTimer} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700">
                <Play className="h-3.5 w-3.5" />Start Timer
              </button>
            ) : (
              <button type="button" onClick={stopTimer} className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700">
                <Square className="h-3.5 w-3.5" />Stop & Log
              </button>
            )}
          </div>
          <button type="button" className="btn-outline !py-1.5 text-xs" onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5" />Manual Log
          </button>
        </div>
      )}

      <div className="divide-y divide-ink-100 rounded-2xl border border-ink-100 bg-white shadow-card">
        {logList.map((l) => (
          <div key={l.id} className="flex items-center justify-between px-4 py-3 text-sm">
            <div className="flex items-center gap-3">
              <Clock className="h-4 w-4 text-ink-400" />
              <div>
                <p className="font-medium text-ink-900">{l.task?.title || 'General Project Time'}</p>
                <p className="text-xs text-ink-500">
                  {l.user?.full_name || 'User'} · {l.log_type} · {fmtDateTime(l.created_at)}
                  {l.notes ? ` · ${l.notes}` : ''}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-xs font-semibold text-ink-800">{l.duration_minutes}m</span>
              {canManage && (
                <button className="text-red-600 hover:text-red-800" onClick={() => deleteProjectTimeLog(l.id).then(logs.reload)}>
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        ))}
        {!logList.length && <p className="px-4 py-8 text-center text-sm text-ink-500">No time logs recorded yet.</p>}
      </div>

      <Modal open={adding} title="Add Manual Time Log" onClose={() => setAdding(false)} size="sm">
        <form onSubmit={handleManualSave} className="space-y-4">
          <Field label="Task">
            <select className="input" value={manualTaskId} onChange={(e) => setManualTaskId(e.target.value)}>
              <option value="">General project time</option>
              {taskList.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          </Field>
          <Field label="Duration (minutes)" required>
            <input type="number" min="1" className="input" value={minutes} onChange={(e) => setMinutes(e.target.value)} required />
          </Field>
          <Field label="Notes">
            <textarea rows={2} className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <FormFooter busy={busy} onCancel={() => setAdding(false)} label="Save log" />
        </form>
      </Modal>
    </div>
  )
}
