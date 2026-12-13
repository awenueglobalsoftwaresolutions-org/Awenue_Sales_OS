import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Clock, FolderKanban, LayoutGrid, List, Plus, Search, Settings2, Users } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../contexts/AuthContext'
import { useFetch } from '../../hooks/useFetch'
import { useListQuery } from '../../hooks/useListQuery'
import { listOrganizationOptions } from '../../services/lookups'
import { createProject, getProjectSummary, listProjects, PROJECT_STATUSES, PRIORITY_OPTIONS } from '../../services/projects'
import { listMyProjects } from '../../services/projectManagement'
import { friendlyError } from '../../lib/errors'
import { fmtDay } from '../../lib/format'
import Gate from '../../components/layout/Gate'
import PageHeader from '../../components/common/PageHeader'
import { FilterBar, FilterSelect } from '../../components/common/FilterBar'
import DataTable from '../../components/tables/DataTable'
import Pagination from '../../components/common/Pagination'
import EmptyState from '../../components/common/EmptyState'
import ErrorState from '../../components/common/ErrorState'
import Modal from '../../components/common/Modal'
import Badge from '../../components/common/Badge'
import ProjectForm from '../../components/projects/ProjectForm'
import StageTemplatesModal from '../../components/projects/StageTemplatesModal'

const STATUS_TONE = { not_started: 'gray', in_progress: 'blue', on_hold: 'amber', pending_client_approval: 'amber', under_review: 'indigo', completed: 'green', cancelled: 'red' }
const PRIORITY_TONE = { low: 'gray', medium: 'blue', high: 'amber', urgent: 'red' }
export const Progress = ({ value }) => (
  <div className="flex items-center gap-2"><div className="h-2 w-24 overflow-hidden rounded-full bg-ink-100"><div className="h-full rounded-full bg-brand-600" style={{ width: `${value}%` }} /></div><span className="text-xs font-medium text-ink-600">{value}%</span></div>)
const label = (list, v) => list.find((x) => x.value === v)?.label || v

export default function ProjectsPage() {
  const { can, profile, isAdmin } = useAuth()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [viewMode, setViewMode] = useState('my') // 'my' | 'all'
  const [myFilter, setMyFilter] = useState('all') // 'all' | 'active' | 'completed' | 'delayed' | 'on_hold'
  const [mySearch, setMySearch] = useState('')
  const [mySort, setMySort] = useState('expected_end_date')

  const myProjects = useFetch(() => listMyProjects({ userId: profile?.id, isAdmin }), [profile?.id, isAdmin])
  const list = useListQuery(listProjects, { initialSort: { key: 'created_at', dir: 'desc' } })
  const summary = useFetch(getProjectSummary, [])
  const orgs = useFetch(listOrganizationOptions, [])
  const [creating, setCreating] = useState(false)
  const [stages, setStages] = useState(false)
  useEffect(() => { if (params.get('new')) { setCreating(true); setParams({}, { replace: true }) } }, [params, setParams])

  const filteredMyProjects = useMemo(() => {
    const rows = myProjects.data || []
    const q = mySearch.trim().toLowerCase()
    const filtered = rows.filter((p) => {
      if (q && !p.name?.toLowerCase().includes(q) && !p.organization?.name?.toLowerCase().includes(q)) return false
      if (myFilter === 'active') return ['not_started', 'in_progress', 'under_review', 'pending_client_approval'].includes(p.status)
      if (myFilter === 'completed') return p.status === 'completed'
      if (myFilter === 'delayed') return p.isDelayed
      if (myFilter === 'on_hold') return p.status === 'on_hold'
      return true
    })
    return [...filtered].sort((a, b) => {
      if (mySort === 'name') return (a.name || '').localeCompare(b.name || '')
      if (mySort === 'progress') return (b.progress || 0) - (a.progress || 0)
      if (mySort === 'open_tasks') return (b.taskCounts?.open || 0) - (a.taskCounts?.open || 0)
      return (a.expected_end_date || '9999-12-31').localeCompare(b.expected_end_date || '9999-12-31')
    })
  }, [myProjects.data, myFilter, mySearch, mySort])

  const columns = [
    { key: 'project_number', header: 'ID', render: (p) => <span className="font-mono text-xs text-ink-500">PRJ-{String(p.project_number).padStart(4, '0')}</span> },
    { key: 'name', header: 'Project', sortKey: 'name', render: (p) => <div><p className="font-medium text-ink-900">{p.name}</p><p className="text-xs text-ink-500">{p.organization?.name}</p></div> },
    { key: 'status', header: 'Status', render: (p) => <Badge tone={STATUS_TONE[p.status]}>{label(PROJECT_STATUSES, p.status)}</Badge> },
    { key: 'progress', header: 'Progress', render: (p) => <Progress value={p.progress} /> },
    { key: 'priority', header: 'Priority', render: (p) => <Badge tone={PRIORITY_TONE[p.priority]}>{label(PRIORITY_OPTIONS, p.priority)}</Badge> },
    { key: 'assignee', header: 'Team', render: (p) => p.assignee?.full_name || 'Unassigned' },
    { key: 'expected_end_date', header: 'Due', sortKey: 'expected_end_date', render: (p) => fmtDay(p.expected_end_date) },
  ]
  const s = summary.data?.projects || {}
  const total = Object.values(s).reduce((n, v) => n + v, 0)
  const addButton = can('projects.create') && <button className="btn-primary" onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New project</button>

  return (
    <Gate perm="projects.view">
      <div className="mx-auto max-w-7xl space-y-5">
        <PageHeader title="Projects" subtitle="From first requirement to delivery, for every client"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-ink-200 bg-white p-0.5">
                <button type="button" onClick={() => setViewMode('my')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${viewMode === 'my' ? 'bg-brand-600 text-white' : 'text-ink-600 hover:text-ink-900'}`}>
                  <LayoutGrid className="h-3.5 w-3.5" />My Projects
                </button>
                <button type="button" onClick={() => setViewMode('all')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${viewMode === 'all' ? 'bg-brand-600 text-white' : 'text-ink-600 hover:text-ink-900'}`}>
                  <List className="h-3.5 w-3.5" />All Projects
                </button>
              </div>
              {can('projects.manage') && <button className="btn-outline" onClick={() => setStages(true)}><Settings2 className="h-4 w-4" />Stages</button>}
              {addButton}
            </div>
          } />

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[['Total projects', total], ['In progress', s.in_progress || 0], ['Completed', s.completed || 0], ['On hold / awaiting approval', (s.on_hold || 0) + (s.pending_client_approval || 0)]].map(([l, v]) => (
            <div key={l} className="rounded-2xl border border-ink-100 bg-white p-4 shadow-card"><p className="text-xs font-medium text-ink-500">{l}</p><p className="mt-1 text-2xl font-bold text-ink-900">{v}</p></div>))}
        </div>

        {viewMode === 'my' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ink-100 bg-white p-3 shadow-card">
              <div className="flex flex-wrap items-center gap-1.5">
                {[['all', 'All'], ['active', 'Active'], ['completed', 'Completed'], ['delayed', 'Delayed'], ['on_hold', 'On Hold']].map(([k, l]) => (
                  <button key={k} type="button" onClick={() => setMyFilter(k)}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition ${myFilter === k ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-600 hover:bg-ink-200'}`}>
                    {l}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-ink-400" />
                  <input className="input !py-1.5 !pl-8 text-xs" placeholder="Search my projects..." value={mySearch} onChange={(e) => setMySearch(e.target.value)} />
                </div>
                <select className="input !w-auto !py-1.5 text-xs" value={mySort} onChange={(e) => setMySort(e.target.value)} aria-label="Sort projects">
                  <option value="expected_end_date">Sort: Due date</option>
                  <option value="progress">Sort: Progress</option>
                  <option value="open_tasks">Sort: Open tasks</option>
                  <option value="name">Sort: Name</option>
                </select>
              </div>
            </div>

            {myProjects.error ? <ErrorState message={myProjects.error} onRetry={myProjects.reload} /> : myProjects.loading && !myProjects.data ? (
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {[1, 2, 3].map((i) => <div key={i} className="h-56 animate-pulse rounded-2xl border border-ink-100 bg-white p-5" />)}
              </div>
            ) : !filteredMyProjects.length ? (
              <EmptyState icon={FolderKanban} title="No matching projects" description={myFilter === 'all' && !mySearch ? 'You are not assigned to any projects yet.' : 'Try adjusting your filters or search.'} action={addButton} />
            ) : (
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {filteredMyProjects.map((p) => (
                  <div key={p.id} onClick={() => navigate(`/projects/${p.id}`)}
                    className="group cursor-pointer rounded-2xl border border-ink-100 bg-white p-5 shadow-card transition hover:border-brand-300 hover:shadow-md">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] text-ink-400">PRJ-{String(p.project_number).padStart(4, '0')}</span>
                          {p.myRole && <Badge tone="indigo">{p.myRole}</Badge>}
                          {p.isDelayed && <Badge tone="red">Delayed</Badge>}
                        </div>
                        <h3 className="mt-1 truncate text-base font-semibold text-ink-900 group-hover:text-brand-700">{p.name}</h3>
                        <p className="truncate text-xs text-ink-500">{p.organization?.name || 'No client'}</p>
                      </div>
                      <Badge tone={STATUS_TONE[p.status]}>{label(PROJECT_STATUSES, p.status)}</Badge>
                    </div>

                    <div className="mt-4 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-ink-500">Stage: <strong className="text-ink-800">{p.currentStage ? `${p.currentStage.position}. ${p.currentStage.name}` : '—'}</strong></span>
                        <Progress value={p.progress || 0} />
                      </div>
                      <div className="flex items-center justify-between text-xs text-ink-500">
                        <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{fmtDay(p.start_date)} → {fmtDay(p.expected_end_date)}</span>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-ink-100 pt-3 text-xs">
                      <div className="flex items-center gap-1.5 text-ink-600">
                        <Users className="h-3.5 w-3.5 text-ink-400" />
                        <span className="truncate max-w-[140px]">Lead: {p.lead?.full_name || 'Unassigned'}</span>
                        {p.otherMembers?.length > 0 && <span className="rounded-full bg-ink-100 px-1.5 py-0.5 text-[10px] font-medium text-ink-600">+{p.otherMembers.length}</span>}
                      </div>
                      <div className="flex items-center gap-2 font-medium">
                        <span className="text-sky-700" title="Open tasks">{p.taskCounts?.open || 0} open</span>
                        {(p.taskCounts?.overdue || 0) > 0 && <span className="inline-flex items-center gap-0.5 text-red-600" title="Overdue tasks"><AlertTriangle className="h-3 w-3" />{p.taskCounts.overdue}</span>}
                        {(p.taskCounts?.blocked || 0) > 0 && <span className="text-amber-600" title="Blocked tasks">{p.taskCounts.blocked} blk</span>}
                        <span className="inline-flex items-center gap-0.5 text-emerald-700" title="Completed tasks"><CheckCircle2 className="h-3 w-3" />{p.taskCounts?.completed || 0}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            <FilterBar search={list.search} onSearch={list.setSearch} placeholder="Search project name" isFiltered={list.isFiltered} onClear={list.clearFilters}>
              <FilterSelect label="Any status" value={list.filters.status} onChange={(v) => list.setFilter('status', v)} options={PROJECT_STATUSES} />
              <FilterSelect label="Any priority" value={list.filters.priority} onChange={(v) => list.setFilter('priority', v)} options={PRIORITY_OPTIONS} />
              <FilterSelect label="Any client" value={list.filters.organization_id} onChange={(v) => list.setFilter('organization_id', v)} options={(orgs.data || []).map((o) => ({ value: o.id, label: o.name }))} />
            </FilterBar>

            {list.error && !list.rows.length ? <ErrorState message={list.error} onRetry={list.reload} /> : (
              <>
                <DataTable columns={columns} rows={list.rows} loading={list.loading} sort={list.sort} onSort={list.toggleSort} onRowClick={(p) => navigate(`/projects/${p.id}`)}
                  empty={list.isFiltered ? <EmptyState icon={FolderKanban} title="No projects match" description="Try different filters." />
                    : <EmptyState icon={FolderKanban} title="No projects yet" description="Start a project for a client. It gets the standard stages, and you can track each one." action={addButton} />} />
                <Pagination page={list.page} pageSize={list.pageSize} total={list.total} onPage={list.setPage} />
              </>)}
          </>
        )}
      </div>
      <Modal open={creating} title="New project" onClose={() => setCreating(false)} size="lg">
        {creating && <ProjectForm submitLabel="Create project" onCancel={() => setCreating(false)}
          onSubmit={async (values) => { const id = await createProject(values); toast.success('Project created with its standard stages'); setCreating(false); navigate(`/projects/${id}`) }} />}
      </Modal>
      {stages && <StageTemplatesModal onClose={() => setStages(false)} />}
    </Gate>
  )
}
