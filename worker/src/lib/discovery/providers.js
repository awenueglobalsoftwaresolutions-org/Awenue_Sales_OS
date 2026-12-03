// Provider connectors for lead discovery. Each connector turns a search into candidate people in one shape:
//   { provider_ref, first_name, last_name, email, phone, job_title, company, website, industry, city, country }
// Only connectors with a configured server-side key run. Others report that they aren't ready.
export class ProviderError extends Error { constructor(message, retryable = false) { super(message); this.retryable = retryable } }

// Apollo: maps a person search result to a candidate. Missing fields become null.
export function mapApollo(p) {
  return {
    provider_ref: p.id ? String(p.id) : null,
    first_name: p.first_name || null, last_name: p.last_name || null,
    email: p.email || null,
    phone: p.phone_numbers?.[0]?.sanitized_number || null,
    job_title: p.title || null,
    company: p.organization?.name || null,
    website: p.organization?.website_url || null,
    industry: p.organization?.industry || null,
    city: p.city || null, country: p.country || null,
  }
}

// Apollo connector, following Apollo's documented two-step flow:
//  1. People API Search (POST /mixed_people/api_search): 0 credits. Returns person ids and basic details, NO email or phone.
//  2. Bulk People Enrichment (POST /people/bulk_match): up to 10 ids per call. Returns the work email. About 1 credit per
//     person whose email is found. Phone numbers are not requested (they cost extra credits).
// Needs a master API key on a plan that includes API access. Confirm the response field names (matches, pagination) on
// your first test search; they are read defensively below.
const APOLLO = 'https://api.apollo.io/api/v1'
export const apollo = {
  label: 'Apollo',
  async search({ params = {}, count, cursor, env, fetchImpl }) {
    if (!env.APOLLO_API_KEY) throw new ProviderError('Apollo isn’t configured on the server yet (APOLLO_API_KEY).', false)
    const doFetch = fetchImpl || fetch
    const call = async (path, body, query = '') => {
      let res
      try {
        res = await doFetch(`${APOLLO}/${path}${query}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', 'x-api-key': env.APOLLO_API_KEY }, body: JSON.stringify(body),
        })
      } catch { throw new ProviderError('Apollo couldn’t be reached.', true) }
      if (res.status === 401 || res.status === 403) throw new ProviderError('Apollo rejected the API key or the plan doesn’t include this. Check the key and plan.', false)
      if (!res.ok) throw new ProviderError(`Apollo refused the request (HTTP ${res.status}).`, res.status === 429 || res.status >= 500)
      return res.json()
    }

    // Step 1: find people (no credits).
    const page = cursor ? Number(cursor) : 1
    const perPage = Math.min(Math.max(count, 1), 100)
    const search = {
      page, per_page: perPage,
      person_titles: params.titles?.length ? params.titles : undefined,
      person_locations: [params.city, params.country].filter(Boolean).length ? [params.city, params.country].filter(Boolean) : undefined,
      organization_num_employees_ranges: params.company_size ? [params.company_size] : undefined,
    }
    const found = await call('mixed_people/api_search', search)
    const people = Array.isArray(found.people) ? found.people : []
    const totalPages = found.pagination?.total_pages ?? (found.total_entries ? Math.ceil(found.total_entries / perPage) : 0)
    const ids = people.map((x) => x.id).filter(Boolean)

    // Step 2: reveal work emails, ten at a time. Personal emails and phone numbers are not requested.
    const candidates = []
    let credits = 0
    for (let i = 0; i < ids.length; i += 10) {
      const batch = ids.slice(i, i + 10)
      const enriched = await call('people/bulk_match', { details: batch.map((id) => ({ id })) }, '?reveal_personal_emails=false&reveal_phone_number=false')
      const matches = Array.isArray(enriched.matches) ? enriched.matches : Array.isArray(enriched.people) ? enriched.people : []
      for (const m of matches) {
        if (!m) continue                       // unmatched people come back as null and cost nothing
        if (m.email) credits++
        candidates.push(mapApollo(m))
      }
    }
    return { candidates, next_cursor: page < totalPages && people.length ? String(page + 1) : null, credits_used: credits }
  },
}

const notReady = (label) => ({ label, async search() { throw new ProviderError(`${label} isn’t connected yet.`, false) } })

export const PROVIDERS = { apollo, hunter: notReady('Hunter'), prospeo: notReady('Prospeo'), people_data_labs: notReady('People Data Labs') }
