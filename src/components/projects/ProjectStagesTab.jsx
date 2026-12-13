import { useState } from 'react'
import { CheckCircle2, Lock, Plus, RotateCcw, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { useFetch } from '../../hooks/useFetch'
import { listProfiles } from '../../services/lookups'
import { addStage, listStages, updateStage } from '../../services/projects'
import { approveProjectStage, listProjectTasks, reopenProjectStage } from '../../services/projectManagement'
import { friendlyError } from '../../lib/errors'
import { fmtDay, fmtDateTime } from '../../lib/format'
import Spinner from '../common/Spinner'
import ErrorState from '../common/ErrorState'
import Modal from '../common/Modal'
import { Field, FormFooter } from '../forms/FormParts'

export default function ProjectStagesTab({ projectId, workspaceId, userId, canEdit, canManage, onChanged }) {
  const stages = useFetch(() => listStages(projectId), [projectId])
  const tasks = useFetch(() => listProjectTasks(projectId), [projectId])
  const profiles = useFetch(listProfiles, [])

  const [name, setName] = useState('')
  const [editingId, setEditingId] = useState(null)
  const [summary, setSummary] = useState('')
  const [deliverables, setDeliverables] = useState('')
  const [ownerId, setOwnerId] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [reopenTarget, setReopenTarget] = useState(null)
  const [reopenReason, setReopenReason] = useState('')
  const [busy, setBusy] = useState(false)

  const act = async (fn, msg) => {
    try {
      await fn()
      toast.success(msg)
      stages.reload()
      onChanged?.()
    } catch (e) {
      toast.error(friendlyError(e))
    }
  }

  if (stages.loading && !stages.data) return <Spinner className="py-10" />
  if (stages.error) return <ErrorState message={stages.error} onRetry={stages.reload} />

  const stageList = stages.data || []
  const taskList = tasks.data || []
  const done = stageList.filter((s) => s.status === 'done').length

  const checkCompletionBlockers = (stage) => {
    const openMandatoryTasks = taskList.filter(
      (t) => t.stage_id === stage.id && t.is_mandatory && !['Completed', 'Cancelled'].includes(t.status)
    )
    if (openMandatoryTasks.length > 0) {
      return `Cannot complete stage: ${openMandatoryTasks.length} mandatory task(s) are still open.`
    }
    if (stage.approval_required && !stage.approved_at) {
      return 'Cannot complete stage: Approval is required before marking done.'
    }
    return null
  }

  const handleStatusChange = (stage, nextStatus) => {
    if (nextStatus === 'done') {
      const blocker = checkCompletionBlockers(stage)
      if (blocker) {
        toast.error(blocker)
        return
      }
    }
    act(() => updateStage(stage.id, { status: nextStatus }), 'Stage updated')
  }

  const handleApprove = (stage) => {
    const openMandatoryTasks = taskList.filter(
      (t) => t.stage_id === stage.id && t.is_mandatory && !['Completed', 'Cancelled'].includes(t.status)
    )
    if (openMandatoryTasks.length > 0) {
      toast.error(`Cannot approve: ${openMandatoryTasks.length} mandatory task(s) are still open.`)
      return
    }
    act(() => approveProjectStage(stage.id, userId), 'Stage approved & completed')
  }

  const handleReopen = async (e) => {
    e.preventDefault()
    if (!reopenReason.trim()) return
    setBusy(true)
    try {
      await reopenProjectStage(reopenTarget.id, reopenReason.trim())
      toast.success('Stage reopened')
      setReopenTarget(null)
      setReopenReason('')
      stages.reload()
      onChanged?.()
    } catch (err) {
      toast.error(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const startEdit = (s) => {
    setEditingId(s.id)
    setSummary(s.work_summary || '')
    setDeliverables(s.deliverables || '')
    setOwnerId(s.owner_id || '')
    setDueDate(s.due_date || '')
  }

  const STATUS = {
    pending: ['Pending', 'bg-ink-100 text-ink-600', 'border-ink-200'],
    in_progress: ['In progress', 'bg-sky-50 text-sky-700', 'border-sky-300'],
    done: ['Done', 'bg-brand-50 text-brand-700', 'border-brand-500'],
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-500">
        {done} of {stageList.length} stages done. Stages run left to right, in order.
      </p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" role="list" aria-label="Project stages">
        {stageList.map((s) => {
          const [statusLabel, chip, edge] = STATUS[s.status] || STATUS.pending
          const owner = (profiles.data || []).find((p) => p.id === s.owner_id)
          const stageTasks = taskList.filter((t) => t.stage_id === s.id)
          const openMandatory = stageTasks.filter((t) => t.is_mandatory && !['Completed', 'Cancelled'].includes(t.status)).length

          return (
            <section key={s.id} role="listitem" className={`flex w-80 shrink-0 snap-start flex-col rounded-2xl border border-t-4 bg-white p-4 shadow-card ${edge}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono text-[11px] text-ink-400">Stage {s.position}</p>
                  <p className="font-semibold leading-snug text-ink-900">{s.name}</p>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${chip}`}>{statusLabel}</span>
              </div>

              <div className="mt-2 space-y-1 text-xs text-ink-500">
                <p>Owner: <strong className="text-ink-700">{owner?.full_name || 'Unassigned'}</strong></p>
                <p>Due: <strong className="text-ink-700">{s.due_date ? fmtDay(s.due_date) : '—'}</strong></p>
                <p>{s.completed_at ? `Completed ${fmtDateTime(s.completed_at)}` : s.started_at ? `Started ${fmtDateTime(s.started_at)}` : 'Not started'}</p>
                {s.approved_at && (
                  <p className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                    <ShieldCheck className="h-3.5 w-3.5" />Approved {fmtDay(s.approved_at)}
                  </p>
                )}
                {s.reopen_reason && (
                  <p className="rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-800">Reopened: {s.reopen_reason}</p>
                )}
                {openMandatory > 0 && (
                  <p className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700">
                    <Lock className="h-3 w-3" />{openMandatory} mandatory task(s) open
                  </p>
                )}
              </div>

              {canEdit && (
                <div className="mt-3 flex items-center gap-2">
                  <select className="input !py-1.5 text-xs flex-1" value={s.status} onChange={(e) => handleStatusChange(s, e.target.value)} aria-label={`Status of ${s.name}`}>
                    <option value="pending">Pending</option>
                    <option value="in_progress">In progress</option>
                    <option value="done">Done</option>
                  </select>
                  {s.status !== 'done' && (canManage || canEdit) && (
                    <button type="button" onClick={() => handleApprove(s)} title="Approve & Complete Stage"
                      className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" />Approve
                    </button>
                  )}
                  {s.status === 'done' && (
                    <button type="button" onClick={() => setReopenTarget(s)} title="Reopen stage with reason"
                      className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100">
                      <RotateCcw className="h-3.5 w-3.5" />Reopen
                    </button>
                  )}
                </div>
              )}

              <div className="mt-3 space-y-2 flex-1">
                <div className="rounded-xl bg-ink-50 p-2.5 text-xs text-ink-700">
                  <p className="font-semibold text-ink-500 mb-1">Deliverables</p>
                  <p className="whitespace-pre-wrap">{s.deliverables || <span className="text-ink-400">No deliverables listed.</span>}</p>
                </div>
                <div className="rounded-xl bg-ink-50 p-2.5 text-xs text-ink-700">
                  <p className="font-semibold text-ink-500 mb-1">Work recorded</p>
                  <p className="whitespace-pre-wrap">{s.work_summary || <span className="text-ink-400">No work recorded yet.</span>}</p>
                </div>
              </div>

              {canEdit && (editingId === s.id ? (
                <div className="mt-3 space-y-2 border-t border-ink-100 pt-3">
                  <select className="input !py-1.5 text-xs" value={ownerId} onChange={(e) => setOwnerId(e.target.value)} aria-label="Stage owner">
                    <option value="">Unassigned owner</option>
                    {(profiles.data || []).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                  </select>
                  <input type="date" className="input !py-1.5 text-xs" value={dueDate} onChange={(e) => setDueDate(e.target.value)} aria-label="Stage due date" />
                  <textarea rows={2} className="input text-xs" value={deliverables} onChange={(e) => setDeliverables(e.target.value)} placeholder="Expected deliverables..." />
                  <textarea rows={2} className="input text-xs" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Work completed..." />
                  <div className="flex gap-2">
                    <button className="btn-primary !py-1.5 text-xs" onClick={() => act(async () => {
                      await updateStage(s.id, {
                        work_summary: summary.trim() || null,
                        deliverables: deliverables.trim() || null,
                        owner_id: ownerId || null,
                        due_date: dueDate || null,
                      })
                      setEditingId(null)
                    }, 'Stage details saved')}>Save</button>
                    <button className="btn-ghost !py-1.5 text-xs" onClick={() => setEditingId(null)}>Cancel</button>
                  </div>
                </div>
              ) : (
                <button className="mt-3 text-left text-xs font-semibold text-brand-600 hover:underline" onClick={() => startEdit(s)}>
                  Edit stage details
                </button>
              ))}
            </section>
          )
        })}

        {canEdit && (
          <form className="flex w-64 shrink-0 snap-start flex-col justify-center gap-2 rounded-2xl border border-dashed border-ink-300 bg-white p-4"
            onSubmit={(e) => { e.preventDefault(); if (name.trim()) act(async () => { await addStage(projectId, workspaceId, name, stageList); setName('') }, 'Stage added') }}>
            <p className="text-sm font-semibold text-ink-700">Add a stage</p>
            <input className="input text-sm" placeholder="e.g. Security review" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} aria-label="New stage name" />
            <button className="btn-outline !py-1.5 text-xs" disabled={!name.trim()}><Plus className="h-4 w-4" />Add to the end</button>
          </form>
        )}
      </div>

      <Modal open={Boolean(reopenTarget)} title={`Reopen Stage: ${reopenTarget?.name || ''}`} onClose={() => setReopenTarget(null)} size="sm">
        <form onSubmit={handleReopen} className="space-y-4">
          <Field label="Reason for reopening" required>
            <textarea rows={3} className="input" value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} placeholder="Explain why this stage needs to be reopened..." required />
          </Field>
          <FormFooter busy={busy} onCancel={() => setReopenTarget(null)} label="Reopen stage" />
        </form>
      </Modal>
    </div>
  )
}
