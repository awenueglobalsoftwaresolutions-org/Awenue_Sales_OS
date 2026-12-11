import { supabase } from '../lib/supabase'
import { format, startOfMonth } from 'date-fns'
import { OPEN_TASK_STATUSES } from '../constants/options'

export async function getDashboardStats() {
  const monthStart = format(startOfMonth(new Date()), 'yyyy-MM-dd')
  const { data, error } = await supabase.rpc('dashboard_stats', {
    p_today: format(new Date(), 'yyyy-MM-dd'),
    p_month_start: monthStart,
  })
  if (error) throw error
  if (data && (!data.deals_by_stage || data.deals_by_stage.length === 0)) {
    const { data: leadRows } = await supabase.from('leads').select('status,estimated_budget').limit(1000)
    if (leadRows?.length) {
      const stageMap = new Map()
      for (const l of leadRows) {
        const st = l.status || 'new'
        const cur = stageMap.get(st) || { stage: st, count: 0, value: 0 }
        cur.count += 1
        cur.value += Number(l.estimated_budget) || 0
        stageMap.set(st, cur)
      }
      data.deals_by_stage = [...stageMap.values()]
    }
  }
  return data
}

export async function listRecentLeads() {
  const { data, error } = await supabase
    .from('leads')
    .select('id,lead_number,first_name,last_name,status,created_at')
    .order('created_at', { ascending: false })
    .limit(6)
  if (error) throw error
  return data || []
}

export async function listUpcomingTasks() {
  const { data, error } = await supabase.from('tasks').select('id,title,due_date,due_time,priority,status')
    .in('status', OPEN_TASK_STATUSES).not('due_date', 'is', null).order('due_date', { ascending: true }).order('due_time', { ascending: true, nullsFirst: false }).limit(6)
  if (error) throw error
  return data
}

export async function listRecentActivities() {
  const { data, error } = await supabase.from('activities').select('*, user:profiles(full_name)').order('created_at', { ascending: false }).limit(8)
  if (error) throw error
  return data
}

export async function getLeadSourceBreakdown() {
  const { data: rows, error } = await supabase.from('leads').select('source,status').limit(1000)
  if (error) throw error
  const byStatus = {}
  const sourceMap = new Map()
  for (const r of rows || []) {
    const src = (r.source || 'manual').trim().toLowerCase()
    sourceMap.set(src, (sourceMap.get(src) || 0) + 1)
    const st = (r.status || 'new').trim().toLowerCase()
    byStatus[st] = (byStatus[st] || 0) + 1
  }
  const bySource = [...sourceMap.entries()].map(([source, count]) => ({ source, count }))
  const total = (rows || []).length
  return { total, bySource, byStatus }
}
