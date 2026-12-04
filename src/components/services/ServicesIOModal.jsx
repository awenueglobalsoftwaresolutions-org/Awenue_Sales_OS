import { useState } from 'react'
import { Download, Upload, FileSpreadsheet } from 'lucide-react'
import { toast } from 'sonner'
import Modal from '../common/Modal'
import Badge from '../common/Badge'
import { downloadCsv } from '../../lib/csv'
import { friendlyError } from '../../lib/errors'
import { SERVICE_COLUMNS, reviewServiceRows, servicesForExport, toCsvText, parseCsvText, xlsxFromRows, rowsFromXlsx, mapRows } from '../../lib/servicesCsv'
import { catalogueNames, saveNewServices } from '../../services/servicesIO'

const TONE = { ready: 'green', exists: 'amber', duplicate: 'amber', error: 'red' }
const LABEL = { ready: 'Ready', exists: 'Already exists', duplicate: 'Repeated', error: 'Fix this' }
const TEMPLATE = [{ name: 'Example: Website Development', kind: 'company', category: 'Development', short_description: 'Responsive website with CMS', long_description: '',
  pricing_model: 'fixed', default_price: 750, default_tax_rate: 10, keywords: 'web; site; website', is_active: 'yes' }]

function download(name, blob) {
  const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

// Export the catalogue as CSV or Excel. Import creates new services from a CSV or Excel file after a preview.
export default function ServicesIOModal({ mode, services, canSeeCost, workspaceId, userId, onClose, onDone }) {
  const [format, setFormat] = useState('xlsx')
  const [review, setReview] = useState(null)
  const [busy, setBusy] = useState(false)
  const [fileName, setFileName] = useState('')

  const doExport = async () => {
    setBusy(true)
    try {
      const { cols, rows } = servicesForExport(services, { canSeeCost })
      const stamp = new Date().toISOString().slice(0, 10)
      if (format === 'csv') downloadCsv(`services-${stamp}.csv`, toCsvText(cols, rows))
      else download(`services-${stamp}.xlsx`, new Blob([await xlsxFromRows(cols, rows)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
      toast.success(`Exported ${rows.length} ${rows.length === 1 ? 'service' : 'services'}`)
    } catch (e) { toast.error(friendlyError(e)) } finally { setBusy(false) }
  }
  const downloadTemplate = () => downloadCsv('services-template.csv', toCsvText(SERVICE_COLUMNS, TEMPLATE))

  const onFile = async (file) => {
    if (!file) return
    setBusy(true); setFileName(file.name)
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('That file is larger than 5 MB.')
      const parsed = /\.xlsx$/i.test(file.name) ? await rowsFromXlsx(await file.arrayBuffer()) : parseCsvText(await file.text())
      const { missing, rows } = mapRows(parsed.rows, parsed.headers)
      if (missing.length) throw new Error('The file needs a "name" column. Download the template to see the columns.')
      if (!rows.length) throw new Error('The file has no services in it.')
      if (rows.length > 1000) throw new Error('Import up to 1,000 services at a time.')
      setReview(reviewServiceRows(rows, await catalogueNames()))
    } catch (e) { setReview(null); toast.error(e.message || friendlyError(e)) } finally { setBusy(false) }
  }

  const ready = review ? review.filter((r) => r.status === 'ready') : []
  const counts = review ? Object.fromEntries(['ready', 'exists', 'duplicate', 'error'].map((k) => [k, review.filter((r) => r.status === k).length])) : {}
  const doImport = async () => {
    setBusy(true)
    try { const n = await saveNewServices(ready.map((r) => r.values), workspaceId, userId); toast.success(`Added ${n} ${n === 1 ? 'service' : 'services'}`); onDone(); onClose() }
    catch (e) { toast.error(friendlyError(e)) } finally { setBusy(false) }
  }

  if (mode === 'export') {
    return (
      <Modal open title="Export services" onClose={onClose}>
        <p className="mb-4 text-sm text-ink-600">Exports the services you can see now, including any search you have applied. {canSeeCost ? 'Internal cost is included because you can manage services.' : 'Internal cost is not included.'}</p>
        <label className="block text-sm font-medium text-ink-700">Format
          <select className="input mt-1.5" value={format} onChange={(e) => setFormat(e.target.value)}><option value="xlsx">Excel (.xlsx)</option><option value="csv">CSV (.csv)</option></select></label>
        <div className="mt-5 flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Close</button>
          <button className="btn-primary" onClick={doExport} disabled={busy || !services.length}><Download className="h-4 w-4" />Export</button></div>
      </Modal>)
  }

  return (
    <Modal open title="Import services" onClose={() => !busy && onClose()} size="lg">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-ink-50 p-4 text-sm">
          <span className="text-ink-600">Start from the template so the columns are right. Import adds new services only; existing ones are never changed here.</span>
          <button className="btn-outline" onClick={downloadTemplate}><FileSpreadsheet className="h-4 w-4" />Template (CSV)</button>
        </div>
        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-ink-200 p-6 text-sm text-ink-600 hover:border-brand-400">
          <Upload className="h-4 w-4" />{fileName || 'Choose a .csv or .xlsx file'}
          <input type="file" accept=".csv,.xlsx" className="sr-only" disabled={busy} onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; onFile(f) }} />
        </label>
        {review && (
          <>
            <div className="flex flex-wrap gap-2 text-sm">
              <Badge tone="green">{counts.ready} ready</Badge><Badge tone="amber">{counts.exists} already exist</Badge>
              <Badge tone="amber">{counts.duplicate} repeated</Badge><Badge tone="red">{counts.error} need fixing</Badge>
            </div>
            <div className="max-h-72 overflow-auto rounded-xl border border-ink-100">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-ink-50 text-[11px] font-semibold uppercase tracking-wider text-ink-500"><tr><th className="px-3 py-2">Row</th><th className="px-3 py-2">Service</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Why</th></tr></thead>
                <tbody className="divide-y divide-ink-100">
                  {review.slice(0, 200).map((r) => (
                    <tr key={r.line}><td className="px-3 py-2 text-ink-500">{r.line}</td><td className="px-3 py-2">{r.label}</td>
                      <td className="px-3 py-2"><Badge tone={TONE[r.status]}>{LABEL[r.status]}</Badge></td><td className="px-3 py-2 text-xs text-ink-600">{r.reason}</td></tr>))}
                </tbody>
              </table>
            </div>
            {review.length > 200 && <p className="text-xs text-ink-500">Showing the first 200 rows. All {review.length} are checked.</p>}
          </>)}
        <div className="flex justify-end gap-2 pt-2">
          <button className="btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn-primary" onClick={doImport} disabled={busy || !ready.length}><Upload className="h-4 w-4" />Import {ready.length} {ready.length === 1 ? 'service' : 'services'}</button>
        </div>
      </div>
    </Modal>)
}
