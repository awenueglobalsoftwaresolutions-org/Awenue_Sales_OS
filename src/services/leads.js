import { supabase } from '../lib/supabase'
import { clean, pageRange, searchFilter, cleanTerm, mustAffect } from '../lib/query'
import { createActivity } from './activities'
import { syncLeadStatusToWebsite } from './websiteSync'
import { LEAD_STATUSES, labelOf } from '../constants/options'

export const LEAD_FIELDS = ['first_name', 'last_name', 'job_title', 'email', 'phone', 'organization_id', 'website', 'industry', 'country', 'state', 'city',
  'source', 'interested_service', 'status', 'priority', 'assigned_to', 'estimated_budget', 'notes', 'decision_maker', 'business_relevance', 'potential_opportunity', 'qualification_notes']
const SELECT = '*, organization:organizations(id,name), assignee:profiles!leads_assigned_to_fkey(id,full_name)'

export async function listLeads({ page, pageSize, search, filters, sort }) {
  let q = supabase.from('leads').select(SELECT, { count: 'exact' })
  if (search) q = q.or(searchFilter(search, ['first_name', 'last_name', 'email', 'phone', 'job_title']))
  if (filters.status) q = q.eq('status', filters.status)
  if (filters.source) q = q.eq('source', filters.source)
  if (filters.interested_service) q = q.eq('interested_service', filters.interested_service)
  if (filters.country) q = q.ilike('country', `%${cleanTerm(filters.country)}%`)
  const [from, to] = pageRange(page, pageSize)
  const { data, error, count } = await q.order(sort.key, { ascending: sort.dir === 'asc' }).order('created_at', { ascending: false }).range(from, to)
  if (error) throw error
  return { rows: data, total: count ?? 0 }
}

export async function getLead(id) {
  const { data, error } = await supabase.from('leads').select(SELECT).eq('id', id).maybeSingle()
  if (error) throw error
  return data
}

export async function listLeadsByOrganization(orgId) {
  const { data, error } = await supabase.from('leads').select('id,lead_number,first_name,last_name,status').eq('organization_id', orgId).order('created_at', { ascending: false })
  if (error) throw error
  return data
}

export async function listDealsByOrganization(orgId) {
  const { data, error } = await supabase.from('deals').select('id,title,stage,value,currency').eq('organization_id', orgId).order('created_at', { ascending: false })
  if (error) throw error
  return data
}

async function matchOrCreateContactForLead(lead, profile) {
  const email = lead.email?.trim()?.toLowerCase() || null
  const phone = lead.phone?.trim() || null
  if (!email && !phone && !lead.first_name) return null

  let contactId = null
  if (email) {
    const { data } = await supabase.from('contacts').select('id').eq('workspace_id', profile.workspace_id).ilike('email', email).limit(1).maybeSingle()
    if (data?.id) contactId = data.id
  }
  if (!contactId && phone) {
    const { data } = await supabase.from('contacts').select('id').eq('workspace_id', profile.workspace_id).eq('phone', phone).limit(1).maybeSingle()
    if (data?.id) contactId = data.id
  }

  if (!contactId && (email || phone || lead.first_name)) {
    const { data: created } = await supabase.from('contacts').insert({
      workspace_id: profile.workspace_id,
      first_name: lead.first_name || 'Lead',
      last_name: lead.last_name || '',
      email,
      phone,
      organization_id: lead.organization_id || null,
      assigned_to: lead.assigned_to || profile.id,
      created_by: profile.id,
    }).select('id').single()
    if (created?.id) contactId = created.id
  }

  if (contactId) {
    await supabase.from('leads').update({ converted_contact_id: contactId }).eq('id', lead.id)
  }
  return contactId
}

export async function createLead(values, profile) {
  const { data, error } = await supabase.from('leads')
    .insert({ ...clean(values), workspace_id: profile.workspace_id, created_by: profile.id }).select().single()
  if (error) throw error
  try {
    await matchOrCreateContactForLead(data, profile)
    await createActivity({
      activity_type: 'note',
      title: 'Lead created',
      description: `Source: ${data.source || 'manual'}`,
    }, 'lead_id', data.id, profile)
  } catch (err) {
    console.warn('Lead post-create automation notice:', err?.message)
  }
  return data
}

const statusLabel = (v) => labelOf(LEAD_STATUSES, v)

export async function logStatusChange(lead, newStatus, profile) {
  await createActivity({
    activity_type: 'status_update', title: `Status changed to ${statusLabel(newStatus)}`,
    description: `Previously ${statusLabel(lead.status)}.`,
  }, 'lead_id', lead.id, profile)
}

export async function updateLead(lead, values, profile) {
  await mustAffect(supabase.from('leads').update(clean({ ...values, estimated_budget: values.estimated_budget ?? null })).eq('id', lead.id))
  if (values.status && values.status !== lead.status) await logStatusChange(lead, values.status, profile)
}

export async function deleteLead(id) {
  await mustAffect(supabase.from('leads').delete().eq('id', id))
}

export async function listLeadsForPipeline(filters = {}) {
  let q = supabase.from('leads').select(SELECT)
  if (filters.status) q = q.eq('status', filters.status)
  if (filters.source && filters.source !== 'all') {
    if (filters.source === 'website_project') {
      q = q.eq('source', 'website').not('notes', 'ilike', '%[Website Contact%')
    } else if (filters.source === 'website_contact') {
      q = q.eq('source', 'website').ilike('notes', '%[Website Contact%')
    } else {
      q = q.eq('source', filters.source)
    }
  }
  if (filters.assigned_to) q = q.eq('assigned_to', filters.assigned_to)
  if (filters.interested_service) q = q.eq('interested_service', filters.interested_service)
  if (filters.search) q = q.or(searchFilter(filters.search, ['first_name', 'last_name', 'email', 'phone', 'notes']))
  const { data, error } = await q.order('updated_at', { ascending: false }).limit(1000)
  if (error) throw error
  return data
}

export async function moveLead(lead, newStatus, profile) {
  if (lead.status === newStatus) return
  await mustAffect(supabase.from('leads').update({ status: newStatus, updated_at: new Date().toISOString() }).eq('id', lead.id))
  await logStatusChange(lead, newStatus, profile)
  if (lead.source === 'website') {
    syncLeadStatusToWebsite(lead, newStatus).catch(() => {})
  }
}

export async function convertLead({ leadId, title, value, currency }) {
  // Ensure lead is in qualified status before convert_lead RPC check
  const { data: currentLead } = await supabase.from('leads').select('status').eq('id', leadId).maybeSingle()
  if (currentLead && currentLead.status !== 'qualified' && currentLead.status !== 'converted') {
    await supabase.from('leads').update({ status: 'qualified', updated_at: new Date().toISOString() }).eq('id', leadId)
  }
  const { data, error } = await supabase.rpc('convert_lead', {
    p_lead_id: leadId, p_deal_title: title, p_deal_value: value === '' || value == null ? null : Number(value), p_currency: currency,
  })
  if (error) throw error
  return data
}

export async function getLeadMetrics() {
  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString()
  const [total, newMonth, qualified, converted, followups] = await Promise.all([
    supabase.from('leads').select('id', { count: 'exact', head: true }),
    supabase.from('leads').select('id', { count: 'exact', head: true }).gte('created_at', monthStart),
    supabase.from('leads').select('id', { count: 'exact', head: true }).eq('status', 'qualified'),
    supabase.from('leads').select('id', { count: 'exact', head: true }).eq('status', 'converted'),
    supabase.from('tasks').select('id', { count: 'exact', head: true }).in('status', ['pending', 'in_progress']).not('lead_id', 'is', null),
  ])
  return {
    total: total.count ?? 0,
    newMonth: newMonth.count ?? 0,
    qualified: qualified.count ?? 0,
    converted: converted.count ?? 0,
    followups: followups.count ?? 0,
  }
}

// Lead overview numbers, calculated in the database from the records the signed-in person may see.
export async function getLeadOverview(f = {}) {
  const { data, error } = await supabase.rpc('lead_overview', {
    p_from: f.from || null, p_to: f.to || null, p_source: f.source || null, p_industry: f.industry || null,
    p_city: f.city || null, p_country: f.country || null, p_assigned: f.assigned || null,
    p_status: f.status || null, p_priority: f.priority || null, p_size: f.size || null,
  })
  if (error) throw error
  return data
}
