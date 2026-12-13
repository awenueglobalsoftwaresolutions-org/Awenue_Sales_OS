import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertCircle, CheckCircle2, Clock, CreditCard, FileEdit, Plus, Receipt, Send } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../contexts/AuthContext'
import { useFetch } from '../../hooks/useFetch'
import { useListQuery } from '../../hooks/useListQuery'
import { addPayment, listInvoices, getSummary } from '../../services/invoices'
import { friendlyError } from '../../lib/errors'
import { listProfiles } from '../../services/lookups'
import { effectiveStatus } from '../../lib/invoiceCalc'
import { fmtDay, fmtMoney } from '../../lib/format'
import Gate from '../../components/layout/Gate'
import PageHeader from '../../components/common/PageHeader'
import StatTile from '../../components/common/StatTile'
import { FilterBar, FilterSelect } from '../../components/common/FilterBar'
import DataTable from '../../components/tables/DataTable'
import Pagination from '../../components/common/Pagination'
import EmptyState from '../../components/common/EmptyState'
import ErrorState from '../../components/common/ErrorState'
import Badge from '../../components/common/Badge'
import Modal from '../../components/common/Modal'
import InvoiceForm from './InvoiceForm'

const STATUS_OPTS = [{ value: 'draft', label: 'Draft' }, { value: 'sent', label: 'Sent' }, { value: 'partially_paid', label: 'Partially paid' }, { value: 'paid', label: 'Paid' }, { value: 'overdue', label: 'Overdue' }, { value: 'cancelled', label: 'Cancelled' }]
const STATUS_TONE = { draft: 'gray', sent: 'blue', partially_paid: 'amber', paid: 'green', overdue: 'red', cancelled: 'gray' }
const today = () => new Date().toISOString().slice(0, 10)

export default function InvoicesPage() {
  const { can, profile } = useAuth()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const list = useListQuery(listInvoices, { initialSort: { key: 'created_at', dir: 'desc' } })
  const users = useFetch(listProfiles, [])
  const summary = useFetch(getSummary, [])
  const [creating, setCreating] = useState(false)
  const [payingInvoice, setPayingInvoice] = useState(null)
  const [payAmount, setPayAmount] = useState('')
  const [payMethod, setPayMethod] = useState('bank_transfer')
  const [payNotes, setPayNotes] = useState('')
  const [payBusy, setPayBusy] = useState(false)

  useEffect(() => { if (params.get('new')) { setCreating(true); setParams({}, { replace: true }) } }, [params, setParams])

  const openPayModal = (e, inv) => {
    e.stopPropagation()
    setPayingInvoice(inv)
    setPayAmount(String(Number(inv.balance || 0)))
    setPayMethod('bank_transfer')
    setPayNotes('')
  }

  const submitPayment = async (e) => {
    e.preventDefault()
    if (!payingInvoice) return
    const amt = Number(payAmount)
    if (!amt || amt <= 0) { toast.error('Enter a valid payment amount.'); return }
    if (amt > Number(payingInvoice.balance)) { toast.error(`Amount cannot exceed remaining balance (${fmtMoney(payingInvoice.balance, payingInvoice.currency)}).`); return }
    setPayBusy(true)
    try {
      await addPayment({
        invoice_id: payingInvoice.id,
        workspace_id: payingInvoice.workspace_id,
        amount: amt,
        paid_on: today(),
        method: payMethod || null,
        notes: payNotes.trim() || null,
        created_by: profile?.id,
      })
      toast.success(amt >= Number(payingInvoice.balance) ? 'Invoice marked as Paid' : 'Partial payment recorded')
      setPayingInvoice(null)
      list.reload()
      summary.reload()
    } catch (err) {
      toast.error(friendlyError(err))
    } finally {
      setPayBusy(false)
    }
  }

  const money = (obj) => { const e = Object.entries(obj || {}); return e.length ? e.map(([c, v]) => fmtMoney(v, c)).join(' · ') : '—' }
  const s = summary.data

  const columns = [
    { key: 'invoice_number', header: 'Invoice #', render: (r) => <span className="font-mono font-semibold text-brand-700">{r.invoice_number}</span> },
    { key: 'bill_to_name', header: 'Bill to', render: (r) => <div><p className="font-medium text-ink-900">{r.bill_to_name}</p><p className="text-xs text-ink-500">{r.organization?.name || r.bill_to_email || ''}</p></div> },
    { key: 'issue_date', header: 'Issue date', sortKey: 'issue_date', render: (r) => fmtDay(r.issue_date) },
    { key: 'due_date', header: 'Due date', sortKey: 'due_date', render: (r) => <span className={effectiveStatus(r, today()) === 'overdue' ? 'font-semibold text-red-600' : ''}>{fmtDay(r.due_date)}</span> },
    { key: 'total', header: 'Total', sortKey: 'total', render: (r) => <span className="font-semibold text-ink-900">{fmtMoney(r.total, r.currency)}</span> },
    { key: 'paid', header: 'Paid', render: (r) => {
      const paid = r.amount_paid != null ? Number(r.amount_paid) : Math.max(0, Number(r.total || 0) - Number(r.balance || 0))
      return paid > 0 ? <span className="font-medium text-emerald-700">{fmtMoney(paid, r.currency)}</span> : '—'
    } },
    { key: 'balance', header: 'Remaining', render: (r) => Number(r.balance) > 0 ? <span className="font-medium text-amber-600">{fmtMoney(r.balance, r.currency)}</span> : '—' },
    { key: 'status', header: 'Status', render: (r) => <Badge tone={STATUS_TONE[effectiveStatus(r, today())] || 'gray'}>{effectiveStatus(r, today()).replace('_', ' ')}</Badge> },
    { key: 'pay', header: '', className: 'w-32', render: (r) => (
      can('invoices.edit') && Number(r.balance) > 0 && r.status !== 'cancelled' ? (
        <button type="button" onClick={(e) => openPayModal(e, r)}
          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100">
          <CreditCard className="h-3.5 w-3.5" />Record Payment
        </button>
      ) : null
    ) },
  ]
  const addButton = can('invoices.create') && <button className="btn-primary" onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New invoice</button>
  const hasOverdue = s && Object.values(s.overdue || {}).some((v) => Number(v) > 0)

  return (
    <Gate perm="invoices.view">
      <div className="w-full space-y-5 animate-fade-up">
        <PageHeader title="Invoices" subtitle="Generate, track and collect payments" icon={Receipt} actions={addButton} />
        {s && (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
            <StatTile icon={FileEdit} label="Drafts" value={s.drafts} to="?status=draft" tone="brand" />
            <StatTile icon={Send} label="Outstanding" value={money(s.outstanding)} to="?status=sent" tone="sky" />
            <StatTile icon={AlertCircle} label="Overdue" value={money(s.overdue)} to="?status=overdue" danger={hasOverdue} tone="amber" />
            <StatTile icon={Clock} label="Overdue count" value={s.overdue_count} to="?status=overdue" danger={s.overdue_count > 0} tone="amber" />
            <StatTile icon={CheckCircle2} label="Collected this month" value={money(s.collected_month)} to="?status=paid" tone="emerald" />
          </div>
        )}

        <FilterBar search={list.search} onSearch={list.setSearch} placeholder="Search invoice number, bill-to name" isFiltered={list.isFiltered} onClear={list.clearFilters}>
          <FilterSelect label="Any status" value={list.filters.status} onChange={(v) => list.setFilter('status', v)} options={STATUS_OPTS} />
          <FilterSelect label="Anyone" value={list.filters.created_by} onChange={(v) => list.setFilter('created_by', v)} options={(users.data || []).map((u) => ({ value: u.id, label: u.full_name || u.email }))} />
        </FilterBar>

        {list.error && !list.rows.length ? <ErrorState message={list.error} onRetry={list.reload} /> : (
          <>
            <DataTable columns={columns} rows={list.rows} loading={list.loading} sort={list.sort} onSort={list.toggleSort} onRowClick={(r) => navigate(`/invoices/${r.id}`)}
              empty={list.isFiltered
                ? <EmptyState illustration="search" title="No invoices match" description="Try different filters." />
                : <EmptyState illustration="invoices" title="No invoices yet" description="Create your first invoice." action={addButton} />} />
            <Pagination page={list.page} pageSize={list.pageSize} total={list.total} onPage={list.setPage} />
          </>
        )}
      </div>
      <Modal open={creating} title="New invoice" onClose={() => setCreating(false)} size="xl">
        {creating && <InvoiceForm onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); list.reload(); navigate(`/invoices/${id}`) }} />}
      </Modal>
      <Modal open={Boolean(payingInvoice)} title={`Record Payment · ${payingInvoice?.invoice_number || ''}`} onClose={() => !payBusy && setPayingInvoice(null)} size="sm">
        {payingInvoice && (
          <form onSubmit={submitPayment} className="space-y-4">
            <div className="rounded-xl bg-ink-50 p-3 text-xs text-ink-600 space-y-1">
              <div className="flex justify-between"><span>Invoice Total:</span><strong className="text-ink-900">{fmtMoney(payingInvoice.total, payingInvoice.currency)}</strong></div>
              <div className="flex justify-between"><span>Remaining Balance:</span><strong className="text-amber-700">{fmtMoney(payingInvoice.balance, payingInvoice.currency)}</strong></div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-700">Amount Paid</label>
              <input type="number" step="0.01" min="0.01" max={payingInvoice.balance} className="input" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-700">Payment Method</label>
              <select className="input" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                <option value="bank_transfer">Bank transfer</option>
                <option value="cash">Cash</option>
                <option value="cheque">Cheque</option>
                <option value="online">Online</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-700">Notes</label>
              <textarea rows={2} className="input" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder="Optional payment reference or notes" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className="btn-ghost" onClick={() => setPayingInvoice(null)} disabled={payBusy}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={payBusy}>{payBusy ? 'Saving…' : 'Save Payment'}</button>
            </div>
          </form>
        )}
      </Modal>
    </Gate>
  )
}
