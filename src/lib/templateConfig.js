// The approved, administrator-controllable options for invoice templates. Anything not listed here is ignored,
// so a template can't change the locked brand layout (colours, fonts, page, margins, table and totals).
export const DEFAULT_TEMPLATE_CONFIG = {
  title: 'INVOICE', tax_label: 'Tax ID', header_layout: 'split',
  logo: { visible: true, size: 'medium' },
  client: { show_contact: true },
  payment: { visible: true }, terms: { visible: true }, footer: { visible: true },
  signature: { visible: true, size: 'medium' },
  seal: { visible: true, size: 'medium', placement: 'signature' },
}
export const TAX_LABELS = ['Tax ID', 'Registration No.', 'GSTIN', 'VAT No.']
export const HEADER_LAYOUTS = ['split', 'reversed', 'centered']
export const SIZE_SCALE = { small: 0.8, medium: 1, large: 1.2 }

const pick = (src, def) => {
  if (!src || typeof src !== 'object') return { ...def }
  const out = {}
  for (const k of Object.keys(def)) {
    const v = src[k]
    out[k] = typeof def[k] === 'boolean' ? (typeof v === 'boolean' ? v : def[k]) : def[k]
    if (typeof def[k] === 'string') out[k] = typeof v === 'string' && v.trim() ? v.trim().slice(0, 30) : def[k]
  }
  return out
}

// Fills in defaults and drops anything unapproved. Used by the PDF, the preview and the settings screen.
export function resolveTemplateConfig(cfg) {
  const c = cfg && typeof cfg === 'object' ? cfg : {}
  const sec = (name, def) => {
    const src = c[name] && typeof c[name] === 'object' ? c[name] : {}
    const out = {}
    for (const k of Object.keys(def)) {
      if (typeof def[k] === 'boolean') out[k] = typeof src[k] === 'boolean' ? src[k] : def[k]
      else if (k === 'size') out[k] = SIZE_SCALE[src[k]] !== undefined ? src[k] : def[k]
      else if (k === 'placement') out[k] = ['signature', 'beside', 'bottom_left'].includes(src[k]) ? src[k] : def[k]
    }
    return out
  }
  const D = DEFAULT_TEMPLATE_CONFIG
  return {
    title: typeof c.title === 'string' && c.title.trim() ? c.title.trim().slice(0, 30) : D.title,
    tax_label: TAX_LABELS.includes(c.tax_label) ? c.tax_label : D.tax_label,
    header_layout: HEADER_LAYOUTS.includes(c.header_layout) ? c.header_layout : D.header_layout,
    logo: sec('logo', D.logo), client: sec('client', D.client), payment: sec('payment', D.payment), terms: sec('terms', D.terms),
    footer: sec('footer', D.footer), signature: sec('signature', D.signature), seal: sec('seal', D.seal),
  }
}
