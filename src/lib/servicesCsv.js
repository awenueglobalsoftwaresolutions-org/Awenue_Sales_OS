// Services import and export. The rules here are the single source for the columns, the allowed values and the checks.
import Papa from 'papaparse'

export const SERVICE_COLUMNS = ['name', 'kind', 'category', 'short_description', 'long_description', 'pricing_model', 'default_price', 'default_tax_rate', 'keywords', 'is_active']
export const INTERNAL_COLUMN = 'internal_cost'
export const KINDS = { company: 'Company service', third_party: 'Third-party service' }
export const PRICING_MODELS = ['fixed', 'hourly', 'daily', 'weekly', 'monthly', 'quarterly', 'half_yearly', 'yearly', 'custom']
const MAX = { name: 120, category: 80, short_description: 300, long_description: 5000, keywords: 400 }
const yes = ['yes', 'y', 'true', '1', 'active']
const no = ['no', 'n', 'false', '0', 'inactive']

const text = (v) => String(v ?? '').trim()
const numberOrNull = (v) => { const t = text(v).replace(/,/g, ''); return t === '' ? null : Number(t) }

// Turns a row from a file into the values the database takes. Returns { values, errors }.
export function normaliseServiceRow(raw) {
  const errors = []
  const name = text(raw.name)
  if (!name) errors.push('Name is required')
  if (name.length > MAX.name) errors.push(`Name must be ${MAX.name} characters or fewer`)
  const kindIn = text(raw.kind).toLowerCase().replace(/[\s-]+/g, '_') || 'company'
  const kind = kindIn === 'company' || kindIn === 'company_service' ? 'company' : kindIn === 'third_party' || kindIn === 'thirdparty' ? 'third_party' : null
  if (!kind) errors.push('Kind must be "company" or "third_party"')
  const pricing = text(raw.pricing_model).toLowerCase().replace(/[\s-]+/g, '_') || 'fixed'
  if (!PRICING_MODELS.includes(pricing)) errors.push(`Pricing must be one of: ${PRICING_MODELS.join(', ')}`)
  const price = numberOrNull(raw.default_price)
  if (price !== null && (!Number.isFinite(price) || price < 0)) errors.push('Price must be a number, 0 or more')
  const tax = numberOrNull(raw.default_tax_rate)
  if (tax !== null && (!Number.isFinite(tax) || tax < 0 || tax > 100)) errors.push('Tax rate must be between 0 and 100')
  const cost = numberOrNull(raw[INTERNAL_COLUMN])
  if (cost !== null && (!Number.isFinite(cost) || cost < 0)) errors.push('Internal cost must be a number, 0 or more')
  const short = text(raw.short_description), long = text(raw.long_description)
  if (short.length > MAX.short_description) errors.push(`Short description must be ${MAX.short_description} characters or fewer`)
  if (long.length > MAX.long_description) errors.push(`Long description must be ${MAX.long_description} characters or fewer`)
  const activeRaw = text(raw.is_active).toLowerCase()
  const active = activeRaw === '' || yes.includes(activeRaw) ? true : no.includes(activeRaw) ? false : null
  if (active === null) errors.push('Active must be yes or no')
  const keywords = text(raw.keywords).split(/[;,]/).map((k) => k.trim()).filter(Boolean)
  const values = {
    name, kind, category: text(raw.category) || null, short_description: short || null, long_description: long || null,
    pricing_model: pricing, default_price: price ?? 0, default_tax_rate: tax ?? 0, keywords, is_active: active ?? true,
  }
  if (cost !== null) values.internal_cost = cost
  return { values, errors }
}

// Checks every row. A name already in the catalogue is skipped (it isn't overwritten), and names repeated in the file are skipped after the first.
export function reviewServiceRows(rawRows, existingNames) {
  const existing = new Set([...existingNames].map((n) => text(n).toLowerCase()))
  const seen = new Map()
  return rawRows.map((raw, i) => {
    const { values, errors } = normaliseServiceRow(raw)
    const line = i + 2
    if (errors.length) return { line, status: 'error', reason: errors.join('; '), values: null, label: text(raw.name) || `Row ${line}` }
    const key = values.name.toLowerCase()
    if (existing.has(key)) return { line, status: 'exists', reason: 'Already in the catalogue. Change it on the Services page; it is not overwritten here.', values: null, label: values.name }
    if (seen.has(key)) return { line, status: 'duplicate', reason: `Repeated in this file (row ${seen.get(key)})`, values: null, label: values.name }
    seen.set(key, line)
    return { line, status: 'ready', reason: '', values, label: values.name }
  })
}

// Export: one shape for CSV and Excel. The internal cost column is only included for people who can manage services.
export function servicesForExport(services, { canSeeCost }) {
  const cols = canSeeCost ? [...SERVICE_COLUMNS, INTERNAL_COLUMN] : SERVICE_COLUMNS
  const rows = services.map((s) => {
    const r = {
      name: s.name, kind: s.kind || 'company', category: s.category || '', short_description: s.short_description || '', long_description: s.long_description || '',
      pricing_model: s.pricing_model || 'fixed', default_price: s.default_price ?? 0, default_tax_rate: s.default_tax_rate ?? 0,
      keywords: (s.keywords || []).join('; '), is_active: s.is_active ? 'yes' : 'no',
    }
    if (canSeeCost) r[INTERNAL_COLUMN] = s.internal_cost ?? ''
    return r
  })
  return { cols, rows }
}

export function toCsvText(cols, rows) {
  return '\uFEFF' + Papa.unparse({ fields: cols, data: rows.map((r) => cols.map((c) => { const v = r[c]; return typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v })) })
}

export function parseCsvText(text) {
  const out = Papa.parse(text.replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: 'greedy' })
  return { headers: out.meta.fields || [], rows: out.data }
}

// Excel: the first sheet, first row is the header.
export async function xlsxFromRows(cols, rows) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Services')
  ws.addRow(cols); rows.forEach((r) => ws.addRow(cols.map((c) => r[c])))
  ws.getRow(1).font = { bold: true }
  cols.forEach((_, i) => { ws.getColumn(i + 1).width = i === 0 ? 30 : 18 })
  return wb.xlsx.writeBuffer()
}
export async function rowsFromXlsx(buffer) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer)
  const ws = wb.worksheets[0]
  if (!ws) return { headers: [], rows: [] }
  const headers = []; ws.getRow(1).eachCell({ includeEmpty: false }, (c, n) => { headers[n - 1] = text(c.value) })
  const rows = []
  ws.eachRow((row, n) => {
    if (n === 1) return
    const r = {}; headers.forEach((h, i) => { if (h) { const v = row.getCell(i + 1).value; r[h] = v && typeof v === 'object' && v.text ? v.text : (v ?? '') } })
    if (Object.values(r).some((v) => text(v) !== '')) rows.push(r)
  })
  return { headers: headers.filter(Boolean), rows }
}

// Header names are matched loosely: "Default Price", "default_price" and "defaultprice" are the same column.
export const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '')
export function mapRows(rows, headers) {
  const want = [...SERVICE_COLUMNS, INTERNAL_COLUMN]
  const by = Object.fromEntries(headers.map((h) => [norm(h), h]))
  const map = Object.fromEntries(want.map((c) => [c, by[norm(c)] || null]))
  const missing = ['name'].filter((c) => !map[c])
  return { map, missing, rows: rows.map((r) => Object.fromEntries(want.map((c) => [c, map[c] ? r[map[c]] : '']))) }
}
