// Runs queued lead discovery jobs. Called by the Worker's scheduled trigger; works without anyone's browser open.
// Each job resumes where it stopped, and records its progress in the database.
import { adminClient } from '../lib/supabase.js'
import { PROVIDERS, ProviderError } from '../lib/discovery/providers.js'

const EMPTY = () => ({ found: 0, imported: 0, rejected: 0, duplicates: 0, credits: 0 })

async function runJob(job, admin, env, providers, started, budgetMs, now) {
  const counts = EMPTY()
  let cursor = job.cursor || null
  const finish = (status, cur, error) => admin.rpc('complete_discovery_job', {
    p_job: job.id, p_status: status, p_add_found: counts.found, p_add_imported: counts.imported, p_add_rejected: counts.rejected,
    p_add_duplicates: counts.duplicates, p_add_credits: counts.credits, p_cursor: cur, p_error: error,
  }).then(() => ({ job: job.id, status }))
  try {
    const provider = providers[job.provider]
    if (!provider) throw new ProviderError('There is no connector for this provider yet.', false)
    const remaining = () => job.requested_count - (job.records_found + counts.found)
    while (remaining() > 0) {
      if (now() - started > budgetMs) return finish('queued', cursor, 'Paused to stay within time limits. It resumes automatically.')
      const page = await provider.search({ params: job.params || {}, count: Math.min(remaining(), 100), cursor, env })
      for (const cand of page.candidates || []) {
        if (remaining() <= 0) break
        counts.found++
        const status = await admin.rpc('discovery_import_candidate', { p_job: job.id, p_cand: cand })
        if (status === 'imported') counts.imported++
        else if (status === 'duplicate') counts.duplicates++
        else counts.rejected++
      }
      counts.credits += page.credits_used || 0
      cursor = page.next_cursor || null
      if (!cursor || !(page.candidates || []).length) break
    }
    return finish('completed', null, null)
  } catch (e) {
    const message = (e && e.message) || 'The search failed.'
    const retry = e instanceof ProviderError && e.retryable && job.attempts < 5
    return finish(retry ? 'queued' : 'failed', cursor, message)
  }
}

// Claims due jobs and runs them. Returns a summary (also useful for tests and logs).
export async function processDiscoveryJobs(env, { providers = PROVIDERS, budgetMs = 25000, now = () => Date.now() } = {}) {
  const admin = adminClient(env)
  const started = now()
  const jobs = (await admin.rpc('claim_discovery_jobs', { p_limit: 3 })) || []
  const summary = []
  for (const job of jobs) summary.push(await runJob(job, admin, env, providers, started, budgetMs, now))
  return summary
}
