import { createLedger } from '../backend-ledger/index.mjs'

export function createBackendCheck({resolveCredential, fetchImpl = (url, options) => globalThis.fetch(url, options), timeoutMs = 12000} = {}) {
  // The ledger's onResult alarm seam is intentionally left unset.
  const ledger = createLedger({resolveCredential, fetchImpl, timeoutMs})
  let run
  const check = () => run ??= Promise.all(['go', 'deepseek', 'deepseek-account', 'zen'].map(provider => ledger.query(provider)))
  check.invalidate = () => { run = undefined }
  return check
}
