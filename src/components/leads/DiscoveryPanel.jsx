import { useEffect, useMemo, useState } from 'react'
import { Radar, XCircle, ChevronDown } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../contexts/AuthContext'
import { useFetch } from '../../hooks/useFetch'
import { friendlyError } from '../../lib/errors'
import { fmtDateTime } from '../../lib/format'
import { DISCOVERY_PROVIDERS, COMPANY_SIZE_OPTIONS, JOB_STATUS, listProviders, listDiscoveryJobs, listJobResults, setProvider, startSearch, cancelSearch } from '../../services/discovery'
import Badge from '../common/Badge'
import EmptyState from '../common/EmptyState'
import ErrorState from '../common/ErrorState'
import Spinner from '../common/Spinner'
import ConfirmDialog from '../common/ConfirmDialog'
import { Field } from '../forms/FormParts'

const label = (k) => DISCOVERY_PROVIDERS.find((p) => p.key === k)?.label || k

function ProviderSettings({ canManage, providers, reload }) {
  const [edit, setEdit] = useState({})
  const save = async (p) => {
    const v = edit[p.key] || {}
    try { await setProvider(p.key, v.enabled ?? p.enabled, Number(v.limit ?? p.credit_limit)); toast.success(`${label(p.key)} settings saved`); setEdit((e) => ({ ...e, [p.key]: undefined })); reload() }
    catch (e) { toast.error(friendlyError(e)) }
  }
  return (
    <section className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
      <h3 className="text-sm font-semibold text-ink-900">Providers and credits</h3>
      <p className="mb-4 text-xs text-ink-500">A provider can only run searches when it's switched on here, and only up to its credit limit. API keys stay on the server.</p>
      <ul className="divide-y divide-ink-100">
        {DISCOVERY_PROVIDERS.map((meta) => {
          const p = providers.find((x) => x.key === meta.key) || { key: meta.key, enabled: false, credit_limit: 0, credits_used: 0 }
          const v = edit[p.key] || {}
          const left = Math.max(0, p.credit_limit - p.credits_used)
          return (
            <li key={p.key} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-[160px] flex-1">
                <p className="text-sm font-medium text-ink-900">{meta.label}</p>
                <p className="text-xs text-ink-500">{meta.connected ? (p.enabled ? `${left} credits left of ${p.credit_limit}` : 'Switched off') : 'Connector not built yet'}</p>
              </div>
              {canManage && meta.connected && (
                <>
                  <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="accent-brand-600" checked={v.enabled ?? p.enabled} onChange={(e) => setEdit((x) => ({ ...x, [p.key]: { ...v, enabled: e.target.checked } }))} />On</label>
                  <label className="flex items-center gap-2 text-xs">Credit limit<input type="number" min="0" className="input !w-28 !py-1" value={v.limit ?? p.credit_limit} onChange={(e) => setEdit((x) => ({ ...x, [p.key]: { ...v, limit: e.target.value } }))} /></label>
                  {edit[p.key] && <button className="btn-primary !py-1.5 text-xs" onClick={() => save(p)}>Save</button>}
                </>)}
              {!canManage && meta.connected && <Badge tone={p.enabled ? 'green' : 'gray'}>{p.enabled ? 'On' : 'Off'}</Badge>}
            </li>)
        })}
      </ul>
    </section>)
}

function NewSearch({ providers, canManage, onStarted }) {
  const enabled = DISCOVERY_PROVIDERS.filter((m) => m.connected && providers.find((p) => p.key === m.key)?.enabled)
  const [f, setF] = useState({ provider: '', count: '25', industry: '', country: '', city: '', company_size: '', titles: '', keywords: '' })
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const provider = f.provider || enabled[0]?.key || ''
  const pv = providers.find((p) => p.key === provider)
  const left = pv ? Math.max(0, pv.credit_limit - pv.credits_used) : 0
  const count = Math.floor(Number(f.count) || 0)
  const tooMany = count > left
  const submit = async (e) => {
    e.preventDefault()
    if (!provider || count < 1) return
    const params = Object.fromEntries(Object.entries({
      industry: f.industry.trim(), country: f.country.trim(), city: f.city.trim(), company_size: f.company_size,
      titles: f.titles.split(',').map((s) => s.trim()).filter(Boolean), keywords: f.keywords.trim(),
    }).filter(([, v]) => (Array.isArray(v) ? v.length : v)))
    setBusy(true)
    try { await startSearch({ provider, count, params }); toast.success('Search started. Results appear here as it runs.'); onStarted() }
    catch (err) { toast.error(friendlyError(err)) } finally { setBusy(false) }
  }
  if (!canManage) return <p className="rounded-2xl bg-ink-50 p-4 text-sm text-ink-600">You can see the searches and their results. Only people who manage leads can start a search.</p>
  if (!enabled.length) return <p className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-800">Switch on a provider with a credit limit above, then start a search.</p>
  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl border border-ink-100 bg-white p-5 shadow-card">
      <h3 className="text-sm font-semibold text-ink-900">New search</h3>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Provider"><select className="input" value={provider} onChange={set('provider')}>{enabled.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select></Field>
        <Field label="How many people" error={tooMany ? `Only ${left} credits left` : null}><input type="number" min="1" max="500" className="input" value={f.count} onChange={set('count')} /></Field>
        <Field label="Company size"><select className="input" value={f.company_size} onChange={set('company_size')}><option value="">Any</option>{COMPANY_SIZE_OPTIONS.map((s) => <option key={s}>{s}</option>)}</select></Field>
        <Field label="Industry"><input className="input" value={f.industry} onChange={set('industry')} placeholder="e.g. Healthcare" /></Field>
        <Field label="Country"><input className="input" value={f.country} onChange={set('country')} /></Field>
        <Field label="City"><input className="input" value={f.city} onChange={set('city')} /></Field>
        <Field label="Job titles (comma separated)" className="sm:col-span-2"><input className="input" value={f.titles} onChange={set('titles')} placeholder="Founder, CTO, Head of Operations" /></Field>
        <Field label="Keywords"><input className="input" value={f.keywords} onChange={set('keywords')} /></Field>
      </div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-ink-500">Duplicates of existing leads are skipped, not imported twice. Each person found uses one credit.</p>
        <button className="btn-primary" disabled={busy || tooMany || count < 1 || !provider}><Radar className="h-4 w-4" />Start search</button>
      </div>
    </form>)
}

function JobResults({ jobId }) {
  const res = useFetch(() => listJobResults(jobId), [jobId])
  if (res.loading && !res.data) return <Spinner className="py-4" />
  if (res.error) return <ErrorState message={res.error} onRetry={res.reload} />
  if (!res.data.length) return <p className="py-3 text-sm text-ink-500">No people have been checked yet.</p>
  return (
    <ul className="divide-y divide-ink-100 text-sm">
      {res.data.map((r) => (
        <li key={r.id} className="flex items-center justify-between gap-3 py-2">
          <span className="truncate text-ink-900">{r.lead ? `${r.lead.first_name} ${r.lead.last_name || ''}`.trim() : r.provider_ref}</span>
          <span className="flex items-center gap-2 text-xs">
            <Badge tone={r.status === 'imported' ? 'green' : r.status === 'duplicate' ? 'amber' : 'gray'}>{r.status === 'imported' ? 'Imported' : r.status === 'duplicate' ? 'Duplicate' : 'Not imported'}</Badge>
            {r.reason && <span className="text-ink-500">{r.reason}</span>}
          </span>
        </li>))}
    </ul>)
}

export default function DiscoveryPanel() {
  const { can } = useAuth()
  const canManage = can('leads.manage')
  const providers = useFetch(listProviders, [])
  const jobs = useFetch(listDiscoveryJobs, [])
  const [open, setOpen] = useState(null)
  const [cancelling, setCancelling] = useState(null)
  const active = (jobs.data || []).some((j) => j.status === 'queued' || j.status === 'running')
  useEffect(() => { if (!active) return undefined; const t = setInterval(() => jobs.reload(), 15000); return () => clearInterval(t) /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [active])
  const reloadAll = () => { providers.reload(); jobs.reload() }
  const rows = useMemo(() => jobs.data || [], [jobs.data])

  if (providers.loading && !providers.data) return <Spinner className="py-16" />
  if (providers.error) return <ErrorState message={providers.error} onRetry={reloadAll} />
  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <ProviderSettings canManage={canManage} providers={providers.data || []} reload={reloadAll} />
        <NewSearch providers={providers.data || []} canManage={canManage} onStarted={reloadAll} />
      </div>
      <section className="rounded-2xl border border-ink-100 bg-white shadow-card">
        <div className="flex items-center justify-between border-b border-ink-100 px-5 py-3"><h3 className="text-sm font-semibold text-ink-900">Searches</h3>{active && <span className="text-xs text-ink-500">Updating…</span>}</div>
        {jobs.loading && !jobs.data ? <Spinner className="py-10" /> : jobs.error ? <ErrorState message={jobs.error} onRetry={jobs.reload} /> : !rows.length ? (
          <EmptyState icon={Radar} title="No searches yet" description="Start a search above. Its progress and the people it found appear here." />
        ) : (
          <ul className="divide-y divide-ink-100">
            {rows.map((j) => {
              const [text, tone] = JOB_STATUS[j.status] || [j.status, 'gray']
              const isOpen = open === j.id
              const filters = Object.entries(j.params || {}).filter(([, v]) => (Array.isArray(v) ? v.length : v)).map(([k, v]) => `${k.replace('_', ' ')}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' · ')
              return (
                <li key={j.id} className="px-5 py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setOpen(isOpen ? null : j.id)} aria-expanded={isOpen}>
                      <ChevronDown className={`h-4 w-4 shrink-0 text-ink-400 transition ${isOpen ? 'rotate-180' : ''}`} />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-ink-900">{label(j.provider)} · {j.requested_count} people{filters ? ` · ${filters}` : ''}</span>
                        <span className="block text-xs text-ink-500">Started {fmtDateTime(j.created_at)}{j.requested_by?.full_name ? ` by ${j.requested_by.full_name}` : ''}</span>
                      </span>
                    </button>
                    <Badge tone={tone}>{text}</Badge>
                    <span className="text-xs text-ink-600">{j.records_found} found · {j.imported} imported · {j.duplicates} duplicates · {j.rejected} rejected · {j.credits_used} credits</span>
                    {canManage && j.status === 'queued' && <button className="btn-ghost !py-1 text-xs text-red-600" onClick={() => setCancelling(j)}><XCircle className="h-3.5 w-3.5" />Cancel</button>}
                  </div>
                  {j.error_message && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{j.error_message}</p>}
                  {isOpen && <div className="mt-3 border-t border-ink-100 pt-3"><JobResults jobId={j.id} /></div>}
                </li>)
            })}
          </ul>)}
      </section>
      <ConfirmDialog open={!!cancelling} title="Cancel this search?" confirmLabel="Cancel search" onClose={() => setCancelling(null)}
        message="Only queued searches can be cancelled. People already imported stay as leads."
        onConfirm={async () => { try { await cancelSearch(cancelling.id); toast.success('Search cancelled'); setCancelling(null); jobs.reload() } catch (e) { toast.error(friendlyError(e)) } }} />
    </div>)
}
