// Matching rules for importing and finding duplicate leads. Shared by the import preview and the tests.
export const digitsOnly = (p) => String(p ?? '').replace(/\D/g, '')
const lower = (v) => String(v ?? '').trim().toLowerCase()

// A phone number is usable with at least 7 digits (country code included, punctuation ignored).
export const phoneProblem = (p) => {
  const raw = String(p ?? '').trim()
  if (!raw) return null
  return digitsOnly(raw).length >= 7 ? null : `Phone number “${raw}” has too few digits`
}

export const websiteProblem = (w) => {
  const raw = String(w ?? '').trim()
  if (!raw) return null
  try { const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`); return u.hostname.includes('.') ? null : `Website “${raw}” isn’t a valid address` }
  catch { return `Website “${raw}” isn’t a valid address` }
}

// The name part used for person matching: first and last name, lower case, single spaces.
export const personName = (first, last) => [lower(first), lower(last)].filter(Boolean).join(' ')

// Keys a lead can be matched on. The same key on an existing lead means a probable duplicate.
// Returns [{ key, why }]. "why" is written for the person reviewing the import.
export function leadDupKeys({ email, phone, first_name, last_name, city }, organization_id) {
  const keys = []
  if (email && lower(email)) keys.push({ key: `email:${lower(email)}`, why: 'the same email address' })
  const d = digitsOnly(phone)
  if (d.length >= 7) keys.push({ key: `phone:${d}`, why: 'the same phone number' })
  const name = personName(first_name, last_name)
  const place = organization_id ? `org:${organization_id}` : lower(city) ? `city:${lower(city)}` : null
  if (name && place) keys.push({ key: `person:${name}|${place}`, why: 'the same person at the same company or city' })
  return keys
}
