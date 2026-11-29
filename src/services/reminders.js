import { supabase } from '../lib/supabase'
import { clean, mustAffect } from '../lib/query'

const rows = async (q) => { const { data, error } = await q; if (error) throw error; return data }
const ok = ({ error }) => { if (error) throw error }

export const listMaintenanceReminders = () =>
  rows(
    supabase
      .from('maintenance_reminders')
      .select('*, organization:organizations(id,name), project:projects(id,name), service:services(id,name), assignee:profiles!maintenance_reminders_assigned_to_fkey(id,full_name)')
      .order('due_date', { ascending: true }),
  )

export const saveMaintenanceReminder = (values, id, workspaceId, userId) => {
  const row = clean(values)
  return id
    ? mustAffect(supabase.from('maintenance_reminders').update(row).eq('id', id))
    : supabase.from('maintenance_reminders').insert({ ...row, workspace_id: workspaceId, created_by: userId }).then(ok)
}

export const completeMaintenanceReminder = async (reminder, notes, workspaceId, userId) => {
  await mustAffect(
    supabase
      .from('maintenance_reminders')
      .update({ status: 'completed', last_completed_at: new Date().toISOString() })
      .eq('id', reminder.id),
  )
  await supabase
    .from('maintenance_reminder_logs')
    .insert({ workspace_id: workspaceId, reminder_id: reminder.id, completed_by: userId, notes: notes || null })
    .then(ok)
}

export const listMaintenanceLogs = (reminderId) =>
  rows(
    supabase
      .from('maintenance_reminder_logs')
      .select('*, actor:profiles!maintenance_reminder_logs_completed_by_fkey(full_name)')
      .eq('reminder_id', reminderId)
      .order('completed_at', { ascending: false }),
  )

export const listBillingReminders = () =>
  rows(
    supabase
      .from('billing_reminders')
      .select('*, organization:organizations(id,name), invoice:invoices(id,invoice_number), service:services(id,name), assignee:profiles!billing_reminders_assigned_to_fkey(id,full_name)')
      .order('due_date', { ascending: true }),
  )

export const saveBillingReminder = (values, id, workspaceId, userId) => {
  const row = clean(values)
  return id
    ? mustAffect(supabase.from('billing_reminders').update(row).eq('id', id))
    : supabase.from('billing_reminders').insert({ ...row, workspace_id: workspaceId, created_by: userId }).then(ok)
}

export const listAutomationJobRuns = () =>
  rows(supabase.from('automation_job_runs').select('*').order('started_at', { ascending: false }).limit(30))

export const runScheduledBillingAndReminders = async () => {
  const { data, error } = await supabase.rpc('run_scheduled_billing_and_reminders')
  if (error) throw error
  return data
}
