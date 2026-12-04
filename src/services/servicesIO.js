import { supabase } from '../lib/supabase'
import { clean } from '../lib/query'

// Saves the rows the review marked ready. Each one is a new catalogue entry; existing entries are never changed here.
export async function saveNewServices(values, workspaceId, userId) {
  const payload = values.map((v) => ({ ...clean(v), keywords: v.keywords || [], workspace_id: workspaceId, updated_by: userId }))
  if (!payload.length) return 0
  const { error } = await supabase.from('services').insert(payload)
  if (error) throw error
  return payload.length
}
export async function catalogueNames() {
  const { data, error } = await supabase.from('services').select('name')
  if (error) throw error
  return (data || []).map((r) => r.name)
}
