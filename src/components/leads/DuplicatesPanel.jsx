import { useMemo, useState } from 'react'
import { Copy, GitMerge } from 'lucide-react'
import { toast } from 'sonner'
import { supabase } from '../../lib/supabase'
import { useFetch } from '../../hooks/useFetch'
import { useAuth } from '../../contexts/AuthContext'
import { friendlyError } from '../../lib/errors'
import { fmtDate } from '../../lib/format'
import Badge from '../common/Badge'
import ConfirmDialog from '../common/ConfirmDialog'
import EmptyState from '../common/EmptyState'
import ErrorState from '../common/ErrorState'
import Spinner from '../common/Spinner'

const MATCH = { phone: ['Same phone number', 'amber'], email: ['Same email', 'blue'], person: ['Same person, same company or city', 'indigo'] }

// Possible duplicate leads, grouped. Nothing is merged until a manager chooses which record to keep.
export default function DuplicatesPanel() {
  const { can } = useAuth()
  const canMerge = can('leads.manage')
  const groups = useFetch(async () => {
    const { data, error } = await supabase.rpc('duplicate_groups', { p_entity: 'leads' })
    if (error) throw error
    const byKey = new Map()
    for (const r of data || []) {
      if (!byKey.has(r.group_key)) byKey.set(r.group_key, { key: r.group_key, match: r.match_type, rows: [] })
      byKey.get(r.group_key).rows.push(r)
    }
    return [...byKey.values()]
  }, [])
  const [keep, setKeep] = useState({})
  const [confirm, setConfirm] = useState(null)
  const [busy, setBusy] = useState(false)
  const pending = useMemo(() => confirm && { ...confirm, removeCount: confirm.group.rows.length - 1 }, [confirm])

  const merge = async () => {
    const { group } = confirm
    const keepId = keep[group.key] || group.rows[0].record_id
    setBusy(true)
    try {
      for (const r of group.rows) if (r.record_id !== keepId) await supabase.rpc('merge_records', { p_entity: 'leads', p_keep: keepId, p_remove: r.record_id, p_choices: {} }).then(({ error }) => { if (error) throw error })
      toast.success('Duplicates merged. Blank details were filled from the removed records.')
      setConfirm(null); groups.reload()
    } catch (e) { toast.error(friendlyError(e)) } finally { setBusy(false) }
  }

  if (groups.loading && !groups.data) return <Spinner className="py-16" />
  if (groups.error) return <ErrorState message={groups.error} onRetry={groups.reload} />
  if (!groups.data.length) return <EmptyState icon={Copy} title="No possible duplicates" description="Leads that share a phone number, an email, or the same person at the same company appear here." />
  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-500">{groups.data.length} possible {groups.data.length === 1 ? 'duplicate' : 'duplicates'}. Only people with permission to manage leads can merge. Choose the record to keep; the others are merged into it and their history is kept.</p>
      {groups.data.map((g) => {
        const keepId = keep[g.key] || g.rows[0].record_id
        return (
          <section key={g.key} className="rounded-2xl border border-ink-100 bg-white p-4 shadow-card">
            <div className="mb-3 flex items-center justify-between gap-3">
              <Badge tone={MATCH[g.match]?.[1] || 'gray'}>{MATCH[g.match]?.[0] || 'Possible match'}</Badge>
              {canMerge && <button className="btn-outline !py-1.5 text-xs" onClick={() => setConfirm({ group: g })}><GitMerge className="h-3.5 w-3.5" />Merge into selected</button>}
            </div>
            <ul className="divide-y divide-ink-100">
              {g.rows.map((r) => (
                <li key={r.record_id} className="flex items-center gap-3 py-2.5">
                  {canMerge && <input type="radio" name={`keep-${g.key}`} aria-label={`Keep ${r.label}`} checked={keepId === r.record_id} onChange={() => setKeep((k) => ({ ...k, [g.key]: r.record_id }))} className="accent-brand-600" />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink-900">{r.label || 'Unnamed lead'}{keepId === r.record_id && canMerge ? <span className="ml-2 text-xs font-normal text-brand-700">will be kept</span> : null}</p>
                    <p className="truncate text-xs text-ink-500">{r.detail || '—'} · created {fmtDate(r.created_at)}</p>
                  </div>
                </li>))}
            </ul>
          </section>)
      })}
      <ConfirmDialog open={!!pending} title="Merge these leads?" confirmLabel={busy ? 'Merging…' : 'Merge'} onClose={() => !busy && setConfirm(null)} onConfirm={merge}
        message={pending ? `${pending.removeCount} ${pending.removeCount === 1 ? 'lead' : 'leads'} will be merged into the one you kept. Their activities, tasks and deals move to it. The removed records are kept in the merge history.` : ''} />
    </div>)
}
