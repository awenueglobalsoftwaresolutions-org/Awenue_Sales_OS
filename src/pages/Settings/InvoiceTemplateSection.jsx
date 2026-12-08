import { useState } from 'react'
import { Eye, LayoutTemplate, RotateCcw, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../contexts/AuthContext'
import { useFetch } from '../../hooks/useFetch'
import { friendlyError } from '../../lib/errors'
import { fmtDate } from '../../lib/format'
import { DEFAULT_TEMPLATE_CONFIG, HEADER_LAYOUTS, SIZE_SCALE, TAX_LABELS, resolveTemplateConfig } from '../../lib/templateConfig'
import { invoicePdfBlob } from '../../lib/invoicePdf'
import { getActiveTemplate, listTemplateVersions, saveTemplateDraft, activateTemplateVersion } from '../../services/templates'
import { upsertInvoiceSettings, getInvoiceSettings } from '../../services/invoices'
import Badge from '../../components/common/Badge'
import Spinner from '../../components/common/Spinner'
import ErrorState from '../../components/common/ErrorState'
import { Card } from './Sections'

const SAMPLE = {
  invoice_number: 'INV-2026-0001',
  issue_date: new Date().toISOString().slice(0, 10),
  due_date: new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10),
  status: 'draft',
  currency: 'INR',
  bill_to_name: 'Acme Technologies Pvt Ltd',
  bill_to_address: '42 MG Road, Bengaluru 560001',
  bill_to_email: 'accounts@acme.example',
  bill_to_phone: '+91 98765 43210',
  bill_to_tax_id: '29ABCDE1234F1Z5',
  payment_instructions: 'Bank : HDFC Bank\nAccount No. : 0000000000\nIFSC : HDFC0000001',
  terms: 'Payment due within 14 days.\nAll deliverables follow the approved scope.',
  issuer: null,
}
const SAMPLE_ITEMS = [
  { item_title: 'Website Development', description: 'Responsive website with CMS', quantity: 1, unit_price: 45000, discount_type: 'percent', discount_value: 0, tax_rate: 18 },
  { item_title: 'Cloud Hosting Setup', description: 'Initial server & SSL configuration', quantity: 1, unit_price: 8500, discount_type: 'percent', discount_value: 0, tax_rate: 18 },
]

const Toggle = ({ label, checked, onChange }) => (
  <label className="flex items-center justify-between gap-3 rounded-xl border border-ink-100 bg-white px-3 py-2 text-xs font-medium text-ink-700 cursor-pointer hover:border-brand-200">
    <span>{label}</span>
    <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
  </label>
)

const SizeSelect = ({ label, value, onChange }) => (
  <label className="block">
    <span className="label text-xs">{label}</span>
    <select className="input !py-1.5 text-xs" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="small">Small</option>
      <option value="medium">Medium</option>
      <option value="large">Large</option>
    </select>
  </label>
)

function LiveLayoutCanvas({ cfg, settings, activeZone, onSelectZone }) {
  const logoSrc = settings?.logo_url || '/brand/awenue-invoice-logo.jpg'
  const sigSrc = settings?.signature_url
  const sealSrc = settings?.seal_url
  const logoScale = SIZE_SCALE[cfg.logo.size] || 1
  const sigScale = SIZE_SCALE[cfg.signature.size] || 1
  const sealScale = SIZE_SCALE[cfg.seal.size] || 1

  const zoneCls = (z) => `rounded-lg transition cursor-pointer ${activeZone === z ? 'ring-2 ring-brand-500 bg-brand-50/30' : 'hover:ring-1 hover:ring-brand-300'}`

  return (
    <div className="rounded-2xl border border-ink-200 bg-ink-100/70 p-4">
      <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-ink-500">
        <span className="flex items-center gap-1.5"><LayoutTemplate className="h-3.5 w-3.5 text-brand-600" /> Live A4 Layout Preview (click any section to edit)</span>
        <span>Brand colours, fonts & 4-col table locked</span>
      </div>
      <div className="mx-auto w-full max-w-[440px] rounded-xl border border-ink-200 bg-white p-5 shadow-md text-[10px] leading-tight text-ink-900 select-none">
        {/* Header zone */}
        <div
          onClick={() => onSelectZone('header')}
          className={`p-2 -m-2 mb-2 ${zoneCls('header')} ${
            cfg.header_layout === 'centered'
              ? 'flex flex-col items-center text-center gap-1.5'
              : cfg.header_layout === 'reversed'
                ? 'flex flex-row-reverse items-center justify-between gap-3'
                : 'flex items-center justify-between gap-3'
          }`}
        >
          {cfg.logo.visible ? (
            <img
              src={logoSrc}
              alt="Logo"
              style={{ height: `${Math.round(32 * logoScale)}px` }}
              className="object-contain max-w-[140px]"
            />
          ) : (
            <span className="rounded border border-dashed border-ink-200 px-2 py-1 text-[9px] text-ink-400">Logo hidden</span>
          )}
          <div className={cfg.header_layout === 'centered' ? 'text-center' : cfg.header_layout === 'reversed' ? 'text-left' : 'text-right'}>
            <p className="text-lg font-extrabold tracking-wide text-black">{cfg.title || 'INVOICE'}</p>
            <p className="text-[8px] font-semibold tracking-widest text-ink-500">DRAFT</p>
          </div>
        </div>

        {/* Meta + From / Bill To */}
        <div onClick={() => onSelectZone('client')} className={`p-2 -mx-2 mb-3 grid grid-cols-2 gap-3 ${zoneCls('client')}`}>
          <div>
            <p className="font-bold text-[9px] text-ink-800">FROM:</p>
            <p className="font-semibold">{settings?.company_name || 'AWENUE Global Software Solutions'}</p>
            <p className="text-[8.5px] text-ink-500">{cfg.tax_label}: {settings?.tax_id || '29ABCDE1234F1Z5'}</p>
          </div>
          <div>
            <p className="font-bold text-[9px] text-ink-800">BILL TO:</p>
            <p className="font-semibold">Acme Technologies Pvt Ltd</p>
            {cfg.client.show_contact && <p className="text-[8.5px] text-ink-500">accounts@acme.example · +91 98765…</p>}
            <p className="text-[8.5px] text-ink-500">{cfg.tax_label}: 29ABCDE1234F1Z5</p>
          </div>
        </div>

        {/* Locked 4-col Table */}
        <div className="mb-3 rounded border border-ink-200 overflow-hidden">
          <div className="grid grid-cols-[24px_1.1fr_1.2fr_64px] bg-black px-2 py-1.5 text-[8px] font-bold uppercase tracking-wider text-white">
            <span>No.</span><span>Service / Product</span><span>Description</span><span className="text-right">Rate</span>
          </div>
          <div className="grid grid-cols-[24px_1.1fr_1.2fr_64px] border-b border-ink-100 px-2 py-1.5 text-[8.5px]">
            <span>1</span><span className="font-semibold">Website Dev</span><span className="text-ink-500">Responsive CMS</span><span className="text-right">₹45,000</span>
          </div>
          <div className="grid grid-cols-[24px_1.1fr_1.2fr_64px] px-2 py-1.5 text-[8.5px]">
            <span>2</span><span className="font-semibold">Cloud Setup</span><span className="text-ink-500">Server & SSL</span><span className="text-right">₹8,500</span>
          </div>
        </div>

        {/* Totals */}
        <div className="mb-3 flex justify-end">
          <div className="w-44 space-y-1 text-[8.5px]">
            <div className="flex justify-between text-ink-600"><span>SUB TOTAL</span><span>₹ 53,500.00</span></div>
            <div className="flex justify-between bg-black px-2 py-1 font-bold text-white"><span>GRAND TOTAL</span><span>₹ 63,130.00</span></div>
          </div>
        </div>

        {/* Lower sections + Sign-off */}
        <div className="grid grid-cols-[1fr_auto] gap-3 items-end pt-1">
          <div onClick={() => onSelectZone('sections')} className={`p-2 -m-2 space-y-2 ${zoneCls('sections')}`}>
            {cfg.payment.visible && (
              <div>
                <p className="font-bold text-[8.5px]">PAYMENT INFO:</p>
                <p className="text-[8px] text-ink-500">Bank: HDFC Bank · A/C: 0000…</p>
              </div>
            )}
            {cfg.terms.visible && (
              <div>
                <p className="font-bold text-[8.5px]">Terms and conditions:</p>
                <p className="text-[8px] text-ink-500">• Payment due within 14 days.</p>
              </div>
            )}
            {!cfg.payment.visible && !cfg.terms.visible && (
              <p className="text-[8px] italic text-ink-400">Payment info & terms hidden</p>
            )}
            {cfg.seal.visible && cfg.seal.placement === 'bottom_left' && (
              <div className="pt-1">
                {sealSrc ? (
                  <img src={sealSrc} alt="Seal" style={{ height: `${Math.round(34 * sealScale)}px` }} className="object-contain" />
                ) : (
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-full border-2 border-dashed border-brand-400 text-[7px] font-bold text-brand-700">SEAL</span>
                )}
              </div>
            )}
          </div>

          {/* Signature & Seal zone */}
          <div onClick={() => onSelectZone('signoff')} className={`relative flex items-center gap-2 p-2 -m-2 min-w-[110px] min-h-[54px] justify-end ${zoneCls('signoff')}`}>
            {cfg.seal.visible && cfg.seal.placement === 'beside' && (
              sealSrc
                ? <img src={sealSrc} alt="Seal" style={{ height: `${Math.round(34 * sealScale)}px` }} className="object-contain" />
                : <span className="inline-flex h-9 w-9 items-center justify-center rounded-full border-2 border-dashed border-brand-400 text-[7px] font-bold text-brand-700">SEAL</span>
            )}
            <div className="relative flex items-center justify-center">
              {cfg.signature.visible && (
                sigSrc
                  ? <img src={sigSrc} alt="Signature" style={{ height: `${Math.round(32 * sigScale)}px` }} className="object-contain" />
                  : <span className="rounded border border-dashed border-ink-300 px-3 py-1.5 text-[8px] text-ink-400">Signature</span>
              )}
              {cfg.seal.visible && cfg.seal.placement === 'signature' && (
                sealSrc
                  ? <img src={sealSrc} alt="Seal" style={{ height: `${Math.round(34 * sealScale)}px` }} className={`${cfg.signature.visible ? 'absolute opacity-85' : ''} object-contain`} />
                  : <span className={`${cfg.signature.visible ? 'absolute bg-white/80' : ''} inline-flex h-9 w-9 items-center justify-center rounded-full border-2 border-dashed border-brand-400 text-[7px] font-bold text-brand-700`}>SEAL</span>
              )}
            </div>
          </div>
        </div>

        {/* Footer zone */}
        <div onClick={() => onSelectZone('sections')} className={`mt-3 border-t border-b border-ink-300 py-1 text-center text-[8px] text-ink-500 ${zoneCls('sections')}`}>
          {cfg.footer.visible ? `${settings?.phone || '+91 99999 00000'} · ${settings?.email || 'billing@awenue.in'} · awenue.in` : <span className="italic text-ink-400">Footer hidden</span>}
        </div>
      </div>
    </div>
  )
}

function DraftEditor({ draft, settings, onSaved, onCancel, canManage }) {
  const [name, setName] = useState(draft?.name || 'Custom Awenue Layout')
  const [cfg, setCfg] = useState(() => resolveTemplateConfig(draft?.config || DEFAULT_TEMPLATE_CONFIG))
  const [activeZone, setActiveZone] = useState('header')
  const [busy, setBusy] = useState(false)
  const set = (sec, key, val) => setCfg((c) => ({ ...c, [sec]: { ...c[sec], [key]: val } }))

  const preview = async () => {
    setBusy(true)
    try {
      const s = settings || (await getInvoiceSettings().catch(() => null))
      const issuer = {
        company_name: s?.company_name, address: s?.address, email: s?.email, phone: s?.phone, website: s?.website,
        tax_id: s?.tax_id, logo_url: s?.logo_url, signature_url: s?.signature_url, seal_url: s?.seal_url,
      }
      const blob = await invoicePdfBlob({ ...SAMPLE, issuer }, SAMPLE_ITEMS, { config: cfg })
      const url = URL.createObjectURL(blob)
      window.open(url, '_blank', 'noopener')
      setTimeout(() => URL.revokeObjectURL(url), 60000)
    } catch (e) { toast.error(friendlyError(e)) } finally { setBusy(false) }
  }

  const save = async (activate) => {
    setBusy(true)
    try {
      const id = await saveTemplateDraft(name, cfg, draft?.status === 'draft' ? draft.id : null)
      if (activate) await activateTemplateVersion(id)
      toast.success(activate ? 'Template is now active' : 'Draft saved')
      onSaved()
    } catch (e) { toast.error(friendlyError(e)) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_460px] items-start">
        {/* Left Controls */}
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="label text-xs">Template version name</span>
              <input className="input !py-1.5 text-sm" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </label>
          </div>

          <div className="flex flex-wrap gap-1.5 border-b border-ink-100 pb-2">
            {[['header', 'Header & Logo'], ['client', 'Client & Tax'], ['sections', 'Sections & Footer'], ['signoff', 'Signature & Seal']].map(([k, lbl]) => (
              <button key={k} type="button" onClick={() => setActiveZone(k)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${activeZone === k ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-600 hover:bg-ink-200'}`}>
                {lbl}
              </button>
            ))}
          </div>

          {activeZone === 'header' && (
            <div className="space-y-3 rounded-xl border border-ink-100 bg-ink-50/40 p-3.5">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="label text-xs">Invoice Title</span>
                  <input className="input !py-1.5 text-xs" value={cfg.title} maxLength={30} onChange={(e) => setCfg((c) => ({ ...c, title: e.target.value }))} />
                </label>
                <label className="block">
                  <span className="label text-xs">Header Arrangement</span>
                  <select className="input !py-1.5 text-xs" value={cfg.header_layout} onChange={(e) => setCfg((c) => ({ ...c, header_layout: e.target.value }))}>
                    {HEADER_LAYOUTS.map((h) => (
                      <option key={h} value={h}>{h === 'split' ? 'Logo Left · Title Right' : h === 'reversed' ? 'Title Left · Logo Right' : 'Centered Stack'}</option>
                    ))}
                  </select>
                </label>
                <Toggle label="Show Company Logo" checked={cfg.logo.visible} onChange={(v) => set('logo', 'visible', v)} />
                <SizeSelect label="Logo Size" value={cfg.logo.size} onChange={(v) => set('logo', 'size', v)} />
              </div>
            </div>
          )}

          {activeZone === 'client' && (
            <div className="space-y-3 rounded-xl border border-ink-100 bg-ink-50/40 p-3.5">
              <label className="block">
                <span className="label text-xs">Tax Registration Label</span>
                <select className="input !py-1.5 text-xs" value={cfg.tax_label} onChange={(e) => setCfg((c) => ({ ...c, tax_label: e.target.value }))}>
                  {TAX_LABELS.map((t) => <option key={t}>{t}</option>)}
                </select>
              </label>
              <Toggle label="Show Client Email & Phone on Bill To" checked={cfg.client.show_contact} onChange={(v) => set('client', 'show_contact', v)} />
            </div>
          )}

          {activeZone === 'sections' && (
            <div className="space-y-2.5 rounded-xl border border-ink-100 bg-ink-50/40 p-3.5">
              <Toggle label="Show Payment Instructions" checked={cfg.payment.visible} onChange={(v) => set('payment', 'visible', v)} />
              <Toggle label="Show Terms & Conditions" checked={cfg.terms.visible} onChange={(v) => set('terms', 'visible', v)} />
              <Toggle label="Show Company Footer (Phone, Email, Web)" checked={cfg.footer.visible} onChange={(v) => set('footer', 'visible', v)} />
            </div>
          )}

          {activeZone === 'signoff' && (
            <div className="space-y-3 rounded-xl border border-ink-100 bg-ink-50/40 p-3.5">
              <div className="grid gap-3 sm:grid-cols-2">
                <Toggle label="Show Signature" checked={cfg.signature.visible} onChange={(v) => set('signature', 'visible', v)} />
                <SizeSelect label="Signature Size" value={cfg.signature.size} onChange={(v) => set('signature', 'size', v)} />
                <Toggle label="Show Company Seal" checked={cfg.seal.visible} onChange={(v) => set('seal', 'visible', v)} />
                <SizeSelect label="Seal Size" value={cfg.seal.size} onChange={(v) => set('seal', 'size', v)} />
                <label className="block sm:col-span-2">
                  <span className="label text-xs">Seal Placement</span>
                  <select className="input !py-1.5 text-xs" value={cfg.seal.placement} onChange={(e) => set('seal', 'placement', e.target.value)}>
                    <option value="signature">Over the signature (approved default)</option>
                    <option value="beside">Beside the signature (right column)</option>
                    <option value="bottom_left">Bottom left (under Terms)</option>
                  </select>
                </label>
              </div>
              {!settings?.seal_url && (
                <p className="rounded-lg bg-amber-50 p-2 text-[11px] text-amber-800">No company seal image uploaded yet. Upload a PNG/WebP seal above so it renders on generated PDFs.</p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex gap-2">
              <button type="button" className="btn-outline !py-1.5 text-xs" disabled={busy} onClick={preview}><Eye className="h-3.5 w-3.5" />Preview Real PDF</button>
              <button type="button" className="btn-ghost !py-1.5 text-xs" disabled={busy} onClick={() => setCfg(resolveTemplateConfig(DEFAULT_TEMPLATE_CONFIG))}><RotateCcw className="h-3.5 w-3.5" />Reset</button>
            </div>
            <div className="flex gap-2">
              <button type="button" className="btn-ghost !py-1.5 text-xs" onClick={onCancel}>Cancel</button>
              {canManage && <button type="button" className="btn-outline !py-1.5 text-xs" disabled={busy || !name.trim()} onClick={() => save(false)}>Save draft</button>}
              {canManage && <button type="button" className="btn-primary !py-1.5 text-xs" disabled={busy || !name.trim()} onClick={() => save(true)}>Save & make active</button>}
            </div>
          </div>
        </div>

        {/* Right Live Layout Canvas */}
        <LiveLayoutCanvas cfg={cfg} settings={settings} activeZone={activeZone} onSelectZone={setActiveZone} />
      </div>
    </div>
  )
}

export default function InvoiceTemplateSection() {
  const { profile, can } = useAuth()
  const canManage = can('settings.manage')
  const versions = useFetch(listTemplateVersions, [])
  const active = useFetch(getActiveTemplate, [])
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState(false)
  const settings = useFetch(getInvoiceSettings, [])

  const makeActive = async (v) => {
    setBusy(true)
    try { await activateTemplateVersion(v.id); toast.success(`Version ${v.version_no} is now active`); versions.reload(); active.reload() }
    catch (e) { toast.error(friendlyError(e)) } finally { setBusy(false) }
  }

  const uploadAsset = async (kind, file) => {
    if (!file) return
    setBusy(true)
    try {
      const path = `${profile.workspace_id}/${kind}-${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]/g, '')}`
      const up = await supabase.storage.from('branding').upload(path, file, { contentType: file.type, cacheControl: '31536000' })
      if (up.error) throw up.error
      const url = supabase.storage.from('branding').getPublicUrl(path).data.publicUrl
      await upsertInvoiceSettings({ [`${kind}_url`]: url }, profile.workspace_id)
      toast.success(`${kind.charAt(0).toUpperCase() + kind.slice(1)} updated`)
      settings.reload()
    } catch (e) { toast.error(friendlyError(e)) } finally { setBusy(false) }
  }

  if (versions.loading && !versions.data) return <Spinner className="py-16" />
  if (versions.error) return <ErrorState message={versions.error} onRetry={versions.reload} />
  const current = (versions.data || []).find((v) => v.status === 'active')

  return (
    <div className="space-y-6">
      <Card title="Invoice template & layout editor" description="Customize approved layout positions, visibility, and branding assets. Every change is saved as a version so you can roll back anytime. Issued invoices keep their original snapshot.">
        {current && <p className="mb-4 text-sm text-ink-700">Active: <strong>{current.name}</strong> (v{current.version_no}, since {fmtDate(current.activated_at)})</p>}
        <div className="mb-5 grid gap-3 rounded-2xl border border-ink-100 p-4 sm:grid-cols-3">
          {[['logo', 'Company logo'], ['signature', 'Signature'], ['seal', 'Company seal']].map(([kind, label]) => {
            const url = settings.data?.[`${kind}_url`]
            return (
              <div key={kind} className="flex items-center justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-ink-900">{label}</p>
                  <p className="mt-0.5 text-xs text-ink-500">{url ? 'Uploaded' : kind === 'seal' ? 'Not uploaded yet' : 'Using default'}</p>
                  {canManage && (
                    <label className="btn-outline mt-2 inline-flex cursor-pointer !px-2.5 !py-1 text-xs">
                      <Upload className="h-3.5 w-3.5" />Upload {kind}
                      <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; uploadAsset(kind, f) }} />
                    </label>
                  )}
                </div>
                {url && <img src={url} alt={label} className="h-12 w-12 shrink-0 rounded-lg border border-ink-100 object-contain bg-ink-50 p-1" />}
              </div>
            )
          })}
        </div>

        {editing ? (
          <DraftEditor
            draft={editing === 'new' ? current || null : editing}
            settings={settings.data}
            canManage={canManage}
            onCancel={() => setEditing(null)}
            onSaved={() => { setEditing(null); versions.reload(); active.reload() }}
          />
        ) : (
          <>
            {canManage && (
              <div className="mb-4 flex justify-end gap-2">
                {current && <button className="btn-outline" onClick={() => setEditing('new')}><LayoutTemplate className="h-4 w-4" />Customize layout</button>}
                <button className="btn-primary" onClick={() => setEditing('new')}>New template version</button>
              </div>
            )}
            <div className="overflow-x-auto rounded-2xl border border-ink-100">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="bg-ink-50/70 text-[11px] font-semibold uppercase tracking-wider text-ink-500">
                  <tr className="border-b border-ink-100"><th className="px-4 py-3">Version</th><th className="px-4 py-3">Name</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Activated</th><th className="px-4 py-3" /></tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {(versions.data || []).map((v) => (
                    <tr key={v.id}>
                      <td className="px-4 py-3 font-mono text-xs">v{v.version_no}</td>
                      <td className="px-4 py-3">{v.name}</td>
                      <td className="px-4 py-3"><Badge tone={v.status === 'active' ? 'green' : v.status === 'draft' ? 'amber' : 'gray'}>{v.status === 'archived' ? 'Archived' : v.status === 'draft' ? 'Draft' : 'Active'}</Badge></td>
                      <td className="px-4 py-3 text-xs text-ink-500">{v.activated_at ? `${fmtDate(v.activated_at)}${v.activated_by?.full_name ? ` · ${v.activated_by.full_name}` : ''}` : '—'}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-2">
                          {canManage && v.status === 'draft' && <button className="btn-ghost !py-1 text-xs" onClick={() => setEditing(v)}>Edit layout</button>}
                          {canManage && v.status !== 'active' && <button className="btn-outline !py-1 text-xs" disabled={busy} onClick={() => makeActive(v)}>{v.status === 'archived' ? 'Roll back to this' : 'Make active'}</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
      {active.error && <p className="text-xs text-red-600">{friendlyError(active.error)}</p>}
    </div>
  )
}
