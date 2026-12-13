import { useMemo, useState } from 'react'
import { Clock3, Download, PackagePlus, Pencil, Plus, Power, Search, Server, SlidersHorizontal, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../contexts/AuthContext'
import { useFetch } from '../../hooks/useFetch'
import { friendlyError } from '../../lib/errors'
import { deleteCatalogueService, listCatalogueServices, listServicePlans, listServicePriceHistory, listServiceProviders, saveCatalogueService, saveServicePlan, saveServiceProvider } from '../../services/settings'
import ConfirmDialog from '../../components/common/ConfirmDialog'
import PageHeader from '../../components/common/PageHeader'
import Badge from '../../components/common/Badge'
import Spinner from '../../components/common/Spinner'
import ErrorState from '../../components/common/ErrorState'
import Modal from '../../components/common/Modal'
import ServicesIOModal from '../../components/services/ServicesIOModal'

const PRICING = ['fixed', 'hourly', 'daily', 'weekly', 'monthly', 'quarterly', 'half_yearly', 'yearly', 'custom']
const PLAN_PRICING = ['fixed', 'variable', 'usage_based', 'custom']
const CYCLES = ['one_time', 'monthly', 'quarterly', 'half_yearly', 'yearly', 'usage_based', 'custom']
const label = (s = '') => s.replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())
const money = (value, currency = 'INR') => value == null ? 'Not set' : new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(value))
const emptyService = { name: '', kind: 'company', category: '', short_description: '', long_description: '', pricing_model: 'fixed', default_price: '', default_tax_rate: '', internal_cost: '', keywords: '', is_active: true }
const emptyPlan = { service_id: '', provider_id: '', plan_name: '', pricing_page_url: '', pricing_model: 'fixed', currency: 'INR', procurement_cost: '0', selling_price: '', one_time_setup_charge: '0', recurring_charge: '0', billing_cycle: 'monthly', usage_notes: '', tax_rate: '0', source_url: '', verification_status: 'unverified', mark_verified_today: false, internal_notes: '', is_active: true }
const toOptionalNumber = (v) => v === '' ? null : Number(v)
const toNumber = (v) => v === '' ? 0 : Number(v)
const input = 'input'
function Field({ label: name, children, className = '' }) { return <label className={`block space-y-1.5 text-sm font-medium text-ink-700 ${className}`}><span>{name}</span>{children}</label> }
function Select({ value, onChange, values, required = false }) { return <select className={input} value={value} onChange={onChange} required={required}>{values.map((v) => <option key={v} value={v}>{label(v)}</option>)}</select> }
function StatusBadge({ value }) { const tone = value === 'current' || value === 'verified' ? 'green' : value === 'outdated' ? 'amber' : 'gray'; return <Badge tone={tone}>{label(value || 'unverified')}</Badge> }

function ServiceModal({ value, onClose, onSave }) {
  const [form, setForm] = useState(() => ({ ...emptyService, ...value, keywords: (value?.keywords || []).join(', '), default_price: value?.default_price ?? '', default_tax_rate: value?.default_tax_rate ?? '', internal_cost: value?.internal_cost ?? '' }))
  const [busy, setBusy] = useState(false)
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
  const submit = async (e) => { e.preventDefault(); setBusy(true); try { await onSave({ ...form, name: form.name.trim(), category: form.category.trim() || null, short_description: form.short_description.trim() || null, long_description: form.long_description.trim() || null, internal_cost: toOptionalNumber(form.internal_cost), default_price: toOptionalNumber(form.default_price), default_tax_rate: toOptionalNumber(form.default_tax_rate), keywords: form.keywords.split(',').map((k) => k.trim()).filter(Boolean) }); onClose() } catch (err) { toast.error(friendlyError(err)) } finally { setBusy(false) } }
  return <Modal open title={value?.id ? 'Edit service' : 'Add service'} onClose={onClose} size="lg"><form className="space-y-4" onSubmit={submit}>
    <div className="grid gap-4 sm:grid-cols-2"><Field label="Service title"><input className={input} required maxLength={120} value={form.name} onChange={set('name')} /></Field><Field label="Type"><Select value={form.kind} onChange={set('kind')} values={['company', 'third_party']} /></Field><Field label="Category"><input className={input} maxLength={80} value={form.category || ''} onChange={set('category')} /></Field><Field label="Pricing model"><Select value={form.pricing_model} onChange={set('pricing_model')} values={PRICING} /></Field>
    <Field label="Short description (used on invoices)" className="sm:col-span-2"><input className={input} maxLength={300} value={form.short_description || ''} onChange={set('short_description')} /></Field><Field label="Long description (internal reference)" className="sm:col-span-2"><textarea className={input} rows={4} maxLength={5000} value={form.long_description || ''} onChange={set('long_description')} /></Field>
    {form.kind === 'company' && <><Field label="Client selling price"><input className={input} type="number" min="0" step="0.01" value={form.default_price} onChange={set('default_price')} /></Field><Field label="Tax rate (%)"><input className={input} type="number" min="0" max="100" step="0.01" value={form.default_tax_rate} onChange={set('default_tax_rate')} /></Field><Field label="Internal cost (private)"><input className={input} type="number" min="0" step="0.01" value={form.internal_cost} onChange={set('internal_cost')} /></Field></>}
    <Field label="Search keywords (comma separated)" className="sm:col-span-2"><input className={input} value={form.keywords} onChange={set('keywords')} placeholder="hosting, deployment, cloud" /></Field>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={set('is_active')} />Available for new invoices</label></div>
    <div className="flex justify-end gap-2 border-t border-ink-100 pt-4"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save service'}</button></div>
  </form></Modal>
}

function ProviderModal({ value, onClose, onSave }) {
  const [form, setForm] = useState({ name: value?.name || '', website: value?.website || '', notes: value?.notes || '', is_active: value?.is_active ?? true })
  const [busy, setBusy] = useState(false)
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
  const submit = async (e) => { e.preventDefault(); setBusy(true); try { await onSave({ ...form, name: form.name.trim(), website: form.website.trim() || null, notes: form.notes.trim() || null }); onClose() } catch (err) { toast.error(friendlyError(err)) } finally { setBusy(false) } }
  return <Modal open title={value?.id ? 'Edit provider' : 'Add provider'} onClose={onClose}><form onSubmit={submit} className="space-y-4"><Field label="Provider name"><input className={input} required maxLength={120} value={form.name} onChange={set('name')} /></Field><Field label="Provider website"><input className={input} type="url" maxLength={300} value={form.website} onChange={set('website')} placeholder="https://" /></Field><Field label="Internal notes"><textarea className={input} rows={3} maxLength={2000} value={form.notes} onChange={set('notes')} /></Field><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={set('is_active')} />Active</label><div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save provider'}</button></div></form></Modal>
}

function PlanModal({ value, services, providers, onClose, onSave }) {
  const [form, setForm] = useState(() => ({ ...emptyPlan, ...value, mark_verified_today: false, service_id: value?.service_id || services[0]?.id || '', provider_id: value?.provider_id || providers[0]?.id || '', selling_price: value?.selling_price ?? '', procurement_cost: value?.procurement_cost ?? '0', recurring_charge: value?.recurring_charge ?? '0', one_time_setup_charge: value?.one_time_setup_charge ?? '0', tax_rate: value?.tax_rate ?? '0' }))
  const [busy, setBusy] = useState(false)
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
  const submit = async (e) => { e.preventDefault(); setBusy(true); try { await onSave({ ...form, procurement_cost: toNumber(form.procurement_cost), selling_price: toOptionalNumber(form.selling_price), recurring_charge: toNumber(form.recurring_charge), one_time_setup_charge: toNumber(form.one_time_setup_charge), tax_rate: toNumber(form.tax_rate), usage_notes: form.usage_notes.trim() || null, pricing_page_url: form.pricing_page_url.trim() || null, source_url: form.source_url.trim() || null, internal_notes: form.internal_notes.trim() || null }); onClose() } catch (err) { toast.error(friendlyError(err)) } finally { setBusy(false) } }
  return <Modal open title={value?.id ? 'Edit provider plan' : 'Add provider plan'} onClose={onClose} size="lg"><form className="space-y-4" onSubmit={submit}><div className="grid gap-4 sm:grid-cols-2">
    <Field label="Third-party service"><select className={input} required value={form.service_id} onChange={set('service_id')}>{services.filter((s) => s.kind === 'third_party').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field><Field label="Provider"><select className={input} required value={form.provider_id} onChange={set('provider_id')}>{providers.filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
    <Field label="Plan name"><input className={input} required maxLength={120} value={form.plan_name} onChange={set('plan_name')} /></Field><Field label="Currency (ISO code)"><input className={input} required minLength={3} maxLength={3} pattern="[A-Z]{3}" value={form.currency} onChange={set('currency')} /></Field>
    <Field label="Pricing model"><Select value={form.pricing_model} onChange={set('pricing_model')} values={PLAN_PRICING} /></Field><Field label="Billing cycle"><Select value={form.billing_cycle} onChange={set('billing_cycle')} values={CYCLES} /></Field>
    <Field label="Provider cost (private)"><input className={input} type="number" min="0" step="0.01" value={form.procurement_cost} onChange={set('procurement_cost')} /></Field><Field label="Client selling price"><input className={input} type="number" min="0" step="0.01" required value={form.selling_price} onChange={set('selling_price')} placeholder="Agreed client price" /></Field>
    <Field label="One-time setup charge"><input className={input} type="number" min="0" step="0.01" value={form.one_time_setup_charge} onChange={set('one_time_setup_charge')} /></Field><Field label="Recurring charge"><input className={input} type="number" min="0" step="0.01" value={form.recurring_charge} onChange={set('recurring_charge')} /></Field>
    <Field label="Tax rate (%)"><input className={input} type="number" min="0" max="100" step="0.01" value={form.tax_rate} onChange={set('tax_rate')} /></Field><Field label="Usage-based charge notes"><input className={input} maxLength={1000} value={form.usage_notes} onChange={set('usage_notes')} /></Field>
    <Field label="Official pricing page"><input className={input} type="url" value={form.pricing_page_url} onChange={set('pricing_page_url')} placeholder="https://" /></Field><Field label="Price source URL"><input className={input} type="url" value={form.source_url} onChange={set('source_url')} placeholder="https://" /></Field>
    <Field label="Current verification"><div className="pt-2"><StatusBadge value={form.verification_status === 'verified' ? (form.last_verified_at && new Date(form.last_verified_at).getTime() < Date.now() - 90 * 86400000 ? 'outdated' : 'current') : 'unverified'} /></div></Field><Field label="Internal notes"><input className={input} maxLength={2000} value={form.internal_notes} onChange={set('internal_notes')} /></Field><label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.mark_verified_today} onChange={set('mark_verified_today')} />I checked the official source and verified these prices today</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={set('is_active')} />Available for new invoices</label></div><div className="flex justify-end gap-2 border-t border-ink-100 pt-4"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save plan'}</button></div></form></Modal>
}

export default function ServicesPage() {
  const { profile, can } = useAuth()
  const editable = can('services.manage')
  const [tab, setTab] = useState('catalogue')
  const [kind, setKind] = useState('all')
  const [query, setQuery] = useState('')
  const [editingService, setEditingService] = useState(null)
  const [deletingService, setDeletingService] = useState(null)
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [bulkDeleting, setBulkDeleting] = useState(false)
  const [io, setIo] = useState(null)
  const [editingProvider, setEditingProvider] = useState(null)
  const [editingPlan, setEditingPlan] = useState(null)
  const services = useFetch(() => listCatalogueServices(editable), [editable])
  const providers = useFetch(() => listServiceProviders(editable), [editable])
  const plans = useFetch(() => listServicePlans(editable), [editable])
  const history = useFetch(editable ? listServicePriceHistory : async () => [], [editable])
  const refresh = () => { services.reload(); providers.reload(); plans.reload(); history.reload() }
  const persist = async (fn, success) => { try { await fn(); toast.success(success); refresh() } catch (e) { toast.error(friendlyError(e)) } }
  const visible = useMemo(() => (services.data || []).filter((s) => (kind === 'all' || s.kind === kind) && `${s.name} ${s.category || ''} ${s.short_description || ''} ${s.long_description || ''} ${(s.keywords || []).join(' ')}`.toLowerCase().includes(query.toLowerCase())), [services.data, kind, query])
  const allVisibleSelected = visible.length > 0 && visible.every((s) => selectedIds.has(s.id))
  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (allVisibleSelected) visible.forEach((s) => next.delete(s.id))
      else visible.forEach((s) => next.add(s.id))
      return next
    })
  }
  const toggleSelectOne = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const planStatus = (p) => {
    if (p.pricing_status) return p.pricing_status
    return p.verification_status !== 'verified' ? 'unverified' : new Date(p.last_verified_at).getTime() < Date.now() - 90 * 86400000 ? 'outdated' : 'current'
  }

  return <div className="space-y-5 animate-fade-up">
    <PageHeader title="Service management" subtitle="Maintain company services, third-party providers, plans, client rates, and pricing verification." icon={Server} actions={<>{can('services.view') && <button className="btn-outline" onClick={() => setIo('export')}><Download className="h-4 w-4" />Export</button>}{editable && <button className="btn-outline" onClick={() => setIo('import')}><Upload className="h-4 w-4" />Import</button>}{editable && <button className="btn-primary" onClick={() => setEditingService(emptyService)}><Plus className="h-4 w-4" />Add service</button>}</>} />
    <div className="flex gap-1 overflow-x-auto rounded-xl border border-ink-100 bg-white p-1.5" role="tablist" aria-label="Service management sections">{[['catalogue', 'Catalogue'], ['providers', 'Providers & plans'], ['history', 'Price history']].map(([key, name]) => <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium ${tab === key ? 'bg-brand-50 text-brand-700' : 'text-ink-600 hover:bg-ink-50'}`}>{name}</button>)}</div>

    {tab === 'catalogue' && <section className="overflow-hidden rounded-xl border border-ink-100 bg-white shadow-card">
      <div className="flex flex-wrap items-center gap-3 border-b border-ink-100 p-4">
        {editable && visible.length > 0 && (
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-ink-700">
            <input type="checkbox" checked={allVisibleSelected} onChange={toggleSelectAll} aria-label="Select all visible services" />
            Select All
          </label>
        )}
        <label className="relative min-w-48 flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" /><input className={`${input} pl-9`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search title, category, keywords" aria-label="Search services" /></label>
        <SlidersHorizontal className="h-4 w-4 text-ink-400" />
        <select className={`${input} w-full sm:!w-auto`} value={kind} onChange={(e) => setKind(e.target.value)}><option value="all">All services</option><option value="company">Company services</option><option value="third_party">Third-party services</option></select>
        {editable && selectedIds.size > 0 && (
          <button type="button" className="btn-outline !border-rose-200 !text-rose-600 hover:!bg-rose-50" onClick={() => setBulkDeleting(true)}>
            <Trash2 className="h-4 w-4" />Delete Selected ({selectedIds.size})
          </button>
        )}
      </div>
      {services.loading && !services.data ? <Spinner /> : services.error ? <ErrorState message={services.error} onRetry={services.reload} /> : !visible.length ? <p className="px-5 py-12 text-center text-sm text-ink-500">No services found. Add a company or third-party service to begin.</p> : <div className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3">{visible.map((s) => {
          const servicePlans = (plans.data || []).filter((p) => p.service_id === s.id)
          const isCompany = s.kind === 'company'
          return (
            <article key={s.id} className={`flex flex-col rounded-xl border bg-white p-5 shadow-card transition hover:shadow-lg ${s.is_active ? 'border-ink-100' : 'border-dashed border-ink-200 opacity-80'}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  {editable && (
                    <input
                      type="checkbox"
                      checked={selectedIds.has(s.id)}
                      onChange={() => toggleSelectOne(s.id)}
                      aria-label={`Select ${s.name}`}
                    />
                  )}
                  <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${isCompany ? 'bg-brand-50 text-brand-700' : 'bg-blue-50 text-blue-700'}`}><Server className="h-5 w-5" aria-hidden /></div>
                </div>
                {editable && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      title={s.is_active ? 'Deactivate service' : 'Activate service'}
                      aria-label={s.is_active ? 'Deactivate service' : 'Activate service'}
                      className={`btn-ghost !p-1.5 ${s.is_active ? 'text-emerald-600 hover:text-emerald-700' : 'text-ink-400 hover:text-ink-700'}`}
                      onClick={() => persist(() => saveCatalogueService({ is_active: !s.is_active }, s.id, profile.workspace_id, profile.id), s.is_active ? 'Service deactivated' : 'Service activated')}
                    >
                      <Power className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      title="Edit service"
                      aria-label="Edit service"
                      className="btn-ghost !p-1.5 text-ink-600 hover:text-ink-900"
                      onClick={() => setEditingService(s)}
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      title="Delete service"
                      aria-label="Delete service"
                      className="btn-ghost !p-1.5 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                      onClick={() => setDeletingService(s)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
              <h2 className="mt-3 font-semibold leading-snug text-ink-900">{s.name}</h2>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <Badge tone={isCompany ? 'indigo' : 'blue'}>{label(s.kind)}</Badge>
                <Badge tone={s.is_active ? 'green' : 'gray'}>{s.is_active ? 'Active' : 'Inactive'}</Badge>
                {s.category && <Badge>{s.category}</Badge>}
              </div>
              {s.short_description && <p className="mt-3 line-clamp-3 text-sm text-ink-600">{s.short_description}</p>}
              {s.long_description && <details className="mt-2 text-sm text-ink-500"><summary className="cursor-pointer">Long description</summary><p className="mt-1 whitespace-pre-wrap">{s.long_description}</p></details>}
              {isCompany ? (
                <dl className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-ink-50 p-3 text-center">
                  <div><dt className="text-[11px] uppercase tracking-wide text-ink-500">Price</dt><dd className="mt-0.5 text-sm font-semibold text-ink-900">{money(s.default_price)}</dd></div>
                  <div><dt className="text-[11px] uppercase tracking-wide text-ink-500">Tax</dt><dd className="mt-0.5 text-sm font-semibold text-ink-900">{s.default_tax_rate ?? 0}%</dd></div>
                  <div><dt className="text-[11px] uppercase tracking-wide text-ink-500">Model</dt><dd className="mt-0.5 truncate text-sm font-semibold text-ink-900">{label(s.pricing_model)}</dd></div>
                </dl>
              ) : (
                <p className="mt-4 text-xs text-ink-500">{servicePlans.length} provider plan{servicePlans.length === 1 ? '' : 's'}</p>
              )}
              {editable && s.internal_cost != null && isCompany && <p className="mt-2 text-xs text-ink-500">Internal cost: {money(s.internal_cost)}</p>}
              {servicePlans.length > 0 && (
                <ul className="mt-3 space-y-1 border-t border-ink-100 pt-3 text-xs text-ink-600">
                  {servicePlans.slice(0, 3).map((p) => <li key={p.id} className="truncate">{p.provider?.name || p.provider_name} · {p.plan_name}: client {money(p.selling_price, p.currency)}</li>)}
                  {servicePlans.length > 3 && <li className="text-ink-400">+{servicePlans.length - 3} more</li>}
                </ul>
              )}
              {(s.keywords || []).length > 0 && (
                <div className="mt-auto flex flex-wrap gap-1 pt-4">
                  {s.keywords.slice(0, 5).map((k) => <span key={k} className="rounded-full bg-ink-50 px-2 py-0.5 text-[11px] text-ink-600">{k}</span>)}
                </div>
              )}
            </article>
          )
        })}</div>}
    </section>}

    {tab === 'providers' && <div className="space-y-5">
      <section className="rounded-xl border border-ink-100 bg-white p-4 shadow-card sm:p-5"><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Providers</h2><p className="text-sm text-ink-500">External suppliers used by third-party service plans.</p></div>{editable && <button className="btn-outline" onClick={() => setEditingProvider({ is_active: true })}><Plus className="h-4 w-4" />Add provider</button>}</div>{providers.loading && !providers.data ? <Spinner /> : providers.error ? <ErrorState message={providers.error} onRetry={providers.reload} /> : <div className="divide-y divide-ink-100">{(providers.data || []).map((p) => <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-medium">{p.name} {!p.is_active && <Badge>Inactive</Badge>}</p>{p.website && <a className="text-xs text-brand-700 underline" href={p.website} target="_blank" rel="noreferrer">{p.website}</a>}</div>{editable && <button className="btn-ghost !py-1 text-sm" onClick={() => setEditingProvider(p)}>Edit</button>}</div>)}{!providers.data?.length && <p className="py-5 text-sm text-ink-500">No providers yet.</p>}</div>}</section>
      <section className="rounded-xl border border-ink-100 bg-white p-4 shadow-card sm:p-5"><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Provider plans</h2><p className="text-sm text-ink-500">Provider costs stay internal. Invoice search returns only the configured client selling price.</p></div>{editable && <button className="btn-primary" disabled={!services.data?.some((s) => s.kind === 'third_party') || !providers.data?.some((p) => p.is_active)} onClick={() => setEditingPlan(emptyPlan)}><PackagePlus className="h-4 w-4" />Add plan</button>}</div>{plans.loading && !plans.data ? <Spinner /> : plans.error ? <ErrorState message={plans.error} onRetry={plans.reload} /> : <div className="grid gap-3 md:grid-cols-2">{(plans.data || []).map((p) => <article key={p.id} className="rounded-lg border border-ink-100 p-4"><div className="flex items-start justify-between gap-3"><div><p className="font-semibold">{p.service?.name || p.service_name} · {p.plan_name}</p><p className="text-sm text-ink-500">{p.provider?.name || p.provider_name} · {label(p.billing_cycle)}</p></div><StatusBadge value={planStatus(p)} /></div><div className="mt-3 grid grid-cols-2 gap-2 text-xs"><span>Client price <b className="block text-sm text-ink-800">{money(p.selling_price, p.currency)}</b></span>{editable && <span>Provider cost <b className="block text-sm text-ink-800">{money(p.procurement_cost, p.currency)}</b></span>}<span>Setup charge <b className="block text-sm text-ink-800">{money(p.one_time_setup_charge, p.currency)}</b></span><span>Recurring <b className="block text-sm text-ink-800">{money(p.recurring_charge, p.currency)}</b></span></div>{p.source_url && <a className="mt-3 inline-block text-xs text-brand-700 underline" href={p.source_url} target="_blank" rel="noreferrer">Pricing source</a>}{editable && <button className="btn-ghost mt-2 !py-1 text-sm" onClick={() => setEditingPlan(p)}>Edit plan</button>}</article>)}{!plans.data?.length && <p className="text-sm text-ink-500">No plans yet. Add a provider and third-party service first.</p>}</div>}</section>
    </div>}

    {tab === 'history' && <section className="overflow-hidden rounded-xl border border-ink-100 bg-white shadow-card"><div className="border-b border-ink-100 p-4"><h2 className="font-semibold">Pricing changes</h2><p className="text-sm text-ink-500">Recent provider and internal price changes, with the user and timestamp recorded.</p></div>{history.loading && !history.data ? <Spinner /> : history.error ? <ErrorState message={history.error} onRetry={history.reload} /> : !history.data?.length ? <p className="p-8 text-center text-sm text-ink-500">No price changes recorded yet.</p> : <div className="divide-y divide-ink-100">{history.data.map((h) => <div key={h.id} className="grid gap-1 px-4 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto]"><div><p className="font-medium">{h.service?.name || 'Removed service'}{h.plan?.plan_name ? ` · ${h.plan.plan_name}` : ''} · {label(h.field)}</p><p className="text-xs text-ink-500">{h.old_value ?? '—'} → {h.new_value ?? '—'}{h.source_url ? ` · ${h.source_url}` : ''}</p></div><p className="flex items-center gap-1 text-xs text-ink-500"><Clock3 className="h-3.5 w-3.5" />{new Date(h.changed_at).toLocaleString()} · {h.actor?.full_name || 'Former user'}</p></div>)}</div>}</section>}

    {!editable && <p className="text-xs text-ink-500">You have read access. Ask a workspace administrator to add or edit catalogue entries.</p>}
    {io && <ServicesIOModal mode={io} services={services.data || []} canSeeCost={editable} workspaceId={profile.workspace_id} userId={profile.id} onClose={() => setIo(null)} onDone={() => services.reload()} />}
    {editingService && <ServiceModal value={editingService} onClose={() => setEditingService(null)} onSave={(v) => persist(() => saveCatalogueService(v, editingService.id, profile.workspace_id, profile.id), 'Service saved')} />}
    {deletingService && (
      <ConfirmDialog
        open
        danger
        title="Delete service?"
        message={`Delete "${deletingService.name}"? If this service is already used on historical invoices, it will be safely deactivated instead.`}
        confirmLabel="Delete"
        onCancel={() => setDeletingService(null)}
        onConfirm={async () => {
          const target = deletingService
          setDeletingService(null)
          const res = await deleteCatalogueService(target.id, profile.id)
          toast.success(res?.deactivated ? 'Service deactivated (used in historical invoices)' : 'Service deleted')
          refresh()
        }}
      />
    )}
    {bulkDeleting && (
      <ConfirmDialog
        open
        danger
        title={`Delete ${selectedIds.size} selected service(s)?`}
        message="Services used on historical invoices will be safely deactivated; others will be permanently deleted."
        confirmLabel="Delete selected"
        onCancel={() => setBulkDeleting(false)}
        onConfirm={async () => {
          const ids = [...selectedIds]
          setBulkDeleting(false)
          await persist(async () => {
            await Promise.all(ids.map((id) => deleteCatalogueService(id, profile.id)))
            setSelectedIds(new Set())
          }, `${ids.length} service(s) processed`)
        }}
      />
    )}
    {editingProvider && <ProviderModal value={editingProvider} onClose={() => setEditingProvider(null)} onSave={(v) => persist(() => saveServiceProvider(v, editingProvider.id, profile.workspace_id), 'Provider saved')} />}
    {editingPlan && <PlanModal value={editingPlan} services={[...(services.data || [])]} providers={[...(providers.data || [])]} onClose={() => setEditingPlan(null)} onSave={(v) => persist(() => saveServicePlan(v, editingPlan.id, profile.workspace_id, profile.id), 'Provider plan saved')} />}
  </div>
}
