import { useState } from 'react'
import {
  CheckCircle2,
  ExternalLink,
  GitBranch,
  GitCommit,
  GitPullRequest,
  Link2,
  RefreshCw,
  Rocket,
  Settings,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { useFetch } from '../../hooks/useFetch'
import { listProfiles } from '../../services/lookups'
import {
  connectGithubRepo,
  deleteGithubUserMapping,
  disconnectGithubRepo,
  linkGithubCommitToTask,
  linkGithubPrToTask,
  listGithubBranches,
  listGithubCommits,
  listGithubDeployments,
  listGithubPullRequests,
  listGithubUserMappings,
  listProjectGithubRepos,
  listProjectTasks,
  syncGithubRepo,
  upsertGithubUserMapping,
} from '../../services/projectManagement'
import { friendlyError } from '../../lib/errors'
import { fmtDateTime } from '../../lib/format'
import Spinner from '../common/Spinner'
import ErrorState from '../common/ErrorState'
import Badge from '../common/Badge'
import { Field } from '../forms/FormParts'

const SUB_TABS = [
  ['overview', 'Overview'],
  ['commits', 'Commits'],
  ['branches', 'Branches'],
  ['prs', 'Pull Requests'],
  ['reviews', 'Code Reviews'],
  ['deployments', 'Deployments'],
  ['settings', 'Settings'],
]

export default function ProjectGitHubTab({ project, canEdit, canManage }) {
  const [subTab, setSubTab] = useState('overview')
  const [syncingId, setSyncingId] = useState(null)

  const repos = useFetch(() => listProjectGithubRepos(project.id), [project.id])
  const mappings = useFetch(() => listGithubUserMappings(project.workspace_id), [project.workspace_id])
  const commits = useFetch(() => listGithubCommits(project.id), [project.id])
  const branches = useFetch(() => listGithubBranches(project.id), [project.id])
  const prs = useFetch(() => listGithubPullRequests(project.id), [project.id])
  const deployments = useFetch(() => listGithubDeployments(project.id), [project.id])
  const tasks = useFetch(() => listProjectTasks(project.id), [project.id])
  const profiles = useFetch(listProfiles, [])

  const [repoOwner, setRepoOwner] = useState('')
  const [repoName, setRepoName] = useState('')
  const [repoUrl, setRepoUrl] = useState('')
  const [defaultBranch, setDefaultBranch] = useState('main')

  const [crmUserId, setCrmUserId] = useState('')
  const [ghUsername, setGhUsername] = useState('')
  const [ghEmail, setGhEmail] = useState('')
  const [busy, setBusy] = useState(false)

  const mapAuthor = (username, email) => {
    const m = (mappings.data || []).find(
      (x) => x.github_username?.toLowerCase() === username?.toLowerCase() || (email && x.github_email?.toLowerCase() === email.toLowerCase())
    )
    return m?.user?.full_name || username || 'Unknown'
  }

  const handleConnectRepo = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      await connectGithubRepo({
        projectId: project.id,
        workspaceId: project.workspace_id,
        repo_owner: repoOwner,
        repo_name: repoName,
        repo_url: repoUrl,
        default_branch: defaultBranch,
      })
      toast.success('Repository connected')
      setRepoOwner('')
      setRepoName('')
      setRepoUrl('')
      repos.reload()
    } catch (err) {
      toast.error(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const handleSaveMapping = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      await upsertGithubUserMapping({
        workspaceId: project.workspace_id,
        crm_user_id: crmUserId,
        github_username: ghUsername,
        github_email: ghEmail,
      })
      toast.success('GitHub user mapping saved')
      setCrmUserId('')
      setGhUsername('')
      setGhEmail('')
      mappings.reload()
    } catch (err) {
      toast.error(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const taskList = tasks.data || []

  return (
    <div className="space-y-4">
      <div className="flex gap-1 overflow-x-auto rounded-xl border border-ink-200 bg-white p-1">
        {SUB_TABS.map(([k, l]) => (
          <button key={k} type="button" onClick={() => setSubTab(k)}
            className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition ${subTab === k ? 'bg-brand-600 text-white' : 'text-ink-600 hover:text-ink-900'}`}>
            {l}
          </button>
        ))}
      </div>

      {subTab === 'overview' && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-500">Connected Repositories</h3>
            {repos.loading && !repos.data ? <Spinner className="py-6" /> : (
              <ul className="mt-3 space-y-2">
                {(repos.data || []).map((r) => (
                  <li key={r.id} className="flex items-center justify-between rounded-xl border border-ink-100 p-3 text-sm">
                    <div>
                      <p className="font-medium text-ink-900">{r.repo_owner}/{r.repo_name}</p>
                      <p className="text-xs text-ink-500">Default: {r.default_branch}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={syncingId === r.id}
                        onClick={async () => {
                          setSyncingId(r.id)
                          try {
                            const res = await syncGithubRepo(r.id)
                            const s = res.synced || {}
                            toast.success(`Synced ${s.commits ?? 0} commits, ${s.branches ?? 0} branches, ${s.pull_requests ?? 0} PRs`)
                            commits.reload()
                            branches.reload()
                            prs.reload()
                            deployments.reload()
                          } catch (err) {
                            toast.error(friendlyError(err))
                          } finally {
                            setSyncingId(null)
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-ink-200 px-2.5 py-1 text-xs font-medium text-ink-700 hover:bg-ink-50 disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${syncingId === r.id ? 'animate-spin' : ''}`} />
                        {syncingId === r.id ? 'Syncing…' : 'Sync Now'}
                      </button>
                      <Badge tone={r.connection_status === 'connected' ? 'green' : 'amber'}>{r.connection_status}</Badge>
                      {r.repo_url && (
                        <a href={r.repo_url} target="_blank" rel="noreferrer" className="text-brand-600 hover:text-brand-800">
                          <ExternalLink className="h-4 w-4" />
                        </a>
                      )}
                    </div>
                  </li>
                ))}
                {!(repos.data || []).length && <p className="text-sm text-ink-500">No repositories connected yet. Go to Settings to connect one.</p>}
              </ul>
            )}
          </div>

          <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-500">Recent GitHub Activity</h3>
            <ul className="mt-3 space-y-2.5 text-xs">
              {(commits.data || []).slice(0, 5).map((c) => (
                <li key={c.id} className="flex items-start justify-between gap-2 border-b border-ink-50 pb-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-ink-900">{c.message}</p>
                    <p className="text-ink-500">{mapAuthor(c.author_username, c.author_email)} · {c.branch}</p>
                  </div>
                  <span className="shrink-0 font-mono text-ink-400">{(c.commit_sha || '').slice(0, 7)}</span>
                </li>
              ))}
              {!(commits.data || []).length && <p className="text-sm text-ink-500">No recent commits.</p>}
            </ul>
          </div>
        </div>
      )}

      {subTab === 'commits' && (
        <div className="overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-card">
          {commits.loading && !commits.data ? <Spinner className="py-8" /> : commits.error ? <ErrorState message={commits.error} onRetry={commits.reload} /> : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-ink-100 bg-ink-50 text-xs font-medium text-ink-500">
                <tr>
                  <th className="px-4 py-3">Commit</th>
                  <th className="px-4 py-3">Author (CRM)</th>
                  <th className="px-4 py-3">Branch</th>
                  <th className="px-4 py-3">Linked Task</th>
                  <th className="px-4 py-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {(commits.data || []).map((c) => (
                  <tr key={c.id} className="hover:bg-ink-50/50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <GitCommit className="h-4 w-4 shrink-0 text-ink-400" />
                        <div>
                          <p className="font-medium text-ink-900">{c.message}</p>
                          <div className="flex items-center gap-2 text-xs text-ink-400">
                            <span className="font-mono">{(c.commit_sha || '').slice(0, 7)}</span>
                            {c.commit_url && <a href={c.commit_url} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">View</a>}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-ink-700">{mapAuthor(c.author_username, c.author_email)}</td>
                    <td className="px-4 py-3 text-xs font-mono text-ink-600">{c.branch}</td>
                    <td className="px-4 py-3">
                      {canEdit ? (
                        <select className="input !py-1 text-xs" value={c.linked_task_id || ''}
                          onChange={(e) => linkGithubCommitToTask(c.id, e.target.value).then(() => { toast.success('Task linked'); commits.reload() }).catch((err) => toast.error(friendlyError(err)))}>
                          <option value="">Link to task...</option>
                          {taskList.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                        </select>
                      ) : (
                        <span className="text-xs text-ink-600">{c.linked_task?.title || '—'}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-ink-500">{fmtDateTime(c.committed_at)}</td>
                  </tr>
                ))}
                {!(commits.data || []).length && <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-ink-500">No commits recorded yet.</td></tr>}
              </tbody>
            </table>
          )}
        </div>
      )}

      {subTab === 'branches' && (
        <div className="divide-y divide-ink-100 rounded-2xl border border-ink-100 bg-white shadow-card">
          {(branches.data || []).map((b) => (
            <div key={b.id} className="flex items-center justify-between px-4 py-3 text-sm">
              <div className="flex items-center gap-2">
                <GitBranch className="h-4 w-4 text-ink-400" />
                <span className="font-mono font-medium text-ink-900">{b.branch_name}</span>
              </div>
              <div className="text-xs text-ink-500">
                {mapAuthor(b.creator_username)} · Updated {fmtDateTime(b.updated_at)}
              </div>
            </div>
          ))}
          {!(branches.data || []).length && <p className="px-4 py-8 text-center text-sm text-ink-500">No branches tracked yet.</p>}
        </div>
      )}

      {subTab === 'prs' && (
        <div className="overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-ink-100 bg-ink-50 text-xs font-medium text-ink-500">
              <tr>
                <th className="px-4 py-3">Pull Request</th>
                <th className="px-4 py-3">Author</th>
                <th className="px-4 py-3">Branches</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Linked Task</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {(prs.data || []).map((pr) => (
                <tr key={pr.id} className="hover:bg-ink-50/50">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <GitPullRequest className="h-4 w-4 text-brand-600" />
                      <div>
                        <p className="font-medium text-ink-900">#{pr.pr_number} {pr.title}</p>
                        {pr.pr_url && <a href={pr.pr_url} target="_blank" rel="noreferrer" className="text-xs text-brand-600 hover:underline">Open on GitHub</a>}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-ink-700">{mapAuthor(pr.author_username)}</td>
                  <td className="px-4 py-3 text-xs font-mono text-ink-600">{pr.source_branch} → {pr.target_branch}</td>
                  <td className="px-4 py-3"><Badge tone={pr.status === 'merged' ? 'indigo' : pr.status === 'open' ? 'green' : 'gray'}>{pr.status}</Badge></td>
                  <td className="px-4 py-3">
                    {canEdit ? (
                      <select className="input !py-1 text-xs" value={pr.linked_task_id || ''}
                        onChange={(e) => linkGithubPrToTask(pr.id, e.target.value).then(() => { toast.success('Task linked'); prs.reload() }).catch((err) => toast.error(friendlyError(err)))}>
                        <option value="">Link to task...</option>
                        {taskList.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                      </select>
                    ) : (
                      <span className="text-xs text-ink-600">{pr.linked_task?.title || '—'}</span>
                    )}
                  </td>
                </tr>
              ))}
              {!(prs.data || []).length && <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-ink-500">No pull requests yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'reviews' && (
        <div className="divide-y divide-ink-100 rounded-2xl border border-ink-100 bg-white shadow-card">
          {(prs.data || []).filter((pr) => pr.reviewer_username || pr.review_status).map((pr) => (
            <div key={pr.id} className="flex items-center justify-between px-4 py-3 text-sm">
              <div>
                <p className="font-medium text-ink-900">PR #{pr.pr_number}: {pr.title}</p>
                <p className="text-xs text-ink-500">Reviewer: {mapAuthor(pr.reviewer_username)}</p>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={pr.review_status === 'approved' ? 'green' : 'amber'}>{pr.review_status || 'pending'}</Badge>
                {pr.pr_url && <a href={pr.pr_url} target="_blank" rel="noreferrer" className="btn-outline !py-1 text-xs">Comments <ExternalLink className="h-3 w-3" /></a>}
              </div>
            </div>
          ))}
          {!(prs.data || []).filter((pr) => pr.reviewer_username || pr.review_status).length && (
            <p className="px-4 py-8 text-center text-sm text-ink-500">No code reviews recorded yet.</p>
          )}
        </div>
      )}

      {subTab === 'deployments' && (
        <div className="divide-y divide-ink-100 rounded-2xl border border-ink-100 bg-white shadow-card">
          {(deployments.data || []).map((d) => (
            <div key={d.id} className="flex items-center justify-between px-4 py-3 text-sm">
              <div className="flex items-center gap-2">
                <Rocket className="h-4 w-4 text-brand-600" />
                <div>
                  <p className="font-medium text-ink-900">{d.workflow_name || d.environment || 'Deployment'}</p>
                  <p className="text-xs text-ink-500">Env: {d.environment || 'production'} · {fmtDateTime(d.created_at)}</p>
                </div>
              </div>
              <Badge tone={d.status === 'success' ? 'green' : d.status === 'failure' ? 'red' : 'amber'}>{d.status}</Badge>
            </div>
          ))}
          {!(deployments.data || []).length && <p className="px-4 py-8 text-center text-sm text-ink-500">No deployments recorded yet.</p>}
        </div>
      )}

      {subTab === 'settings' && (
        <div className="grid gap-5 md:grid-cols-2">
          <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink-900"><Settings className="h-4 w-4" />Connect Repository</div>
            {canManage ? (
              <form onSubmit={handleConnectRepo} className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Owner / Org" required><input className="input" value={repoOwner} onChange={(e) => setRepoOwner(e.target.value)} placeholder="awenue" required /></Field>
                  <Field label="Repo Name" required><input className="input" value={repoName} onChange={(e) => setRepoName(e.target.value)} placeholder="sales-os" required /></Field>
                </div>
                <Field label="Repository URL" required><input type="url" className="input" value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)} placeholder="https://github.com/..." required /></Field>
                <Field label="Default Branch"><input className="input" value={defaultBranch} onChange={(e) => setDefaultBranch(e.target.value)} placeholder="main" /></Field>
                <button className="btn-primary !py-2 text-xs" disabled={busy}>Connect Repository</button>
              </form>
            ) : <p className="text-xs text-ink-500">Only project managers can connect repositories.</p>}

            <div className="border-t border-ink-100 pt-3 space-y-2">
              {(repos.data || []).map((r) => (
                <div key={r.id} className="flex items-center justify-between text-xs">
                  <span className="font-medium text-ink-800">{r.repo_owner}/{r.repo_name}</span>
                  {canManage && (
                    <button className="text-red-600 hover:underline" onClick={() => disconnectGithubRepo(r.id).then(() => { toast.success('Disconnected'); repos.reload() })}>
                      Disconnect
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink-900"><Link2 className="h-4 w-4" />GitHub-to-CRM User Mapping</div>
            {canManage && (
              <form onSubmit={handleSaveMapping} className="space-y-3">
                <Field label="CRM User" required>
                  <select className="input" value={crmUserId} onChange={(e) => setCrmUserId(e.target.value)} required>
                    <option value="">Select user...</option>
                    {(profiles.data || []).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                  </select>
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="GitHub Username" required><input className="input" value={ghUsername} onChange={(e) => setGhUsername(e.target.value)} placeholder="octocat" required /></Field>
                  <Field label="GitHub Email"><input type="email" className="input" value={ghEmail} onChange={(e) => setGhEmail(e.target.value)} placeholder="dev@example.com" /></Field>
                </div>
                <button className="btn-primary !py-2 text-xs" disabled={busy}>Save Mapping</button>
              </form>
            )}
            <div className="border-t border-ink-100 pt-3 space-y-2">
              {(mappings.data || []).map((m) => (
                <div key={m.id} className="flex items-center justify-between text-xs">
                  <span><strong>{m.user?.full_name || 'User'}</strong> ↔ @{m.github_username}</span>
                  {canManage && (
                    <button className="text-red-600 hover:text-red-800" onClick={() => deleteGithubUserMapping(m.id).then(mappings.reload)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
