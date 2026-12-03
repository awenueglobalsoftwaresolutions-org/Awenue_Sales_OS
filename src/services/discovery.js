import { supabase } from '../lib/supabase'

// Providers and the connectors built on the server. Only a provider with a connector can run a search.
export const DISCOVERY_PROVIDERS = [
  { key: 'apollo', label: 'Apollo', connected: true },
  { key: 'hunter', label: 'Hunter', connected: false },
  { key: 'prospeo', label: 'Prospeo', connected: false },
  { key: 'people_data_labs', label: 'People Data Labs', connected: false },
]
export const COMPANY_SIZE_OPTIONS = ['1-10', '11-50', '51-200', '201-500', '501-1000', '1000+']
export const JOB_STATUS = { queued: ['Queued', 'gray'], running: ['Running', 'blue'], completed: ['Completed', 'green'], failed: ['Failed', 'red'], cancelled: ['Cancelled', 'gray'] }

const run = async (q) => { const { data, error } = await q; if (error) throw error; return data }

export const listProviders = () => run(supabase.from('lead_discovery_providers').select('key,enabled,credit_limit,credits_used').order('key'))
export const listDiscoveryJobs = () => run(supabase.from('lead_discovery_jobs')
  .select('id,provider,params,requested_count,status,records_found,imported,rejected,duplicates,credits_used,error_message,created_at,finished_at,requested_by:profiles(full_name)')
  .order('created_at', { ascending: false }).limit(25))
export const listJobResults = (jobId) => run(supabase.from('lead_discovery_results')
  .select('id,provider_ref,status,reason,lead_id,lead:leads(first_name,last_name)').eq('job_id', jobId).order('id').limit(200))

export async function setProvider(key, enabled, creditLimit) {
  const { error } = await supabase.rpc('set_discovery_provider', { p_key: key, p_enabled: enabled, p_credit_limit: creditLimit })
  if (error) throw error
}
export async function startSearch({ provider, count, params }) {
  const { data, error } = await supabase.rpc('create_discovery_job', { p_provider: provider, p_params: params, p_count: count })
  if (error) throw error
  return data
}
export async function cancelSearch(id) {
  const { error } = await supabase.rpc('cancel_discovery_job', { p_id: id })
  if (error) throw error
}
