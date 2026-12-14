import { useEffect, useState } from 'react'
import { friendlyError } from '../lib/errors'

const cache = new Map()
const inflight = new Map()

export function invalidateCache(prefix) {
  if (!prefix) {
    cache.clear()
    return
  }
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key)
  }
}

// fn must return a promise; deps decide when to refetch. reload() forces a refetch.
// Optional opts: { cacheKey, ttlMs = 30000 } for deduplication & short-lived caching.
export function useFetch(fn, deps = [], opts = {}) {
  const { cacheKey, ttlMs = 30_000 } = opts
  const [state, setState] = useState(() => {
    if (cacheKey && cache.has(cacheKey)) {
      const entry = cache.get(cacheKey)
      if (Date.now() - entry.ts < ttlMs) {
        return { data: entry.data, loading: false, error: null }
      }
    }
    return { data: null, loading: true, error: null }
  })
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let off = false
    const force = tick > 0

    if (cacheKey && !force && cache.has(cacheKey)) {
      const entry = cache.get(cacheKey)
      if (Date.now() - entry.ts < ttlMs) {
        setState({ data: entry.data, loading: false, error: null })
        return () => { off = true }
      }
    }

    setState((s) => ({ ...s, loading: true, error: null }))

    let promise
    if (cacheKey && !force && inflight.has(cacheKey)) {
      promise = inflight.get(cacheKey)
    } else {
      promise = Promise.resolve().then(() => fn())
      if (cacheKey) {
        inflight.set(cacheKey, promise)
        promise.finally(() => inflight.delete(cacheKey))
      }
    }

    promise
      .then((data) => {
        if (cacheKey) cache.set(cacheKey, { data, ts: Date.now() })
        if (!off) setState({ data, loading: false, error: null })
      })
      .catch((e) => {
        if (!off) setState({ data: null, loading: false, error: friendlyError(e) })
      })

    return () => { off = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, cacheKey])

  return { ...state, reload: () => setTick((t) => t + 1) }
}
