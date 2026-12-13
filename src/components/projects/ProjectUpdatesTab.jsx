import { useState } from 'react'
import { History, Lock, MessageSquarePlus } from 'lucide-react'
import { toast } from 'sonner'
import { useFetch } from '../../hooks/useFetch'
import { listProfiles } from '../../services/lookups'
import {
  createProjectManualUpdate,
  listProjectActivityLogs,
  listProjectManualUpdates,
} from '../../services/projectManagement'
import { friendlyError } from '../../lib/errors'
import { fmtDateTime } from '../../lib/format'
import Spinner from '../common/Spinner'
import ErrorState from '../common/ErrorState'
import Badge from '../common/Badge'

export default function ProjectUpdatesTab({ projectId, workspaceId, userId, canEdit }) {
  const [subTab, setSubTab] = useState('manual') // 'manual' | 'activity'
  const updates = useFetch(() => listProjectManualUpdates(projectId), [projectId])
  const activity = useFetch(() => listProjectActivityLogs(projectId), [projectId])
  const profiles = useFetch(listProfiles, [])

  const [completed, setCompleted] = useState('')
  const [inProgress, setInProgress] = useState('')
  const [nextSteps, setNextSteps] = useState('')
  const [blockers, setBlockers] = useState('')
  const [helpRequired, setHelpRequired] = useState('')
  const [isInternal, setIsInternal] = useState(false)
  const [mentions, setMentions] = useState([])
  const [busy, setBusy] = useState(false)

  const handlePost = async (e) => {
    e.preventDefault()
    if (!completed.trim() && !inProgress.trim() && !nextSteps.trim() && !blockers.trim() && !helpRequired.trim()) {
      toast.error('Please fill in at least one update field.')
      return
    }
    setBusy(true)
    try {
      await createProjectManualUpdate({
        projectId,
        workspaceId,
        userId,
        completed: completed.trim(),
        in_progress: inProgress.trim(),
        next_steps: nextSteps.trim(),
        blockers: blockers.trim(),
        help_required: helpRequired.trim(),
        is_internal: isInternal,
        mentions,
      })
      toast.success('Update posted')
      setCompleted('')
      setInProgress('')
      setNextSteps('')
      setBlockers('')
      setHelpRequired('')
      setIsInternal(false)
      setMentions([])
      updates.reload()
    } catch (err) {
      toast.error(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-xl border border-ink-200 bg-white p-0.5">
        <button type="button" onClick={() => setSubTab('manual')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${subTab === 'manual' ? 'bg-brand-600 text-white' : 'text-ink-600 hover:text-ink-900'}`}>
          <MessageSquarePlus className="h-3.5 w-3.5" />Manual Updates
        </button>
        <button type="button" onClick={() => setSubTab('activity')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${subTab === 'activity' ? 'bg-brand-600 text-white' : 'text-ink-600 hover:text-ink-900'}`}>
          <History className="h-3.5 w-3.5" />Automatic Activity History
        </button>
      </div>

      {subTab === 'manual' ? (
        <div className="space-y-4">
          {canEdit && (
            <form onSubmit={handlePost} className="space-y-3 rounded-2xl border border-ink-100 bg-white p-4 shadow-card">
              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-600">Completed</label>
                  <textarea rows={2} className="input text-sm" value={completed} onChange={(e) => setCompleted(e.target.value)} placeholder="What was finished?" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-600">In Progress</label>
                  <textarea rows={2} className="input text-sm" value={inProgress} onChange={(e) => setInProgress(e.target.value)} placeholder="Currently working on..." />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-600">Next Steps</label>
                  <textarea rows={2} className="input text-sm" value={nextSteps} onChange={(e) => setNextSteps(e.target.value)} placeholder="Planned next..." />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-600">Blockers / Help Required</label>
                  <textarea rows={2} className="input text-sm" value={blockers} onChange={(e) => setBlockers(e.target.value)} placeholder="Any blockers?" />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 pt-3">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-ink-700">
                    <input type="checkbox" checked={isInternal} onChange={(e) => setIsInternal(e.target.checked)} />
                    <Lock className="h-3.5 w-3.5 text-amber-600" />Internal only
                  </label>
                  <select className="input !w-auto !py-1 text-xs" value="" onChange={(e) => {
                    if (e.target.value && !mentions.includes(e.target.value)) setMentions([...mentions, e.target.value])
                  }}>
                    <option value="">@Mention team member...</option>
                    {(profiles.data || []).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                  </select>
                  {mentions.length > 0 && (
                    <span className="text-xs text-brand-700">{mentions.length} mentioned</span>
                  )}
                </div>
                <button className="btn-primary !py-2" disabled={busy}>Post Update</button>
              </div>
            </form>
          )}

          {updates.loading && !updates.data ? <Spinner className="py-6" /> : updates.error ? <ErrorState message={updates.error} onRetry={updates.reload} /> : (
            <div className="space-y-3">
              {(updates.data || []).map((u) => (
                <div key={u.id} className="rounded-2xl border border-ink-100 bg-white p-4 shadow-card">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-ink-500">
                      <strong className="text-ink-900">{u.author?.full_name || 'System'}</strong> · {fmtDateTime(u.created_at)}
                    </p>
                    {u.is_internal && <Badge tone="amber">Internal Only</Badge>}
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm text-ink-800">{u.body}</p>
                </div>
              ))}
              {!(updates.data || []).length && <p className="text-sm text-ink-500">No manual updates yet.</p>}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
          {activity.loading && !activity.data ? <Spinner className="py-6" /> : (
            <ol className="relative space-y-4 border-l-2 border-ink-100 pl-5">
              {(activity.data || []).map((a) => (
                <li key={a.id} className="relative">
                  <span className="absolute -left-[27px] top-1 h-3 w-3 rounded-full bg-brand-500" />
                  <p className="text-sm text-ink-900">{a.description || a.action}</p>
                  <p className="text-xs text-ink-500">{a.actor?.full_name || 'System'} · {fmtDateTime(a.created_at)}</p>
                </li>
              ))}
              {!(activity.data || []).length && <p className="text-sm text-ink-500">No automatic activity history recorded yet.</p>}
            </ol>
          )}
        </div>
      )}
    </div>
  )
}
