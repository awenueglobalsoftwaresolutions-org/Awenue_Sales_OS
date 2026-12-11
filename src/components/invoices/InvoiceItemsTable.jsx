import { useEffect, useState } from 'react'
import { BookmarkPlus, ChevronDown, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../contexts/AuthContext'
import { friendlyError } from '../../lib/errors'
import { fmtMoney } from '../../lib/format'
import { searchCatalogue } from '../../services/invoices'
import { saveCatalogueService } from '../../services/settings'
import { supabase } from '../../lib/supabase'
import Suggest from './Suggest'

// Four visible columns: No. | Service / Product Name | Description | Rate (₹). Quantity, discount and tax sit in each row's details.
// A blank row is always ready at the bottom; it appears as soon as the last row is started.
export const blankItem = () => ({ item_title: '', description: '', quantity: '1', unit_price: '', discount_type: 'percent', discount_value: '0', tax_rate: '0', service_id: null, plan_id: null, catalogue_snapshot: null })
const isBlank = (it) => !String(it.item_title || '').trim() && !String(it.description || '').trim() && String(it.unit_price || '').trim() === ''
const money = (n, c) => fmtMoney(Number(n) || 0, c)
const CURRENCY_SYM = { INR: '₹', USD: '$', EUR: '€', GBP: '£' }

function ServiceCell({ item, onChange, onPick, currency, error, canSaveCatalogue, onSaveCatalogue, savingCatalogue, services = [] }) {
  const snap = item.catalogue_snapshot
  const changed = snap && item.unit_price !== '' && Number(item.unit_price) !== Number(snap.rate)
  const isCustom = !item.service_id && Boolean(String(item.item_title || '').trim())
  const loadServices = async (q) => {
    const term = String(q || '').trim().toLowerCase()
    if (term.length >= 2) {
      const remote = await searchCatalogue(q).catch(() => [])
      if (remote && remote.length > 0) return remote
    }
    return (services || [])
      .filter((s) => !term || `${s.name} ${s.category || ''} ${s.short_description || ''}`.toLowerCase().includes(term))
      .slice(0, 12)
      .map((s) => ({
        service_id: s.id,
        plan_id: null,
        title: s.name,
        short_description: s.short_description || '',
        rate: s.default_price,
        tax_rate: s.default_tax_rate ?? 0,
        kind: s.kind || 'company',
        category: s.category || '',
      }))
  }
  return (
    <div className="min-w-0">
      <Suggest value={item.item_title} ariaLabel="Service or product" placeholder="Select or type a service..." minChars={0}
        onChange={(v) => onChange({ item_title: v, ...(snap && v !== snap.title ? { service_id: null, plan_id: null, catalogue_snapshot: null } : {}) })}
        load={loadServices}
        onPick={(s) => onPick({
          item_title: s.title, description: s.short_description || '', unit_price: s.rate == null ? '' : String(s.rate),
          tax_rate: String(s.tax_rate ?? 0), service_id: s.service_id, plan_id: s.plan_id || null,
          catalogue_snapshot: { title: s.title, description: s.short_description || '', rate: s.rate, tax_rate: s.tax_rate ?? 0, currency: s.currency || null, kind: s.kind, provider_name: s.provider_name || null, pricing_status: s.pricing_status || null },
          ...(Number(item.quantity) > 0 ? {} : { quantity: '1' }),
        })}
        renderItem={(s) => (
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-ink-900">{s.title}</span>
              <span className="block truncate text-xs text-ink-500">{s.kind === 'third_party' ? `Third-party · ${s.provider_name || ''}` : 'Company service'}{s.category ? ` · ${s.category}` : ''}</span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-xs font-semibold text-ink-700">{s.rate != null ? money(s.rate, s.currency || currency) : '—'}</span>
              {(s.pricing_status === 'unverified' || s.pricing_status === 'outdated') && <span className="block text-[10px] font-medium text-amber-700">{s.pricing_status === 'unverified' ? 'Price not verified' : 'Price outdated'}</span>}
            </span>
          </div>)} />
      {error && <p className="field-error">{error}</p>}
      {snap?.kind === 'third_party' && <p className="mt-1 text-[11px] text-ink-500">Plan from {snap.provider_name}{snap.pricing_status && snap.pricing_status !== 'current' ? ` · ${snap.pricing_status === 'unverified' ? 'price not verified yet' : 'price outdated, please confirm'}` : ''}</p>}
      {changed && <p className="mt-1 text-[11px] text-amber-700">Catalogue rate is {money(snap.rate, currency)}. This invoice uses {money(item.unit_price, currency)}.</p>}
      {isCustom && canSaveCatalogue && (
        <button type="button" disabled={savingCatalogue} onClick={onSaveCatalogue} className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-brand-700 hover:text-brand-800 hover:underline">
          <BookmarkPlus className="h-3 w-3" />{savingCatalogue ? 'Saving…' : 'Save to service catalogue'}
        </button>
      )}
    </div>)
}

function Row({ item, index, onChange, onRemove, currency, errors, open, toggle, canSaveCatalogue, onSaveCatalogue, savingCatalogue, services }) {
  const qty = Number(item.quantity) || 0, price = Number(item.unit_price) || 0
  const gross = qty * price
  const e = (k) => errors[`${index}.${k}`]
  const set = (patch) => onChange(index, patch)
  return (
    <>
      <tr className="align-top">
        <td className="w-10 px-2 py-3 text-xs font-semibold text-ink-500">{index + 1}</td>
        <td className="px-2 py-3" style={{ minWidth: 220 }}>
          <ServiceCell item={item} currency={currency} error={e('item_title')} onChange={set} onPick={set} canSaveCatalogue={canSaveCatalogue} onSaveCatalogue={() => onSaveCatalogue(index, item)} savingCatalogue={savingCatalogue} />
        </td>
        <td className="px-2 py-3" style={{ minWidth: 200 }}>
          <textarea rows={2} className="input min-h-[2.5rem] resize-y text-sm" value={item.description} aria-label="Description" placeholder="Shown under the service on the invoice"
            onChange={(ev) => set({ description: ev.target.value })} />
          {open && qty !== 1 && gross > 0 && <p className="mt-1 text-[11px] text-ink-500">{qty} × {money(price, currency)} = {money(gross, currency)}</p>}
        </td>
        <td className="w-36 px-2 py-3">
          <input type="number" step="any" min="0" className="input text-right" aria-label="Rate" value={item.unit_price} placeholder="0.00"
            onChange={(ev) => set({ unit_price: ev.target.value })} />
          {e('unit_price') && <p className="field-error">{e('unit_price')}</p>}
        </td>
        <td className="w-20 px-1 py-3 text-right">
          <button type="button" className="btn-ghost !p-1.5" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} details for item ${index + 1}`} onClick={toggle}>
            <ChevronDown className={`h-4 w-4 transition ${open ? 'rotate-180' : ''}`} /></button>
          <button type="button" className="btn-ghost !p-1.5 !text-red-500" aria-label={`Remove item ${index + 1}`} onClick={() => onRemove(index)}><Trash2 className="h-4 w-4" /></button>
        </td>
      </tr>
      {open && (
        <tr className="bg-ink-50/60">
          <td />
          <td colSpan={4} className="px-2 pb-4 pt-1">
            <div className="grid gap-3 sm:grid-cols-5">
              <label className="block"><span className="label">Quantity</span><input type="number" step="any" min="0.001" className="input" value={item.quantity} onChange={(ev) => set({ quantity: ev.target.value })} />{e('quantity') && <p className="field-error">{e('quantity')}</p>}</label>
              <label className="block"><span className="label">Discount type</span><select className="input" value={item.discount_type} onChange={(ev) => set({ discount_type: ev.target.value })}><option value="percent">%</option><option value="amount">{currency}</option></select></label>
              <label className="block"><span className="label">Discount</span><input type="number" step="any" min="0" className="input" value={item.discount_value} onChange={(ev) => set({ discount_value: ev.target.value })} /></label>
              <label className="block"><span className="label">Tax rate %</span><input type="number" step="any" min="0" max="100" className="input" value={item.tax_rate} onChange={(ev) => set({ tax_rate: ev.target.value })} /></label>
              <div className="self-end text-right text-sm text-ink-600">Line total <span className="font-semibold text-ink-900">{money(Number(item.quantity) * Number(item.unit_price) || 0, currency)}</span></div>
            </div>
          </td>
        </tr>)}
    </>)
}

export default function InvoiceItemsTable({ items, setItems, errors, currency, overall, setOverall, calc, changeItem, patchItem, removeItem, services = [] }) {
  const { can, profile } = useAuth()
  const canSaveCatalogue = can('services.manage')
  const [openRows, setOpenRows] = useState({})
  const [savingIdx, setSavingIdx] = useState(null)
  // Keep exactly one blank row at the bottom, ready for the next item.
  useEffect(() => {
    if (!items.length || !isBlank(items[items.length - 1])) setItems((it) => [...it, blankItem()])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])
  const toggle = (i) => setOpenRows((o) => ({ ...o, [i]: !o[i] }))
  const filled = items.filter((it) => !isBlank(it)).length
  const saveToCatalogue = async (idx, item) => {
    const title = String(item.item_title || '').trim()
    if (!title || !profile?.workspace_id) return
    setSavingIdx(idx)
    try {
      const rate = item.unit_price === '' ? null : Number(item.unit_price)
      const taxRate = Number(item.tax_rate) || 0
      await saveCatalogueService({
        name: title,
        kind: 'company',
        short_description: String(item.description || '').trim() || null,
        pricing_model: 'fixed',
        default_price: rate,
        default_tax_rate: taxRate,
        is_active: true,
      }, null, profile.workspace_id, profile.id)
      const { data: created } = await supabase.from('services').select('id').eq('workspace_id', profile.workspace_id).eq('name', title).order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (created?.id) {
        patchItem(idx, {
          service_id: created.id,
          plan_id: null,
          catalogue_snapshot: { title, description: String(item.description || '').trim(), rate, tax_rate: taxRate, currency: null, kind: 'company', provider_name: null, pricing_status: null },
        })
      }
      toast.success(`"${title}" saved to Service Catalogue`)
    } catch (err) {
      toast.error(friendlyError(err))
    } finally {
      setSavingIdx(null)
    }
  }
  const overallErr = (() => {
    const v = Number(overall.value) || 0
    if (v < 0) return 'Discount cannot be negative.'
    if (overall.type === 'percent' && (v < 0 || v > 100)) return 'Enter a percentage between 0 and 100.'
    if (overall.type === 'amount' && v > calc.subtotal - calc.discount) return 'The overall discount is more than the invoice amount.'
    return null
  })()
  const rateColLabel = `Rate (${CURRENCY_SYM[currency] || currency || '₹'})`

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-2xl border border-ink-100 bg-white shadow-card">
        <table className="w-full text-sm">
          <thead className="bg-ink-900 text-left text-[11px] font-semibold uppercase tracking-wider text-white">
            <tr><th className="px-2 py-3 text-xs">No.</th><th className="px-2 py-3">Service / Product Name</th><th className="px-2 py-3">Description</th><th className="px-2 py-3 text-right">{rateColLabel}</th><th /></tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {items.map((it, i) => (
              <Row key={i} item={it} index={i} onChange={patchItem} onRemove={removeItem} currency={currency} errors={errors} open={!!openRows[i]} toggle={() => toggle(i)}
                canSaveCatalogue={canSaveCatalogue} onSaveCatalogue={saveToCatalogue} savingCatalogue={savingIdx === i} />))}
          </tbody>
        </table>
        {filled === 0 && <p className="border-t border-dashed border-ink-200 px-4 py-4 text-center text-sm text-ink-500">Start typing a service or product in the first row.</p>}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-ink-100 bg-white p-4 shadow-card">
          <p className="mb-3 text-sm font-semibold text-ink-900">Overall discount</p>
          <p className="mb-3 text-xs text-ink-500">Applies to the whole invoice, after the item discounts. It is shared across the items and tax is charged after it.</p>
          <div className="grid grid-cols-2 gap-3">
            <label className="block"><span className="label">Type</span><select className="input" value={overall.type} onChange={(ev) => setOverall({ type: ev.target.value })} aria-label="Overall discount type"><option value="percent">%</option><option value="amount">{currency}</option></select></label>
            <label className="block"><span className="label">Value</span><input type="number" step="any" min="0" className="input" value={overall.value} onChange={(ev) => setOverall({ value: ev.target.value })} aria-label="Overall discount value" /></label>
          </div>
          {overallErr && <p className="field-error mt-2">{overallErr}</p>}
        </div>
        <div className="rounded-2xl border border-ink-100 bg-white p-4 shadow-card">
          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between"><span className="text-ink-500">Sub total</span><span>{money(calc.subtotal, currency)}</span></div>
            {calc.discount > 0 && <div className="flex justify-between"><span className="text-ink-500">Item discounts</span><span className="text-emerald-600">−{money(calc.discount, currency)}</span></div>}
            {calc.overall > 0 && <div className="flex justify-between"><span className="text-ink-500">Overall discount{overall.type === 'percent' ? ` (${Number(overall.value)}%)` : ''}</span><span className="text-emerald-600">−{money(calc.overall, currency)}</span></div>}
            <div className="flex justify-between"><span className="text-ink-500">Taxable amount</span><span>{money(calc.taxable, currency)}</span></div>
            {calc.taxBreakdown.map((t) => <div key={t.rate} className="flex justify-between"><span className="text-ink-500">Tax ({t.rate}%)</span><span>{money(t.amount, currency)}</span></div>)}
            <div className="flex justify-between border-t border-ink-200 pt-2 text-base font-bold"><span>Grand total</span><span>{money(calc.total, currency)}</span></div>
          </div>
        </div>
      </div>
    </div>)
}
