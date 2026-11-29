// Invoice arithmetic. Mirrors the database trigger exactly (exact decimal maths, halves rounded up), so the live preview,
// the PDF and the saved invoice always agree. The database remains the source of truth.

const big = (value, decimals) => BigInt(Math.round(Number(value || 0) * 10 ** decimals))
const roundDiv = (num, den) => (num + den / 2n) / den                 // inputs are never negative
const toNumber = (cents) => Number(cents) / 100

export function calcLine({ quantity, unit_price, discount_type = 'percent', discount_value = 0, tax_rate = 0 }) {
  const qty = big(quantity, 3), price = big(unit_price, 2)
  const subtotal = roundDiv(qty * price, 1000n)                         // cents
  const dv = big(discount_value, 2)
  const discount = discount_type === 'percent' ? roundDiv(subtotal * dv, 10000n) : (dv < subtotal ? dv : subtotal)
  const tax = roundDiv((subtotal - discount) * big(tax_rate, 2), 10000n)
  return { subtotal: toNumber(subtotal), discount: toNumber(discount), tax: toNumber(tax), total: toNumber(subtotal - discount + tax),
           _c: { subtotal, discount, tax } }
}

// overall: { type: 'percent' | 'amount', value } applies to the whole invoice, after line discounts.
// It is shared across lines in proportion to each line's net amount; the last line takes the remainder.
// Tax is charged on each line after its share. The database (migration 0025) uses the same integer-cent rules.
export function calcInvoice(items, overall = null) {
  const base = items.map((it) => calcLine(it))
  const net = base.reduce((n, l) => n + (l._c.subtotal - l._c.discount), 0n)
  let d = 0n
  if (overall && Number(overall.value) > 0) {
    d = overall.type === 'percent' ? roundDiv(net * big(overall.value, 2), 10000n) : (big(overall.value, 2) < net ? big(overall.value, 2) : net)
  }
  let running = 0n
  const lines = base.map((l, i) => {
    const lineNet = l._c.subtotal - l._c.discount
    const alloc = i === base.length - 1 ? d - running : (net === 0n ? 0n : roundDiv(d * lineNet, net))
    running += alloc
    const tax = roundDiv((lineNet - alloc) * big(items[i].tax_rate, 2), 10000n)
    return { ...l, overall: toNumber(alloc), tax: toNumber(tax), total: toNumber(lineNet - alloc + tax), _c: { ...l._c, overall: alloc, tax } }
  })
  let s = 0n, dd = 0n, x = 0n
  lines.forEach((l) => { s += l._c.subtotal; dd += l._c.discount; x += l._c.tax })
  // tax broken down by rate, for the PDF
  const byRate = new Map()
  items.forEach((it, i) => { const r = Number(it.tax_rate || 0); if (r > 0) byRate.set(r, (byRate.get(r) || 0n) + lines[i]._c.tax) })
  return {
    lines, subtotal: toNumber(s), discount: toNumber(dd), overall: toNumber(d), taxable: toNumber(s - dd - d), tax: toNumber(x),
    total: toNumber(s - dd - d + x),
    taxBreakdown: [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([rate, cents]) => ({ rate, amount: toNumber(cents) })),
  }
}

// Sent invoices that are past their due date and still have a balance count as overdue.
export function effectiveStatus(inv, today = new Date().toISOString().slice(0, 10)) {
  return (inv.status === 'sent' || inv.status === 'partially_paid') && inv.due_date < today ? 'overdue' : inv.status
}
