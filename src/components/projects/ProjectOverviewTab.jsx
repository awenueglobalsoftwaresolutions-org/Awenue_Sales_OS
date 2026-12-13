import { Link } from 'react-router-dom'
import { Activity, AlertTriangle, Calendar, CheckCircle2, Clock, ExternalLink, Layers, Users } from 'lucide-react'
import { useFetch } from '../../hooks/useFetch'
import { listStages } from '../../services/projects'
import { listProjectMembers, listProjectTasks } from '../../services/projectManagement'
import { fmtDay, fmtDateTime } from '../../lib/format'
import Badge from '../common/Badge'

export default function ProjectOverviewTab({ project }) {
  const stages = useFetch(() => listStages(project.id), [project.id])
  const members = useFetch(() => listProjectMembers(project.id), [project.id])
  const tasks = useFetch(() => listProjectTasks(project.id), [project.id])

  const activeMembers = (members.data || []).filter((m) => m.status !== 'Removed')
  const lead = activeMembers.find((m) => m.role === 'Project Lead')?.user || project.assignee
  const stageList = stages.data || []
  const taskList = tasks.data || []
  const today = new Date().toISOString().slice(0, 10)

  const openTasks = taskList.filter((t) => !['Completed', 'Cancelled'].includes(t.status))
  const overdueTasks = openTasks.filter((t) => t.due_date && t.due_date < today)
  const blockedTasks = taskList.filter((t) => t.status === 'Blocked')
  const completedTasks = taskList.filter((t) => t.status === 'Completed')

  const pendingApprovals = stageList.filter((s) => s.approval_required && !s.approved_at && s.status !== 'done')
  const upcomingDeadlines = [
    ...stageList.filter((s) => s.status !== 'done' && s.due_date).map((s) => ({ type: 'Stage', title: `${s.position}. ${s.name}`, date: s.due_date })),
    ...openTasks.filter((t) => t.due_date).map((t) => ({ type: 'Task', title: t.title, date: t.due_date })),
  ].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5)

  const health = blockedTasks.length > 0 || overdueTasks.length > 2
    ? { label: 'At Risk', tone: 'red' }
    : overdueTasks.length > 0 || (project.expected_end_date && project.expected_end_date < today && project.status !== 'completed')
      ? { label: 'Needs Attention', tone: 'amber' }
      : { label: 'On Track', tone: 'green' }

  return (
    <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-ink-500">Project Health</p>
            <Activity className="h-4 w-4 text-ink-400" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <Badge tone={health.tone}>{health.label}</Badge>
            <span className="text-xs text-ink-500">{project.progress || 0}% complete</span>
          </div>
          <p className="mt-2 text-xs text-ink-500">
            {blockedTasks.length} blocked · {overdueTasks.length} overdue
          </p>
        </div>

        <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-ink-500">Timeline & Deal</p>
            <Calendar className="h-4 w-4 text-ink-400" />
          </div>
          <p className="mt-2 text-sm text-ink-900">
            {fmtDay(project.start_date)} → {fmtDay(project.expected_end_date)}
          </p>
          {project.completed_at && <p className="mt-1 text-xs text-emerald-700">Completed {fmtDateTime(project.completed_at)}</p>}
          {project.deal_id && (
            <Link to={`/deals/${project.deal_id}`} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline">
              View Source Deal <ExternalLink className="h-3 w-3" />
            </Link>
          )}
        </div>

        <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-ink-500">Leadership & Team</p>
            <Users className="h-4 w-4 text-ink-400" />
          </div>
          <p className="mt-2 text-sm font-medium text-ink-900">Lead: {lead?.full_name || 'Unassigned'}</p>
          <p className="mt-1 text-xs text-ink-500">{activeMembers.length} active team member{activeMembers.length === 1 ? '' : 's'}</p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-ink-500">Task Summary</p>
            <CheckCircle2 className="h-4 w-4 text-ink-400" />
          </div>
          <div className="mt-3 grid grid-cols-4 gap-2 text-center">
            <div className="rounded-xl bg-sky-50 p-2.5"><p className="text-lg font-bold text-sky-700">{openTasks.length}</p><p className="text-[11px] text-sky-600">Open</p></div>
            <div className="rounded-xl bg-red-50 p-2.5"><p className="text-lg font-bold text-red-700">{overdueTasks.length}</p><p className="text-[11px] text-red-600">Overdue</p></div>
            <div className="rounded-xl bg-amber-50 p-2.5"><p className="text-lg font-bold text-amber-700">{blockedTasks.length}</p><p className="text-[11px] text-amber-600">Blocked</p></div>
            <div className="rounded-xl bg-emerald-50 p-2.5"><p className="text-lg font-bold text-emerald-700">{completedTasks.length}</p><p className="text-[11px] text-emerald-600">Done</p></div>
          </div>
        </div>

        <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-ink-500">Upcoming Deadlines & Approvals</p>
            <Clock className="h-4 w-4 text-ink-400" />
          </div>
          <ul className="mt-3 space-y-2">
            {pendingApprovals.slice(0, 2).map((s) => (
              <li key={`app-${s.id}`} className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-amber-700"><AlertTriangle className="h-3.5 w-3.5" />Approval needed: {s.name}</span>
                <Badge tone="amber">Stage {s.position}</Badge>
              </li>
            ))}
            {upcomingDeadlines.map((d, idx) => (
              <li key={idx} className="flex items-center justify-between text-xs">
                <span className="truncate text-ink-800"><span className="font-medium text-ink-500">[{d.type}]</span> {d.title}</span>
                <span className={`shrink-0 ${d.date < today ? 'font-semibold text-red-600' : 'text-ink-500'}`}>{fmtDay(d.date)}</span>
              </li>
            ))}
            {!pendingApprovals.length && !upcomingDeadlines.length && (
              <li className="text-xs text-ink-400">No upcoming deadlines or pending approvals.</li>
            )}
          </ul>
        </div>
      </div>

      <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
        <div className="flex items-center gap-2 text-xs font-medium text-ink-500"><Layers className="h-4 w-4" />Milestones (7-Stage Progress)</div>
        <div className="mt-3 flex flex-wrap gap-2">
          {stageList.map((s) => (
            <div key={s.id} className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs ${s.status === 'done' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : s.status === 'in_progress' ? 'border-sky-200 bg-sky-50 text-sky-800' : 'border-ink-200 bg-ink-50 text-ink-600'}`}>
              <span className="font-mono font-semibold">{s.position}.</span>
              <span>{s.name}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
        <p className="text-xs font-medium text-ink-500">Description</p>
        <p className="mt-2 whitespace-pre-wrap text-sm text-ink-800">{project.description || '—'}</p>
      </div>
      {project.notes && (
        <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
          <p className="text-xs font-medium text-ink-500">Notes</p>
          <p className="mt-2 whitespace-pre-wrap text-sm text-ink-800">{project.notes}</p>
        </div>
      )}
    </div>
  )
}
