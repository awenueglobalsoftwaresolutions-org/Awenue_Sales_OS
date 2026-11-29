import { supabase } from '../lib/supabase'

const run = async (q) => { const { data, error } = await q; if (error) throw error; return data }

export const getActiveTemplate = () => run(supabase.rpc('get_active_template'))
export const listTemplateVersions = () => run(supabase.from('invoice_template_versions')
  .select('id,version_no,name,status,config,created_at,activated_at,created_by:profiles!invoice_template_versions_created_by_fkey(full_name),activated_by:profiles!invoice_template_versions_activated_by_fkey(full_name)')
  .order('version_no', { ascending: false }))
export const saveTemplateDraft = (name, config, id = null) => run(supabase.rpc('save_template_draft', { p_name: name, p_config: config, p_id: id }))
export const activateTemplateVersion = (id) => run(supabase.rpc('activate_template_version', { p_id: id }))
