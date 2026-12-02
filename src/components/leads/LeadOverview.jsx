import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CalendarClock, CalendarCheck, CheckCircle2, CircleSlash, Copy, Layers, MinusCircle, ShieldQuestion, Sparkles, Target, UserCheck, UserMinus, Users } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useFetch } from '../../hooks/useFetch'
import { useDebounce } from '../../hooks/useDebounce'
import { listProfiles } from '../../services/lookups'
import { getLeadOverview } from '../../services/leads'
import { LEAD_STATUSES, PRIORITIES, LEAD_SOURCES, COMPANY_SIZES } from '../../constants/options'
import { friendlyError } from '../../lib/errors'
import EmptyState from '../common/EmptyState'
import ErrorState from '../common/ErrorState'
import Spinner from '../common/Spinner'

const EMPTY = { from: '', to: '', source: '', industry: '', city: '', country: '', assigned: '', status: '', priority: '', size: '' }

// Each card: what it counts, the icon, and where clicking it takes you.
const CARDS = [
  ['total', 'Total leads', Users, 'brand', { view: 'list' }],
  ['new', 'New leads', Sparkles, 'violet', { view: 'list', status: 'new' }],
  ['unassigned', 'Unassigned', UserMinus, 'amber', { view: 'list' }],
  ['assigned', 'Assigned', UserCheck, 'sky', { view: 'list' }],
  ['contacted', 'Contacted', CircleSlash, 'sky', { view: 'list', status: 'contacted' }],
  ['interested', 'Interested', Target, 'violet', null],
  ['followups_due', 'Follow-ups due today', CalendarClock, 'amber', { href: '/tasks' }],
  ['followups_overdue', 'Overdue follow-ups', AlertTriangle, 'rose', { href: '/tasks?due=overdue' }],
  ['meetings_scheduled', 'Meetings scheduled', CalendarCheck, 'brand', { href: '/tasks' }],
  ['qualified', 'Qualified', Layers, 'sky', { view: 'list', status: 'qualified' }],
  ['converted', 'Converted', CheckCircle2, 'emerald', { view: 'list', status: 'converted' }],
  ['lost', 'Lost', MinusCircle, 'rose', { view: 'list', status: 'lost' }],
  ['duplicates', 'Possible duplicates', Copy, 'amber', { view: 'duplicates' }],
  ['unverified_contacts', 'Unverified contacts', ShieldQuestion, 'amber', null],
]
const TONE = { brand: 'bg-brand-50 text-brand-700', violet: 'bg-violet-50 text-violet-700', amber: 'bg-amber-50 text-amber-700', sky: 'bg-sky-50 text-sky-700', rose: 'bg-rose-50 text-rose-700', emerald: 'bg-emerald-50 text-emerald-700' }

const Field = ({ label, children }) => <label className="block"><span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-ink-500">{label}</span>{children}</label>

export default function LeadOverview({ onOpenList }) {
  const [f, setF] = useState(EMPTY)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const debounced = useDebounce(f, 300)
  const users = useFetch(listProfiles, [])
  const [state, setState] = useState({ data: null, loading: true, error: null, updated: null })
  const seq = useRef(0)

  const load = async () => {
    const id = ++seq.current
    setState((s) => ({ ...s, loading: true }))
    try {
      const data = await getLeadOverview(debounced)
      if (id === seq.current) setState({ data, loading: false, error: null, updated: new Date() })
    } catch (e) {
      if (id === seq.current) setState((s) => ({ ...s, loading: false, error: friendlyError(e) }))
    }
  }
  useEffect(() => { load() /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [debounced])

  // Live refresh: any change to leads or tasks the person can see schedules one reload.
  const timer = useRef(null)
  useEffect(() => {
    const refresh = () => { clearTimeout(timer.current); timer.current = setTimeout(load, 500) }
    const channel = supabase.channel(`lead-overview-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leads' }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, refresh)
      .subscribe()
    return () => { clearTimeout(timer.current); supabase.removeChannel(channel) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced])

  const active = useMemo(() => Object.values(f).some(Boolean), [f])
  const d = state.data

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 rounded-2xl border border-ink-100 bg-white p-4 shadow-card sm:grid-cols-4 lg:grid-cols-5">
        <Field label="From"><input type="date" className="input !py-1.5 text-sm" value={f.from} onChange={set('from')} aria-label="Created from" /></Field>
        <Field label="To"><input type="date" className="input !py-1.5 text-sm" value={f.to} onChange={set('to')} aria-label="Created to" /></Field>
        <Field label="Source"><select className="input !py-1.5 text-sm" value={f.source} onChange={set('source')} aria-label="Lead source"><option value="">Any</option>{LEAD_SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></Field>
        <Field label="Industry"><input className="input !py-1.5 text-sm" value={f.industry} onChange={set('industry')} placeholder="e.g. Healthcare" aria-label="Industry" /></Field>
        <Field label="City"><input className="input !py-1.5 text-sm" value={f.city} onChange={set('city')} aria-label="City" /></Field>
        <Field label="Country"><input className="input !py-1.5 text-sm" value={f.country} onChange={set('country')} aria-label="Country" /></Field>
        <Field label="Assigned to"><select className="input !py-1.5 text-sm" value={f.assigned} onChange={set('assigned')} aria-label="Assigned employee"><option value="">Anyone</option>{(users.data || []).map((u) => <option key={u.id} value={u.id}>{u.full_name || u.email}</option>)}</select></Field>
        <Field label="Status"><select className="input !py-1.5 text-sm" value={f.status} onChange={set('status')} aria-label="Lead status"><option value="">Any</option>{LEAD_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></Field>
        <Field label="Priority"><select className="input !py-1.5 text-sm" value={f.priority} onChange={set('priority')} aria-label="Priority"><option value="">Any</option>{PRIORITIES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></Field>
        <Field label="Company size"><select className="input !py-1.5 text-sm" value={f.size} onChange={set('size')} aria-label="Company size"><option value="">Any</option>{COMPANY_SIZES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></Field>
        {active && <div className="col-span-full flex justify-end"><button className="text-xs font-semibold text-brand-700 hover:underline" onClick={() => setF(EMPTY)}>Clear filters</button></div>}
      </div>

      {state.error && <ErrorState message={state.error} onRetry={load} />}
      {!d && state.loading && <Spinner className="py-16" />}
      {d && d.total === 0 && !active && <EmptyState icon={Users} title="No leads yet" description="Add a lead, import a CSV, or wait for website enquiries. The numbers here update as they arrive." />}
      {d && (
        <div className={`grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-3 xl:grid-cols-5 ${state.loading ? 'opacity-60' : ''}`}>
          {CARDS.map(([key, label, Icon, tone, go]) => {
            const v = d[key]
            const untracked = v === null
            return (
              <button key={key} type="button" disabled={untracked || !go}
                onClick={() => { if (go?.href) window.location.assign(go.href); else if (go) onOpenList(go) }}
                className="group rounded-2xl border border-ink-100 bg-white p-4 text-left shadow-card transition enabled:hover:-translate-y-0.5 enabled:hover:shadow-card-hover disabled:cursor-default">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[11px] font-medium text-ink-500 sm:text-xs">{label}</p>
                  <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl ${TONE[tone]}`} aria-hidden><Icon className="h-4 w-4" /></span>
                </div>
                {untracked
                  ? <p className="mt-2 text-sm font-medium text-ink-400">Not tracked yet</p>
                  : <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-ink-900">{v ?? 0}</p>}
              </button>)
          })}
        </div>)}
      {d && <p className="text-[11px] text-ink-400">Updated {state.updated?.toLocaleTimeString('en-GB')} · live</p>}
    </div>)
}
