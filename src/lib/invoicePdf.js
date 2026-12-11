// Browser side of invoice PDFs: loads the fonts, logo and signature, draws the template, then downloads, previews or returns the file.
import { FONT_FILES, registerFonts, renderInvoice } from './invoiceTemplate'
import { supabase } from './supabase'
import { logEvent } from '../services/audit'

const toBase64 = (buf) => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s) }
let fonts = null
async function loadFonts() {
  if (!fonts) {
    const pairs = await Promise.all(FONT_FILES.map(async ([file]) => {
      const res = await fetch(`/fonts/${file}`)
      if (!res.ok) throw new Error('The invoice fonts could not be loaded. Check your connection and try again.')
      return [file, toBase64(await res.arrayBuffer())]
    }))
    fonts = Object.fromEntries(pairs)
  }
  return fonts
}

const imageCache = new Map()
// Any image (PNG, JPEG, WebP) becomes a PNG data URL so the PDF library can embed it. A missing image never blocks an invoice.
async function loadImage(url) {
  if (!url) return null
  if (imageCache.has(url)) return imageCache.get(url)
  const promise = (async () => {
    try {
      const blob = await (await fetch(url, { mode: 'cors' })).blob()
      const bmp = await createImageBitmap(blob)
      const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0)
      return { data: c.toDataURL('image/png'), format: 'PNG', w: bmp.width, h: bmp.height }
    } catch { return null }
  })()
  imageCache.set(url, promise)
  return promise
}
let defaultLogo
async function loadDefaultLogo() {
  if (!defaultLogo) {
    defaultLogo = (async () => {
      try {
        const res = await fetch('/brand/awenue-invoice-logo.jpg'); const buf = await res.arrayBuffer()
        return { template: true, format: 'JPEG', data: `data:image/jpeg;base64,${toBase64(buf)}`, w: 533, h: 267 }
      } catch { return null }
    })()
  }
  return defaultLogo
}

// The active template's settings, for invoices that haven't been issued yet (and for previews). Falls back to the built-in design.
async function activeTemplateConfig() {
  try { const { data } = await supabase.rpc('get_active_template'); return data?.config || null } catch { return null }
}

// options.config previews a draft template. Issued invoices always use the copy stored with them (template_snapshot),
// so later changes to the template, logo, signature or seal never alter an issued invoice.
export async function buildInvoicePdf(invoice, items, options = {}) {
  const [{ jsPDF }, fontData] = await Promise.all([import('jspdf'), loadFonts()])
  let issuer = invoice.issuer || {}
  if (!issuer.company_name || (!issuer.seal_url && !invoice.template_snapshot)) {
    try {
      const { getInvoiceSettings } = await import('../services/invoices')
      const s = await getInvoiceSettings()
      if (s) {
        issuer = {
          company_name: issuer.company_name || s.company_name || 'AWENUE Global Software Solutions',
          address: issuer.address || s.address || '',
          email: issuer.email || s.email || 'billing@awenueglobalsoftwaresolutions.in',
          phone: issuer.phone || s.phone || '',
          website: issuer.website || s.website || 'www.awenueglobalsoftwaresolutions.in',
          tax_id: issuer.tax_id || s.tax_id || '',
          logo_url: issuer.logo_url || s.logo_url || null,
          signature_url: issuer.signature_url || s.signature_url || null,
          seal_url: issuer.seal_url || s.seal_url || null,
        }
      }
    } catch {
      // ignore
    }
  }
  const snap = invoice.template_snapshot
  if (snap) issuer = { ...issuer, logo_url: snap.logo_url ?? null, signature_url: snap.signature_url ?? null, seal_url: snap.seal_url ?? null, company_name: snap.company_name || issuer.company_name }
  const config = options.config || snap?.config || (await activeTemplateConfig())
async function makeTransparent(asset) {
  if (!asset?.data) return asset
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth || asset.w || 300
        canvas.height = img.naturalHeight || asset.h || 150
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0)
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height)
        const d = imgData.data
        for (let i = 0; i < d.length; i += 4) {
          if (d[i] > 230 && d[i + 1] > 230 && d[i + 2] > 230) d[i + 3] = 0
        }
        ctx.putImageData(imgData, 0, 0)
        resolve({ data: canvas.toDataURL('image/png'), format: 'PNG', w: canvas.width, h: canvas.height })
      } catch {
        resolve(asset)
      }
    }
    img.onerror = () => resolve(asset)
    img.src = asset.data
  })
}

  const [uploaded, rawSignature, seal] = await Promise.all([loadImage(issuer.logo_url), loadImage(issuer.signature_url), loadImage(issuer.seal_url)])
  const signature = await makeTransparent(rawSignature)
  const logo = uploaded ? { ...uploaded, template: false } : await loadDefaultLogo()
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true })
  registerFonts(doc, fontData)
  renderInvoice(doc, { ...invoice, issuer, template_config: config }, items, { logo, signature, seal, config })
  doc.setProperties({ title: `Invoice ${invoice.invoice_number}`, subject: `Invoice for ${invoice.bill_to_name}`, creator: 'Awenue Sales OS' })
  return doc
}

export const invoiceFileName = (invoice) => `Invoice-${String(invoice.invoice_number).replace(/[^A-Za-z0-9-]/g, '')}.pdf`
export async function invoicePdfBlob(invoice, items, options) { return (await buildInvoicePdf(invoice, items, options)).output('blob') }

export async function downloadInvoicePdf(invoice, items) {
  const doc = await buildInvoicePdf(invoice, items)
  doc.save(invoiceFileName(invoice))
  if (invoice.id) await logEvent({ action: 'invoice_downloaded', module: 'invoices', record_id: invoice.id, description: `Downloaded PDF for invoice ${invoice.invoice_number}`, metadata: { invoice_number: invoice.invoice_number } })
}
