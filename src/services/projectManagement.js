import { supabase } from '../lib/supabase'
import { clean, mustAffect } from '../lib/query'

const run = async (q) => {
  const { data, error } = await q
  if (error) throw error
  return data
}

export const MEMBER_ROLES = [
  { value: 'Project Lead', label: 'Project Lead' },
  { value: 'Developer', label: 'Developer' },
  { value: 'Viewer', label: 'Viewer' },
]

export const MEMBER_STATUSES = [
  { value: 'Invited', label: 'Invited' },
  { value: 'Active', label: 'Active' },
  { value: 'Suspended', label: 'Suspended' },
  { value: 'Removed', label: 'Removed' },
]

export const TASK_TYPES_PM = [
  { value: 'feature', label: 'Feature' },
  { value: 'bug', label: 'Bug' },
  { value: 'design', label: 'Design' },
  { value: 'review', label: 'Review' },
  { value: 'qa', label: 'QA / Testing' },
  { value: 'deployment', label: 'Deployment' },
  { value: 'other', label: 'Other' },
]

export const PM_TASK_STATUSES = [
  { value: 'Backlog', label: 'Backlog' },
  { value: 'To Do', label: 'To Do' },
  { value: 'In Progress', label: 'In Progress' },
  { value: 'Blocked', label: 'Blocked' },
  { value: 'In Review', label: 'In Review' },
  { value: 'Changes Requested', label: 'Changes Requested' },
  { value: 'Completed', label: 'Completed' },
  { value: 'Cancelled', label: 'Cancelled' },
]

export const PM_TASK_STATUS_TONE = {
  Backlog: 'gray',
  'To Do': 'blue',
  'In Progress': 'indigo',
  Blocked: 'red',
  'In Review': 'amber',
  'Changes Requested': 'amber',
  Completed: 'green',
  Cancelled: 'gray',
}

// ---- My Projects Dashboard
export async function listMyProjects({ userId, isAdmin }) {
  // Fetch projects with organization, assignee, deal, stages, and members
  const { data: projects, error } = await supabase
    .from('projects')
    .select(`
      *,
      organization:organizations(id,name),
      assignee:profiles!projects_assigned_to_fkey(id,full_name),
      deal:deals(id,title,deal_number)
    `)
    .order('created_at', { ascending: false })

  if (error) throw error

  const projectIds = (projects || []).map((p) => p.id)
  if (!projectIds.length) return []

  // Fetch members, stages, and tasks in parallel (gracefully handle if new tables aren't migrated yet)
  const [membersRes, stagesRes, tasksRes] = await Promise.all([
    supabase.from('project_members').select('*, user:profiles!project_members_user_id_fkey(id,full_name,email,role)').in('project_id', projectIds).neq('status', 'Removed'),
    supabase.from('project_stages').select('id,project_id,position,name,status,due_date,approval_required,approved_at').in('project_id', projectIds).order('position'),
    supabase.from('project_tasks').select('id,project_id,status,due_date,is_mandatory').in('project_id', projectIds),
  ])

  const membersByProj = {}
  if (!membersRes.error && membersRes.data) {
    for (const m of membersRes.data) {
      if (!membersByProj[m.project_id]) membersByProj[m.project_id] = []
      membersByProj[m.project_id].push(m)
    }
  }

  const stagesByProj = {}
  if (!stagesRes.error && stagesRes.data) {
    for (const s of stagesRes.data) {
      if (!stagesByProj[s.project_id]) stagesByProj[s.project_id] = []
      stagesByProj[s.project_id].push(s)
    }
  }

  const tasksByProj = {}
  if (!tasksRes.error && tasksRes.data) {
    for (const t of tasksRes.data) {
      if (!tasksByProj[t.project_id]) tasksByProj[t.project_id] = []
      tasksByProj[t.project_id].push(t)
    }
  }

  const today = new Date().toISOString().slice(0, 10)

  const enriched = (projects || []).map((p) => {
    const members = membersByProj[p.id] || []
    const myMembership = members.find((m) => m.user_id === userId)
    const lead = members.find((m) => m.role === 'Project Lead')?.user || p.assignee || null
    const otherMembers = members.filter((m) => m.user_id !== lead?.id)

    const stages = stagesByProj[p.id] || []
    const currentStage = stages.find((s) => s.status === 'in_progress') || stages.find((s) => s.status === 'pending') || stages[stages.length - 1] || null

    const tasks = tasksByProj[p.id] || []
    const taskCounts = {
      open: tasks.filter((t) => !['Completed', 'Cancelled'].includes(t.status)).length,
      overdue: tasks.filter((t) => !['Completed', 'Cancelled'].includes(t.status) && t.due_date && t.due_date < today).length,
      blocked: tasks.filter((t) => t.status === 'Blocked').length,
      completed: tasks.filter((t) => t.status === 'Completed').length,
    }

    const isDelayed = p.status !== 'completed' && p.status !== 'cancelled' && p.expected_end_date && p.expected_end_date < today

    return {
      ...p,
      myRole: myMembership?.role || (p.assigned_to === userId ? 'Assignee' : isAdmin ? 'Admin' : null),
      lead,
      members,
      otherMembers,
      currentStage,
      taskCounts,
      isDelayed,
      isAuthorized: isAdmin || p.assigned_to === userId || Boolean(myMembership),
    }
  })

  return enriched.filter((p) => p.isAuthorized)
}

// ---- Project Members & Team Assignment
export const listProjectMembers = (projectId) =>
  run(
    supabase
      .from('project_members')
      .select('*, user:profiles!project_members_user_id_fkey(id,full_name,email,role)')
      .eq('project_id', projectId)
      .order('created_at', { ascending: true })
  )

export async function listTeams() {
  const { data, error } = await supabase.from('teams').select('id,name,members:team_members(user_id)').order('name')
  if (error) return []
  return data || []
}

export async function addProjectMembers({ projectId, workspaceId, assignedBy, members }) {
  // members: [{ user_id, role, responsibility, status }]
  const rows = members.map((m) => ({
    project_id: projectId,
    workspace_id: workspaceId,
    user_id: m.user_id,
    role: m.role || 'Developer',
    responsibility: m.responsibility || null,
    status: m.status || 'Active',
    assigned_by: assignedBy,
  }))
  const { error } = await supabase.from('project_members').upsert(rows, { onConflict: 'project_id,user_id' })
  if (error) throw error
}

export const updateProjectMember = (id, patch) =>
  mustAffect(supabase.from('project_members').update(clean(patch)).eq('id', id))

export const removeProjectMember = (id) =>
  mustAffect(supabase.from('project_members').update({ status: 'Removed' }).eq('id', id))

// ---- 7-Stage Workflow Enhancements
export async function approveProjectStage(stageId, userId) {
  return mustAffect(
    supabase
      .from('project_stages')
      .update({
        status: 'done',
        approved_by: userId,
        approved_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
      })
      .eq('id', stageId)
  )
}

export async function reopenProjectStage(stageId, reason) {
  return mustAffect(
    supabase
      .from('project_stages')
      .update({
        status: 'in_progress',
        reopen_reason: reason,
        approved_by: null,
        approved_at: null,
        completed_at: null,
      })
      .eq('id', stageId)
  )
}

// ---- Project Tasks (List, Kanban, Calendar)
export const listProjectTasks = (projectId) =>
  run(
    supabase
      .from('project_tasks')
      .select(`
        *,
        assignee:profiles!project_tasks_assigned_to_fkey(id,full_name),
        reviewer:profiles!project_tasks_reviewer_id_fkey(id,full_name),
        stage:project_stages(id,name,position)
      `)
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
  )

export async function createProjectTask(values, { projectId, workspaceId, userId }) {
  const { data, error } = await supabase
    .from('project_tasks')
    .insert({
      ...clean(values),
      project_id: projectId,
      workspace_id: workspaceId,
      created_by: userId,
    })
    .select('id')
    .single()
  if (error) throw error
  return data
}

export const updateProjectTask = (id, patch) =>
  mustAffect(supabase.from('project_tasks').update(clean(patch)).eq('id', id))

export const deleteProjectTask = (id) =>
  mustAffect(supabase.from('project_tasks').delete().eq('id', id))

// ---- Phase 2: Collaboration & Operations

export const DOC_CATEGORIES = [
  'Requirements',
  'Technical Spec',
  'API/DB',
  'UI/UX',
  'QA Evidence',
  'Deployment',
  'Client Handover',
]

// Manual Updates & Automatic Activity History
export const listProjectManualUpdates = (projectId) =>
  run(
    supabase
      .from('project_updates')
      .select('*, author:profiles(full_name)')
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
      .limit(100)
  )

export async function createProjectManualUpdate({
  projectId,
  workspaceId,
  userId,
  completed,
  in_progress,
  next_steps,
  blockers,
  help_required,
  is_internal = false,
  mentions = [],
}) {
  const summaryParts = [
    completed && `Completed: ${completed}`,
    in_progress && `In Progress: ${in_progress}`,
    next_steps && `Next Steps: ${next_steps}`,
    blockers && `Blockers: ${blockers}`,
    help_required && `Help Required: ${help_required}`,
  ].filter(Boolean)

  const { error } = await supabase.from('project_updates').insert({
    project_id: projectId,
    workspace_id: workspaceId,
    created_by: userId,
    kind: 'update',
    body: summaryParts.join('\n') || 'Project update',
    completed: completed || null,
    in_progress: in_progress || null,
    next_steps: next_steps || null,
    blockers: blockers || null,
    help_required: help_required || null,
    is_internal,
    mentions,
  })
  if (error) throw error
}

export async function listProjectActivityLogs(projectId) {
  const { data, error } = await supabase
    .from('project_activity_logs')
    .select('*, actor:profiles(full_name)')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) return []
  return data || []
}

// Convert Support Ticket -> Project Task
export async function convertTicketToTask({ ticket, projectId, workspaceId, userId }) {
  const { data: task, error: taskErr } = await supabase
    .from('project_tasks')
    .insert({
      project_id: projectId,
      workspace_id: workspaceId,
      created_by: userId,
      title: `[TKT-${String(ticket.ticket_number).padStart(4, '0')}] ${ticket.subject}`,
      description: ticket.description || `Converted from support ticket TKT-${String(ticket.ticket_number).padStart(4, '0')}`,
      task_type: ticket.category === 'bug_report' ? 'bug' : 'feature',
      priority: ticket.priority || 'medium',
      status: 'To Do',
      source_ticket_id: ticket.id,
    })
    .select('id')
    .single()
  if (taskErr) throw taskErr

  await supabase
    .from('support_tickets')
    .update({ converted_task_id: task.id })
    .eq('id', ticket.id)

  return task
}

// Project Documents & Deliverables
export const listProjectDocuments = (projectId) =>
  run(
    supabase
      .from('project_documents')
      .select('*, uploader:profiles!project_documents_uploaded_by_fkey(full_name)')
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
  )

export async function createProjectDocument(values, { projectId, workspaceId, userId }) {
  const { error } = await supabase.from('project_documents').insert({
    ...clean(values),
    project_id: projectId,
    workspace_id: workspaceId,
    uploaded_by: userId,
  })
  if (error) throw error
}

export const deleteProjectDocument = (id) =>
  mustAffect(supabase.from('project_documents').delete().eq('id', id))

// ---- Phase 3: GitHub Integration

export const listProjectGithubRepos = (projectId) =>
  run(supabase.from('project_github_repositories').select('*').eq('project_id', projectId).order('created_at', { ascending: false }))

export async function connectGithubRepo({ projectId, workspaceId, repo_owner, repo_name, repo_url, default_branch = 'main' }) {
  const { error } = await supabase.from('project_github_repositories').insert({
    project_id: projectId,
    workspace_id: workspaceId,
    repo_owner: repo_owner.trim(),
    repo_name: repo_name.trim(),
    repo_url: repo_url.trim(),
    default_branch: default_branch.trim() || 'main',
    connection_status: 'connected',
  })
  if (error) throw error
}

export const disconnectGithubRepo = (id) =>
  mustAffect(supabase.from('project_github_repositories').delete().eq('id', id))

export const listGithubUserMappings = (workspaceId) =>
  run(
    supabase
      .from('project_github_user_mappings')
      .select('*, user:profiles!project_github_user_mappings_crm_user_id_fkey(id,full_name,email)')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
  )

export async function upsertGithubUserMapping({ workspaceId, crm_user_id, github_username, github_email }) {
  const { error } = await supabase.from('project_github_user_mappings').upsert(
    {
      workspace_id: workspaceId,
      crm_user_id,
      github_username: github_username.trim(),
      github_email: github_email?.trim() || null,
    },
    { onConflict: 'workspace_id,github_username' }
  )
  if (error) throw error
}

export const deleteGithubUserMapping = (id) =>
  mustAffect(supabase.from('project_github_user_mappings').delete().eq('id', id))

export const listGithubCommits = (projectId) =>
  run(
    supabase
      .from('project_github_commits')
      .select('*, linked_task:project_tasks(id,title,status)')
      .eq('project_id', projectId)
      .order('committed_at', { ascending: false })
      .limit(100)
  )

export const listGithubBranches = (projectId) =>
  run(supabase.from('project_github_branches').select('*').eq('project_id', projectId).order('updated_at', { ascending: false }))

export const listGithubPullRequests = (projectId) =>
  run(
    supabase
      .from('project_github_pull_requests')
      .select('*, linked_task:project_tasks(id,title,status)')
      .eq('project_id', projectId)
      .order('updated_at', { ascending: false })
      .limit(100)
  )

export const listGithubDeployments = (projectId) =>
  run(supabase.from('project_github_deployments').select('*').eq('project_id', projectId).order('created_at', { ascending: false }).limit(50))

export const linkGithubCommitToTask = (commitId, taskId) =>
  mustAffect(supabase.from('project_github_commits').update({ linked_task_id: taskId || null }).eq('id', commitId))

export const linkGithubPrToTask = (prId, taskId) =>
  mustAffect(supabase.from('project_github_pull_requests').update({ linked_task_id: taskId || null }).eq('id', prId))

// ---- Phase 4: Sprints & Time Tracking

export const SPRINT_STATUSES = [
  { value: 'Planned', label: 'Planned' },
  { value: 'Active', label: 'Active' },
  { value: 'Completed', label: 'Completed' },
]

export const listProjectSprints = (projectId) =>
  run(supabase.from('project_sprints').select('*').eq('project_id', projectId).order('created_at', { ascending: false }))

export async function createProjectSprint(values, { projectId, workspaceId }) {
  const { error } = await supabase.from('project_sprints').insert({
    ...clean(values),
    project_id: projectId,
    workspace_id: workspaceId,
  })
  if (error) throw error
}

export const updateProjectSprint = (id, patch) =>
  mustAffect(supabase.from('project_sprints').update(clean(patch)).eq('id', id))

export const assignTaskToSprint = (taskId, sprintId) =>
  mustAffect(supabase.from('project_tasks').update({ sprint_id: sprintId || null }).eq('id', taskId))

export const listProjectTimeLogs = (projectId) =>
  run(
    supabase
      .from('project_time_logs')
      .select('*, task:project_tasks(id,title,estimated_hours), user:profiles!project_time_logs_user_id_fkey(id,full_name)')
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
  )

export async function createProjectTimeLog(values, { projectId, workspaceId, userId }) {
  const { error } = await supabase.from('project_time_logs').insert({
    ...clean(values),
    project_id: projectId,
    workspace_id: workspaceId,
    user_id: userId,
  })
  if (error) throw error
}

export const deleteProjectTimeLog = (id) =>
  mustAffect(supabase.from('project_time_logs').delete().eq('id', id))

export async function syncGithubRepo(repoId) {
  const base = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '')
  if (!base) throw new Error('VITE_API_URL is not configured')
  const res = await fetch(`${base}/api/github/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repo_id: repoId }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || data.error) {
    throw new Error(data.error || `GitHub sync failed (${res.status})`)
  }
  return data
}
