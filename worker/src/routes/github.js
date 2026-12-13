// GitHub Webhook handler for Project Management GitHub Integration.
// Verifies X-Hub-Signature-256 HMAC-SHA256, deduplicates via X-GitHub-Delivery,
// and records commits, branches, pull requests, and deployments without ever
// auto-completing project tasks.
import { HttpError } from '../lib/http.js'
import { adminClient } from '../lib/supabase.js'

async function verifySignature(secret, rawBody, signatureHeader) {
  if (!secret) throw new HttpError(500, 'GITHUB_WEBHOOK_SECRET is not configured.')
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false

  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody))
  const expectedHex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  const providedHex = signatureHeader.slice('sha256='.length).toLowerCase()

  if (expectedHex.length !== providedHex.length) return false
  let diff = 0
  for (let i = 0; i < expectedHex.length; i++) {
    diff |= expectedHex.charCodeAt(i) ^ providedHex.charCodeAt(i)
  }
  return diff === 0
}

async function resolveCrmUserId(admin, workspaceId, githubUsername) {
  if (!githubUsername) return null
  const r = await admin.rest(
    `project_github_user_mappings?workspace_id=eq.${encodeURIComponent(workspaceId)}&github_username=eq.${encodeURIComponent(githubUsername)}&select=crm_user_id&limit=1`
  )
  if (!r.ok) return null
  const rows = await r.json()
  return rows?.[0]?.crm_user_id || null
}

export async function handleWebhook(request, env) {
  const rawBody = await request.text()
  const signature = request.headers.get('X-Hub-Signature-256')
  const valid = await verifySignature(env.GITHUB_WEBHOOK_SECRET, rawBody, signature)
  if (!valid) throw new HttpError(401, 'Invalid GitHub webhook signature')

  const event = request.headers.get('X-GitHub-Event') || 'unknown'
  const deliveryId = request.headers.get('X-GitHub-Delivery') || null
  let payload
  try {
    payload = JSON.parse(rawBody)
  } catch {
    throw new HttpError(400, 'Invalid JSON payload')
  }

  const repoOwner = payload?.repository?.owner?.login || payload?.repository?.owner?.name
  const repoName = payload?.repository?.name
  if (!repoOwner || !repoName) {
    return { ok: true, ignored: true, reason: 'Missing repository metadata' }
  }

  const admin = adminClient(env)
  const repoRes = await admin.rest(
    `project_github_repositories?repo_owner=eq.${encodeURIComponent(repoOwner)}&repo_name=eq.${encodeURIComponent(repoName)}&connection_status=eq.connected&select=id,workspace_id,project_id`
  )
  if (!repoRes.ok) throw new HttpError(502, 'Failed to query connected repositories')
  const repos = await repoRes.json()
  if (!repos?.length) {
    return { ok: true, ignored: true, reason: 'Repository not connected' }
  }

  for (const repo of repos) {
    const { id: repositoryId, workspace_id: workspaceId, project_id: projectId } = repo

    if (event === 'push') {
      const branchName = (payload.ref || '').replace(/^refs\/heads\//, '') || null
      const pusherUsername = payload.pusher?.name || payload.sender?.login || null
      const pusherCrmId = await resolveCrmUserId(admin, workspaceId, pusherUsername)

      if (branchName && !payload.deleted) {
        await admin.rest('project_github_branches?on_conflict=project_id,repository_id,branch_name', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify({
            workspace_id: workspaceId,
            project_id: projectId,
            repository_id: repositoryId,
            branch_name: branchName,
            creator_github_username: pusherUsername,
            creator_crm_user_id: pusherCrmId,
            head_sha: payload.after || null,
            is_deleted: false,
            last_updated_at: new Date().toISOString(),
          }),
        })
      }

      const commits = Array.isArray(payload.commits) ? payload.commits : []
      for (const c of commits) {
        const authorUsername = c.author?.username || pusherUsername
        const authorCrmId = await resolveCrmUserId(admin, workspaceId, authorUsername)
        await admin.rest('project_github_commits?on_conflict=project_id,commit_sha', {
          method: 'POST',
          headers: { Prefer: 'resolution=ignore-duplicates' },
          body: JSON.stringify({
            workspace_id: workspaceId,
            project_id: projectId,
            repository_id: repositoryId,
            commit_sha: c.id,
            branch_name: branchName,
            message: (c.message || '').slice(0, 2000),
            author_github_username: authorUsername,
            author_email: c.author?.email || null,
            author_crm_user_id: authorCrmId,
            commit_url: c.url || null,
            committed_at: c.timestamp || new Date().toISOString(),
            delivery_id: deliveryId ? `${deliveryId}:${c.id}` : null,
          }),
        })
      }
    } else if (event === 'pull_request' && payload.pull_request) {
      const pr = payload.pull_request
      const authorUsername = pr.user?.login || null
      const authorCrmId = await resolveCrmUserId(admin, workspaceId, authorUsername)
      const status = pr.merged ? 'merged' : pr.draft ? 'draft' : pr.state === 'closed' ? 'closed' : 'open'

      await admin.rest('project_github_pull_requests?on_conflict=project_id,repository_id,pr_number', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({
          workspace_id: workspaceId,
          project_id: projectId,
          repository_id: repositoryId,
          pr_number: pr.number,
          title: pr.title || `PR #${pr.number}`,
          author_github_username: authorUsername,
          author_crm_user_id: authorCrmId,
          source_branch: pr.head?.ref || null,
          target_branch: pr.base?.ref || null,
          status,
          pr_url: pr.html_url || null,
          merged_at: pr.merged_at || null,
          closed_at: pr.closed_at || null,
          updated_at: new Date().toISOString(),
        }),
      })
    } else if (event === 'pull_request_review' && payload.pull_request && payload.review) {
      const pr = payload.pull_request
      const reviewState = payload.review.state === 'approved'
        ? 'approved'
        : payload.review.state === 'changes_requested'
          ? 'changes_requested'
          : 'commented'
      await admin.rest(
        `project_github_pull_requests?project_id=eq.${projectId}&repository_id=eq.${repositoryId}&pr_number=eq.${pr.number}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            reviewer_github_username: payload.review.user?.login || null,
            review_state: reviewState,
            updated_at: new Date().toISOString(),
          }),
        }
      )
    } else if (event === 'deployment_status' && payload.deployment_status) {
      const ds = payload.deployment_status
      const statusMap = {
        success: 'success',
        failure: 'failure',
        error: 'failure',
        in_progress: 'in_progress',
        queued: 'queued',
        pending: 'queued',
      }
      await admin.rest('project_github_deployments', {
        method: 'POST',
        headers: { Prefer: 'resolution=ignore-duplicates' },
        body: JSON.stringify({
          workspace_id: workspaceId,
          project_id: projectId,
          repository_id: repositoryId,
          environment: ds.environment || payload.deployment?.environment || 'production',
          workflow_name: payload.workflow?.name || 'GitHub Deployment',
          status: statusMap[ds.state] || 'queued',
          commit_sha: payload.deployment?.sha || null,
          deployment_url: ds.target_url || ds.environment_url || null,
          triggered_by_github: payload.sender?.login || null,
          delivery_id: deliveryId,
          deployed_at: ds.created_at || new Date().toISOString(),
        }),
      })
    }

    await admin.rest(`project_github_repositories?id=eq.${repositoryId}`, {
      method: 'PATCH',
      body: JSON.stringify({ last_synced_at: new Date().toISOString() }),
    })
  }

  return { ok: true, event, deliveryId }
}

export async function handleGithubSync(request, env) {
  try {
    return await runGithubSync(request, env)
  } catch (err) {
    if (err instanceof HttpError) throw err
    throw new HttpError(500, err?.message || String(err))
  }
}

async function runGithubSync(request, env) {
  let body = {}
  try {
    body = await request.json()
  } catch {
    throw new HttpError(400, 'Invalid JSON body')
  }

  const supabase = adminClient(env)
  const { repo_id, repo_owner, repo_name } = body
  let repo = null

  if (repo_id) {
    const res = await supabase.rest(
      `project_github_repositories?id=eq.${encodeURIComponent(repo_id)}&select=id,workspace_id,project_id,repo_owner,repo_name`
    )
    const rows = res.ok ? await res.json() : []
    repo = rows?.[0] || null
  } else if (repo_owner && repo_name) {
    const res = await supabase.rest(
      `project_github_repositories?repo_owner=eq.${encodeURIComponent(repo_owner)}&repo_name=eq.${encodeURIComponent(repo_name)}&select=id,workspace_id,project_id,repo_owner,repo_name`
    )
    const rows = res.ok ? await res.json() : []
    repo = rows?.[0] || null
  }

  if (!repo) {
    throw new HttpError(404, 'Connected repository not found')
  }

  const owner = encodeURIComponent(repo.repo_owner)
  const name = encodeURIComponent(repo.repo_name)
  const ghHeaders = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Awenue-CRM-Worker',
  }
  if (env.GITHUB_TOKEN) {
    ghHeaders.Authorization = `Bearer ${env.GITHUB_TOKEN}`
  }

  const ghGet = async (path) => {
    const res = await fetch(`https://api.github.com/repos/${owner}/${name}${path}`, { headers: ghHeaders })
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      throw new HttpError(
        400,
        `GitHub API returned ${res.status} for ${repo.repo_owner}/${repo.repo_name}. For private repos, set GITHUB_TOKEN in Cloudflare Worker secrets.`
      )
    }
    if (!res.ok) return []
    return await res.json().catch(() => [])
  }

  const [commits, branches, prs, deployments] = await Promise.all([
    ghGet('/commits?per_page=30'),
    ghGet('/branches?per_page=30'),
    ghGet('/pulls?state=all&per_page=30'),
    ghGet('/deployments?per_page=20'),
  ])

  const commitRows = (Array.isArray(commits) ? commits : []).map((c) => ({
    workspace_id: repo.workspace_id,
    project_id: repo.project_id,
    repository_id: repo.id,
    commit_sha: c.sha,
    branch_name: null,
    author_github_username: c.author?.login || c.commit?.author?.name || 'Unknown',
    author_email: c.commit?.author?.email || null,
    message: (c.commit?.message || '').slice(0, 2000),
    commit_url: c.html_url || null,
    committed_at: c.commit?.author?.date || new Date().toISOString(),
    delivery_id: `sync-commit-${c.sha}`,
  }))
  if (commitRows.length) {
    const r = await supabase.rest('project_github_commits?on_conflict=project_id,commit_sha', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(commitRows),
    })
    if (!r.ok) throw new HttpError(500, `Commits upsert failed: ${await r.text()}`)
  }

  const branchRows = (Array.isArray(branches) ? branches : []).map((b) => ({
    workspace_id: repo.workspace_id,
    project_id: repo.project_id,
    repository_id: repo.id,
    branch_name: b.name,
    head_sha: b.commit?.sha || null,
    is_deleted: false,
    last_updated_at: new Date().toISOString(),
  }))
  if (branchRows.length) {
    const r = await supabase.rest('project_github_branches?on_conflict=project_id,repository_id,branch_name', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(branchRows),
    })
    if (!r.ok) throw new HttpError(500, `Branches upsert failed: ${await r.text()}`)
  }

  const prRows = (Array.isArray(prs) ? prs : []).map((pr) => ({
    workspace_id: repo.workspace_id,
    project_id: repo.project_id,
    repository_id: repo.id,
    pr_number: pr.number,
    title: pr.title,
    author_github_username: pr.user?.login || null,
    source_branch: pr.head?.ref || '',
    target_branch: pr.base?.ref || '',
    status: pr.merged_at ? 'merged' : pr.state === 'closed' ? 'closed' : 'open',
    pr_url: pr.html_url || null,
    updated_at: pr.updated_at || new Date().toISOString(),
    delivery_id: `sync-pr-${repo.id}-${pr.number}`,
  }))
  if (prRows.length) {
    const r = await supabase.rest('project_github_pull_requests', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(prRows),
    })
    if (!r.ok) throw new HttpError(500, `PRs upsert failed: ${await r.text()}`)
  }

  const deployRows = (Array.isArray(deployments) ? deployments : []).map((d) => ({
    workspace_id: repo.workspace_id,
    project_id: repo.project_id,
    repository_id: repo.id,
    environment: d.environment || 'production',
    workflow_name: d.task || 'deploy',
    status: 'success',
    deployment_url: d.url || null,
    updated_at: d.updated_at || new Date().toISOString(),
    delivery_id: `sync-deploy-${d.id}`,
  }))
  if (deployRows.length) {
    await supabase.rest('project_github_deployments', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(deployRows),
    })
  }

  return {
    ok: true,
    synced: {
      commits: commitRows.length,
      branches: branchRows.length,
      pull_requests: prRows.length,
      deployments: deployRows.length,
    },
  }
}
