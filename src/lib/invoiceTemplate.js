// The invoice PDF layout. It reproduces the "black and white minimalist" design (A4, Poppins + Public Sans, black table header
// and grand-total bar) and is plain drawing code with no browser APIs, so it can be rendered and tested in Node as well.
import { calcInvoice, effectiveStatus } from './invoiceCalc.js'
import { resolveTemplateConfig, SIZE_SCALE } from './templateConfig.js'

export const FONT_FILES = [
  ['Poppins-Regular.ttf', 'Poppins', 'normal'], ['Poppins-Bold.ttf', 'Poppins', 'bold'],
  ['Poppins-ExtraBold.ttf', 'PoppinsXB', 'normal'], ['PublicSans-Regular.ttf', 'PublicSans', 'normal'],
]
export function registerFonts(doc, base64ByFile) {
  for (const [file, family, style] of FONT_FILES) { doc.addFileToVFS(file, base64ByFile[file]); doc.addFont(file, family, style) }
}

// Measurements (points, from the top-left) taken from the original design.
const X0 = 60.3, X1 = 536.5, COL_RIGHT = 298.4, DESC = 73.1, QTY = 301.8, PRICE = 376.0, TOTAL = 469.1, LABEL = 307.1
const PAGE_H = 841.89, FOOT_TOP = 752.9, FOOT_BOTTOM = 794.5, LIMIT = 744, TOP_NEXT = 70
const ROW_H = 33.4, SUM_H = 34.1, BAR_H = 27.8
const INK = [0, 0, 0], RULE = [61, 59, 58], MUTED = [90, 90, 90]
const EM_TRACK = 0.052

const SYMBOL = { USD: '$', EUR: '€', GBP: '£', INR: '₹' }
export function money(n, currency = 'USD', spaced = false) {
  const body = new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(Number(n) || 0))
  const sym = SYMBOL[currency]
  return (n < 0 ? '−' : '') + (sym ? `${sym}${spaced ? ' ' : ''}${body}` : `${currency} ${body}`)
}
export function ordinalDate(iso) {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const suffix = d % 100 >= 11 && d % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[d % 10] || 'th')
  return `${d}${suffix} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`
}
const qtyText = (q) => String(parseFloat(Number(q).toFixed(3)))
const STATUS_TAG = { draft: 'DRAFT', partially_paid: 'PARTIALLY PAID', paid: 'PAID', cancelled: 'CANCELLED', overdue: 'OVERDUE' }

export function renderInvoice(doc, invoice, items, assets = {}) {
  const issuer = invoice.issuer || {}
  const cur = invoice.currency || 'USD'
  const cfg = resolveTemplateConfig(assets.config || invoice.template_config)
  const calc = calcInvoice(items, { type: invoice.overall_discount_type || 'amount', value: Number(invoice.overall_discount_value) || 0 })
  const W = doc.internal.pageSize.getWidth()
  const text = (str, x, y, { font = 'Poppins', style = 'normal', size = 10, color = INK, track = 0, align = 'left' } = {}) => {
    doc.setFont(font, style); doc.setFontSize(size); doc.setTextColor(...color)
    const w = doc.getTextWidth(str) + track * size * Math.max(0, str.length - 1)
    const px = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x
    doc.text(str, px, y, track ? { charSpace: track * size } : undefined)
    return w
  }
  const rule = (x1, x2, y) => { doc.setDrawColor(...RULE); doc.setLineWidth(0.5); doc.line(x1, y, x2, y) }
  const wrap = (str, width, size = 10, font = 'Poppins', style = 'normal') => { doc.setFont(font, style); doc.setFontSize(size); return String(str).split('\n').flatMap((l) => (l.trim() ? doc.splitTextToSize(l, width) : [''])) }

  // ----- footer (on every page) -----
  const footer = () => {
    if (!cfg.footer.visible) return
    rule(60.6, 536.1, FOOT_TOP); rule(60.8, 536.3, FOOT_BOTTOM)
    const site = (issuer.website || '').replace(/^https?:\/\//i, '').replace(/\/$/, '')
    const parts = [issuer.phone, issuer.email, site].filter(Boolean)
    if (!parts.length) return

    // Dynamically calculate font size and spacing so parts never collide or overlap
    let size = 11, track = 0.083
    const testWidths = (s, tr) => {
      doc.setFont('PublicSans', 'normal'); doc.setFontSize(s)
      return parts.map((p) => doc.getTextWidth(p) + tr * s * Math.max(0, p.length - 1))
    }

    let widths = testWidths(size, track)
    let totalW = widths.reduce((a, b) => a + b, 0)
    const availW = 536.5 - 63.9
    const minGap = (parts.length - 1) * 16

    if (totalW + minGap > availW) { size = 9.5; track = 0.04; widths = testWidths(size, track); totalW = widths.reduce((a, b) => a + b, 0); }
    if (totalW + minGap > availW) { size = 8.5; track = 0.02; widths = testWidths(size, track); totalW = widths.reduce((a, b) => a + b, 0); }
    if (totalW + minGap > availW) { size = 7.5; track = 0.01; widths = testWidths(size, track); totalW = widths.reduce((a, b) => a + b, 0); }

    const o = { font: 'PublicSans', size, track }
    const y = 777.1

    if (parts.length === 3) {
      if (totalW + minGap <= availW) {
        text(parts[0], 63.9, y, o)
        const midX = (63.9 + widths[0] + 536.5 - widths[2]) / 2
        text(parts[1], midX, y, { ...o, align: 'center' })
        text(parts[2], 536.5, y, { ...o, align: 'right' })
      } else {
        const y1 = 769.5, y2 = 784.5
        const o2 = { font: 'PublicSans', size: 8, track: 0.02 }
        text(parts[0], 63.9, y1, o2)
        text(parts[2], 536.5, y1, { ...o2, align: 'right' })
        text(parts[1], (63.9 + 536.5) / 2, y2, { ...o2, align: 'center' })
      }
    } else if (parts.length === 2) {
      text(parts[0], 63.9, y, o)
      text(parts[1], 536.5, y, { ...o, align: 'right' })
    } else if (parts.length === 1) {
      text(parts[0], 63.9, y, o)
    }
  }

  // later pages: footer plus the invoice number, so a loose sheet can still be identified
  const newPage = () => { doc.addPage(); footer(); text(invoice.invoice_number || '', 60.4, 44, { style: 'bold', size: 12, track: EM_TRACK }) }

  // ----- page one header -----
  const hl = cfg.header_layout || 'split'
  const status = effectiveStatus(invoice)
  if (hl === 'centered') {
    if (assets.logo && cfg.logo.visible) {
      const l = assets.logo, f = SIZE_SCALE[cfg.logo.size]
      const w = l.template ? 180 * f : Math.min(180 / l.w, 56 / l.h) * f * l.w
      const h = l.template ? 90 * f : Math.min(180 / l.w, 56 / l.h) * f * l.h
      doc.addImage(l.data, l.format, (W - w) / 2, 16, w, h)
    }
    text(cfg.title, W / 2, 118, { font: 'PoppinsXB', size: 28, track: 0.041, align: 'center' })
    if (STATUS_TAG[status]) text(STATUS_TAG[status], W / 2, 136, { style: 'bold', size: 10, track: 0.1, color: status === 'cancelled' || status === 'overdue' ? [190, 30, 30] : RULE, align: 'center' })
  } else if (hl === 'reversed') {
    text(cfg.title, X0, 92.1, { font: 'PoppinsXB', size: 35.8, track: 0.041, align: 'left' })
    if (STATUS_TAG[status]) text(STATUS_TAG[status], X0, 114, { style: 'bold', size: 10, track: 0.1, color: status === 'cancelled' || status === 'overdue' ? [190, 30, 30] : RULE, align: 'left' })
    if (assets.logo && cfg.logo.visible) {
      const l = assets.logo, f = SIZE_SCALE[cfg.logo.size]
      if (l.template) doc.addImage(l.data, l.format, X1 - 248.2 * f + 17, 18, 248.2 * f, 124.1 * f)
      else { const s = Math.min(220 / l.w, 64 / l.h) * f; doc.addImage(l.data, l.format, X1 - l.w * s, 76 - (l.h * s) / 2, l.w * s, l.h * s) }
    }
  } else {
    if (assets.logo && cfg.logo.visible) {
      const l = assets.logo, f = SIZE_SCALE[cfg.logo.size]
      if (l.template) doc.addImage(l.data, l.format, 43.2, 18, 248.2 * f, 124.1 * f)
      else { const s = Math.min(220 / l.w, 64 / l.h) * f; doc.addImage(l.data, l.format, X0, 76 - (l.h * s) / 2, l.w * s, l.h * s) }
    }
    text(cfg.title, 532.1, 92.1, { font: 'PoppinsXB', size: 35.8, track: 0.041, align: 'right' })
    if (STATUS_TAG[status]) text(STATUS_TAG[status], 532.1, 114, { style: 'bold', size: 10, track: 0.1, color: status === 'cancelled' || status === 'overdue' ? [190, 30, 30] : RULE, align: 'right' })
  }

  text(invoice.invoice_number || '', 60.4, 159.8, { style: 'bold', size: 12, track: EM_TRACK })
  const meta = (label, value, y) => { const w = text(label, 60.4, y, { style: 'bold' }); text(value, 60.4 + w + 2.5, y) }
  meta('DATE :', ordinalDate(invoice.issue_date), 176.2)
  meta('DUE DATE:', ordinalDate(invoice.due_date), 192.0)

  // ----- from / bill to -----
  const block = (x, heading, name, lines, width) => {
    text(heading, x, 227.0, { style: 'bold', size: 12, track: EM_TRACK })
    const nameLines = wrap(name || '', width, 10, 'Poppins', 'bold')
    let cy = 242.9
    nameLines.forEach((l) => { text(l, x, cy, { style: 'bold' }); cy += 15.0 })
    const out = lines.flatMap((l) => wrap(l, width))
    out.forEach((l) => { text(l, x, cy); cy += 15.75 })
    return cy
  }
  const fromEnd = block(X0, 'FROM:', issuer.company_name, [issuer.address, issuer.tax_id && `${cfg.tax_label}: ${issuer.tax_id}`].filter(Boolean), 225)
  const toEnd = block(COL_RIGHT, 'BILL TO:', invoice.bill_to_name, [invoice.bill_to_address, ...(cfg.client.show_contact ? [invoice.bill_to_email, invoice.bill_to_phone] : []), invoice.bill_to_tax_id && `${cfg.tax_label}: ${invoice.bill_to_tax_id}`].filter(Boolean), 232)
  let tableTop = Math.max(304.8, Math.max(fromEnd, toEnd) + 24)
  footer()

  // ----- items table -----
  // Four columns: No. | Service / Product | Description | Rate. Quantity and the line amount go under the description when needed.
  const COLS = { no: 66.1, svc: 110.5, desc: 262.5, rate: 526.1, svcW: 146, descW: 162 }
  const tableHeader = (top) => {
    doc.setFillColor(...INK); doc.rect(X0, top, X1 - X0, BAR_H, 'F')
    const o = { style: 'bold', size: 10.5, track: EM_TRACK, color: [255, 255, 255] }, by = top + 17.7
    text('NO.', COLS.no, by, o); text('SERVICE / PRODUCT', COLS.svc, by, o); text('DESCRIPTION', COLS.desc, by, o); text('RATE', COLS.rate, by, { ...o, align: 'right' })
    return top + BAR_H
  }
  if (tableTop + BAR_H + ROW_H > LIMIT) { newPage(); tableTop = TOP_NEXT }
  let y = tableHeader(tableTop)
  items.forEach((it, i) => {
    const c = calc.lines[i]
    const title = wrap(it.item_title || it.description, COLS.svcW, 10, 'Poppins', 'bold')
    const desc = it.item_title && it.description ? wrap(it.description, COLS.descW) : []
    const extra = []
    if (Number(it.quantity) !== 1) extra.push(`${qtyText(it.quantity)} × ${money(it.unit_price, cur)} = ${money(c.subtotal, cur)}`)
    if (Number(it.discount_value) > 0) extra.push(`Discount ${it.discount_type === 'percent' ? `${parseFloat(Number(it.discount_value))}%` : money(it.discount_value, cur)} (−${money(c.discount, cur)})`)
    const lines = Math.max(title.length, desc.length + extra.length, 1)
    const contentH = lines * 13
    const last = i === items.length - 1
    const rowH = Math.max(ROW_H, contentH + 20.4) + (last ? 0.6 : 0)
    if (y + rowH > LIMIT) { newPage(); y = tableHeader(TOP_NEXT) }
    const base = y + (rowH - contentH) / 2 + 9.2 + (last ? 0.3 : 0)
    text(String(i + 1), COLS.no, base)
    title.forEach((l, k) => text(l, COLS.svc, base + k * 13, { style: 'bold', size: 10 }))
    desc.forEach((l, k) => text(l, COLS.desc, base + k * 13))
    extra.forEach((l, k) => text(l, COLS.desc, base + (desc.length + k) * 13, { size: 7.5, color: MUTED }))
    text(money(it.unit_price, cur), COLS.rate, base, { align: 'right' })
    y += rowH; rule(X0 + 0.3, X1 - 0.4, y)
  })

  // ----- totals -----
  const rows = [['SUB TOTAL', money(calc.subtotal, cur, true)]]
  if (calc.discount > 0) rows.push(['ITEM DISCOUNTS', money(-calc.discount, cur, true)])
  if (calc.overall > 0) rows.push([`OVERALL DISCOUNT${invoice.overall_discount_type === 'percent' ? ` (${parseFloat(Number(invoice.overall_discount_value))}%)` : ''}`, money(-calc.overall, cur, true)])
  if (calc.discount > 0 || calc.overall > 0) rows.push(['TAXABLE AMOUNT', money(calc.taxable, cur, true)])
  calc.taxBreakdown.forEach((t) => rows.push([`TAX (${parseFloat(t.rate)}%)`, money(t.amount, cur, true)]))
  const paid = Number(invoice.amount_paid) || 0
  const after = paid > 0 ? [['AMOUNT PAID', money(-paid, cur, true)], ['BALANCE DUE', money(calc.total - paid, cur, true)]] : []
  const totalsH = rows.length * SUM_H + BAR_H + after.length * SUM_H

  // payment info, notes, terms
  const terms = !cfg.terms.visible ? [] : String(invoice.terms || '').split('\n').map((t) => t.replace(/^\s*[-•*]\s*/, '').trim()).filter(Boolean)
  const paymentLines = cfg.payment.visible && invoice.payment_instructions ? wrap(invoice.payment_instructions, 225) : []
  const noteLines = invoice.notes ? wrap(invoice.notes, 225) : []
  const termLines = terms.map((t) => wrap(t, 202))
  const sections = []
  if (paymentLines.length) sections.push({ title: 'PAYMENT INFO:', lines: paymentLines, first: 14.5, pitch: 13.5 })
  if (noteLines.length) sections.push({ title: 'Notes:', lines: noteLines, first: 15.7, pitch: 13.5 })
  if (termLines.length) sections.push({ title: 'Terms and conditions:', bullets: termLines, first: 15.7, pitch: 15 })

  if (y + totalsH > LIMIT) { newPage(); y = TOP_NEXT }
  rows.forEach(([label, value]) => { text(label, LABEL, y + 20.7, { style: 'bold', track: EM_TRACK }); text(value, TOTAL, y + 20.7); y += SUM_H; rule(298.7, 536.1, y) })
  doc.setFillColor(...INK); doc.rect(COL_RIGHT, y + 0.4, X1 - COL_RIGHT, BAR_H, 'F')
  text('GRAND TOTAL', LABEL, y + 0.4 + 17.1, { style: 'bold', size: 12, track: EM_TRACK, color: [255, 255, 255] })
  text(money(calc.total, cur, true), TOTAL, y + 0.4 + 17.1, { style: 'bold', size: 12, color: [255, 255, 255] })
  y += 0.4 + BAR_H
  after.forEach(([label, value], i) => { text(label, LABEL, y + 20.7, { style: 'bold', track: EM_TRACK }); text(value, TOTAL, y + 20.7, i === 1 ? { style: 'bold' } : {}); y += SUM_H; rule(298.7, 536.1, y) })

  const sigOn = Boolean(assets.signature && cfg.signature.visible)
  const sealOn = Boolean(assets.seal && cfg.seal.visible)
  const f = SIZE_SCALE[cfg.signature.size]
  const sigBoxH = sigOn || sealOn ? Math.max(128 * f, sealOn ? 96 * SIZE_SCALE[cfg.seal.size] : 0) : 0

  if (sections.length || sigOn || sealOn) {
    const startPage = doc.getNumberOfPages()
    const startY = y + 16
    let cy = startY
    if (sections.length) {
      // Ensure at least the first section heading + first line fit on current page
      if (cy + sections[0].first + sections[0].pitch > LIMIT) {
        newPage()
        cy = TOP_NEXT
      }
      sections.forEach((s) => {
        if (cy + s.first + s.pitch > LIMIT) { newPage(); cy = TOP_NEXT }
        text(s.title, X0, cy, { style: 'bold', size: 12 })
        let b = cy + s.first
        if (s.bullets) {
          s.bullets.forEach((lines) => {
            const bulletH = lines.length * s.pitch
            if (b + bulletH - s.pitch > LIMIT && bulletH <= LIMIT - TOP_NEXT - s.first) {
              newPage()
              cy = TOP_NEXT
              text(`${s.title} (cont.)`, X0, cy, { style: 'bold', size: 11, color: MUTED })
              b = cy + s.first
            } else if (b > LIMIT) {
              newPage()
              cy = TOP_NEXT
              text(`${s.title} (cont.)`, X0, cy, { style: 'bold', size: 11, color: MUTED })
              b = cy + s.first
            }
            doc.setFillColor(...INK); doc.circle(66.1, b - 3.7, 2.0, 'F')
            lines.forEach((l) => {
              if (b > LIMIT) {
                newPage()
                cy = TOP_NEXT
                text(`${s.title} (cont.)`, X0, cy, { style: 'bold', size: 11, color: MUTED })
                b = cy + s.first
              }
              text(l, 77.3, b)
              b += s.pitch
            })
          })
        } else {
          s.lines.forEach((l) => {
            if (b > LIMIT) {
              newPage()
              cy = TOP_NEXT
              text(`${s.title} (cont.)`, X0, cy, { style: 'bold', size: 11, color: MUTED })
              b = cy + s.first
            }
            text(l, X0, b)
            b += s.pitch
          })
        }
        cy = b + 24
      })
    }

    if (sigOn || sealOn) {
      // Place signature/seal on the right side opposite the info block if it stayed on the same page and fits;
      // otherwise place it cleanly at the end of the document without overlapping text or footer.
      const endPage = doc.getNumberOfPages()
      let sigTop
      if (endPage === startPage && startY + 12 + sigBoxH <= LIMIT) {
        sigTop = startY + 12
      } else {
        sigTop = cy - 10
        if (sigTop + sigBoxH > LIMIT) {
          newPage()
          sigTop = TOP_NEXT
        }
      }
      // Keep signature & seal inside the right-hand column [305..536] so they never overlap left-column text [60..285]
      const beside = sigOn && sealOn && cfg.seal.placement === 'beside'
      const box = beside
        ? { x: 392, y: sigTop, w: Math.min(144, 180 * f), h: 120 * f }
        : { x: 318, y: sigTop, w: 200 * f, h: 128 * f }
      if (sigOn) {
        const g = assets.signature, sc = Math.min(box.w / g.w, box.h / g.h)
        doc.addImage(g.data, g.format, box.x + (box.w - g.w * sc) / 2, box.y + (box.h - g.h * sc) / 2, g.w * sc, g.h * sc)
      }
      if (sealOn) {
        const sg = assets.seal
        const maxSw = beside ? 82 * SIZE_SCALE[cfg.seal.size] : 96 * SIZE_SCALE[cfg.seal.size]
        const sw = Math.min(maxSw, beside ? 84 : 116)
        const sh = sw * sg.h / sg.w
        const cx = cfg.seal.placement === 'bottom_left'
          ? X0 + sw / 2
          : sigOn && cfg.seal.placement === 'signature'
            ? box.x + box.w * 0.52
            : beside
              ? box.x - sw / 2 - 8
              : box.x + box.w / 2
        const sealY = cfg.seal.placement === 'bottom_left' ? Math.max(cy, box.y + box.h * 0.5) : box.y + box.h * 0.5
        doc.addImage(sg.data, sg.format, cx - sw / 2, Math.min(sealY - sh / 2, LIMIT - sh - 4), sw, sh)
      }
    }
  }
  const totalPages = doc.getNumberOfPages()
  if (totalPages > 1) {
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p)
      text(`Page ${p} of ${totalPages}`, 532.1, 44, { size: 9, color: MUTED, align: 'right' })
    }
  }
  return doc
}
