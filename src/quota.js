const quotaNames = [
  ['local-codex-cli','Codex'], ['local-claude-code','Claude'],
  ['local-antigravity','Antigravity'], ['local-grok-cli','Grok'],
]
const emptyQuota = {services:[], fetchedAt:undefined, stale:false}
const quotaText = value => typeof value === 'string' ? value.trim() : ''
const quotaList = value => Array.isArray(value) ? value : []
const quotaTime = value => {
  const ms = typeof value === 'string' && value.trim() ? Date.parse(value) : value
  return Number.isFinite(ms) && ms > 0 && ms <= 8.64e15 ? ms : undefined
}
export const quotaPercent = value => value === undefined ? '—' : value + '%'

export function normalizeQuota(response) {
  const quotas = response?.ok === true ? response.value?.quotas : null
  if (!quotas || typeof quotas !== 'object' || Array.isArray(quotas)) return emptyQuota
  const services = quotaNames.flatMap(([base,name]) => {
    let chosen
    for (const [route,view] of Object.entries(quotas)) {
      if (route !== base && !route.startsWith(base + '@')) continue
      if (view?.status !== 'ok') continue
      const windows = quotaList(view.groups).flatMap(group => quotaList(group?.windows).flatMap(w => {
        if (!w || typeof w !== 'object') return []
        const percent = !w.disabled && Number.isFinite(w.remainingFraction)
          ? Math.round(Math.max(0,Math.min(1,w.remainingFraction)) * 100) : undefined
        return [{label:quotaText(w.label) || quotaText(w.window) || '—', percent, resetAt:quotaTime(w.resetAt)}]
      }))
      const percent = windows.reduce((min,w) => Math.min(min,w.percent ?? Infinity),Infinity)
      if (!Number.isFinite(percent)) continue
      if (!chosen || percent < chosen.percent || (percent === chosen.percent && view.stale === true && !chosen.stale)) {
        chosen = {name, percent, windows, planType:quotaText(view.planType),
          fetchedAt:quotaTime(view.fetchedAt), stale:view.stale === true}
      }
    }
    return chosen ? [chosen] : []
  })
  return {services, fetchedAt:services.reduce((latest,x) => x.fetchedAt > (latest ?? 0) ? x.fetchedAt : latest,undefined),
    stale:services.some(x => x.stale)}
}

async function requestQuota() {
  return fetch('api/bot', {
    method:'POST',
    credentials:'same-origin',
    headers:{'content-type':'application/json'},
    body: JSON.stringify({endpoint:'local-agent-quotas', payload:{cachedOnly:true}}),
    ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? {signal:AbortSignal.timeout(8000)} : {}),
  })
}

// One cache per plugin instance. No subscriptions, automatic retries or polling.
export function createQuotaCache(request = requestQuota, now = Date.now) {
  let pending, lastRead = -Infinity, data = emptyQuota
  return {
    get data() { return data },
    read() {
      if (pending) return pending
      const time = now()
      if (time >= lastRead && time - lastRead < 60000) return Promise.resolve({status:'deduped',data})
      lastRead = time
      pending = Promise.resolve().then(async () => {
        try {
          const response = await request()
          data = response?.ok ? normalizeQuota(await response.json()) : emptyQuota
        } catch {
          data = emptyQuota
        }
        return {status:data.services.length ? 'loaded' : 'empty',data}
      }).finally(() => { pending = undefined })
      return pending
    },
  }
}
