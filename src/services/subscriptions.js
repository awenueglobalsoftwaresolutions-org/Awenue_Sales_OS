import { supabase } from '../lib/supabase'
import { clean, mustAffect } from '../lib/query'

const rows = async (q) => { const { data, error } = await q; if (error) throw error; return data }
const ok = ({ error }) => { if (error) throw error }

export const listSubscriptions = (canManage = false) =>
  canManage
    ? rows(
        supabase
          .from('client_subscriptions')
          .select('*, organization:organizations(id,name), project:projects(id,name), service:services(id,name,kind), provider:service_providers(id,name), plan:service_plans(id,plan_name)')
          .order('next_billing_date', { ascending: true }),
      )
    : rows(
        supabase
          .from('client_subscription_public')
          .select('*')
          .order('next_billing_date', { ascending: true }),
      )

export const saveSubscription = (values, id, workspaceId, userId) => {
  const keys = [
    'organization_id', 'project_id', 'service_id', 'provider_id', 'plan_id',
    'setup_fee', 'provider_cost', 'pricing_method', 'margin_value', 'agreed_client_price',
    'currency', 'tax_rate', 'billing_cycle', 'start_date', 'next_billing_date', 'renewal_date',
    'status', 'provider_payment_status', 'client_payment_status', 'notes',
  ]
  const row = clean(Object.fromEntries(keys.map((k) => [k, values[k]])))
  return id
    ? mustAffect(supabase.from('client_subscriptions').update(row).eq('id', id))
    : supabase.from('client_subscriptions').insert({ ...row, workspace_id: workspaceId, created_by: userId }).then(ok)
}

export const generateSubscriptionInvoice = async (subscriptionId, periodStart = null, periodEnd = null) => {
  const { data, error } = await supabase.rpc('generate_subscription_invoice', {
    p_subscription_id: subscriptionId,
    p_period_start: periodStart,
    p_period_end: periodEnd,
  })
  if (error) throw error
  return data
}

export const approveSubscriptionPriceChange = async (subscriptionId, approve) => {
  const { error } = await supabase.rpc('approve_subscription_price_change', {
    p_subscription_id: subscriptionId,
    p_approve: approve,
  })
  if (error) throw error
}

export const listProviderPayments = (subscriptionId = null) => {
  let q = supabase
    .from('provider_payments')
    .select('*, subscription:client_subscriptions(id, organization:organizations(name), service:services(name))')
    .order('paid_on', { ascending: false })
  if (subscriptionId) q = q.eq('subscription_id', subscriptionId)
  return rows(q)
}

export const recordProviderPayment = (values, workspaceId, userId) =>
  supabase.from('provider_payments').insert({ ...clean(values), workspace_id: workspaceId, created_by: userId }).then(ok)

export const listCustomBillingPeriods = () =>
  rows(
    supabase
      .from('custom_billing_periods')
      .select('*, organization:organizations(id,name), project:projects(id,name), service:services(id,name)')
      .order('billing_start_date', { ascending: false }),
  )

export const saveCustomBillingPeriod = (values, id, workspaceId, userId) => {
  const row = clean(values)
  return id
    ? mustAffect(supabase.from('custom_billing_periods').update(row).eq('id', id))
    : supabase.from('custom_billing_periods').insert({ ...row, workspace_id: workspaceId, created_by: userId }).then(ok)
}

export const generateCustomPeriodInvoice = async (periodId) => {
  const { data, error } = await supabase.rpc('generate_custom_period_invoice', { p_period_id: periodId })
  if (error) throw error
  return data
}
