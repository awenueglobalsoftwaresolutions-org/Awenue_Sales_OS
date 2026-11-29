import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarRange, CheckCircle2, CreditCard, Plus, Receipt, RefreshCw, Repeat } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../contexts/AuthContext'
import { useFetch } from '../../hooks/useFetch'
import { friendlyError } from '../../lib/errors'
import { fmtDay, fmtMoney } from '../../lib/format'
import { listOrganizationOptions, listProjectOptions } from '../../services/lookups'
import { listCatalogueServices, listServicePlans, listServiceProviders } from '../../services/settings'
import {
  approveSubscriptionPriceChange,
  generateCustomPeriodInvoice,
  generateSubscriptionInvoice,
  listCustomBillingPeriods,
  listProviderPayments,
  listSubscriptions,
  recordProviderPayment,
  saveCustomBillingPeriod,
  saveSubscription,
} from '../../services/subscriptions'
import Gate from '../../components/layout/Gate'
import PageHeader from '../../components/common/PageHeader'
import Badge from '../../components/common/Badge'
import Modal from '../../components/common/Modal'
import Spinner from '../../components/common/Spinner'
import ErrorState from '../../components/common/ErrorState'

const STATUS_TONE = { active: 'green', paused: 'amber', cancelled: 'red', expired: 'gray', pending_renewal: 'blue' }
const PAY_TONE = { paid: 'green', invoiced: 'blue', unpaid: 'amber', overdue: 'red' }
const label = (s = '') => s.replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())

function SubscriptionModal({ value, orgs, projects, services, providers, plans, onClose, onSave }) {
  const [form, setForm] = useState(() => ({
    organization_id: value?.organization_id || orgs[0]?.id || '',
    project_id: value?.project_id || '',
    service_id: value?.service_id || services[0]?.id || '',
    provider_id: value?.provider_id || '',
    plan_id: value?.plan_id || '',
    setup_fee: value?.setup_fee ?? '0',
    provider_cost: value?.provider_cost ?? '0',
    pricing_method: value?.pricing_method || 'cost_plus_percent',
    margin_value: value?.margin_value ?? '0',
    agreed_client_price: value?.agreed_client_price ?? '0',
    currency: value?.currency || 'INR',
    tax_rate: value?.tax_rate ?? '18',
    billing_cycle: value?.billing_cycle || 'monthly',
    start_date: value?.start_date || new Date().toISOString().slice(0, 10),
    next_billing_date: value?.next_billing_date || new Date().toISOString().slice(0, 10),
    renewal_date: value?.renewal_date || '',
    status: value?.status || 'active',
    provider_payment_status: value?.provider_payment_status || 'unpaid',
    client_payment_status: value?.client_payment_status || 'unpaid',
    notes: value?.notes || '',
  }))
  const [busy, setBusy] = useState(false)

  const recomputeClientPrice = (next) => {
    const cost = Number(next.provider_cost) || 0
    const margin = Number(next.margin_value) || 0
    if (next.pricing_method === 'actual_cost') return String(cost)
    if (next.pricing_method === 'cost_plus_fixed') return String((cost + margin).toFixed(2))
    if (next.pricing_method === 'cost_plus_percent') return String((cost * (1 + margin / 100)).toFixed(2))
    return next.agreed_client_price
  }

  const set = (k) => (e) => {
    const v = e.target.value
    setForm((f) => {
      const next = { ...f, [k]: v }
      if (['provider_cost', 'pricing_method', 'margin_value'].includes(k) && next.pricing_method !== 'custom_price') {
        next.agreed_client_price = recomputeClientPrice(next)
      }
      if (k === 'plan_id' && v) {
        const pl = plans.find((p) => p.id === v)
        if (pl) {
          next.provider_id = pl.provider_id
          next.provider_cost = String(pl.procurement_cost ?? 0)
          next.setup_fee = String(pl.one_time_setup_charge ?? 0)
          next.currency = pl.currency || next.currency
          next.tax_rate = String(pl.tax_rate ?? next.tax_rate)
          next.billing_cycle = pl.billing_cycle === 'one_time' ? 'monthly' : pl.billing_cycle
          next.agreed_client_price = pl.selling_price != null ? String(pl.selling_price) : recomputeClientPrice(next)
        }
      }
      return next
    })
  }

  const servicePlans = plans.filter((p) => p.service_id === form.service_id)
  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      await onSave({
        ...form,
        project_id: form.project_id || null,
        provider_id: form.provider_id || null,
        plan_id: form.plan_id || null,
        renewal_date: form.renewal_date || null,
        setup_fee: Number(form.setup_fee) || 0,
        provider_cost: Number(form.provider_cost) || 0,
        margin_value: Number(form.margin_value) || 0,
        agreed_client_price: Number(form.agreed_client_price) || 0,
        tax_rate: Number(form.tax_rate) || 0,
      })
      onClose()
    } catch (err) {
      toast.error(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open title={value?.id ? 'Edit subscription' : 'New client subscription'} onClose={onClose} size="xl">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className="label">Client *</span><select className="input" required value={form.organization_id} onChange={set('organization_id')}>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          <label className="block"><span className="label">Project</span><select className="input" value={form.project_id} onChange={set('project_id')}><option value="">None</option>{projects.filter((p) => !form.organization_id || p.organization_id === form.organization_id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className="block"><span className="label">Service *</span><select className="input" required value={form.service_id} onChange={set('service_id')}>{services.map((s) => <option key={s.id} value={s.id}>{s.name} ({label(s.kind)})</option>)}</select></label>
          <label className="block"><span className="label">Provider plan (for third-party)</span><select className="input" value={form.plan_id} onChange={set('plan_id')}><option value="">None / Custom</option>{servicePlans.map((p) => <option key={p.id} value={p.id}>{p.provider?.name || ''} · {p.plan_name}</option>)}</select></label>
          <label className="block"><span className="label">Provider</span><select className="input" value={form.provider_id} onChange={set('provider_id')}><option value="">None</option>{providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className="block"><span className="label">Billing cycle</span><select className="input" value={form.billing_cycle} onChange={set('billing_cycle')}>{['monthly', 'quarterly', 'half_yearly', 'yearly', 'usage_based', 'custom'].map((c) => <option key={c} value={c}>{label(c)}</option>)}</select></label>
          <label className="block"><span className="label">Provider cost (internal)</span><input type="number" step="0.01" min="0" className="input" value={form.provider_cost} onChange={set('provider_cost')} /></label>
          <label className="block"><span className="label">Client pricing option</span><select className="input" value={form.pricing_method} onChange={set('pricing_method')}>
            <option value="actual_cost">Option 1: Actual Provider Cost</option>
            <option value="cost_plus_fixed">Option 2: Provider Cost + Fixed Margin</option>
            <option value="cost_plus_percent">Option 2: Provider Cost + % Margin</option>
            <option value="custom_price">Option 2: Custom Client Selling Price</option>
          </select></label>
          {['cost_plus_fixed', 'cost_plus_percent'].includes(form.pricing_method) && (
            <label className="block"><span className="label">{form.pricing_method === 'cost_plus_percent' ? 'Margin (%)' : 'Fixed Margin'}</span><input type="number" step="0.01" min="0" className="input" value={form.margin_value} onChange={set('margin_value')} /></label>
          )}
          <label className="block"><span className="label">Agreed client recurring price *</span><input type="number" step="0.01" min="0" required className="input" value={form.agreed_client_price} onChange={set('agreed_client_price')} /></label>
          <label className="block"><span className="label">One-time setup fee</span><input type="number" step="0.01" min="0" className="input" value={form.setup_fee} onChange={set('setup_fee')} /></label>
          <label className="block"><span className="label">Tax rate (%)</span><input type="number" step="0.01" min="0" max="100" className="input" value={form.tax_rate} onChange={set('tax_rate')} /></label>
          <label className="block"><span className="label">Start date</span><input type="date" required className="input" value={form.start_date} onChange={set('start_date')} /></label>
          <label className="block"><span className="label">Next billing date</span><input type="date" required className="input" value={form.next_billing_date} onChange={set('next_billing_date')} /></label>
          <label className="block"><span className="label">Renewal date</span><input type="date" className="input" value={form.renewal_date} onChange={set('renewal_date')} /></label>
          <label className="block"><span className="label">Subscription status</span><select className="input" value={form.status} onChange={set('status')}>{['active', 'paused', 'cancelled', 'expired', 'pending_renewal'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
          <label className="block"><span className="label">Provider payment status</span><select className="input" value={form.provider_payment_status} onChange={set('provider_payment_status')}>{['unpaid', 'paid', 'overdue'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
          <label className="block"><span className="label">Client payment status</span><select className="input" value={form.client_payment_status} onChange={set('client_payment_status')}>{['unpaid', 'invoiced', 'paid', 'overdue'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
          <label className="block sm:col-span-2"><span className="label">Notes</span><textarea rows={2} className="input" value={form.notes} onChange={set('notes')} /></label>
        </div>
        <div className="flex justify-end gap-2 border-t border-ink-100 pt-4">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save subscription'}</button>
        </div>
      </form>
    </Modal>
  )
}

function ProviderPaymentModal({ sub, onClose, onSave }) {
  const [form, setForm] = useState({ amount: String(sub.provider_cost || 0), currency: sub.currency || 'INR', paid_on: new Date().toISOString().slice(0, 10), payment_method: 'card', reference: '', receipt_url: '', notes: '' })
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const submit = async (e) => {
    e.preventDefault(); setBusy(true)
    try { await onSave({ ...form, subscription_id: sub.id, amount: Number(form.amount) }); onClose() }
    catch (err) { toast.error(friendlyError(err)) } finally { setBusy(false) }
  }
  return (
    <Modal open title="Record provider payment" onClose={onClose} size="sm">
      <form onSubmit={submit} className="space-y-3">
        <p className="text-xs text-ink-500">Tracks Awenue&apos;s payment to the third-party provider independently from client invoices.</p>
        <label className="block"><span className="label">Amount ({form.currency})</span><input type="number" step="0.01" min="0.01" required className="input" value={form.amount} onChange={set('amount')} /></label>
        <label className="block"><span className="label">Paid on</span><input type="date" required className="input" value={form.paid_on} onChange={set('paid_on')} /></label>
        <label className="block"><span className="label">Method</span><input className="input" value={form.payment_method} onChange={set('payment_method')} /></label>
        <label className="block"><span className="label">Reference / Invoice #</span><input className="input" value={form.reference} onChange={set('reference')} /></label>
        <label className="block"><span className="label">Provider receipt URL</span><input type="url" className="input" placeholder="https://" value={form.receipt_url} onChange={set('receipt_url')} /></label>
        <div className="flex justify-end gap-2 pt-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</button></div>
      </form>
    </Modal>
  )
}

function CustomPeriodModal({ orgs, projects, services, subs, onClose, onSave }) {
  const [form, setForm] = useState({ organization_id: orgs[0]?.id || '', project_id: '', subscription_id: '', service_id: '', billing_start_date: '', billing_end_date: '', billing_description: '', billing_mode: 'one_time', amount: '', discount_type: 'percent', discount_value: '0', tax_rate: '18', currency: 'INR' })
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const submit = async (e) => {
    e.preventDefault(); setBusy(true)
    try {
      await onSave({ ...form, project_id: form.project_id || null, subscription_id: form.subscription_id || null, service_id: form.service_id || null, amount: Number(form.amount) || 0, discount_value: Number(form.discount_value) || 0, tax_rate: Number(form.tax_rate) || 0 })
      onClose()
    } catch (err) { toast.error(friendlyError(err)) } finally { setBusy(false) }
  }
  return (
    <Modal open title="New custom billing period" onClose={onClose} size="lg">
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className="label">Client *</span><select className="input" required value={form.organization_id} onChange={set('organization_id')}>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          <label className="block"><span className="label">Project</span><select className="input" value={form.project_id} onChange={set('project_id')}><option value="">None</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className="block"><span className="label">Related subscription</span><select className="input" value={form.subscription_id} onChange={set('subscription_id')}><option value="">None</option>{subs.map((s) => <option key={s.id} value={s.id}>{s.organization?.name} · {s.service?.name}</option>)}</select></label>
          <label className="block"><span className="label">Service</span><select className="input" value={form.service_id} onChange={set('service_id')}><option value="">None</option>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label className="block"><span className="label">Billing start date *</span><input type="date" required className="input" value={form.billing_start_date} onChange={set('billing_start_date')} /></label>
          <label className="block"><span className="label">Billing end date *</span><input type="date" required className="input" value={form.billing_end_date} onChange={set('billing_end_date')} /></label>
          <label className="block sm:col-span-2"><span className="label">Billing description *</span><input required className="input" value={form.billing_description} onChange={set('billing_description')} placeholder="e.g. Prorated cloud hosting & maintenance" /></label>
          <label className="block"><span className="label">Amount *</span><input type="number" step="0.01" min="0" required className="input" value={form.amount} onChange={set('amount')} /></label>
          <label className="block"><span className="label">Tax rate (%)</span><input type="number" step="0.01" min="0" max="100" className="input" value={form.tax_rate} onChange={set('tax_rate')} /></label>
        </div>
        <div className="flex justify-end gap-2 pt-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save period'}</button></div>
      </form>
    </Modal>
  )
}

export default function SubscriptionsPage() {
  const { profile, can } = useAuth()
  const navigate = useNavigate()
  const editable = can('subscriptions.manage')
  const [tab, setTab] = useState('subscriptions')
  const [statusFilter, setStatusFilter] = useState('all')
  const [editingSub, setEditingSub] = useState(null)
  const [payingSub, setPayingSub] = useState(null)
  const [addingCustom, setAddingCustom] = useState(false)

  const subs = useFetch(() => listSubscriptions(editable), [editable])
  const payments = useFetch(() => (editable ? listProviderPayments() : Promise.resolve([])), [editable])
  const customPeriods = useFetch(listCustomBillingPeriods, [])
  const orgs = useFetch(listOrganizationOptions, [])
  const projects = useFetch(listProjectOptions, [])
  const services = useFetch(() => listCatalogueServices(editable), [editable])
  const providers = useFetch(() => listServiceProviders(editable), [editable])
  const plans = useFetch(() => listServicePlans(editable), [editable])

  const reloadAll = () => { subs.reload(); payments.reload(); customPeriods.reload() }
  const visibleSubs = useMemo(() => (subs.data || []).filter((s) => statusFilter === 'all' || s.status === statusFilter), [subs.data, statusFilter])

  const handleGenerateInvoice = async (subId) => {
    try {
      const invId = await generateSubscriptionInvoice(subId)
      toast.success('Recurring draft invoice generated')
      reloadAll()
      navigate(`/invoices/${invId}`)
    } catch (e) { toast.error(friendlyError(e)) }
  }

  return (
    <Gate perm="subscriptions.view">
      <div className="w-full space-y-5 animate-fade-up">
        <PageHeader
          title="Subscriptions & Recurring Billing"
          subtitle="Manage third-party plans, client pricing margins, provider payments, and custom billing periods."
          icon={Repeat}
          actions={editable && (
            <div className="flex gap-2">
              <button className="btn-outline" onClick={() => setAddingCustom(true)}><CalendarRange className="h-4 w-4" />Custom period</button>
              <button className="btn-primary" onClick={() => setEditingSub({})}><Plus className="h-4 w-4" />New subscription</button>
            </div>
          )}
        />

        <div className="flex gap-1 overflow-x-auto rounded-xl border border-ink-100 bg-white p-1.5" role="tablist">
          {[['subscriptions', 'Subscriptions'], ...(editable ? [['provider_payments', 'Provider Payments']] : []), ['custom_periods', 'Custom Billing Periods']].map(([k, lbl]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium ${tab === k ? 'bg-brand-50 text-brand-700' : 'text-ink-600 hover:bg-ink-50'}`}>{lbl}</button>
          ))}
        </div>

        {tab === 'subscriptions' && (
          <section className="rounded-xl border border-ink-100 bg-white shadow-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-100 p-4">
              <div className="flex flex-wrap gap-1.5">
                {['all', 'active', 'paused', 'pending_renewal', 'expired', 'cancelled'].map((st) => (
                  <button key={st} onClick={() => setStatusFilter(st)}
                    className={`rounded-full px-3 py-1 text-xs font-medium ${statusFilter === st ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-600 hover:bg-ink-200'}`}>
                    {st === 'all' ? 'All' : label(st)}
                  </button>
                ))}
              </div>
            </div>
            {subs.loading && !subs.data ? <Spinner className="py-10" /> : subs.error ? <ErrorState message={subs.error} onRetry={subs.reload} /> : !visibleSubs.length ? (
              <p className="p-10 text-center text-sm text-ink-500">No subscriptions found.</p>
            ) : (
              <div className="divide-y divide-ink-100">
                {visibleSubs.map((s) => (
                  <div key={s.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink-900">{s.organization?.name || 'Client'}</span>
                        <span className="text-ink-400">·</span>
                        <span className="text-sm font-medium text-brand-700">{s.service?.name || 'Service'}{s.plan?.plan_name ? ` — ${s.plan.plan_name}` : ''}</span>
                        <Badge tone={STATUS_TONE[s.status] || 'gray'}>{label(s.status)}</Badge>
                        <Badge tone={PAY_TONE[s.client_payment_status] || 'gray'}>Client: {label(s.client_payment_status)}</Badge>
                        {editable && <Badge tone={PAY_TONE[s.provider_payment_status] || 'gray'}>Provider: {label(s.provider_payment_status)}</Badge>}
                      </div>
                      <p className="text-xs text-ink-500">
                        Client rate: <strong className="text-ink-800">{fmtMoney(s.agreed_client_price, s.currency)}</strong> / {label(s.billing_cycle)}
                        {Number(s.setup_fee) > 0 && ` · Setup: ${fmtMoney(s.setup_fee, s.currency)} (${s.setup_fee_billed ? 'billed' : 'pending'})`}
                        {editable && ` · Internal cost: ${fmtMoney(s.provider_cost, s.currency)}`}
                        {` · Next billing: ${fmtDay(s.next_billing_date)}`}
                      </p>
                      {editable && s.price_change_status === 'pending_approval' && (
                        <div className="mt-1 inline-flex items-center gap-2 rounded-lg bg-amber-50 px-2.5 py-1 text-xs text-amber-800">
                          <span>Pending price update: Client {fmtMoney(s.pending_client_price, s.currency)}</span>
                          <button className="font-semibold underline" onClick={() => approveSubscriptionPriceChange(s.id, true).then(() => { toast.success('Price change approved'); reloadAll() })}>Approve</button>
                          <button className="text-red-700 underline" onClick={() => approveSubscriptionPriceChange(s.id, false).then(() => { toast.success('Price change rejected'); reloadAll() })}>Reject</button>
                        </div>
                      )}
                    </div>
                    {editable && (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {s.status === 'active' && (
                          <button className="btn-primary !py-1.5 text-xs" onClick={() => handleGenerateInvoice(s.id)}><Receipt className="h-3.5 w-3.5" />Generate invoice</button>
                        )}
                        <button className="btn-outline !py-1.5 text-xs" onClick={() => setPayingSub(s)}><CreditCard className="h-3.5 w-3.5" />Pay provider</button>
                        <button className="btn-ghost !py-1.5 text-xs" onClick={() => setEditingSub(s)}>Edit</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {tab === 'provider_payments' && editable && (
          <section className="rounded-xl border border-ink-100 bg-white shadow-card overflow-hidden">
            {payments.loading && !payments.data ? <Spinner className="py-10" /> : !payments.data?.length ? (
              <p className="p-10 text-center text-sm text-ink-500">No provider payments recorded yet.</p>
            ) : (
              <div className="divide-y divide-ink-100">
                {payments.data.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                    <div>
                      <p className="font-medium text-ink-900">{p.subscription?.organization?.name} · {p.subscription?.service?.name}</p>
                      <p className="text-xs text-ink-500">{fmtDay(p.paid_on)} · {p.payment_method || '—'}{p.reference ? ` · Ref: ${p.reference}` : ''}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold text-ink-900">{fmtMoney(p.amount, p.currency)}</p>
                      {p.receipt_url && <a href={p.receipt_url} target="_blank" rel="noreferrer" className="text-xs text-brand-700 underline">Receipt</a>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {tab === 'custom_periods' && (
          <section className="rounded-xl border border-ink-100 bg-white shadow-card overflow-hidden">
            {customPeriods.loading && !customPeriods.data ? <Spinner className="py-10" /> : !customPeriods.data?.length ? (
              <p className="p-10 text-center text-sm text-ink-500">No custom billing periods yet.</p>
            ) : (
              <div className="divide-y divide-ink-100">
                {customPeriods.data.map((cp) => (
                  <div key={cp.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-ink-900">{cp.organization?.name}</span>
                        <Badge tone={cp.status === 'invoiced' ? 'green' : cp.status === 'cancelled' ? 'gray' : 'amber'}>{label(cp.status)}</Badge>
                      </div>
                      <p className="text-xs text-ink-600 mt-0.5">{cp.billing_description}</p>
                      <p className="text-xs text-ink-400 mt-0.5">{fmtDay(cp.billing_start_date)} → {fmtDay(cp.billing_end_date)} · {fmtMoney(cp.amount, cp.currency)}</p>
                    </div>
                    {editable && cp.status === 'pending' && (
                      <button className="btn-primary !py-1.5 text-xs" onClick={() => generateCustomPeriodInvoice(cp.id).then((invId) => { toast.success('Draft invoice generated'); reloadAll(); navigate(`/invoices/${invId}`) }).catch((e) => toast.error(friendlyError(e)))}>
                        <RefreshCw className="h-3.5 w-3.5" />Generate invoice
                      </button>
                    )}
                    {cp.invoice_id && (
                      <button className="btn-outline !py-1.5 text-xs" onClick={() => navigate(`/invoices/${cp.invoice_id}`)}><CheckCircle2 className="h-3.5 w-3.5" />View invoice</button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {editingSub && <SubscriptionModal value={editingSub} orgs={orgs.data || []} projects={projects.data || []} services={services.data || []} providers={providers.data || []} plans={plans.data || []} onClose={() => setEditingSub(null)} onSave={(v) => saveSubscription(v, editingSub.id, profile.workspace_id, profile.id).then(() => { toast.success('Subscription saved'); reloadAll() })} />}
        {payingSub && <ProviderPaymentModal sub={payingSub} onClose={() => setPayingSub(null)} onSave={(v) => recordProviderPayment(v, profile.workspace_id, profile.id).then(() => { toast.success('Provider payment recorded'); reloadAll() })} />}
        {addingCustom && <CustomPeriodModal orgs={orgs.data || []} projects={projects.data || []} services={services.data || []} subs={subs.data || []} onClose={() => setAddingCustom(false)} onSave={(v) => saveCustomBillingPeriod(v, null, profile.workspace_id, profile.id).then(() => { toast.success('Custom billing period saved'); reloadAll() })} />}
      </div>
    </Gate>
  )
}
