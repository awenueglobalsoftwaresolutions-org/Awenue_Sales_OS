import { useMemo, useState } from 'react'
import { BarChart3, Bug, CalendarRange, GitCommit, Layers, Users } from 'lucide-react'
import { useFetch } from '../../hooks/useFetch'
import { listStages, listTicketsForProject } from '../../services/projects'
import {
  listGithubCommits,
  listGithubDeployments,
  listGithubPullRequests,
  listProjectTasks,
} from '../../services/projectManagement'
import { fmtDay } from '../../lib/format'
import Spinner from '../common/Spinner'
import Badge from '../common/Badge'

export default function ProjectInsightsTab({ project }) {
  const [period, setPeriod] = useState('all') // 'all' | '30d' | '7d'
  const stages = useFetch(() => listStages(project.id), [project.id])
  const tasks = useFetch(() => listProjectTasks(project.id), [project.id])
  const tickets = useFetch(() => listTicketsForProject(project.id), [project.id])
  const commits = useFetch(() => listGithubCommits(project.id), [project.id])
  const prs = useFetch(() => listGithubPullRequests(project.id), [project.id])
  const deployments = useFetch(() => listGithubDeployments(project.id), [project.id])

  const cutoff = useMemo(() => {
    if (period === 'all') return null
    const d = new Date()
    d.setDate(d.getDate() - (period === '7d' ? 7 : 30))
    return d.toISOString()
  }, [period])

  const taskList = useMemo(
    () => (tasks.data || []).filter((t) => !cutoff || t.created_at >= cutoff),
    [tasks.data, cutoff]
  )
  const stageList = stages.data || []
  const ticketList = useMemo(
    () => (tickets.data || []).filter((t) => !cutoff || t.created_at >= cutoff),
    [tickets.data, cutoff]
  )
  const commitList = useMemo(
    () => (commits.data || []).filter((c) => !cutoff || c.committed_at >= cutoff),
    [commits.data, cutoff]
  )
  const prList = useMemo(
    () => (prs.data || []).filter((p) => !cutoff || p.created_at >= cutoff),
    [prs.data, cutoff]
  )
  const deployList = useMemo(
    () => (deployments.data || []).filter((d) => !cutoff || d.created_at >= cutoff),
    [deployments.data, cutoff]
  )

  const today = new Date().toISOString().slice(0, 10)
  const openTasks = taskList.filter((t) => !['Completed', 'Cancelled'].includes(t.status))
  const overdueTasks = openTasks.filter((t) => t.due_date && t.due_date < today)
  const bugTasks = taskList.filter((t) => t.task_type === 'bug')

  const statusDist = useMemo(() => {
    const counts = {}
    for (const t of taskList) counts[t.status] = (counts[t.status] || 0) + 1
    return Object.entries(counts)
  }, [taskList])

  const workload = useMemo(() => {
    const map = {}
    for (const t of openTasks) {
      const name = t.assignee?.full_name || 'Unassigned'
      map[name] = (map[name] || 0) + 1
    }
    return Object.entries(map).sort((a, b) => b[1] - a[1])
  }, [openTasks])

  if (tasks.loading && !tasks.data) return <Spinner className="py-10" />

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink-900">
          <BarChart3 className="h-4 w-4 text-brand-600" />Project Insights & Analytics
        </div>
        <div className="inline-flex rounded-xl border border-ink-200 bg-white p-0.5">
          {[['all', 'All Time'], ['30d', 'Last 30 Days'], ['7d', 'Last 7 Days']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => setPeriod(k)}
              className={`rounded-lg px-3 py-1 text-xs font-medium transition ${period === k ? 'bg-brand-600 text-white' : 'text-ink-600 hover:text-ink-900'}`}>
              {l}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-2xl border border-ink-100 bg-white p-4 shadow-card">
          <p className="text-xs text-ink-500">Total / Open Tasks</p>
          <p className="mt-1 text-2xl font-bold text-ink-900">{taskList.length} <span className="text-sm font-normal text-ink-500">/ {openTasks.length} open</span></p>
        </div>
        <div className="rounded-2xl border border-ink-100 bg-white p-4 shadow-card">
          <p className="text-xs text-ink-500">Overdue Tasks</p>
          <p className="mt-1 text-2xl font-bold text-red-600">{overdueTasks.length}</p>
        </div>
        <div className="rounded-2xl border border-ink-100 bg-white p-4 shadow-card">
          <p className="text-xs text-ink-500">Bugs & Support Tickets</p>
          <p className="mt-1 text-2xl font-bold text-amber-600">{bugTasks.length} <span className="text-sm font-normal text-ink-500">bugs · {ticketList.length} tkts</span></p>
        </div>
        <div className="rounded-2xl border border-ink-100 bg-white p-4 shadow-card">
          <p className="text-xs text-ink-500">GitHub Activity</p>
          <p className="mt-1 text-sm font-semibold text-ink-900">{commitList.length} commits · {prList.length} PRs · {deployList.length} deploys</p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-500">
            <Layers className="h-4 w-4" />Stage-wise Progress
          </div>
          <div className="mt-3 space-y-2.5">
            {stageList.map((s) => {
              const sTasks = taskList.filter((t) => t.stage_id === s.id)
              const sDone = sTasks.filter((t) => t.status === 'Completed').length
              const pct = s.status === 'done' ? 100 : sTasks.length ? Math.round((sDone / sTasks.length) * 100) : s.status === 'in_progress' ? 50 : 0
              return (
                <div key={s.id} className="space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="font-medium text-ink-800">{s.position}. {s.name}</span>
                    <span className="text-ink-500">{pct}%</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-ink-100">
                    <div className="h-full rounded-full bg-brand-600" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-500">
            <Users className="h-4 w-4" />Developer Workload (Open Tasks)
          </div>
          <div className="mt-3 space-y-2">
            {workload.map(([name, count]) => (
              <div key={name} className="flex items-center justify-between text-xs">
                <span className="font-medium text-ink-800">{name}</span>
                <Badge tone="indigo">{count} tasks</Badge>
              </div>
            ))}
            {!workload.length && <p className="text-xs text-ink-400">No open tasks assigned.</p>}
          </div>

          <div className="mt-5 border-t border-ink-100 pt-4">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-500">
              <Bug className="h-4 w-4" />Task Status Distribution
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {statusDist.map(([status, count]) => (
                <Badge key={status} tone="gray">{status}: {count}</Badge>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-500">
          <CalendarRange className="h-4 w-4" />Timeline / Gantt Overview
        </div>
        <div className="mt-3 space-y-2">
          {stageList.map((s) => (
            <div key={s.id} className="grid grid-cols-12 items-center gap-2 text-xs">
              <span className="col-span-4 truncate font-medium text-ink-800">{s.position}. {s.name}</span>
              <div className="col-span-5 h-3 rounded-full bg-ink-100 overflow-hidden">
                <div className={`h-full rounded-full ${s.status === 'done' ? 'bg-emerald-500 w-full' : s.status === 'in_progress' ? 'bg-sky-500 w-1/2' : 'bg-ink-300 w-1/6'}`} />
              </div>
              <span className="col-span-3 text-right text-ink-500">{s.due_date ? fmtDay(s.due_date) : '—'}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-500">
          <GitCommit className="h-4 w-4" />GitHub Summary
        </div>
        <p className="mt-2 text-xs text-ink-600">
          {commitList.length} commits · {prList.filter((p) => p.status === 'merged').length} merged PRs / {prList.length} total · {deployList.filter((d) => d.status === 'success').length} successful deployments
        </p>
      </div>
    </div>
  )
}
