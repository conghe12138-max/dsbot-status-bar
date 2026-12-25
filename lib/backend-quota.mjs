import { createLedger } from '../backend-ledger/index.mjs'

export function createBackendCheck({
  resolveCredential,
  fetchImpl = (url, options) => globalThis.fetch(url, options),
  timeoutMs = 12000,
  ttlMs = 180000,
  now = Date.now,
} = {}) {
  // The ledger's onResult alarm seam is intentionally left unset.
  const ledger = createLedger({resolveCredential, fetchImpl, timeoutMs})
  let run, inFlight, settledAt = -Infinity, epoch = 0
  const start = () => {
    const version = epoch
    const task = Promise.all(['go', 'deepseek', 'deepseek-account', 'zen'].map(provider => ledger.query(provider)))
      .finally(() => {
        if (inFlight === task) inFlight = undefined
        if (version === epoch) settledAt = now()
      })
    run = task
    inFlight = task
    return task
  }
  const check = () => {
    if (inFlight) return inFlight
    const current = now()
    if (run && current >= settledAt && current - settledAt < ttlMs) return run
    return start()
  }
  check.refresh = () => {
    if (inFlight) return inFlight
    epoch++
    run = undefined
    settledAt = -Infinity
    return start()
  }
  check.invalidate = () => {
    epoch++
    run = undefined
    inFlight = undefined
    settledAt = -Infinity
  }
  return check
}
