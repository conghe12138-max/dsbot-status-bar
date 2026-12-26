window.__ModuleLoader__.load({
  id: 'dsbot-status-bar',
  factory(require) {
    const contracts = [
  ['轮次/步数', 'sessionStats', 'turns / steps：step/end 结算，同轮不重复计轮'],
  ['均速', 'sessionStats', 'decodeTokens × 1000 / decodeMs；仅整段有效样本，耗时须正'],
  ['Token', 'tokenUsage', 'I = uncachedInputTokens + cacheReadTokens + cacheWriteTokens；总量 I + outputTokens，四桶互斥，推理不另加'],
  ['命中', 'tokenUsage', 'cacheReadTokens / I × 100；I 须正，非全命中不进位至 100%'],
  ['上下文', 'contextPressure', '(优先有效 projectedTokens，次选 pressureTokens) / contextWindow × 100；窗口须正，四舍五入，环封顶 100']
]

const validMetric = value => Number.isFinite(value) && value >= 0
const metric = value => validMetric(value) ? (value === 0 ? 0 : value) : undefined
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}

function display(value) {
  return validMetric(value) ? String(value) : '—'
}

function summarize(projections = {}) {
  const { sessionStats, tokenUsage, contextPressure } = record(projections)
  const stats = record(sessionStats)
  const usage = record(tokenUsage)
  const pressure = record(contextPressure)
  const { uncachedInputTokens: uncached, cacheReadTokens: read, cacheWriteTokens: write, outputTokens: output } = usage
  const input = [uncached, read, write].every(validMetric) ? metric(uncached + read + write) : undefined
  const used = metric(pressure.projectedTokens) ?? pressure.pressureTokens
  const size = pressure.contextWindow
  const speed = validMetric(stats.decodeTokens) && validMetric(stats.decodeMs) && stats.decodeMs > 0
    ? metric(stats.decodeTokens <= Number.MAX_VALUE / 1000
      ? stats.decodeTokens * 1000 / stats.decodeMs
      : stats.decodeTokens / stats.decodeMs * 1000)
    : undefined
  return {
    turns: metric(stats.turns),
    steps: metric(stats.steps),
    speed,
    tokens: input !== undefined && validMetric(output) ? metric(input + output) : undefined,
    // Check the other buckets explicitly, even if floating-point addition lost them.
    hit: input > 0 ? (uncached === 0 && write === 0 ? 100 : Math.min(99.9, Number((read / input * 100).toFixed(1)))) : undefined,
    context: validMetric(used) && validMetric(size) && size > 0
      ? (used >= size ? 100 : Math.round(used / size * 100)) : undefined,
  }
}

function detailInputs(projections, summary) {
  const stats = record(projections.sessionStats), usage = record(projections.tokenUsage)
  const pressure = record(projections.contextPressure), parts = record(projections.contextBreakdown)
  return {
    llmMs:metric(stats.llmMs), toolMs:metric(stats.toolMs),
    ttft:validMetric(stats.ttftSteps) && stats.ttftSteps > 0 && validMetric(stats.ttftMs)
      ? metric(stats.ttftMs / stats.ttftSteps) : undefined,
    uncached:metric(usage.uncachedInputTokens), read:metric(usage.cacheReadTokens),
    write:metric(usage.cacheWriteTokens), output:metric(usage.outputTokens),
    used:summary.context === undefined ? undefined : metric(pressure.projectedTokens) ?? metric(pressure.pressureTokens),
    capacity:summary.context === undefined ? undefined : metric(pressure.contextWindow),
    system:metric(parts.systemTokens), tools:metric(parts.toolsTokens), messages:metric(parts.messageTokens),
  }
}

function detailAvailable(kind, v) {
  if (kind === 'activity') return v.llmMs > 0 || v.toolMs > 0 || v.ttft !== undefined || v.speed !== undefined
  if (kind === 'usage') return v.tokens !== undefined
  return v.context !== undefined && v.used !== undefined && v.capacity !== undefined
}

function duration(ms) {
  const seconds = ms / 1000
  if (seconds < 60) return (Math.round(seconds * 10) / 10) + ' 秒'
  const whole = Math.round(seconds)
  return Math.floor(whole / 60) + ' 分 ' + whole % 60 + ' 秒'
}

function detailHit(uncached, read, write) {
  if (![uncached,read,write].every(validMetric)) return undefined
  const total = uncached + read + write
  if (!Number.isFinite(total) || total <= 0) return undefined
  const missed = uncached + write
  if (missed === 0) return '100%'
  if ([uncached,read,write].every(Number.isInteger)) {
    const exactRead = BigInt(read)
    const denominator = BigInt(uncached) + exactRead + BigInt(write)
    let scale = 100n
    for (let digits = 0; ; digits++, scale *= 10n) {
      const rounded = (2n * exactRead * scale + denominator) / (2n * denominator)
      if (rounded < scale) {
        const text = String(rounded)
        return digits === 0 ? text + '%' : text.slice(0,-digits) + '.' + text.slice(-digits) + '%'
      }
    }
  }
  // Use the missed share so an input bucket much smaller than the cache
  // read bucket is not erased by subtraction near 100.
  const gap = missed / total * 100
  if (gap > .5) return Math.round(read / total * 100) + '%'
  const digits = gap === 0 ? 324 : Math.max(1, Math.floor(-Math.log10(gap * 2)) + 1)
  const [coefficient, exponent] = gap.toExponential().split('e').map(Number)
  const scaled = gap === 0 ? 1 : Math.max(1, Math.ceil(coefficient * 10 ** (digits + exponent) - .5))
  const unit = 100n * (10n ** BigInt(digits)) - BigInt(scaled)
  const exact = String(unit)
  return exact.slice(0,-digits) + '.' + exact.slice(-digits) + '%'
}

const openCodeLogo = {
  "kind": "path",
  "d": "M22 24H2V0h20zM17 4.8H7v14.4h10z",
  "hex": "000000",
  "title": "OpenCode"
}

// DS Bot AGENT_LOGOS, verbatim marks for identification only. Vendor trademarks remain theirs.
// The Claude vector is from Simple Icons 16.36.0 (CC0-1.0); see README.
const quotaLogos = {
  "Codex": {
    "kind": "image",
    "src": "data:image/png;base64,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",
    "title": "OpenAI"
  },
  "Antigravity": {
    "kind": "image",
    "src": "data:image/png;base64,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",
    "title": "Antigravity"
  },
  "Claude": {
    "kind": "path",
    "d": "m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z",
    "hex": "D97757",
    "title": "Claude"
  },
  "OpenCode": openCodeLogo,
  "OpenCode Go": openCodeLogo,
  "OpenCode Zen": openCodeLogo,
  "DeepSeek": {
    "kind": "badge-svg",
    "bg": "#2563eb",
    "fg": "#ffffff",
    "d": "M3.5 9.2c1.2-2.6 3.5-4 6.5-4 1.2 0 2.1.4 2.5 1.1-.8.2-1.4.8-1.7 1.7-.4 1.3-1.6 2.3-3.4 2.6-1.6.3-2.9-.2-3.9-1.4Z",
    "title": "DeepSeek"
  },
  "Grok": {
    "kind": "text",
    "text": "GX",
    "title": "Grok"
  }
}

const quotaNames = [
  ['local-codex-cli','Codex'], ['local-claude-code','Claude'],
  ['local-antigravity','Antigravity'], ['local-grok-cli','Grok'],
]
const knownLocalRouteNames = Object.fromEntries(quotaNames)
const emptyQuota = {services:[], unsupportedAgents:[], count:0, fetchedAt:undefined, stale:false}
const quotaText = value => typeof value === 'string' ? value.trim() : ''
const quotaList = value => Array.isArray(value) ? value : []
const quotaTime = value => {
  const ms = typeof value === 'string' && value.trim() ? Date.parse(value) : value
  return Number.isFinite(ms) && ms > 0 && ms <= 8.64e15 ? ms : undefined
}
const quotaPercent = value => value === undefined ? '—' : value + '%'

// Beijing time (Asia/Shanghai) formatting for all reset timestamps and validity dates.
const bjFullFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false,
})
function beijingParts(value) {
  const ms = quotaTime(value)
  if (ms === undefined) return null
  const parts = Object.fromEntries(bjFullFormatter.formatToParts(new Date(ms)).map(part => [part.type, part.value]))
  const hour = parts.hour === '24' ? '00' : parts.hour
  return { year: parts.year, month: parts.month, day: parts.day, hour, minute: parts.minute }
}
function formatBeijingClock(value) {
  const p = beijingParts(value)
  return p ? `${p.hour}:${p.minute}` : '—'
}
function formatBeijingTime(value, { withYear = false } = {}) {
  const p = beijingParts(value)
  if (!p) return '—'
  const date = withYear ? `${p.year}-${p.month}-${p.day}` : `${p.month}-${p.day}`
  return `${date} ${p.hour}:${p.minute} 北京时间`
}

// Fixed-point decimal string rounding to 2 decimal places (avoids float precision drift).
function formatFixedTwoDecimals(raw) {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  const match = /^(-)?(\d{1,24})(?:\.(\d{1,12}))?$/.exec(trimmed)
  if (!match) return null
  const negative = match[1] === '-'
  const whole = match[2]
  const frac = match[3] ?? ''
  const padded = (frac + '000').slice(0, 3)
  let scaled = BigInt(whole) * 100n + BigInt(padded.slice(0, 2))
  if (Number(padded[2]) >= 5) scaled += 1n
  if (scaled === 0n) return '0.00'
  const digits = scaled.toString().padStart(3, '0')
  return (negative ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2)
}

function formatCurrencyRail(currency, raw) {
  const fixed = formatFixedTwoDecimals(raw)
  if (fixed === null) return null
  const symbol = currency === 'CNY' ? '¥' : '$'
  return fixed.startsWith('-') ? '-' + symbol + fixed.slice(1) : symbol + fixed
}

const validServiceId = id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,47}$/.test(id)
const validQuotaHidden = list => Array.isArray(list) && list.length <= 32 && list.every(validServiceId)

function readQuotaHidden() {
  try {
    const list = JSON.parse(localStorage.getItem('dsbot-status-bar.quota.hidden.v1'))
    if (validQuotaHidden(list)) return [...new Set(list)]
  } catch {}
  return []
}

function saveQuotaHidden(list) {
  if (!validQuotaHidden(list)) return
  try {
    localStorage.setItem('dsbot-status-bar.quota.hidden.v1',JSON.stringify([...new Set(list)]))
  } catch {}
}

function setQuotaVisibility(list,name,visible) {
  if (!validServiceId(name)) return list
  return visible ? list.filter(item => item !== name) : [...new Set([...list,name])]
}

function baseLocalRoute(route) {
  if (typeof route !== 'string') return ''
  const at = route.indexOf('@')
  return at > 0 ? route.slice(0, at) : route
}

function displayNameForLocalRoute(route, fallbackName) {
  const base = baseLocalRoute(route)
  if (Object.hasOwn(knownLocalRouteNames, base)) return knownLocalRouteNames[base]
  const clean = quotaText(fallbackName)
  if (clean) return clean
  return base.replace(/^local-/, '').replace(/-cli$/, '')
    .split(/[-_]+/).filter(Boolean)
    .map(part => part[0].toUpperCase() + part.slice(1)).join(' ') || route
}

function parseQuotaView(view) {
  if (view?.status !== 'ok') return null
  const groups = quotaList(view.groups).map(group => ({
    label:quotaText(group?.label), description:quotaText(group?.description),
    windows:quotaList(group?.windows).flatMap(w => {
      if (!w || typeof w !== 'object') return []
      const percent = !w.disabled && Number.isFinite(w.remainingFraction)
        ? Math.round(Math.max(0,Math.min(1,w.remainingFraction)) * 100) : undefined
      return [{label:quotaText(w.label) || quotaText(w.window) || '—', percent, resetAt:quotaTime(w.resetAt)}]
    }),
  }))
  const percent = groups.reduce((min,g) => g.windows.reduce((low,w) => Math.min(low,w.percent ?? Infinity),min),Infinity)
  if (!Number.isFinite(percent)) return null
  return {
    percent, groups, planType:quotaText(view.planType),
    fetchedAt:quotaTime(view.fetchedAt), stale:view.stale === true,
  }
}

const cloudReasonText = {
  'permission-denied':'宿主或服务商拒绝访问',
  'resolve-failed':'宿主凭据解析失败',
  'invalid-result':'宿主返回凭据信息无效',
  'request-failed':'读取失败',
  'invalid-response':'返回格式不符',
  'timeout':'读取超时',
}

function isCloudConfiguredRow(row) {
  if (!row || typeof row !== 'object') return false
  if (row.status === 'ok') return true
  return row.status === 'unknown'
    && !['reference-unconfigured','service-unavailable','backend-unavailable','unsupported','account-unsupported'].includes(row.reason)
}

function normalizeCloudServices(backendRows, nowMs) {
  const rows = quotaList(backendRows)
  const services = []
  const goRaw = rows.find(row => row?.provider === 'go')
  const goRow = goRaw ? safeCheckRow('go', goRaw) : null
  const zenRaw = rows.find(row => row?.provider === 'zen')
  const zenRow = zenRaw ? safeCheckRow('zen', zenRaw) : null
  const dsRaw = rows.find(row => row?.provider === 'deepseek')
  const dsRow = dsRaw ? safeCheckRow('deepseek', dsRaw) : null
  const openCodeConfigured = isCloudConfiguredRow(goRow) || isCloudConfiguredRow(zenRow)

  if (isCloudConfiguredRow(goRow)) {
    if (goRow.status === 'ok') {
      const windowNames = {'5h':'5 小时', weekly:'每周', monthly:'每月'}
      const windows = goRow.windows.map(w => ({
        label: windowNames[w.window] ?? w.window,
        percent: w.percent === null ? undefined : w.percent,
        resetAt: quotaTime(w.resetAt),
      }))
      const minPercent = windows.reduce((low, w) => Math.min(low, w.percent ?? Infinity), Infinity)
      services.push({
        id: 'OpenCode Go',
        name: 'Go',
        title: 'OpenCode Go',
        groupKey: 'OpenCode',
        logo: 'OpenCode',
        kind: 'percent',
        railEligible: true,
        percent: Number.isFinite(minPercent) ? minPercent : undefined,
        groups: [{ label: '', description: '', windows }],
        access: {
          startsAt: quotaTime(goRow.access?.startsAt),
          endsAt: quotaTime(goRow.access?.endsAt),
        },
        fetchedAt: nowMs,
        stale: false,
      })
    } else {
      services.push({
        id: 'OpenCode Go',
        name: 'Go',
        title: 'OpenCode Go',
        groupKey: 'OpenCode',
        logo: 'OpenCode',
        kind: 'percent',
        railEligible: true,
        percent: undefined,
        note: cloudReasonText[goRow.reason] ?? '读取失败',
        fetchedAt: nowMs,
        stale: false,
      })
    }
  }

  if (isCloudConfiguredRow(zenRow)) {
    if (zenRow.status === 'ok') {
      const { availableBalance, balance, creditLimit } = zenRow.amounts
      const railText = availableBalance === null ? undefined : formatCurrencyRail('USD', availableBalance)
      const fmtFull = amount => amount === null ? '未知' : amount + ' USD'
      services.push({
        id: 'OpenCode Zen',
        name: 'Zen',
        title: 'OpenCode Zen',
        groupKey: 'OpenCode',
        logo: 'OpenCode',
        kind: 'balance',
        railEligible: true,
        railText: railText ?? undefined,
        balanceDetails: [
          ['可用余额', fmtFull(availableBalance)],
          ['账户余额', fmtFull(balance)],
          ['信用额度', fmtFull(creditLimit)],
        ],
        fetchedAt: nowMs,
        stale: false,
      })
    } else {
      services.push({
        id: 'OpenCode Zen',
        name: 'Zen',
        title: 'OpenCode Zen',
        groupKey: 'OpenCode',
        logo: 'OpenCode',
        kind: 'balance',
        railEligible: true,
        railText: undefined,
        note: cloudReasonText[zenRow.reason] ?? '读取失败',
        fetchedAt: nowMs,
        stale: false,
      })
    }
  }

  if (isCloudConfiguredRow(dsRow)) {
    if (dsRow.status === 'ok') {
      const primary = dsRow.balances.find(b => b.currency === 'CNY') ?? dsRow.balances[0]
      const railText = primary ? formatCurrencyRail(primary.currency, primary.amount) : null
      services.push({
        id: 'DeepSeek',
        name: 'DeepSeek',
        title: 'DeepSeek 官方 API',
        logo: 'DeepSeek',
        kind: 'balance',
        railEligible: true,
        railText: railText ?? undefined,
        balanceDetails: dsRow.balances.map(b => [b.currency + ' 余额', b.amount + ' ' + b.currency]),
        fetchedAt: nowMs,
        stale: false,
      })
    } else {
      services.push({
        id: 'DeepSeek',
        name: 'DeepSeek',
        title: 'DeepSeek 官方 API',
        logo: 'DeepSeek',
        kind: 'balance',
        railEligible: true,
        railText: undefined,
        note: cloudReasonText[dsRow.reason] ?? '读取失败',
        fetchedAt: nowMs,
        stale: false,
      })
    }
  }

  return { services, openCodeConfigured }
}

function extractBoundRoutes(accountsEnvelope) {
  const payload = accountsEnvelope?.ok === true ? accountsEnvelope.value : accountsEnvelope
  const accounts = quotaList(payload?.accounts)
  const bound = new Set()
  for (const entry of accounts) {
    const route = quotaText(entry?.route)
    const bots = Number(entry?.refs?.bots ?? 0)
    const classic = Number(entry?.refs?.classic ?? 0)
    if (route && (bots > 0 || classic > 0)) bound.add(route)
  }
  return bound
}

function discoverLocalAgents(localAgentsEnvelope, { claudeViaOpenCode = false, boundRoutes = new Set() } = {}) {
  const payload = localAgentsEnvelope?.ok === true ? localAgentsEnvelope.value : localAgentsEnvelope
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { quotaAgents: [], unsupportedAgents: [], claudeViaOpenCode: false }
  }
  const detected = quotaList(payload.detected)
  const profiles = quotaList(payload.profiles)
  const custom = quotaList(payload.custom)
  const quotaMap = new Map()
  const unsupportedMap = new Map()
  let hasClaudeDetected = false

  const includeEntry = (entry, isCustom = false) => {
    const route = quotaText(entry?.route)
    if (!route) return
    const base = baseLocalRoute(route)
    if (base === 'local-claude-code') hasClaudeDetected = true
    const signedIn = entry?.signedIn
    const bound = boundRoutes instanceof Set ? boundRoutes.has(route) : false
    const inUse = entry?.inUse === true || entry?.bound === true
    const included = signedIn === true
      || ((bound || inUse) && signedIn !== false)
      || (isCustom && entry?.available === true && signedIn !== false)
    if (!included) return
    const name = displayNameForLocalRoute(route, entry?.displayName || entry?.name)
    if (entry?.supportsQuota === true) {
      const group = quotaMap.get(base) ?? { base, id: name, name, routes: [] }
      if (!group.routes.includes(route)) group.routes.push(route)
      quotaMap.set(base, group)
    } else {
      if (!unsupportedMap.has(base)) {
        unsupportedMap.set(base, { id: base, route, name })
      }
    }
  }

  for (const entry of detected) includeEntry(entry, false)
  for (const profile of profiles) {
    if (profile?.available === false) continue
    includeEntry(profile, false)
  }
  for (const agent of custom) includeEntry(agent, true)

  return {
    quotaAgents: [...quotaMap.values()],
    unsupportedAgents: [...unsupportedMap.values()],
    claudeViaOpenCode: claudeViaOpenCode === true && (hasClaudeDetected || !quotaMap.has('local-claude-code')),
  }
}

function normalizeQuota(response, options = {}) {
  const { localAgents, boundRoutes, backendRows, claudeViaOpenCode = false, now = Date.now } = options
  const hasDiscovery = localAgents !== undefined
  const quotas = response?.ok === true ? response.value?.quotas : null
  const quotaEntries = quotas && typeof quotas === 'object' && !Array.isArray(quotas) ? quotas : null

  const services = []
  let unsupportedAgents = []

  if (hasDiscovery) {
    const discovered = discoverLocalAgents(localAgents, { claudeViaOpenCode, boundRoutes })
    const cloud = normalizeCloudServices(backendRows, now())
    unsupportedAgents = discovered.unsupportedAgents.filter(agent =>
      !(cloud.openCodeConfigured && agent.id === 'local-opencode'))

    let claudeHasOAuthQuota = false
    for (const group of discovered.quotaAgents) {
      let chosen
      for (const route of group.routes) {
        const view = quotaEntries?.[route]
        const parsed = parseQuotaView(view)
        if (!parsed) continue
        if (!chosen || parsed.percent < chosen.percent || (parsed.percent === chosen.percent && parsed.stale && !chosen.stale)) {
          chosen = parsed
        }
      }
      if (group.base === 'local-claude-code') {
        if (chosen) {
          claudeHasOAuthQuota = true
          services.push({ id: group.id, name: group.name, logo: group.name, kind: 'percent', railEligible: true, ...chosen })
        } else if (claudeViaOpenCode) {
          services.push({
            id: 'Claude',
            name: 'Claude Code',
            title: 'Claude Code',
            logo: 'Claude',
            kind: 'note',
            railEligible: false,
            note: '走 OpenCode 计费（见 OpenCode Go / Zen）',
          })
        } else {
          services.push({ id: group.id, name: group.name, logo: group.name, kind: 'percent', railEligible: true, percent: undefined })
        }
      } else {
        services.push(chosen
          ? { id: group.id, name: group.name, logo: group.name, kind: 'percent', railEligible: true, ...chosen }
          : { id: group.id, name: group.name, logo: group.name, kind: 'percent', railEligible: true, percent: undefined })
      }
    }

    if (!claudeHasOAuthQuota && claudeViaOpenCode && !services.some(s => s.id === 'Claude')) {
      services.push({
        id: 'Claude',
        name: 'Claude Code',
        title: 'Claude Code',
        logo: 'Claude',
        kind: 'note',
        railEligible: false,
        note: '走 OpenCode 计费（见 OpenCode Go / Zen）',
      })
    }

    services.push(...cloud.services)
  } else {
    if (!quotaEntries && !backendRows) return emptyQuota
    if (quotaEntries) {
      for (const [base, name] of quotaNames) {
        let chosen, present = false
        for (const [route, view] of Object.entries(quotaEntries)) {
          if (route !== base && !route.startsWith(base + '@')) continue
          present = true
          const parsed = parseQuotaView(view)
          if (!parsed) continue
          if (!chosen || parsed.percent < chosen.percent || (parsed.percent === chosen.percent && parsed.stale && !chosen.stale)) {
            chosen = parsed
          }
        }
        if (chosen) {
          services.push({ id: name, name, logo: name, kind: 'percent', railEligible: true, ...chosen })
        } else if (present) {
          if (base === 'local-claude-code' && claudeViaOpenCode) {
            services.push({
              id: 'Claude',
              name: 'Claude Code',
              title: 'Claude Code',
              logo: 'Claude',
              kind: 'note',
              railEligible: false,
              note: '走 OpenCode 计费（见 OpenCode Go / Zen）',
            })
          } else {
            services.push({ id: name, name, logo: name, kind: 'percent', railEligible: true, percent: undefined })
          }
        }
      }
    }
    if (backendRows) {
      services.push(...normalizeCloudServices(backendRows, now()).services)
    }
  }

  const count = services.filter(x => x.railEligible !== false
    && (x.kind === 'balance' ? typeof x.railText === 'string' : x.percent !== undefined)).length
  const fetchedAt = services.reduce((latest, x) => x.fetchedAt > (latest ?? 0) ? x.fetchedAt : latest, undefined)
  const stale = services.some(x => x.stale === true)
  return { services, unsupportedAgents, count, fetchedAt, stale }
}

const quotaRailRoutes = Object.freeze(quotaNames.map(([route]) => route))
const quotaThrottleMs = 180000

async function requestLocalAgents() {
  return fetch('api/bot', {
    method:'POST',
    credentials:'same-origin',
    headers:{'content-type':'application/json'},
    body: JSON.stringify({endpoint:'local-agents', payload:{}}),
    ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? {signal:AbortSignal.timeout(15000)} : {}),
  })
}

async function requestLocalAgentAccounts() {
  return fetch('api/bot', {
    method:'POST',
    credentials:'same-origin',
    headers:{'content-type':'application/json'},
    body: JSON.stringify({endpoint:'local-agent-accounts', payload:{}}),
    ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? {signal:AbortSignal.timeout(15000)} : {}),
  })
}

async function requestQuota(routes, { refresh = false } = {}) {
  return fetch('api/bot', {
    method:'POST',
    credentials:'same-origin',
    headers:{'content-type':'application/json'},
    body: JSON.stringify({endpoint:'local-agent-quotas', payload: refresh ? {routes, refresh:true} : {routes}}),
    ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? {signal:AbortSignal.timeout(25000)} : {}),
  })
}

const dsbsCodexRoute = 'local-codex-cli'
async function readCodexCheck(route) {
  const response = await requestQuota([route])
  if (!response.ok) return {reason:[401,403].includes(response.status) ? 'permission-denied' : 'request-failed'}
  const body = await response.json()
  if (body?.ok !== true) return {reason:['forbidden','refused'].includes(body?.error?.code)
    ? 'permission-denied' : 'request-failed'}
  const codex = normalizeQuota(body).services.find(row => row.name === 'Codex')
  return codex?.percent === undefined
    ? {reason:body.value?.quotas?.[route] == null ? 'host-cache-miss' : 'host-quota-unavailable'}
    : {status:codex.stale ? 'stale' : 'ok', percent:codex.percent}
}

const checkReasons = new Set([
  'request-failed', 'permission-denied', 'host-cache-miss', 'host-quota-unavailable',
  'missing-credential', 'invalid-response', 'timeout', 'backend-unavailable',
  'service-unavailable', 'reference-unconfigured', 'resolve-failed', 'invalid-result', 'unsupported',
])
function safeCheckRow(provider,row) {
  const percent = row?.percent
  if ((row?.status === 'ok' || row?.status === 'stale') && provider === 'codex'
      && Number.isFinite(percent) && percent >= 0 && percent <= 100) {
    return {provider, status:row.status, percent}
  }
  if (row?.status === 'ok' && provider === 'go') {
    const date = value => typeof value === 'string'
      && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
      && Number.isFinite(Date.parse(value)) ? value : null
    const windows = ['5h','weekly','monthly'].map(window => {
      const meter = quotaList(row.windows).find(x => x?.window === window)
      const remaining = meter?.remainingPercent
      return {window,percent:Number.isInteger(remaining) && remaining >= 0 && remaining <= 100
        ? remaining : null, resetAt:date(meter?.resetAt)}
    })
    const access = {startsAt:date(row.access?.startsAt),endsAt:date(row.access?.endsAt)}
    if (windows.some(x => x.percent !== null || x.resetAt !== null) || access.startsAt || access.endsAt) {
      return {provider,status:'ok',windows,access}
    }
    return {provider,status:'unknown',reason:'invalid-response'}
  }
  if (row?.status === 'ok' && provider === 'zen' && row.amounts?.currency === 'USD') {
    const {balance = null, availableBalance = null, creditLimit = null} = row.amounts
    const values = [balance, availableBalance, creditLimit]
    if (values.some(value => value !== null) && values.every(value => value === null
        || (typeof value === 'string' && /^-?\d{1,24}(?:\.\d{1,8})?$/.test(value)))) {
      return {provider,status:'ok',amounts:{currency:'USD',balance,availableBalance,creditLimit}}
    }
    return {provider,status:'unknown',reason:'invalid-response'}
  }
  if (row?.status === 'ok' && provider === 'deepseek') {
    const balances = ['CNY','USD'].flatMap(currency => {
      const amount = quotaList(row.balances).find(x => x?.currency === currency)?.amount
      return typeof amount === 'string' && /^-?\d{1,24}(?:\.\d{1,12})?$/.test(amount)
        ? [{currency,amount}] : []
    })
    if (balances.length) return {provider,status:'ok',balances}
  }
  return {provider,status:'unknown',reason:checkReasons.has(row?.reason) ? row.reason : 'request-failed'}
}

function createQuotaSelfCheck({readCodex = readCodexCheck, readBackend} = {}) {
  let run
  const listeners = new Set()
  const check = () => run ??= Promise.all([
    Promise.resolve().then(() => readCodex(dsbsCodexRoute)).catch(error => ({
      reason:error?.name === 'TimeoutError' ? 'timeout' : 'request-failed',
    })),
    Promise.resolve().then(() => readBackend?.()).catch(() => null),
  ]).then(([codex, backend]) => [
    safeCheckRow('codex', codex),
    ...['go','deepseek','zen'].map(provider => safeCheckRow(provider,
      quotaList(backend).find(row => row?.provider === provider)
        ?? {reason:'backend-unavailable'})),
  ])
  check.invalidate = () => {
    run = undefined
    for (const listener of listeners) listener()
  }
  check.onInvalidate = listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  return check
}

// One cache per plugin instance. 3-minute (180s) in-memory throttle for auto reads;
// manual refresh bypasses TTL with concurrent single-flight deduplication. No background timers.
function createQuotaCache(request = requestQuota, now = Date.now, listConfiguredRoutes, options = {}) {
  const {
    fetchLocalAgents = options.useDiscovery ? requestLocalAgents : undefined,
    fetchLocalAgentAccounts = options.useDiscovery ? requestLocalAgentAccounts : undefined,
    readBackend,
    refreshBackend,
    readClaudeBilling,
    ttlMs = quotaThrottleMs,
  } = options
  let pending, lastRead = -Infinity, data = emptyQuota, epoch = 0
  const listeners = new Set()
  const notify = () => { for (const fn of listeners) fn(data) }
  return {
    get data() { return data },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    invalidate() {
      epoch++
      lastRead = -Infinity
      pending = undefined
      data = emptyQuota
      notify()
    },
    read({ force = false } = {}) {
      if (pending) return pending
      const time = now()
      if (!force && time >= lastRead && time - lastRead < ttlMs) {
        return Promise.resolve({status:'deduped',data})
      }
      lastRead = time
      const version = epoch
      const task = Promise.resolve().then(async () => {
        let next = emptyQuota
        let failed = false
        try {
          if (fetchLocalAgents) {
            const [agentsRes, accountsRes, backendRows, claudeInfo] = await Promise.all([
              Promise.resolve().then(() => fetchLocalAgents()).then(r => r?.ok ? r.json() : null).catch(() => null),
              Promise.resolve().then(() => fetchLocalAgentAccounts?.()).then(r => r?.ok ? r.json() : null).catch(() => null),
              Promise.resolve().then(() => (force && refreshBackend ? refreshBackend() : readBackend?.())).catch(() => null),
              Promise.resolve().then(() => readClaudeBilling?.()).catch(() => null),
            ])
            const boundRoutes = extractBoundRoutes(accountsRes)
            const claudeViaOpenCode = claudeInfo?.claudeViaOpenCode === true
            const agentsOk = agentsRes?.ok === true
            const backendOk = !readBackend || Array.isArray(backendRows)
            if (agentsOk) {
              const discovered = discoverLocalAgents(agentsRes, { claudeViaOpenCode, boundRoutes })
              const routes = [...new Set(discovered.quotaAgents.flatMap(g => g.routes))]
              let quotaPayload = { ok: true, value: { quotas: {} } }
              let quotaFailed = false
              if (routes.length > 0) {
                try {
                  const qr = await (force ? request(routes, { refresh: true }) : request(routes))
                  const body = qr?.ok ? await qr.json() : null
                  if (body?.ok === true) quotaPayload = body
                  else quotaFailed = true
                } catch {
                  quotaFailed = true
                }
              }
              next = normalizeQuota(quotaPayload, {
                localAgents: agentsRes,
                boundRoutes,
                backendRows,
                claudeViaOpenCode,
                now,
              })
              if (quotaFailed || !backendOk) failed = true
            } else {
              // Fallback when local-agents endpoint fails: keep cloud rows for display,
              // but do not lock the 3-minute throttle so local discovery can retry immediately.
              next = normalizeQuota(null, { backendRows, claudeViaOpenCode, now })
              failed = true
            }
          } else {
            let discovered
            if (listConfiguredRoutes) {
              try { discovered = await listConfiguredRoutes() } catch { /* Keep only explicit defaults. */ }
            }
            const configured = quotaList(discovered).filter(route => {
              if (typeof route !== 'string') return false
              const at = route.indexOf('@')
              return at > 0 && quotaRailRoutes.includes(route.slice(0,at))
                && /^[a-z0-9][a-z0-9_-]{0,31}$/.test(route.slice(at+1))
            })
            const routes = [...new Set([...quotaRailRoutes,...configured])]
            const [response, backendRows, claudeInfo] = await Promise.all([
              force ? request(routes, { refresh: true }) : request(routes),
              Promise.resolve().then(() => (force && refreshBackend ? refreshBackend() : readBackend?.())).catch(() => null),
              Promise.resolve().then(() => readClaudeBilling?.()).catch(() => null),
            ])
            const backendOk = !readBackend || Array.isArray(backendRows)
            const parsed = response?.ok ? await response.json() : null
            next = normalizeQuota(parsed, {
              backendRows,
              claudeViaOpenCode: claudeInfo?.claudeViaOpenCode === true,
              now,
            })
            if (parsed?.ok !== true || !backendOk) failed = true
          }
        } catch {
          next = emptyQuota
          failed = true
        }
        if (version === epoch) {
          if (failed) lastRead = -Infinity
          data = next
          notify()
        }
        return {status:data.count || data.services.length || data.unsupportedAgents?.length ? 'loaded' : 'empty', data}
      }).finally(() => { if (pending === task) pending = undefined })
      pending = task
      return task
    },
  }
}




const grouped = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 21 })
const compact = x => {
  if (display(x) === '—' || x < 1000) return display(x)
  const million = x >= 1e6
  const n = x / (million ? 1e6 : 1000)
  return (n >= 100 ? Math.round(n) : Number(n.toFixed(1))) + (million ? 'M' : 'K')
}
const visibleSpeed = x => display(x) === '—' ? undefined : x >= 10 ? Math.round(x) : Number(x.toFixed(1))

// DSH regular gauge/database artwork: 16-unit contours, non-scaling 1px strokes.
// The composer renders both at 14px; context uses its own 14-unit, 2px ring.
const dsbsGlyphs = {
  "gauge": [
    [
      "M3.4041 13.096C2.49514 12.187 1.87614 11.0288 1.62537 9.76798C1.37459 8.50716 1.50331 7.20028 1.99525 6.01261C2.48719 4.82494 3.32025 3.80981 4.3891 3.09557C5.45795 2.38134 6.71458 2.00008 8.0001 2C9.28563 2.00008 10.5423 2.38134 11.6111 3.09557C12.68 3.80981 13.513 4.82494 14.005 6.01261C14.4969 7.20028 14.6256 8.50716 14.3748 9.76798C14.1241 11.0288 13.5051 12.187 12.5961 13.096",
      true
    ],
    [
      "M8 8.49994L11.6114 4.88855",
      true
    ],
    [
      "M8 9.75C8.69036 9.75 9.25 9.19036 9.25 8.5C9.25 7.80964 8.69036 7.25 8 7.25C7.30964 7.25 6.75 7.80964 6.75 8.5C6.75 9.19036 7.30964 9.75 8 9.75Z",
      false
    ]
  ],
  "database": [
    [
      "M13.1967 5.1869C13.7232 4.77378 14.0003 4.30517 14.0001 3.82819C14.0003 3.3512 13.7232 2.88259 13.1967 2.46947C12.6702 2.05635 11.9128 1.71328 11.0006 1.47475C10.0885 1.23621 9.05371 1.11062 8.00039 1.1106C6.94707 1.11057 5.9123 1.23612 5.00009 1.47461C4.08742 1.71301 3.32948 2.05604 2.80249 2.46919C2.2755 2.88235 1.99805 3.35106 1.99805 3.82819C1.99805 4.30531 2.2755 4.77402 2.80249 5.18718C3.32948 5.60033 4.08742 5.94336 5.00009 6.18176C5.9123 6.42025 6.94707 6.5458 8.00039 6.54578C9.05371 6.54575 10.0885 6.42016 11.0006 6.18163C11.9128 5.94309 12.6702 5.60002 13.1967 5.1869Z",
      true
    ],
    [
      "M2 3.80371V11.7848",
      true
    ],
    [
      "M14 3.80371V11.7848",
      true
    ],
    [
      "M2 7.81396C2 8.60524 2.63214 9.36411 3.75736 9.92363C4.88258 10.4832 6.4087 10.7975 8 10.7975C9.5913 10.7975 11.1174 10.4832 12.2426 9.92363C13.3679 9.36411 14 8.60524 14 7.81396",
      true
    ],
    [
      "M2 11.7847C2 12.6081 2.63214 13.3977 3.75736 13.98C4.88258 14.5622 6.4087 14.8893 8 14.8893C9.5913 14.8893 11.1174 14.5622 12.2426 13.98C13.3679 13.3977 14 12.6081 14 11.7847",
      true
    ]
  ]
}

function icon(h, kind, value) {
  const ring = kind === 'context'
  const attrs = { width:14, height:14, viewBox:ring ? '0 0 14 14' : '0 0 16 16', fill:'none',
    'aria-hidden':'true', focusable:'false', className:'dsbs-icon' }
  if (ring) {
    const circle = { cx:7, cy:7, r:5.5, strokeWidth:2 }
    return h('svg', attrs, h('circle', { ...circle, className:'dsbs-track' }),
      value > 0 ? h('circle', { ...circle, className:'dsbs-ring-fill', pathLength:100,
        strokeDasharray:value + ' 100', transform:'rotate(-90 7 7)' }) : null)
  }
  return h('svg', attrs, ...dsbsGlyphs[kind === 'activity' ? 'gauge' : 'database'].map(([d, outline], key) =>
    h('path', outline ? {key,d,vectorEffect:'non-scaling-stroke',stroke:'currentColor',strokeWidth:1}
      : {key,d,fill:'currentColor'})))
}

function fallbackInitial(name) {
  const parts = String(name || '').trim().split(/[\s_-]+/).filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  const clean = String(name || '').replace(/[^A-Za-z0-9]/g, '')
  return (clean.slice(0, 2) || '?').toUpperCase()
}

function quotaMark(h, service) {
  const key = typeof service === 'string' ? service : (service?.logo ?? service?.id ?? service?.name)
  const mark = quotaLogos[key]
  if (mark?.kind === 'image') return h('img',{className:'dsbs-quota-mark',src:mark.src,alt:'',width:12,height:12})
  if (mark?.kind === 'path') return h('svg',{className:'dsbs-quota-mark',viewBox:'0 0 64 64',focusable:'false'},
    h('rect',{width:64,height:64,rx:16,fill:'#fff'}),
    h('path',{d:mark.d,fill:'#'+mark.hex,transform:'translate(14 14) scale(1.5)'}))
  if (mark?.kind === 'badge-svg') return h('svg',{className:'dsbs-quota-mark',viewBox:'0 0 16 16',focusable:'false'},
    h('rect',{width:16,height:16,rx:4,fill:mark.bg}),
    h('path',{d:mark.d,fill:mark.fg}))
  if (mark?.kind === 'text') return h('span',{className:'dsbs-quota-mark dsbs-quota-initial'},mark.text)
  return h('span',{className:'dsbs-quota-mark dsbs-quota-initial'},fallbackInitial(typeof service === 'string' ? service : service?.name))
}

function quotaReadingText(service) {
  if (service.kind === 'balance') return service.railText ?? '—'
  return quotaPercent(service.percent)
}

function quotaButton(h, data, hidden = []) {
  const eligible = data.services.filter(service => service.railEligible !== false)
  const services = eligible.filter(service => !hidden.includes(service.id ?? service.name))
  const count = services.filter(service => service.kind === 'balance'
    ? typeof service.railText === 'string'
    : service.percent !== undefined).length
  const allHidden = eligible.length > 0 && services.length === 0
  const blank = allHidden ? '额度 · 0 ▾' : '额度 —'
  const stale = services.some(service => service.stale)
  const label = services.map(x => {
    if (x.kind === 'balance') return x.name + (x.railText ? ' 余额 ' + x.railText : ' 暂无数据')
    return x.name + (x.percent === undefined ? ' 暂无数据' : ' 剩余 ' + quotaPercent(x.percent))
  }).join('，')
  const wideItems = []
  let openCodeRendered = false
  for (const service of services) {
    if (service.groupKey === 'OpenCode') {
      if (openCodeRendered) continue
      openCodeRendered = true
      const openCodeItems = services.filter(item => item.groupKey === 'OpenCode')
      const children = [quotaMark(h, 'OpenCode')]
      openCodeItems.forEach((item, index) => {
        if (index > 0) {
          children.push(h('span', { key: 'sep-' + index, className: 'dsbs-quota-oc-sep', 'aria-hidden': 'true' }))
        }
        children.push(h('span', { key: item.id ?? item.name, className: 'dsbs-quota-oc-item' },
          item.name + ' ' + quotaReadingText(item)))
      })
      wideItems.push(h('span', {
        key: 'OpenCode',
        className: 'dsbs-quota-service dsbs-quota-opencode',
        'data-dsbs-quota-group': 'opencode',
      }, ...children))
      continue
    }
    wideItems.push(h('span', { key: service.id ?? service.name, className: 'dsbs-quota-service' },
      quotaMark(h, service),
      service.name + ' ' + quotaReadingText(service)))
  }
  return h('button', {type:'button',className:'dsbs-pill dsbs-quota',
    'data-dsbs-reading':'quota','aria-haspopup':'dialog','aria-expanded':'false',
    'aria-label':label ? '本机订阅额度：' + label + (stale ? '，数据较旧' : '') :
      allHidden ? '本机订阅额度：状态栏已隐藏全部服务，可打开重新勾选' : '本机订阅额度：暂无数据'},
  h('span',{className:'dsbs-quota-wide','aria-hidden':'true'}, ...(wideItems.length ? wideItems : [blank])),
  h('span',{className:'dsbs-quota-narrow','aria-hidden':'true'},count ? '额度 · ' + count + ' ▾' : blank))
}

function renderBar(h, model, ref = null) {
  const { turns, steps, tokens, hit, context } = model
  const speed = visibleSpeed(model.speed)
  const percent = x => display(x) === '—' ? '—' : display(x) + '%'
  const counts = display(turns) + ' 轮 ' + display(steps) + ' 步'
  const rate = display(speed) === '—' ? '—' : display(speed) + ' tok/s'
  const cache = '缓存命中 ' + percent(hit)
  const full = [counts, rate, display(tokens) === '—' ? '—' : grouped.format(tokens), percent(hit), percent(context)]
  const label = contracts.map(([name], i) => name + ' ' + full[i]).join('，') + '（上下文为参考值）'
  const addon = (className, text) => h('span', { className },
    h('span', { className:'dsbs-separator' }, '·'), text)
  const pill = (kind, name, main, extra) => {
    const clickable = detailAvailable(kind, model)
    const aria = { 'aria-label':name, 'data-dsbs-reading':kind }
    return h(clickable ? 'button' : 'span', {
      className:'dsbs-pill ' + kind, ...aria,
      ...(clickable ? {type:'button','aria-haspopup':'dialog','aria-expanded':'false'} : {}),
    }, icon(h,kind,context), h('span', {className:'dsbs-reading','aria-hidden':'true'}, main, extra))
  }
  return h('div', { ref, 'data-dsbs-metrics':'', ...(model.quota ? {'data-dsbs-quota':''} : {}), role:'group', 'aria-label':label },
    h('div', { className:'dsbs-frame' },
      h('div', { className:'rail' },
        pill('activity', counts + ' · ' + rate, counts, addon('speed', rate)),
        pill('usage', full[2] + ' tok · ' + cache, compact(tokens) + ' tok', addon('hit', cache)),
        pill('context', '上下文已用 ' + percent(context), percent(context)),
        model.quota ? quotaButton(h,model.quota,model.hiddenQuota) : null)))
}

const conversationScope = '[data-conversation-content]'
const composerSeat = '[data-composer-seat]'
const lowerDock = '[data-composer-dock]'
const composerCard = '[data-composer-card][data-bt-composer]'

// The stock InputBar places the lower dock immediately after its composer card.
// No global lookup: ambiguous or unavailable cards go to the CSS fallback.
function alignBar(root, sessionId) {
  const scope = root.closest(conversationScope)
  const seat = root.closest(composerSeat)
  const dock = root.closest(lowerDock)
  if (!scope || !seat || !dock || dock.closest(composerSeat) !== seat || seat.closest(conversationScope) !== scope ||
      scope.getAttribute('data-conversation-session') !== String(sessionId) ||
      typeof ResizeObserver !== 'function') return () => {}

  let card, closed = false
  function set(name, value) {
    const previous = root.style.getPropertyValue(name)
    if (value === undefined && previous) root.style.removeProperty(name)
    if (value !== undefined && previous !== value) root.style.setProperty(name, value)
  }
  function reset() {
    set('--dsbs-width', undefined)
    set('--dsbs-left', undefined)
  }
  function fit() {
    if (closed) return
    if (!card || !root.isConnected || !card.isConnected) return reset()
    const anchor = root.getBoundingClientRect()
    const target = card.getBoundingClientRect()
    if (anchor.width <= 0 || target.width <= 0 || !Number.isFinite(target.width + target.left + anchor.left)) return reset()
    set('--dsbs-width', target.width + 'px')
    set('--dsbs-left', (target.left - anchor.left) + 'px')
  }
  const size = new ResizeObserver(fit)
  function selectCard() {
    if (closed) return
    const candidates = scope.getAttribute('data-conversation-session') === String(sessionId)
      ? [...seat.querySelectorAll(composerCard)].filter(node =>
        node.closest(conversationScope) === scope && node.closest(composerSeat) === seat && node.parentElement === dock.parentElement &&
        dock.previousElementSibling === node)
      : []
    const next = candidates.length === 1 ? candidates[0] : undefined
    if (card !== next) {
      if (card) size.unobserve(card)
      card = next
      if (card) size.observe(card)
    }
    fit()
  }
  // Observe box changes, not the rail whose dimensions we write. The root's
  // inline width is unaffected by applying alignment to its inner frame.
  size.observe(root)
  size.observe(dock)
  size.observe(seat)
  const tree = typeof MutationObserver === 'function' ? new MutationObserver(records => {
    if (records.some(change => change.type === 'attributes' ||
        (!root.contains(change.target) && !card?.contains(change.target)))) selectCard()
  }) : undefined
  // Limit DOM observation to the composer seat (never the transcript).
  tree?.observe(seat, {childList:true, subtree:true, attributes:true, attributeFilter:['data-composer-card','data-bt-composer']})
  tree?.observe(scope, {attributes:true, attributeFilter:['data-conversation-session']})
  selectCard()
  return () => {
    closed = true
    size.disconnect()
    tree?.disconnect()
    reset()
  }
}





const dsbsTitles = {activity:'会话统计', usage:'Token 用量', context:'上下文已用'}
const detailNumber = value => value === undefined ? '—' : grouped.format(value) + ' tok'
const dsbsParts = [['system','系统提示词'],['tools','工具定义'],['messages','对话消息']]

function getDetails(kind, v) {
  if (!detailAvailable(kind,v)) return undefined
  const rows = []
  const title = dsbsTitles[kind]
  if (kind === 'activity') {
    if (v.llmMs > 0) rows.push(['模型用时', duration(v.llmMs)])
    if (v.toolMs > 0) rows.push(['工具调用用时', duration(v.toolMs)])
    if (v.ttft !== undefined) rows.push(['首 token 平均（TTFT）', duration(v.ttft)])
    if (v.speed !== undefined) rows.push(['输出速度（TPS）', visibleSpeed(v.speed) + ' tok/s'])
    return {title, headline:display(v.turns) + ' 轮 ' + display(v.steps) + ' 步', rows}
  }
  if (kind === 'usage') {
    const hit = detailHit(v.uncached,v.read,v.write)
    if (hit !== undefined) rows.push(['缓存命中率',hit])
    rows.push(['未缓存输入', detailNumber(v.uncached)], ['缓存读取', detailNumber(v.read)])
    if (v.write > 0) rows.push(['缓存写入', detailNumber(v.write)])
    rows.push(['输出',detailNumber(v.output)])
    return {title, headline:detailNumber(v.tokens), rows}
  }
  const values = dsbsParts.map(([key]) => v[key])
  const available = values.every(validMetric)
  const max = available ? Math.max(...values) : 0
  const fractions = max > 0 ? values.map(x => x / max) : []
  const sum = fractions.reduce((a,b) => a+b,0)
  const segments = max > 0 ? dsbsParts.map(([key],i) => [key, v.context * fractions[i] / sum]) : [['total',v.context]]
  if (available) dsbsParts.forEach(([key,label]) => rows.push([label,'~' + compact(v[key]),key]))
  return {title, headline:'~' + compact(v.used) + ' / ' + compact(v.capacity),
    percent:v.context, segments:segments.filter(([,width]) => width > 0), rows}
}

let dsbsPanelId = 0

// All DOM reads and writes are scoped to this plugin and its composer anchor.
// Shared by the host component and the offline visual fixture.
function mountDetails(root, readQuota, changeQuotaVisibility) {
  const doc = root.ownerDocument, win = doc.defaultView
  const selector = '[data-dsbs-reading]'
  let values, panel, trigger, hint, hintAnchor, observer
  const id = 'dsbs-details-' + ++dsbsPanelId
  const node = (tag, cls, text) => {
    const el = doc.createElement(tag)
    if (cls) el.className = cls
    if (text !== undefined) el.textContent = text
    return el
  }
  const quotaTrigger = root.querySelector('button[data-dsbs-reading="quota"]')
  const quotaPanel = quotaTrigger && node('div')
  const quotaTitle = '本机订阅额度'
  if (quotaPanel) {
    quotaPanel.id = id + '-quota'
    quotaPanel.hidden = true
    root.append(quotaPanel)
    quotaTrigger.setAttribute('aria-controls',quotaPanel.id)
  }
  function paintSurface(el, anchor) {
    const r = anchor.getBoundingClientRect()
    const inset = 12, gap = 8, width = doc.documentElement.clientWidth, height = doc.documentElement.clientHeight
    const topInset = Math.max(inset, Number.parseFloat(win.getComputedStyle(el).getPropertyValue('--dsh-frame-overlay-top')) || 0)
    const above = Math.max(0, r.top - topInset - gap)
    const below = Math.max(0, height - inset - gap - r.bottom)
    const preferAbove = above >= 92 || above >= below
    const room = preferAbove ? above : below
    const max = Math.max(1, room)
    el.style.maxHeight = max + 'px'
    const w = el.offsetWidth, h = el.offsetHeight
    el.style.left = Math.max(inset, Math.min(r.left, width - inset - w)) + 'px'
    el.style.top = (preferAbove ? Math.max(topInset,r.top - gap - h) : r.bottom + gap) + 'px'
    el.dataset.side = preferAbove ? 'top' : 'bottom'
  }
  function place() {
    if (panel && trigger?.isConnected) paintSurface(panel,trigger)
    if (hint && hintAnchor?.isConnected) paintSurface(hint,hintAnchor)
  }
  function showSurface(el) {
    root.append(el)
    if (typeof el.showPopover === 'function') el.showPopover()
    else el.removeAttribute('popover')
  }
  function dropHint() {
    if (!hint) return
    hint.remove()
    hint = undefined
    hintAnchor = undefined
    if (!panel) stopPosition()
  }
  function stopPosition() {
    observer?.disconnect()
    observer = undefined
    win.removeEventListener('resize',place)
    doc.removeEventListener('scroll',place,true)
  }
  function watchPosition() {
    stopPosition()
    win.addEventListener('resize',place)
    doc.addEventListener('scroll',place,true)
    if (typeof win.ResizeObserver === 'function') {
      observer = new win.ResizeObserver(place)
      observer.observe(root)
      const seat = root.closest('[data-composer-seat]')
      if (seat) observer.observe(seat)
      if (panel) observer.observe(panel)
    }
  }
  function dismiss(focus = false) {
    if (!panel) return
    const last = trigger
    if (panel === quotaPanel) {
      panel.hidePopover?.()
      panel.hidden = true
      panel.className = ''
      panel.removeAttribute('popover')
      panel.replaceChildren()
    } else {
      panel.remove()
      last.removeAttribute('aria-controls')
    }
    panel = trigger = undefined
    if (last.matches('button')) last.setAttribute('aria-expanded','false')
    doc.removeEventListener('pointerdown',outside,true)
    doc.removeEventListener('click',outside,true)
    doc.removeEventListener('keydown',escape,true)
    stopPosition()
    if (focus && last.isConnected) last.focus({preventScroll:true})
  }
  function outside(e) {
    if (panel === quotaPanel && e.type === 'pointerdown') return
    if (!panel.contains(e.target) && !root.contains(e.target)) dismiss(panel === quotaPanel)
  }
  function escape(e) {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    dismiss(true)
  }
  function paint(detail, kind, target) {
    const heading = node('div','dsbs-heading')
    heading.append(node('span','dsbs-heading-label',detail.title))
    if (kind === 'context') heading.append(node('strong','dsbs-context-percent',detail.percent + '%'))
    heading.append(node('strong','dsbs-headline',detail.headline))
    target.replaceChildren(heading)
    if (kind === 'context') {
      const bar = node('div','dsbs-progress')
      bar.setAttribute('aria-hidden','true')
      for (const [key,width] of detail.segments) {
        const segment = node('div','dsbs-segment dsbs-tint-' + key)
        segment.style.width = width + '%'
        bar.append(segment)
      }
      target.append(bar)
    }
    if (detail.rows.length) {
      const list = node('dl','dsbs-rows')
      for (const [label, reading, color] of detail.rows) {
        const entry = node('div','dsbs-detail-row'), term = node('dt',null,label)
        if (color) term.prepend(node('span','dsbs-swatch dsbs-tint-' + color))
        entry.append(term,node('dd',null,reading))
        list.append(entry)
      }
      target.append(list)
    }
  }
  const svgTags = new Set(['svg', 'rect', 'path', 'circle'])
  const domH = (tag, attrs, ...children) => {
    const el = svgTags.has(tag) ? doc.createElementNS('http://www.w3.org/2000/svg', tag) : doc.createElement(tag)
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false || k === 'key') continue
      el.setAttribute(k === 'className' ? 'class' : k, v === true ? '' : String(v))
    }
    for (const child of children) {
      if (child != null && child !== false) el.append(child)
    }
    return el
  }
  function appendServiceBlock(container, service) {
    const title = node('div','dsbs-detail-row')
    const choiceId = service.id ?? service.name
    const displayTitle = service.title ?? service.name
    if (service.railEligible !== false) {
      const label = node('label','dsbs-quota-choice')
      const checkbox = node('input')
      checkbox.type = 'checkbox'
      checkbox.dataset.quotaChoice = choiceId
      checkbox.checked = !values.hiddenQuota?.includes(choiceId)
      checkbox.addEventListener('change',() => changeQuotaVisibility?.(choiceId,checkbox.checked))
      label.append(checkbox,node('strong',null,displayTitle))
      title.append(label)
    } else {
      title.append(node('strong',null,displayTitle))
    }
    if (service.planType) title.append(node('span',null,service.planType))
    container.append(title)

    if (service.kind === 'note') {
      container.append(node('div','dsbs-quota-note',service.note ?? ''))
    } else if (service.kind === 'balance') {
      if (service.note) container.append(node('div','dsbs-quota-note',service.note))
      for (const [label, reading] of service.balanceDetails ?? []) {
        const row = node('div','dsbs-detail-row')
        row.append(node('span',null,label),node('span',null,reading))
        container.append(row)
      }
    } else {
      if (service.note) {
        container.append(node('div','dsbs-quota-note',service.note))
      } else if (service.percent === undefined && !(service.groups?.length)) {
        container.append(node('div','dsbs-quota-note','暂无可读数据 · —'))
      }
      for (const group of service.groups ?? []) {
        const pool = node('div','dsbs-quota-group')
        if (group.label) pool.append(node('h4','dsbs-quota-group-title',group.label))
        if (group.description) pool.append(node('p','dsbs-quota-note dsbs-quota-group-description',group.description))
        for (const w of group.windows) {
          const row = node('div','dsbs-detail-row')
          row.append(node('span',null,w.label),node('span',null,quotaPercent(w.percent)))
          pool.append(row)
          if (w.percent !== undefined) {
            const progress = node('div','dsbs-progress')
            progress.setAttribute('aria-hidden','true')
            const segment = node('div','dsbs-segment')
            segment.style.width = w.percent + '%'
            progress.append(segment)
            pool.append(progress)
          }
          pool.append(node('div','dsbs-quota-note','重置：' + formatBeijingTime(w.resetAt)))
        }
        container.append(pool)
      }
      if (service.access?.startsAt || service.access?.endsAt) {
        const range = [service.access.startsAt, service.access.endsAt]
          .map(ts => ts ? formatBeijingTime(ts, { withYear: true }) : '未知')
          .join(' 至 ')
        container.append(node('div','dsbs-quota-note','有效期：' + range))
      }
    }
  }
  function paintQuota(data) {
    const heading = node('div','dsbs-heading')
    heading.append(node('strong',null,quotaTitle))
    if (data.fetchedAt) heading.append(node('span',null,'更新于 ' + formatBeijingClock(data.fetchedAt) + ' 北京时间'))
    const content = node('div','dsbs-quota-content')
    if (data.stale) content.append(node('p','dsbs-quota-note','数据较旧'))
    const checkable = data.services.filter(service => service.railEligible !== false)
    if (!data.services.length && !data.unsupportedAgents?.length) {
      content.append(node('p',null,'暂时没有已识别的订阅或可用额度'))
    } else if (checkable.length) {
      content.append(node('p','dsbs-quota-note','勾选要在底部状态栏显示的服务（这里只影响底栏）'))
    }
    let openCodeRendered = false
    for (const service of data.services) {
      if (service.groupKey === 'OpenCode') {
        if (openCodeRendered) continue
        openCodeRendered = true
        const openCodeItems = data.services.filter(item => item.groupKey === 'OpenCode')
        const section = node('section','dsbs-quota-section dsbs-quota-section-opencode')
        section.dataset.dsbsQuotaGroup = 'opencode'
        const head = node('div','dsbs-detail-row dsbs-quota-oc-head')
        const titleWrap = node('span','dsbs-quota-oc-title')
        titleWrap.append(quotaMark(domH, 'OpenCode'), node('strong', null, 'OpenCode'))
        head.append(titleWrap)
        section.append(head)
        for (const item of openCodeItems) {
          const sub = node('div','dsbs-quota-oc-sub')
          appendServiceBlock(sub, item)
          section.append(sub)
        }
        content.append(section)
        continue
      }
      const section = node('section','dsbs-quota-section')
      appendServiceBlock(section, service)
      content.append(section)
    }
    const unsupported = data.unsupportedAgents ?? []
    if (unsupported.length) {
      const more = node('details','dsbs-quota-more')
      more.dataset.dsbsUnsupportedAgents = ''
      more.append(node('summary','dsbs-quota-note','已识别本地 Agent（CLI 无公开额度接口，共 ' + unsupported.length + ' 项）'))
      const list = node('ul','dsbs-quota-more-list')
      for (const agent of unsupported) {
        list.append(node('li','dsbs-quota-note',agent.name))
      }
      more.append(list)
      content.append(more)
    }
    const previous = quotaPanel.querySelector('.dsbs-quota-content')
    if (previous) {
      const focused = previous.contains(doc.activeElement) ? doc.activeElement.dataset.quotaChoice : undefined
      quotaPanel.querySelector('.dsbs-heading').replaceWith(heading)
      previous.replaceWith(content)
      if (focused) {
        const choice = [...content.querySelectorAll('[data-quota-choice]')].find(input => input.dataset.quotaChoice === focused)
        ;(choice ?? quotaPanel).focus({preventScroll:true})
      }
      return
    }
    const footer = node('div','dsbs-quota-footer')
    const refresh = node('button','dsbs-pill','↻ 刷新额度')
    refresh.type = 'button'
    refresh.dataset.dsbsQuotaRefresh = ''
    const feedback = node('div','dsbs-quota-note')
    feedback.setAttribute('role','status')
    let refreshing = false
    refresh.addEventListener('click',async () => {
      if (refreshing) return
      refreshing = true
      refresh.disabled = true
      feedback.textContent = '正在刷新…'
      try {
        const status = await readQuota?.({ force: true })
        if (!feedback.isConnected) return
        feedback.textContent = status === 'loaded' ? '已刷新最新额度' : '暂时没有可读的额度数据'
      } catch {
        if (feedback.isConnected) feedback.textContent = '刷新失败，请稍后重试'
      } finally {
        refreshing = false
        if (refresh.isConnected) { refresh.disabled = false; place() }
      }
    })
    footer.append(node('div','dsbs-quota-note','自动发现已登录服务（3 分钟内存缓存，无后台轮询）'),refresh,feedback)
    quotaPanel.append(heading,content,footer)
  }
  function activate(e) {
    const next = e.target.closest?.('button' + selector)
    if (!next || !root.contains(next)) return
    dropHint()
    if (next === trigger) return dismiss(true)
    dismiss()
    const kind = next.dataset.dsbsReading, quota = kind === 'quota'
    const detail = quota ? values?.quota : getDetails(kind,values)
    if (!detail) return
    trigger = next
    panel = quota ? quotaPanel : node('div')
    panel.className = 'dsbs-panel dsbs-panel-' + kind
    if (quota) panel.hidden = false
    else panel.id = id
    panel.tabIndex = -1
    panel.setAttribute('role','dialog')
    panel.setAttribute('aria-label',quota ? quotaTitle : detail.title)
    panel.setAttribute('popover','manual')
    if (quota) paintQuota(detail)
    else paint(detail,kind,panel)
    showSurface(panel)
    trigger.setAttribute('aria-expanded','true')
    trigger.setAttribute('aria-controls',panel.id)
    place()
    watchPosition()
    doc.addEventListener('pointerdown',outside,true)
    doc.addEventListener('click',outside,true)
    doc.addEventListener('keydown',escape,true)
    // Leave the trigger focused: Enter/Space can toggle it again, and Tab
    // reaches a scrollable panel in DOM order without trapping the user.
    if (panel.scrollHeight > panel.clientHeight) panel.tabIndex = 0
    if (quota) readQuota?.()
  }
  function trackHover(e) {
    if (panel || (e.pointerType && e.pointerType !== 'mouse')) return
    const anchor = e.target.closest?.(selector)
    if (!anchor || anchor === hintAnchor) return
    dropHint()
    const kind = anchor.dataset.dsbsReading, reading = anchor.querySelector('.dsbs-reading')
    if (kind === 'quota') return
    if (kind === 'context' ? values.context === undefined : reading.scrollWidth <= reading.clientWidth + 1) return
    hintAnchor = anchor
    hint = node('div','dsbs-tooltip',anchor.getAttribute('aria-label'))
    hint.setAttribute('aria-hidden','true')
    hint.setAttribute('popover','manual')
    showSurface(hint)
    place()
    watchPosition()
  }
  function leave(e) {
    if (hintAnchor && !hintAnchor.contains(e.relatedTarget)) dropHint()
  }
  root.addEventListener('click',activate)
  root.addEventListener('pointerover',trackHover)
  root.addEventListener('pointerout',leave)
  return {
    update(next) {
      const previous = values
      values = next
      if (hint) dropHint()
      if (!panel) return
      if (panel === quotaPanel) {
        if (previous.quota !== next.quota) {
          const scroll = panel.scrollTop
          paintQuota(next.quota)
          place()
          panel.tabIndex = panel.scrollHeight > panel.clientHeight ? 0 : -1
          panel.scrollTop = scroll
        }
        if (previous.hiddenQuota !== next.hiddenQuota) place()
        return
      }
      const kind = trigger.dataset.dsbsReading, detail = getDetails(kind,values)
      if (!detail || !trigger.isConnected || !trigger.matches('button')) return dismiss()
      const scroll = panel.scrollTop
      paint(detail,kind,panel)
      place()
      panel.tabIndex = panel.scrollHeight > panel.clientHeight ? 0 : -1
      panel.scrollTop = scroll
    },
    destroy() {
      dismiss()
      dropHint()
      quotaPanel?.remove()
      quotaTrigger?.removeAttribute('aria-controls')
      root.removeEventListener('click',activate)
      root.removeEventListener('pointerover',trackHover)
      root.removeEventListener('pointerout',leave)
    },
  }
}

// Browser-only same-origin client for dshmarket public update API v1.
// Cold start makes zero requests and zero timers; callers invoke only after settings mount.
const dsbsMarketApiPrefix = '/dsh-market/api/v1/'
const dsbsMarketSchema = 'dsh-market/update-api/v1'
const dsbsMarketPackage = 'dsbot-status-bar'
const dsbsMarketCapabilitiesPath = '/dsh-market/api/v1/capabilities'
const dsbsMarketCodePattern = /^[A-Za-z0-9_-]{2,64}$/
const dsbsMarketPollIntervalMs = 1000
const dsbsMarketPollTimeoutMs = 180000
const dsbsMarketRequestTimeoutMs = 15000

const dsbsMarketDegradedText = {
  unavailable: '当前环境未启用插件市场在线更新，请前往插件详情页或插件市场检查并更新。',
  'not-managed': '当前插件未通过插件市场托管安装，请前往插件详情页或插件市场更新。',
}

const dsbsMarketErrorText = {
  OPERATION_BUSY: '插件市场正在执行其他任务，请稍后重试。',
  AGENTS_RUNNING: '当前有活跃任务运行中，请待空闲后重试。',
  AGENT_BARRIER_LOST: '当前有活跃任务运行中，请待空闲后重试。',
  RELEASE_TOO_FRESH: '新版本刚发布尚在冷却期，可稍后再试或选择强制更新。',
  VERSION_UNCHANGED: '目标版本与当前已安装版本一致。',
  TARGET_CHANGED: '可用版本已更新，请重新检查更新后再试。',
  RESOLVED_VERSION_MISMATCH: '镜像尚未同步至目标版本，已自动恢复原版本，请稍后重试。',
  DOWNGRADE_DETECTED: '解析版本低于当前版本，已自动拦截并恢复。',
  'incompatible-version': '新版本与当前宿主不兼容，请前往插件市场查看版本要求。',
  'update-incomplete': '更新中途宿主连接中断，下次启动时将由插件市场自动恢复。',
  UPDATE_TIMEOUT: '在线更新超时未返回结果，请稍后重试或前往插件市场查看状态。',
  PLUGIN_NOT_INSTALLED: '当前插件未通过插件市场托管安装，请前往插件详情页或插件市场更新。',
  VERSION_VERIFY_FAILED: '更新后版本核验未通过，暂不提供重启，请前往插件市场检查已安装版本。',
}

const dsbsMarketRetryableCodes = new Set([
  'AGENTS_RUNNING',
  'AGENT_BARRIER_LOST',
  'TARGET_CHANGED',
  'OPERATION_BUSY',
  'RELEASE_TOO_FRESH',
  'VERSION_UNCHANGED',
  'RESOLVED_VERSION_MISMATCH',
  'UPDATE_TIMEOUT',
])

const dsbsMarketForceCodes = new Set(['RELEASE_TOO_FRESH', 'VERSION_UNCHANGED'])

const dsbsMarketPhaseLabel = {
  queued: '更新任务排队中…',
  checking: '正在检查目标版本…',
  downloading: '正在下载更新…',
  extracting: '正在解压更新…',
  installing: '正在安装更新…',
  verifying: '正在校验已安装版本…',
  activating: '正在应用更新…',
}

function isValidMarketEndpoint(path) {
  return typeof path === 'string'
    && path.startsWith(dsbsMarketApiPrefix)
    && !path.includes('..')
    && !path.includes('://')
    && !/[\s\u0000-\u001F\u007F]/.test(path)
}

function formatMarketDegraded(reason) {
  return dsbsMarketDegradedText[reason] ?? dsbsMarketDegradedText.unavailable
}

function sanitizeMarketCode(raw) {
  return typeof raw === 'string' && dsbsMarketCodePattern.test(raw) ? raw : ''
}

function formatMarketError(code) {
  const safe = sanitizeMarketCode(code)
  if (safe && Object.hasOwn(dsbsMarketErrorText, safe)) return dsbsMarketErrorText[safe]
  return safe
    ? '在线更新未完成（' + safe + '），可重试或前往插件市场处理。'
    : '在线更新未完成，可重试或前往插件市场处理。'
}

function allowMarketForceUpdate(code) {
  return dsbsMarketForceCodes.has(sanitizeMarketCode(code))
}

function parseSemver(raw) {
  if (typeof raw !== 'string') return null
  const text = raw.trim().replace(/^v/i, '')
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(text)
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] ? match[4].split('.').map(part => (/^(?:0|[1-9]\d*)$/.test(part) ? Number(part) : part)) : [],
  }
}

function compareSemver(a, b) {
  const left = parseSemver(a)
  const right = parseSemver(b)
  if (!left || !right) return null
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1
  }
  if (left.pre.length === 0 && right.pre.length === 0) return 0
  if (left.pre.length === 0) return 1
  if (right.pre.length === 0) return -1
  const len = Math.max(left.pre.length, right.pre.length)
  for (let i = 0; i < len; i++) {
    if (i >= left.pre.length) return -1
    if (i >= right.pre.length) return 1
    const l = left.pre[i], r = right.pre[i]
    if (l === r) continue
    if (typeof l === 'number' && typeof r === 'number') return l > r ? 1 : -1
    if (typeof l === 'number') return -1
    if (typeof r === 'number') return 1
    return l > r ? 1 : -1
  }
  return 0
}

function verifyUpdatedVersion(beforeVersion, targetVersion, installedVersion) {
  const installed = typeof installedVersion === 'string' ? installedVersion.trim() : ''
  if (!parseSemver(installed)) {
    return { ok: false, code: 'VERSION_VERIFY_FAILED' }
  }
  if (typeof beforeVersion === 'string' && parseSemver(beforeVersion)) {
    const cmpBefore = compareSemver(installed, beforeVersion)
    if (cmpBefore === null || cmpBefore < 0) {
      return { ok: false, code: 'DOWNGRADE_DETECTED' }
    }
  }
  if (typeof targetVersion === 'string' && parseSemver(targetVersion)) {
    const cmpTarget = compareSemver(installed, targetVersion)
    if (cmpTarget === null || cmpTarget < 0) {
      return { ok: false, code: 'RESOLVED_VERSION_MISMATCH' }
    }
  }
  return { ok: true, installedVersion: installed }
}

function canShowRestartButton(capabilities, state, restartRequired, busy = false) {
  return Boolean(
    !busy
    && (state === 'succeeded' || state === 'rolled-back')
    && restartRequired === true
    && capabilities?.features?.restart === true
    && capabilities?.restartSupported === true
    && isValidMarketEndpoint(capabilities?.endpoints?.restart)
  )
}

function describeMarketProgress(operation) {
  const state = operation?.state
  if (state === 'queued') {
    if (operation?.wait?.reason === 'agents') {
      const count = typeof operation.wait.activeCount === 'number' && Number.isFinite(operation.wait.activeCount) && operation.wait.activeCount > 0
        ? Math.round(operation.wait.activeCount) : 0
      return {
        mode: 'indeterminate',
        percent: null,
        label: count > 0 ? '等待 ' + count + ' 个活跃任务结束后开始更新…' : '等待活跃任务结束后开始更新…',
      }
    }
    return { mode: 'indeterminate', percent: null, label: dsbsMarketPhaseLabel.queued }
  }
  const progress = operation?.progress && typeof operation.progress === 'object' ? operation.progress : null
  const phase = typeof progress?.phase === 'string' ? progress.phase : ''
  if (phase === 'verifying') {
    return { mode: 'verifying', percent: null, label: dsbsMarketPhaseLabel.verifying }
  }
  const rawPercent = progress?.percent
  if (typeof rawPercent === 'number' && Number.isFinite(rawPercent)) {
    const percent = Math.max(0, Math.min(100, Math.round(rawPercent)))
    const base = Object.hasOwn(dsbsMarketPhaseLabel, phase) ? dsbsMarketPhaseLabel[phase].replace(/…$/, '') : '正在更新'
    return { mode: 'determinate', percent, label: base + '… ' + percent + '%' }
  }
  return {
    mode: 'indeterminate',
    percent: null,
    label: Object.hasOwn(dsbsMarketPhaseLabel, phase) ? dsbsMarketPhaseLabel[phase] : '正在更新中…',
  }
}

function normalizeCapabilities(data) {
  if (!data || typeof data !== 'object') return { ok: false, reason: 'unavailable' }
  if (data.schema !== dsbsMarketSchema || data.apiVersion !== 1) return { ok: false, reason: 'unavailable' }
  if (data.stability !== 'beta' && data.stability !== 'stable') return { ok: false, reason: 'unavailable' }
  const features = data.features && typeof data.features === 'object' ? data.features : null
  if (!features || features.check !== true || features.update !== true) return { ok: false, reason: 'unavailable' }
  const rawEndpoints = data.endpoints && typeof data.endpoints === 'object' ? data.endpoints : null
  if (!rawEndpoints || !isValidMarketEndpoint(rawEndpoints.updates) || !isValidMarketEndpoint(rawEndpoints.operations)) {
    return { ok: false, reason: 'unavailable' }
  }
  const rollbackEndpoint = features.rollback === true && isValidMarketEndpoint(rawEndpoints.rollback)
    ? rawEndpoints.rollback : null
  const restartSupported = features.restart === true
    && data.restart?.supported === true
    && isValidMarketEndpoint(rawEndpoints.restart)
  const restartEndpoint = restartSupported ? rawEndpoints.restart : null
  return {
    ok: true,
    stability: data.stability,
    features: {
      check: true,
      update: true,
      progress: features.progress !== false,
      rollback: Boolean(rollbackEndpoint),
      restart: restartSupported,
    },
    restartSupported,
    endpoints: {
      updates: rawEndpoints.updates,
      operations: rawEndpoints.operations,
      rollback: rollbackEndpoint,
      restart: restartEndpoint,
    },
  }
}

function marketFetch(path, options) {
  if (!isValidMarketEndpoint(path)) {
    return Promise.reject(new Error('invalid-market-endpoint'))
  }
  return fetch(path, {
    method: options?.method === 'POST' ? 'POST' : 'GET',
    credentials: 'same-origin',
    ...(options?.body !== undefined
      ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(options.body) }
      : {}),
    ...(options?.signal ? { signal: options.signal } : {}),
  })
}

function marketPollDelay(fn, ms) {
  return setTimeout(fn, ms)
}

function combineMarketSignal(signal, timeoutMs) {
  const hasTimeout = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
  const timeoutSignal = hasTimeout && timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined
  if (signal && timeoutSignal) {
    return typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeoutSignal]) : signal
  }
  return signal || timeoutSignal
}

function appendMarketQuery(path, key, value) {
  const sep = path.includes('?') ? '&' : '?'
  return path + sep + key + '=' + encodeURIComponent(value)
}

function extractFailureInfo(data, fallbackCode) {
  const op = data?.operation && typeof data.operation === 'object' ? data.operation : null
  const failure = op?.failure || data?.failure || null
  const code = sanitizeMarketCode(failure?.code)
    || sanitizeMarketCode(data?.code)
    || sanitizeMarketCode(typeof data?.error === 'object' ? data.error?.code : data?.error)
    || sanitizeMarketCode(fallbackCode)
  const retryable = typeof failure?.retryable === 'boolean'
    ? failure.retryable
    : dsbsMarketRetryableCodes.has(code)
  const rollbackAvailable = op?.outcome?.rollback?.available === true
  const operationId = typeof op?.operationId === 'string' && op.operationId ? op.operationId : ''
  return { code, retryable, rollbackAvailable, operationId, operation: op }
}

function createMarketUpdateClient({
  fetchImpl = marketFetch,
  schedule = marketPollDelay,
  cancelSchedule = id => clearTimeout(id),
  now = Date.now,
  pollIntervalMs = dsbsMarketPollIntervalMs,
  pollTimeoutMs = dsbsMarketPollTimeoutMs,
  requestTimeoutMs = dsbsMarketRequestTimeoutMs,
  packageName = dsbsMarketPackage,
} = {}) {
  async function requestJson(path, options = {}) {
    const signal = combineMarketSignal(options.signal, requestTimeoutMs)
    const response = await fetchImpl(path, {
      method: options.method || 'GET',
      ...(options.body !== undefined ? { body: options.body } : {}),
      ...(signal ? { signal } : {}),
    })
    let data = null
    try {
      data = await response.json()
    } catch {
      data = null
    }
    return { ok: Boolean(response?.ok), status: Number(response?.status || 0), data }
  }

  async function probeCapabilities(signal) {
    try {
      const res = await requestJson(dsbsMarketCapabilitiesPath, { method: 'GET', signal })
      if (!res.ok || res.status !== 200) return { ok: false, reason: 'unavailable' }
      return normalizeCapabilities(res.data)
    } catch {
      return { ok: false, reason: 'unavailable' }
    }
  }

  async function checkUpdate(capabilities, signal) {
    const base = capabilities?.endpoints?.updates
    if (!isValidMarketEndpoint(base)) return { ok: false, degraded: true, reason: 'unavailable' }
    const path = appendMarketQuery(appendMarketQuery(base, 'name', packageName), 'force', '1')
    try {
      const res = await requestJson(path, { method: 'GET', signal })
      if (res.status === 404) return { ok: false, degraded: true, reason: 'not-managed' }
      if (!res.ok || res.status !== 200 || res.data?.schema !== dsbsMarketSchema) {
        return { ok: false, degraded: true, reason: 'unavailable' }
      }
      const pkg = res.data.package
      if (!pkg || typeof pkg !== 'object') return { ok: false, degraded: true, reason: 'unavailable' }
      const installedVersion = typeof pkg.installedVersion === 'string' && pkg.installedVersion.trim()
        ? pkg.installedVersion.trim() : null
      const latestVersion = typeof pkg.latestVersion === 'string' && pkg.latestVersion.trim()
        ? pkg.latestVersion.trim() : null
      const updateAvailable = pkg.updateAvailable === true && Boolean(latestVersion)
      return { ok: true, installedVersion, latestVersion, updateAvailable }
    } catch {
      return { ok: false, degraded: true, reason: 'unavailable' }
    }
  }

  async function startUpdate(capabilities, { force = false, signal } = {}) {
    const base = capabilities?.endpoints?.updates
    if (!isValidMarketEndpoint(base)) {
      return { ok: false, code: 'UPDATE_REJECTED', retryable: false, rollbackAvailable: false, operationId: '' }
    }
    const body = force ? { packageName, force: true } : { packageName }
    try {
      const res = await requestJson(base, { method: 'POST', body, signal })
      if ((res.status === 202 || res.status === 200) && res.data?.schema === dsbsMarketSchema && res.data?.operation) {
        return { ok: true, operation: res.data.operation }
      }
      const fallback = res.status === 409 ? 'OPERATION_BUSY'
        : res.status === 404 ? 'PLUGIN_NOT_INSTALLED'
        : res.status === 403 ? 'UPDATE_FORBIDDEN'
        : 'UPDATE_FAILED'
      return { ok: false, ...extractFailureInfo(res.data, fallback) }
    } catch {
      return { ok: false, code: 'UPDATE_FAILED', retryable: true, rollbackAvailable: false, operationId: '' }
    }
  }

  async function readOperation(capabilities, operationId, signal) {
    const base = capabilities?.endpoints?.operations
    if (!isValidMarketEndpoint(base) || typeof operationId !== 'string' || !operationId) {
      return { ok: false, code: 'UPDATE_FAILED', retryable: false }
    }
    const path = appendMarketQuery(base, 'operationId', operationId)
    try {
      const res = await requestJson(path, { method: 'GET', signal })
      if (res.status === 404) return { ok: false, code: 'update-incomplete', retryable: false }
      if (res.ok && res.data?.schema === dsbsMarketSchema && res.data?.operation) {
        return { ok: true, operation: res.data.operation }
      }
      return { ok: false, ...extractFailureInfo(res.data, 'UPDATE_FAILED') }
    } catch {
      return { ok: false, code: 'UPDATE_FAILED', retryable: true }
    }
  }

  function pollOperation(capabilities, operationId, { onUpdate, onDone, onError, signal } = {}) {
    const startedAt = now()
    let stopped = false
    let timer = null

    function stop() {
      if (stopped) return
      stopped = true
      if (signal) signal.removeEventListener('abort', stop)
      if (timer !== null) {
        cancelSchedule(timer)
        timer = null
      }
    }

    if (signal) {
      if (signal.aborted) {
        stop()
        return stop
      }
      signal.addEventListener('abort', stop, { once: true })
    }

    async function tick() {
      timer = null
      if (stopped || signal?.aborted) return
      if (now() - startedAt >= pollTimeoutMs) {
        stop()
        onError?.({ code: 'UPDATE_TIMEOUT', retryable: true, rollbackAvailable: false, operationId })
        return
      }
      const res = await readOperation(capabilities, operationId, signal)
      if (stopped || signal?.aborted) return
      if (!res.ok) {
        stop()
        onError?.({
          code: res.code || 'UPDATE_FAILED',
          retryable: Boolean(res.retryable),
          rollbackAvailable: Boolean(res.rollbackAvailable),
          operationId,
        })
        return
      }
      const op = res.operation
      if (op.state === 'queued' || op.state === 'running') {
        onUpdate?.(op)
        if (!stopped && !signal?.aborted) {
          timer = schedule(tick, pollIntervalMs)
        }
        return
      }
      stop()
      onDone?.(op)
    }

    timer = schedule(tick, pollIntervalMs)
    return stop
  }

  async function rollback(capabilities, operationId, signal) {
    const base = capabilities?.endpoints?.rollback
    if (!capabilities?.features?.rollback || !isValidMarketEndpoint(base) || typeof operationId !== 'string' || !operationId) {
      return { ok: false, status: 409 }
    }
    try {
      const res = await requestJson(base, { method: 'POST', body: { operationId }, signal })
      if (res.ok && res.data?.schema === dsbsMarketSchema && res.data?.operation) {
        return { ok: true, operation: res.data.operation }
      }
      return { ok: false, status: res.status || 400 }
    } catch {
      return { ok: false, status: 0 }
    }
  }

  async function restart(capabilities, signal) {
    const base = capabilities?.endpoints?.restart
    if (!capabilities?.restartSupported || !isValidMarketEndpoint(base)) {
      return { ok: false }
    }
    try {
      const res = await requestJson(base, { method: 'POST', body: {}, signal })
      return { ok: res.ok || res.status === 202 }
    } catch {
      return { ok: false }
    }
  }

  return {
    probeCapabilities,
    checkUpdate,
    startUpdate,
    readOperation,
    pollOperation,
    rollback,
    restart,
  }
}



// Settings section: independent version/update card + write-only OpenCode usage key card.
// OpenCode key remains strictly bound to host reference DSBOT_OPENCODE_USAGE_KEY via plugin backend RPC.
const dsbsOpenCodeRef = 'DSBOT_OPENCODE_USAGE_KEY'
const dsbsMaxKeyLength = 512
const dsbsInvalidKeyPattern = /[\s\u0000-\u001F\u007F-\u009F\u2028\u2029]/
const dsbsSettingsErrors = {
  'invalid-input': '输入格式无效（不可为空、包含空白或控制字符，且长度不超过 512）。',
  'service-unavailable': '宿主凭据服务当前不可用。',
  'credential-operation-failed': '宿主凭据操作失败，请稍后重试。',
  'invalid-result': '宿主返回的状态无效。',
  'rpc-unavailable': '插件后端暂未连通，请稍后重试。',
}

function updateBadgeLabel(view) {
  if (view.probing) return '检测中'
  switch (view.state) {
    case 'checking': return '检查中'
    case 'up-to-date': return '已是最新'
    case 'available': return '有新版本'
    case 'updating': return view.progress?.mode === 'verifying' ? '校验中' : '更新中'
    case 'succeeded': return view.restartRequired ? '待重启' : '已更新'
    case 'failed': return '更新失败'
    case 'rolled-back': return '已回滚'
    case 'degraded': return '手动更新'
    default: return '就绪'
  }
}

function createSettingsSection({ createElement: h, useState, useEffect, useRef }, api) {
  const initialVersion = typeof api.pluginVersion === 'string' && api.pluginVersion.trim()
    ? api.pluginVersion.trim() : '0.2.2'

  return function StatusBarSettings() {
    // Independent state for OpenCode Key card.
    const [configured, setConfigured] = useState(() => null)
    const [busy, setBusy] = useState(() => false)
    const [draft, setDraft] = useState(() => '')
    const [notice, setNotice] = useState(() => null)

    // Independent state for Version & Update card.
    const [updateView, setUpdateView] = useState(() => ({
      state: 'idle',
      probing: true,
      capabilities: null,
      installedVersion: initialVersion,
      beforeVersion: initialVersion,
      targetVersion: null,
      operationId: '',
      progress: null,
      restartRequired: false,
      refreshRequired: false,
      restarting: false,
      rollingBack: false,
      failureCode: '',
      retryable: false,
      allowForce: false,
      rollbackAvailable: false,
      notice: null,
    }))

    const mounted = useRef(true)
    const inputRef = useRef(null)
    const draftRef = useRef('')
    const updateClientRef = useRef(null)
    const updateAbortRef = useRef(null)
    const pollStopRef = useRef(null)
    const updateMetaRef = useRef({
      capabilities: null,
      beforeVersion: initialVersion,
      targetVersion: null,
      operationId: '',
    })

    function getUpdateClient() {
      if (!updateClientRef.current) {
        updateClientRef.current = api.updateClient || createMarketUpdateClient()
      }
      return updateClientRef.current
    }

    function stopUpdateActivity() {
      if (pollStopRef.current) {
        pollStopRef.current()
        pollStopRef.current = null
      }
      if (updateAbortRef.current) {
        updateAbortRef.current.abort()
        updateAbortRef.current = null
      }
    }

    function nextUpdateController() {
      stopUpdateActivity()
      const controller = typeof AbortController === 'function' ? new AbortController() : null
      updateAbortRef.current = controller
      return controller
    }

    function clearDraft() {
      draftRef.current = ''
      if (inputRef.current) inputRef.current.value = ''
      setDraft('')
    }

    function errorText(reason) {
      return dsbsSettingsErrors[reason] ?? dsbsSettingsErrors['credential-operation-failed']
    }

    function applyOperation(op, caps, beforeVersion, targetVersion) {
      const opState = op?.state
      const opId = typeof op?.operationId === 'string' && op.operationId
        ? op.operationId : updateMetaRef.current.operationId
      updateMetaRef.current.operationId = opId
      const rollbackAvailable = Boolean(
        caps?.features?.rollback
        && op?.outcome?.rollback?.available === true
        && opId
      )

      if (opState === 'queued' || opState === 'running') {
        const progress = describeMarketProgress(op)
        setUpdateView(prev => ({
          ...prev,
          state: 'updating',
          operationId: opId,
          progress,
          rollingBack: false,
          restarting: false,
          failureCode: '',
          retryable: false,
          allowForce: false,
          rollbackAvailable: false,
          notice: null,
        }))
        return
      }

      if (opState === 'succeeded') {
        const effectiveBefore = (typeof op?.beforeVersion === 'string' && op.beforeVersion.trim())
          || beforeVersion || initialVersion
        const verified = verifyUpdatedVersion(effectiveBefore, targetVersion, op?.installedVersion)
        if (!verified.ok) {
          setUpdateView(prev => ({
            ...prev,
            state: 'failed',
            operationId: opId,
            progress: null,
            rollingBack: false,
            restartRequired: false,
            refreshRequired: false,
            restarting: false,
            failureCode: verified.code,
            retryable: verified.code === 'RESOLVED_VERSION_MISMATCH',
            allowForce: false,
            rollbackAvailable,
            notice: { tone: 'error', text: formatMarketError(verified.code) },
          }))
          return
        }
        const restartRequired = op?.outcome?.restartRequired === true
        const refreshRequired = op?.outcome?.refreshRequired === true
        const canRestart = canShowRestartButton(caps, 'succeeded', restartRequired, false)
        const text = restartRequired
          ? (canRestart
            ? '已更新至 v' + verified.installedVersion + '，重启宿主后生效。'
            : '已安装完成，请重启客户端或宿主服务后生效。')
          : refreshRequired
            ? '已更新至 v' + verified.installedVersion + '，请刷新页面后生效。'
            : '已更新至 v' + verified.installedVersion + '，新版本已生效。'
        setUpdateView(prev => ({
          ...prev,
          state: 'succeeded',
          installedVersion: verified.installedVersion,
          operationId: opId,
          progress: null,
          rollingBack: false,
          restartRequired,
          refreshRequired,
          restarting: false,
          failureCode: '',
          retryable: false,
          allowForce: false,
          rollbackAvailable,
          notice: { tone: 'ok', text },
        }))
        return
      }

      if (opState === 'rolled-back') {
        const restored = (typeof op?.installedVersion === 'string' && op.installedVersion.trim())
          || (typeof op?.beforeVersion === 'string' && op.beforeVersion.trim())
          || beforeVersion || initialVersion
        const restartRequired = op?.outcome?.restartRequired !== false
        const canRestart = canShowRestartButton(caps, 'rolled-back', restartRequired, false)
        const text = canRestart
          ? '已回滚至 v' + restored + '，重启宿主后恢复生效。'
          : '已回滚至 v' + restored + '，请重启客户端或宿主服务后恢复生效。'
        setUpdateView(prev => ({
          ...prev,
          state: 'rolled-back',
          installedVersion: restored,
          operationId: opId,
          progress: null,
          rollingBack: false,
          restartRequired,
          refreshRequired: false,
          restarting: false,
          failureCode: '',
          retryable: false,
          allowForce: false,
          rollbackAvailable: false,
          notice: { tone: 'ok', text },
        }))
        return
      }

      const code = sanitizeMarketCode(op?.failure?.code)
        || (opState === 'cancelled' ? 'UPDATE_CANCELLED' : 'UPDATE_FAILED')
      const retryable = typeof op?.failure?.retryable === 'boolean' ? op.failure.retryable : false
      const allowForce = allowMarketForceUpdate(code)
      setUpdateView(prev => ({
        ...prev,
        state: 'failed',
        operationId: opId,
        progress: null,
        rollingBack: false,
        restartRequired: false,
        refreshRequired: false,
        restarting: false,
        failureCode: code,
        retryable,
        allowForce,
        rollbackAvailable,
        notice: { tone: 'error', text: formatMarketError(code) },
      }))
    }

    useEffect(() => {
      mounted.current = true
      let active = true

      // 1. Existing OpenCode key status check.
      Promise.resolve().then(() => api.readStatus()).then(result => {
        if (!active || !mounted.current) return
        if (result?.ok === true && typeof result.configured === 'boolean') {
          setConfigured(result.configured)
        } else {
          setConfigured(null)
          setNotice({ tone: 'error', text: errorText(result?.reason) })
        }
      }, () => {
        if (!active || !mounted.current) return
        setConfigured(null)
        setNotice({ tone: 'error', text: errorText('rpc-unavailable') })
      })

      // 2. Probe dshmarket v1 capabilities only after settings page mounts.
      const controller = nextUpdateController()
      Promise.resolve().then(() => getUpdateClient().probeCapabilities(controller?.signal)).then(caps => {
        if (!active || !mounted.current || controller?.signal?.aborted) return
        if (caps?.ok === true) {
          updateMetaRef.current.capabilities = caps
          setUpdateView(prev => ({
            ...prev,
            state: 'idle',
            probing: false,
            capabilities: caps,
            notice: null,
          }))
        } else {
          updateMetaRef.current.capabilities = null
          setUpdateView(prev => ({
            ...prev,
            state: 'degraded',
            probing: false,
            capabilities: null,
            progress: null,
            restartRequired: false,
            rollbackAvailable: false,
            notice: { tone: 'neutral', text: formatMarketDegraded(caps?.reason) },
          }))
        }
      }, () => {
        if (!active || !mounted.current || controller?.signal?.aborted) return
        updateMetaRef.current.capabilities = null
        setUpdateView(prev => ({
          ...prev,
          state: 'degraded',
          probing: false,
          capabilities: null,
          progress: null,
          restartRequired: false,
          rollbackAvailable: false,
          notice: { tone: 'neutral', text: formatMarketDegraded('unavailable') },
        }))
      })

      return () => {
        active = false
        mounted.current = false
        stopUpdateActivity()
        draftRef.current = ''
        if (inputRef.current) inputRef.current.value = ''
      }
    }, [])

    async function handleCheckUpdate() {
      const caps = updateMetaRef.current.capabilities
      if (!caps || updateView.probing || updateView.state === 'checking' || updateView.state === 'updating'
          || updateView.rollingBack || updateView.restarting) return
      const controller = nextUpdateController()
      setUpdateView(prev => ({
        ...prev,
        state: 'checking',
        progress: null,
        failureCode: '',
        retryable: false,
        allowForce: false,
        rollbackAvailable: false,
        restartRequired: false,
        refreshRequired: false,
        notice: null,
      }))
      const res = await getUpdateClient().checkUpdate(caps, controller?.signal)
      if (!mounted.current || controller?.signal?.aborted) return
      if (!res?.ok) {
        setUpdateView(prev => ({
          ...prev,
          state: 'degraded',
          progress: null,
          restartRequired: false,
          rollbackAvailable: false,
          notice: { tone: 'neutral', text: formatMarketDegraded(res?.reason) },
        }))
        return
      }
      const installed = res.installedVersion || initialVersion
      if (res.updateAvailable && res.latestVersion) {
        updateMetaRef.current.beforeVersion = installed
        updateMetaRef.current.targetVersion = res.latestVersion
        setUpdateView(prev => ({
          ...prev,
          state: 'available',
          installedVersion: installed,
          beforeVersion: installed,
          targetVersion: res.latestVersion,
          progress: null,
          notice: null,
        }))
      } else {
        updateMetaRef.current.beforeVersion = installed
        updateMetaRef.current.targetVersion = res.latestVersion || null
        setUpdateView(prev => ({
          ...prev,
          state: 'up-to-date',
          installedVersion: installed,
          beforeVersion: installed,
          targetVersion: res.latestVersion || null,
          progress: null,
          notice: { tone: 'ok', text: '当前已是最新版本。' },
        }))
      }
    }

    async function handleStartUpdate(force = false) {
      const caps = updateMetaRef.current.capabilities
      if (!caps || updateView.probing || updateView.state === 'checking' || updateView.state === 'updating'
          || updateView.rollingBack || updateView.restarting) return
      const beforeVersion = updateMetaRef.current.beforeVersion || initialVersion
      const targetVersion = updateMetaRef.current.targetVersion
      const controller = nextUpdateController()
      setUpdateView(prev => ({
        ...prev,
        state: 'updating',
        progress: { mode: 'indeterminate', percent: null, label: '正在发起更新…' },
        failureCode: '',
        retryable: false,
        allowForce: false,
        rollbackAvailable: false,
        restartRequired: false,
        refreshRequired: false,
        notice: null,
      }))
      const res = await getUpdateClient().startUpdate(caps, { force, signal: controller?.signal })
      if (!mounted.current || controller?.signal?.aborted) return
      if (!res?.ok) {
        if (res?.operation) {
          applyOperation(res.operation, caps, beforeVersion, targetVersion)
          return
        }
        const code = sanitizeMarketCode(res?.code) || 'UPDATE_FAILED'
        const opId = typeof res?.operationId === 'string' && res.operationId
          ? res.operationId : updateMetaRef.current.operationId
        if (opId) updateMetaRef.current.operationId = opId
        setUpdateView(prev => ({
          ...prev,
          state: 'failed',
          operationId: opId,
          progress: null,
          failureCode: code,
          retryable: Boolean(res?.retryable),
          allowForce: allowMarketForceUpdate(code),
          rollbackAvailable: Boolean(caps.features.rollback && res?.rollbackAvailable && opId),
          notice: { tone: 'error', text: formatMarketError(code) },
        }))
        return
      }

      const op = res.operation
      applyOperation(op, caps, beforeVersion, targetVersion)
      if ((op?.state === 'queued' || op?.state === 'running') && typeof op.operationId === 'string' && op.operationId) {
        pollStopRef.current = getUpdateClient().pollOperation(caps, op.operationId, {
          signal: controller?.signal,
          onUpdate: nextOp => {
            if (!mounted.current || controller?.signal?.aborted) return
            applyOperation(nextOp, caps, beforeVersion, targetVersion)
          },
          onDone: finalOp => {
            pollStopRef.current = null
            if (!mounted.current || controller?.signal?.aborted) return
            applyOperation(finalOp, caps, beforeVersion, targetVersion)
          },
          onError: err => {
            pollStopRef.current = null
            if (!mounted.current || controller?.signal?.aborted) return
            const code = sanitizeMarketCode(err?.code) || 'UPDATE_FAILED'
            const opId = typeof err?.operationId === 'string' && err.operationId
              ? err.operationId : updateMetaRef.current.operationId
            setUpdateView(prev => ({
              ...prev,
              state: 'failed',
              operationId: opId,
              progress: null,
              failureCode: code,
              retryable: Boolean(err?.retryable),
              allowForce: allowMarketForceUpdate(code),
              rollbackAvailable: Boolean(caps.features.rollback && err?.rollbackAvailable && opId),
              notice: { tone: 'error', text: formatMarketError(code) },
            }))
          },
        })
      }
    }

    async function handleRollback() {
      const caps = updateMetaRef.current.capabilities
      const opId = updateMetaRef.current.operationId || updateView.operationId
      if (!caps?.features?.rollback || !opId || !updateView.rollbackAvailable
          || updateView.rollingBack || updateView.restarting || updateView.state === 'updating') return
      const controller = nextUpdateController()
      setUpdateView(prev => ({
        ...prev,
        rollingBack: true,
        notice: { tone: 'neutral', text: '正在回滚到上一版本…' },
      }))
      const res = await getUpdateClient().rollback(caps, opId, controller?.signal)
      if (!mounted.current || controller?.signal?.aborted) return
      if (res?.ok && res.operation) {
        applyOperation(res.operation, caps, updateMetaRef.current.beforeVersion, updateMetaRef.current.targetVersion)
      } else {
        setUpdateView(prev => ({
          ...prev,
          rollingBack: false,
          rollbackAvailable: false,
          notice: { tone: 'error', text: '回滚恢复点已失效或未完成，请前往插件市场检查状态。' },
        }))
      }
    }

    async function handleRestart() {
      const caps = updateMetaRef.current.capabilities
      if (!canShowRestartButton(caps, updateView.state, updateView.restartRequired, updateView.restarting || updateView.rollingBack)) return
      const controller = nextUpdateController()
      setUpdateView(prev => ({
        ...prev,
        restarting: true,
        notice: { tone: 'neutral', text: '正在重启宿主，请稍候页面恢复…' },
      }))
      const res = await getUpdateClient().restart(caps, controller?.signal)
      if (!mounted.current || controller?.signal?.aborted) return
      if (res?.ok) {
        setUpdateView(prev => ({
          ...prev,
          restarting: true,
          notice: { tone: 'ok', text: '正在重启宿主，请稍候页面恢复…' },
        }))
      } else {
        setUpdateView(prev => ({
          ...prev,
          restarting: false,
          notice: { tone: 'error', text: '重启请求未完成，请手动重启客户端或宿主服务后生效。' },
        }))
      }
    }

    async function handleSave(event) {
      event?.preventDefault?.()
      if (busy) return
      const candidate = draftRef.current
      if (typeof candidate !== 'string' || candidate.length === 0
          || candidate.length > dsbsMaxKeyLength || dsbsInvalidKeyPattern.test(candidate)) {
        setNotice({ tone: 'error', text: dsbsSettingsErrors['invalid-input'] })
        return
      }
      setBusy(true)
      setNotice(null)
      try {
        const result = await api.saveKey(candidate)
        if (!mounted.current) return
        if (result?.ok === true && typeof result.configured === 'boolean') {
          clearDraft()
          setConfigured(result.configured)
          api.onChanged?.()
          setNotice({ tone: 'ok', text: '已保存至宿主凭据，后续额度自检将按新配置查询。' })
        } else {
          setNotice({ tone: 'error', text: errorText(result?.reason) })
        }
      } catch {
        if (mounted.current) setNotice({ tone: 'error', text: errorText('rpc-unavailable') })
      } finally {
        if (mounted.current) setBusy(false)
      }
    }

    async function handleClear() {
      if (busy) return
      setBusy(true)
      setNotice(null)
      try {
        const result = await api.clearKey()
        if (!mounted.current) return
        if (result?.ok === true && typeof result.configured === 'boolean') {
          clearDraft()
          setConfigured(result.configured)
          api.onChanged?.()
          setNotice({ tone: 'ok', text: '已清除宿主凭据，Go 与 Zen 已恢复零请求。' })
        } else {
          setNotice({ tone: 'error', text: errorText(result?.reason) })
        }
      } catch {
        if (mounted.current) setNotice({ tone: 'error', text: errorText('rpc-unavailable') })
      } finally {
        if (mounted.current) setBusy(false)
      }
    }

    const keyState = configured === true ? 'configured' : configured === false ? 'unconfigured' : 'unknown'
    const badgeText = configured === true ? '已配置' : configured === false ? '未配置' : '状态未知'
    const updateBusy = updateView.probing || updateView.state === 'checking' || updateView.state === 'updating'
      || updateView.rollingBack || updateView.restarting
    const showRestart = canShowRestartButton(
      updateView.capabilities,
      updateView.state,
      updateView.restartRequired,
      updateView.rollingBack,
    )

    function renderUpdateActions() {
      if (updateView.state === 'degraded') return null
      const buttons = []
      if (updateView.state === 'idle' || updateView.state === 'checking') {
        buttons.push(h('button', {
          key: 'check',
          type: 'button',
          className: 'dsbs-settings-btn dsbs-settings-btn-primary',
          'data-dsbs-update-check': '',
          disabled: updateBusy,
          onClick: handleCheckUpdate,
        }, updateView.state === 'checking' ? '检查中…' : '检查更新'))
      } else if (updateView.state === 'up-to-date') {
        buttons.push(h('button', {
          key: 'recheck',
          type: 'button',
          className: 'dsbs-settings-btn',
          'data-dsbs-update-check': '',
          disabled: updateBusy,
          onClick: handleCheckUpdate,
        }, '重新检查'))
      } else if (updateView.state === 'available') {
        buttons.push(h('button', {
          key: 'start',
          type: 'button',
          className: 'dsbs-settings-btn dsbs-settings-btn-primary',
          'data-dsbs-update-start': '',
          disabled: updateBusy,
          onClick: () => handleStartUpdate(false),
        }, '一键更新'))
        buttons.push(h('button', {
          key: 'recheck',
          type: 'button',
          className: 'dsbs-settings-btn',
          'data-dsbs-update-check': '',
          disabled: updateBusy,
          onClick: handleCheckUpdate,
        }, '重新检查'))
      } else if (updateView.state === 'updating') {
        buttons.push(h('button', {
          key: 'updating',
          type: 'button',
          className: 'dsbs-settings-btn dsbs-settings-btn-primary',
          'data-dsbs-update-start': '',
          disabled: true,
        }, '更新中…'))
      } else if (updateView.state === 'succeeded' || updateView.state === 'rolled-back') {
        if (showRestart) {
          buttons.push(h('button', {
            key: 'restart',
            type: 'button',
            className: 'dsbs-settings-btn dsbs-settings-btn-primary',
            'data-dsbs-update-restart': '',
            disabled: updateView.restarting || updateView.rollingBack,
            onClick: handleRestart,
          }, updateView.restarting ? '正在重启…' : '立即重启'))
        }
        buttons.push(h('button', {
          key: 'recheck',
          type: 'button',
          className: 'dsbs-settings-btn',
          'data-dsbs-update-check': '',
          disabled: updateBusy,
          onClick: handleCheckUpdate,
        }, '重新检查'))
      } else if (updateView.state === 'failed') {
        if (updateView.retryable) {
          buttons.push(h('button', {
            key: 'retry',
            type: 'button',
            className: 'dsbs-settings-btn dsbs-settings-btn-primary',
            'data-dsbs-update-retry': '',
            disabled: updateBusy,
            onClick: () => handleStartUpdate(false),
          }, '重试更新'))
        }
        if (updateView.allowForce) {
          buttons.push(h('button', {
            key: 'force',
            type: 'button',
            className: 'dsbs-settings-btn',
            'data-dsbs-update-force': '',
            disabled: updateBusy,
            onClick: () => handleStartUpdate(true),
          }, '跳过冷却强制更新'))
        }
        if (updateView.rollbackAvailable) {
          buttons.push(h('button', {
            key: 'rollback',
            type: 'button',
            className: 'dsbs-settings-btn',
            'data-dsbs-update-rollback': '',
            disabled: updateBusy,
            onClick: handleRollback,
          }, updateView.rollingBack ? '回滚中…' : '回滚到上一版本'))
        }
        buttons.push(h('button', {
          key: 'recheck',
          type: 'button',
          className: 'dsbs-settings-btn',
          'data-dsbs-update-check': '',
          disabled: updateBusy,
          onClick: handleCheckUpdate,
        }, '重新检查'))
      }
      return buttons.length > 0 ? h('div', { className: 'dsbs-settings-actions' }, ...buttons) : null
    }

    return h('section', { className: 'dsbs-settings', 'data-dsbs-settings': '' },
      h('div', { className: 'dsbs-settings-head' },
        h('h3', { className: 'dsbs-settings-title' }, '独立状态栏'),
        h('p', { className: 'dsbs-settings-desc' }, '管理插件版本更新与状态栏额度自检使用的固定宿主凭据引用，不修改模型推理配置。'),
      ),
      h('div', {
        className: 'dsbs-settings-card',
        'data-dsbs-update-card': '',
        'data-dsbs-update-state': updateView.state,
      },
        h('div', { className: 'dsbs-settings-row' },
          h('span', { className: 'dsbs-settings-label' }, '插件版本与更新'),
          h('div', { className: 'dsbs-update-meta' },
            h('span', {
              className: 'dsbs-update-version',
              'data-dsbs-current-version': '',
            }, '当前版本 v' + initialVersion),
            h('span', {
              className: 'dsbs-settings-badge',
              'data-dsbs-update-badge': updateView.state,
            }, updateBadgeLabel(updateView)),
          ),
        ),
        updateView.state === 'available' && updateView.targetVersion ? h('p', {
          className: 'dsbs-update-summary',
          'data-dsbs-update-target': updateView.targetVersion,
        }, '发现新版本 v' + updateView.targetVersion + '，可点击下方按钮通过插件市场原地更新。') : null,
        updateView.state === 'updating' && updateView.progress ? h('div', { className: 'dsbs-update-progress-wrap' },
          h('div', { className: 'dsbs-update-progress-head' },
            h('span', { className: 'dsbs-settings-hint', 'data-dsbs-update-progress-label': '' }, updateView.progress.label),
          ),
          h('div', {
            className: 'dsbs-update-progress',
            role: 'progressbar',
            'aria-valuemin': '0',
            'aria-valuemax': '100',
            ...(updateView.progress.mode === 'determinate' && updateView.progress.percent !== null
              ? { 'aria-valuenow': String(updateView.progress.percent) } : {}),
            'data-dsbs-progress-mode': updateView.progress.mode,
          },
            h('div', {
              className: 'dsbs-update-progress-bar',
              style: updateView.progress.mode === 'determinate' && updateView.progress.percent !== null
                ? { width: updateView.progress.percent + '%' } : undefined,
            }),
          ),
        ) : null,
        updateView.state === 'idle' && !updateView.probing ? h('p', { className: 'dsbs-settings-hint' },
          '通过插件市场公开接口检查并在线更新，支持进度查看与失败回滚。') : null,
        renderUpdateActions(),
        updateView.notice ? h('p', {
          className: 'dsbs-settings-notice',
          role: 'status',
          'data-dsbs-tone': updateView.notice.tone,
          'data-dsbs-update-notice': '',
        }, updateView.notice.text) : null,
      ),
      h('form', { className: 'dsbs-settings-card', onSubmit: handleSave },
        h('div', { className: 'dsbs-settings-row' },
          h('label', { className: 'dsbs-settings-label', htmlFor: 'dsbs-opencode-key' }, 'OpenCode 只读 Key'),
          h('span', { className: 'dsbs-settings-badge', 'data-dsbs-key-state': keyState }, badgeText),
        ),
        h('input', {
          ref: inputRef,
          id: 'dsbs-opencode-key',
          className: 'dsbs-settings-input',
          type: 'password',
          autoComplete: 'new-password',
          spellCheck: false,
          value: draft,
          disabled: busy,
          placeholder: '粘贴 OpenCode 只读 Key（单向写入，不回显明文）',
          onChange: event => {
            const next = typeof event?.target?.value === 'string' ? event.target.value : ''
            draftRef.current = next
            setDraft(next)
          },
        }),
        h('p', { className: 'dsbs-settings-hint' },
          '固定绑定宿主凭据引用 ' + dsbsOpenCodeRef
          + '，供 OpenCode Go 与 Zen 只读额度查询共用；不写入插件配置或浏览器存储，未配置或清除后保持零请求。'),
        h('div', { className: 'dsbs-settings-actions' },
          h('button', {
            type: 'submit',
            className: 'dsbs-settings-btn dsbs-settings-btn-primary',
            'data-dsbs-key-save': '',
            disabled: busy || draft.length === 0,
          }, busy ? '处理中…' : '保存'),
          h('button', {
            type: 'button',
            className: 'dsbs-settings-btn',
            'data-dsbs-key-clear': '',
            disabled: busy || configured !== true,
            onClick: handleClear,
          }, '清除'),
        ),
        notice ? h('p', {
          className: 'dsbs-settings-notice',
          role: 'status',
          'data-dsbs-tone': notice.tone,
          'data-dsbs-key-notice': '',
        }, notice.text) : null,
      ),
    )
  }
}

    // Factory receives host React, projection contract and scoped CSS at build time.
function createPlugin({ createElement: h, memo, useRef, useState, useEffect, useLayoutEffect }, summarize, renderBar, visibleSpeed, detailInputs, alignBar, mountDetails, createSettingsSection, css, settingsCss, pluginVersion) {
  const dock = 'conversation.composer.dock'
  const inputDock = 'conversation.input.dock'
  const left = 'conversation.input.left'
  const settingsSlot = 'settings.section'
  let listConfiguredRoutes, readBackend, refreshBackend, readClaudeBilling
  const quotaCache = createQuotaCache(undefined, Date.now, () => listConfiguredRoutes?.(), {
    useDiscovery: true,
    readBackend: () => readBackend?.(),
    refreshBackend: () => refreshBackend?.(),
    readClaudeBilling: () => readClaudeBilling?.(),
  })
  const knownSettingsReasons = new Set(['invalid-input','service-unavailable','credential-operation-failed','invalid-result'])

  function sanitizeKeyResult(result) {
    if (result?.ok === true && typeof result.value?.configured === 'boolean') {
      return {ok:true, configured:result.value.configured}
    }
    const raw = result?.error?.code || result?.error?.message
    return {ok:false, reason:knownSettingsReasons.has(raw) ? raw : 'credential-operation-failed'}
  }

  const DisplayBar = memo(function DisplayBar({ sessionId, ...values }) {
    const ref = useRef(null)
    const detail = useRef(null)
    const [quota, setQuota] = useState(() => quotaCache.data)
    const [hiddenQuota, setHiddenQuota] = useState(readQuotaHidden)
    useLayoutEffect(() => {
      if (!ref.current) return undefined
      const unalign = alignBar(ref.current, sessionId)
      let live = true
      const offCache = quotaCache.subscribe(next => { if (live) setQuota(next) })
      async function readQuota(options) {
        const result = await quotaCache.read(options)
        if (live) setQuota(result.data)
        return result.status
      }
      let hidden = hiddenQuota
      const controller = mountDetails(ref.current, readQuota, (name,visible) => {
        hidden = setQuotaVisibility(hidden,name,visible)
        saveQuotaHidden(hidden)
        setHiddenQuota(hidden)
      })
      detail.current = controller
      readQuota()
      return () => {
        live = false
        offCache()
        controller.destroy()
        detail.current = null
        unalign()
      }
    }, [sessionId])
    const model = {...values,quota,hiddenQuota}
    useLayoutEffect(() => detail.current?.update(model))
    return renderBar(h, model, ref)
  })

  function SessionBar({ sessionId, useProjection }) {
    const sessionStats = useProjection('sessionStats')
    const tokenUsage = useProjection('tokenUsage')
    const contextPressure = useProjection('contextPressure')
    const contextBreakdown = useProjection('contextBreakdown')
    const projections = { sessionStats, tokenUsage, contextPressure, contextBreakdown }
    const values = summarize(projections)
    return h(DisplayBar, { sessionId, ...values, ...detailInputs(projections,values), speed:visibleSpeed(values.speed) })
  }

  function Entry(props) {
    if (!props.sessionId || typeof props.useProjection !== 'function') return null
    return h(SessionBar, { key: props.sessionId, sessionId: props.sessionId, useProjection: props.useProjection })
  }

  function watch(slots) {
    const owns = (slot, id) => slots.entriesOfSlot(slot).some(
      row => row.module === 'ds-bot' && row.options?.id === id)
    let closed = false, pending = false, release
    function schedule() {
      if (closed || pending) return
      pending = true
      queueMicrotask(() => {
        pending = false
        if (closed) return
        const bot = owns(left, 'bot-plus') && owns(inputDock, 'bot-tail')
        if (bot && !release) {
          release = slots.register({ name: dock, id: 'dsbot-status-bar.metrics', order: 30 }, Entry)
        } else if (!bot && release) {
          release()
          release = undefined
        }
      })
    }
    const offLeft = slots.subscribe(left, schedule)
    const offDock = slots.subscribe(inputDock, schedule)
    schedule()
    return () => {
      if (closed) return
      closed = true
      offLeft()
      offDock()
      release?.()
    }
  }

  function apply(ctx) {
    listConfiguredRoutes = async () => {
      const rpc = ctx.connection?.rpc
      if (!rpc) return []
      const signal = AbortSignal.timeout(2500)
      return Promise.race([
        rpc.call('/api', 'statusBarQuota/routes', {args:{}}).then(result => result?.ok === true ? result.value : []),
        new Promise(resolve => signal.addEventListener('abort', () => resolve([]), {once:true})),
      ])
    }
    readBackend = () => {
      const rpc = ctx.connection?.rpc
      if (!rpc) return null
      const signal = AbortSignal.timeout(15000)
      return Promise.race([
        rpc.call('/api', 'statusBarQuota/check', {args:{}}).then(result => result?.ok === true ? result.value : null),
        new Promise(resolve => signal.addEventListener('abort', () => resolve(null), {once:true})),
      ])
    }
    refreshBackend = () => {
      const rpc = ctx.connection?.rpc
      if (!rpc) return null
      const signal = AbortSignal.timeout(15000)
      return Promise.race([
        rpc.call('/api', 'statusBarQuota/refresh', {args:{}}).then(result => result?.ok === true ? result.value : null),
        new Promise(resolve => signal.addEventListener('abort', () => resolve(null), {once:true})),
      ])
    }
    readClaudeBilling = () => {
      const rpc = ctx.connection?.rpc
      if (!rpc) return null
      const signal = AbortSignal.timeout(3000)
      return Promise.race([
        rpc.call('/api', 'statusBarQuota/claudeBilling', {args:{}}).then(result => result?.ok === true ? result.value : null),
        new Promise(resolve => signal.addEventListener('abort', () => resolve(null), {once:true})),
      ])
    }
    const callFixedKey = run => {
      const rpc = ctx.connection?.rpc
      if (!rpc) return Promise.resolve({ok:false, reason:'rpc-unavailable'})
      const signal = AbortSignal.timeout(8000)
      return Promise.race([
        Promise.resolve().then(() => run(rpc)).then(sanitizeKeyResult, () => ({ok:false, reason:'rpc-unavailable'})),
        new Promise(resolve => signal.addEventListener('abort', () => resolve({ok:false, reason:'rpc-unavailable'}), {once:true})),
      ])
    }
    const SettingsSection = createSettingsSection({ createElement: h, useState, useEffect, useRef }, {
      pluginVersion,
      readStatus: () => callFixedKey(rpc => rpc.call('/api', 'statusBarQuota/openCodeKeyStatus', {args:{}})),
      saveKey: value => callFixedKey(rpc => rpc.call('/api', 'statusBarQuota/setOpenCodeKey', {args:{value}})),
      clearKey: () => callFixedKey(rpc => rpc.call('/api', 'statusBarQuota/clearOpenCodeKey', {args:{}})),
      onChanged: () => { quotaCache.invalidate() },
    })
    ctx.effect(() => {
      const style = document.createElement('style')
      style.textContent = css
      document.head.append(style)
      return () => style.remove()
    }, 'dsbot-status-bar:css')
    ctx.effect(() => {
      const style = document.createElement('style')
      style.dataset.dsbsSettingsStyle = ''
      style.textContent = settingsCss
      document.head.append(style)
      return () => style.remove()
    }, 'dsbot-status-bar:settings-css')
    ctx.slots.inject(dock, () => watch(ctx.slots))
    ctx.slots.inject(settingsSlot, () => ctx.slots.register({
      name: settingsSlot, id: 'dsbot-status-bar', order: 90, label: () => '独立状态栏',
    }, SettingsSection))
  }
  return { inject: ['slots', 'connection'], apply }
}

    const plugin = createPlugin(require('react'), summarize, renderBar, visibleSpeed, detailInputs, alignBar, mountDetails, createSettingsSection, "/* Match InputBar's lower dock and the slot renderer's list wrappers.\n   Fail closed for unfamiliar structure; expose only this plugin's item. */\n[data-composer-seat] [data-composer-dock]:has(> [data-slot=\"conversation.composer.dock\"] > [data-slot-item] > [data-dsbs-metrics]) {\n  display: block !important;\n  box-sizing: border-box;\n  width: 100%; min-height: 0; margin-block: 4px 0; padding: 0;\n}\n[data-composer-seat] [data-composer-dock]:has(> [data-slot=\"conversation.composer.dock\"] > [data-slot-item] > [data-dsbs-metrics])\n  > :not([data-slot=\"conversation.composer.dock\"]),\n[data-composer-seat] [data-composer-dock] > [data-slot=\"conversation.composer.dock\"]:has(> [data-slot-item] > [data-dsbs-metrics])\n  > :not([data-slot-item]:has(> [data-dsbs-metrics])) {\n  display: none !important;\n}\n[data-dsbs-metrics] {\n  display: block; min-width: 0; contain: inline-size; color: var(--dsw-alias-label-tertiary, inherit);\n  font: inherit; font-size: 12px; line-height: 20px; font-variant-numeric: tabular-nums;\n}\n[data-dsbs-metrics] .dsbs-frame {\n  container: dsbs / inline-size;\n  width: var(--dsbs-width, 100%);\n  margin-left: var(--dsbs-left, auto); margin-right: auto;\n}\n[data-dsbs-metrics] .rail {\n  display: flex; align-items: center; justify-content: center; gap: 12px;\n  min-height: 20px; white-space: nowrap; box-sizing: border-box; overflow: hidden;\n  background: transparent; border: 0; box-shadow: none;\n}\n[data-dsbs-metrics] :is(.speed, .hit) {\n  display: inline-flex; align-items: center; gap: 6px; flex: none;\n}\n[data-dsbs-metrics] .dsbs-icon { width: 14px; height: 14px; flex: none }\n@container dsbs (max-width: 320px) {\n  [data-dsbs-metrics] :is(.speed, .hit) { display: none }\n}\n[data-dsbs-metrics] .rail > .dsbs-pill {\n  appearance: none; display: inline-flex; align-items: center; gap: 6px;\n  min-width: 0; padding: 0; border: 0; border-radius: var(--dsw-radius-sm, 4px);\n  background: transparent; color: inherit; font: inherit; line-height: inherit;\n  font-variant-numeric: inherit; text-align: start;\n}\n[data-dsbs-metrics] .dsbs-reading { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis }\n[data-dsbs-metrics] button.dsbs-pill { cursor: pointer }\n[data-dsbs-metrics] button.dsbs-pill:is(:hover,[aria-expanded=\"true\"]) {\n  background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, currentColor 10%, transparent));\n  color: var(--dsw-alias-label-secondary, inherit);\n}\n[data-dsbs-metrics] button.dsbs-pill:focus-visible { outline: 2px solid currentColor; outline-offset: -2px }\n[data-dsbs-metrics] .dsbs-track { opacity: 1; stroke: var(--dsw-alias-border-l3, color-mix(in srgb, currentColor 26%, transparent)) }\n[data-dsbs-metrics] .dsbs-ring-fill { stroke: var(--dsw-alias-label-tertiary, currentColor); stroke-linecap: round }\n[data-dsbs-metrics] :is(.dsbs-panel,.dsbs-tooltip) {\n  position: fixed; z-index: 1100; inset: auto; margin: 0; box-sizing: border-box;\n  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);\n  background: var(--dsw-specific-menu, #fcfcfc); color: var(--dsw-alias-label-secondary, #333);\n  box-shadow: var(--dsw-elevation-prominent, 0 5px 24px #0003);\n  border: 0; border-radius: var(--dsw-radius-lg, 12px); backdrop-filter: var(--dsw-menu-backdrop-filter, none);\n  font: inherit; font-size: 12px; line-height: 18px; max-width: calc(100vw - 24px);\n  white-space: normal; overflow-wrap: anywhere;\n}\n[data-ds-dark-theme] [data-dsbs-metrics] :is(.dsbs-panel,.dsbs-tooltip),\n[data-dsbs-metrics]:is([data-ds-dark-theme]) :is(.dsbs-panel,.dsbs-tooltip) {\n  background: var(--dsw-specific-menu, #262626); color: var(--dsw-alias-label-secondary, #eee);\n}\n[data-dsbs-metrics] .dsbs-panel {\n  width: max-content; min-width: min(300px, calc(100vw - 24px)); max-width: min(440px, calc(100vw - 24px));\n  padding: 16px; overflow: hidden auto; overscroll-behavior: contain;\n}\n[data-dsbs-metrics] .dsbs-panel-context { width: min(264px, calc(100vw - 24px)); min-width: 0; padding: 12px }\n[data-dsbs-metrics] .dsbs-heading,\n[data-dsbs-metrics] .dsbs-detail-row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px }\n[data-dsbs-metrics] .dsbs-heading { border-bottom: 1px solid var(--dsw-alias-separator-primary, #8884); padding-bottom: 6px }\n[data-dsbs-metrics] .dsbs-panel-context .dsbs-heading { justify-content: start; border: 0; padding: 0 }\n[data-dsbs-metrics] .dsbs-headline { margin-inline-start: auto; text-align: end }\n[data-dsbs-metrics] .dsbs-context-percent { white-space: nowrap }\n[data-dsbs-metrics] .dsbs-rows { margin: 8px 0 0 }\n[data-dsbs-metrics] .dsbs-detail-row { padding: 2px 0 }\n[data-dsbs-metrics] .dsbs-detail-row > :is(dt,dd) { min-width: 0 }\n[data-dsbs-metrics] .dsbs-detail-row > dd { margin: 0; text-align: end }\n[data-dsbs-metrics] .dsbs-progress {\n  display: flex; height: 4px; margin: 10px 0; border-radius: 999px; overflow: hidden;\n  background: var(--dsw-alias-interactive-bg-hover, #8884);\n}\n[data-dsbs-metrics] .dsbs-segment { flex: none; height: 100%; background: var(--dsbs-tint, currentColor) }\n[data-dsbs-metrics] .dsbs-swatch {\n  display: inline-block; width: 8px; height: 8px; border-radius: 2px;\n  margin-inline-end: 6px; background: var(--dsbs-tint, currentColor);\n}\n[data-dsbs-metrics] .dsbs-tint-system { --dsbs-tint: var(--dsw-alias-chart-system, #8b75de) }\n[data-dsbs-metrics] .dsbs-tint-tools { --dsbs-tint: var(--dsw-alias-chart-tools, #7197e1) }\n[data-dsbs-metrics] .dsbs-tint-messages { --dsbs-tint: var(--dsw-alias-chart-messages, #43a988) }\n[data-dsbs-metrics] .dsbs-tooltip {\n  padding: 4px 8px; pointer-events: none; opacity: 0; overflow: hidden;\n  transition: opacity 1ms 200ms;\n}\n[data-dsbs-metrics] .dsbs-tooltip:popover-open,\n[data-dsbs-metrics] .dsbs-tooltip:not([popover]) { opacity: 1; transition-behavior: allow-discrete }\n@starting-style {\n  [data-dsbs-metrics] .dsbs-tooltip:popover-open,\n  [data-dsbs-metrics] .dsbs-tooltip:not([popover]) { opacity: 0 }\n}\n\n[data-dsbs-quota] .rail { display: grid; grid-template-columns: repeat(4,minmax(0,max-content)); align-items: stretch }\n[data-dsbs-quota] .dsbs-quota { min-width: 0; justify-content: center }\n[data-dsbs-quota] .dsbs-quota-wide { display: inline-flex; flex-wrap: wrap; justify-content: center; column-gap: 8px }\n[data-dsbs-quota] .dsbs-quota-service { display: inline-flex; align-items: center; gap: 3px }\n[data-dsbs-quota] .dsbs-quota-mark { flex: none; width: 12px; height: 12px; object-fit: contain; border-radius: 3px }\n[data-dsbs-quota] .dsbs-quota-initial {\n  display: inline-grid; place-items: center; font-size: 7px; font-weight: 700; line-height: 1;\n  background: var(--dsw-alias-interactive-bg-hover, #8884);\n}\n[data-dsbs-quota] .dsbs-quota-narrow { display: none }\n@media (max-width: 400px) {\n  [data-dsbs-quota] .rail { column-gap: 5px }\n  [data-dsbs-quota] .rail > .dsbs-pill { gap: 3px }\n  [data-dsbs-quota] .dsbs-reading { white-space: normal; overflow: visible; overflow-wrap: anywhere }\n  [data-dsbs-quota] .dsbs-quota-wide { display: none }\n  [data-dsbs-quota] .dsbs-quota-narrow { display: inline }\n}\n[data-dsbs-quota] :is(.speed,.hit) { display: inline-flex; gap: 3px }\n@media (max-width: 400px) {\n  [data-dsbs-quota] :is(.speed,.hit) { display: inline }\n  [data-dsbs-quota] .dsbs-separator { margin-right: 3px }\n}\n[data-dsbs-metrics] .dsbs-panel-quota { width: min(340px, calc(100vw - 24px)); min-width: 0 }\n[data-dsbs-metrics] .dsbs-quota-section { margin: 8px 0; padding: 4px 0; border-bottom: 1px solid var(--dsw-alias-separator-primary, #8884) }\n[data-dsbs-metrics] .dsbs-quota-choice { display: inline-flex; align-items: center; gap: 6px; cursor: pointer }\n[data-dsbs-metrics] .dsbs-quota-choice input { margin: 0 }\n[data-dsbs-metrics] .dsbs-quota-choice input:focus-visible { outline: 2px solid currentColor; outline-offset: 2px }\n[data-dsbs-metrics] .dsbs-quota-group + .dsbs-quota-group { margin-top: 8px }\n[data-dsbs-metrics] .dsbs-quota-group-title { margin: 4px 0 0; font: inherit; font-weight: 600 }\n[data-dsbs-metrics] .dsbs-quota-group-description { margin: 0 0 2px }\n[data-dsbs-metrics] .dsbs-quota-section .dsbs-progress { margin: 2px 0 }\n[data-dsbs-metrics] .dsbs-quota-note { color: var(--dsw-alias-label-tertiary, inherit) }\n[data-dsbs-metrics] .dsbs-quota-more { margin: 8px 0 4px }\n[data-dsbs-metrics] .dsbs-quota-more > summary { cursor: pointer; list-style-position: inside }\n[data-dsbs-metrics] .dsbs-quota-more-list { margin: 4px 0 0; padding-left: 16px }\n[data-dsbs-metrics] .dsbs-quota-footer button { font: inherit; color: inherit; border: 0; border-radius: 4px; padding: 1px 4px; background: transparent }\n[data-dsbs-quota] .dsbs-quota-opencode { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap }\n[data-dsbs-quota] .dsbs-quota-oc-item { display: inline-block }\n[data-dsbs-quota] .dsbs-quota-oc-sep {\n  display: inline-block; flex: none; width: 7px; height: 1.5px; border-radius: 1px;\n  background: var(--dsw-alias-label-secondary, currentColor); opacity: 0.68;\n  transform: translateY(4.5px); margin-inline: 1px;\n}\n[data-dsbs-metrics] .dsbs-quota-oc-head { justify-content: flex-start; margin-bottom: 4px }\n[data-dsbs-metrics] .dsbs-quota-oc-title { display: inline-flex; align-items: center; gap: 6px }\n[data-dsbs-metrics] .dsbs-quota-oc-head .dsbs-quota-mark { flex: none; width: 12px; height: 12px; border-radius: 3px }\n[data-dsbs-metrics] .dsbs-quota-oc-sub + .dsbs-quota-oc-sub {\n  margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--dsw-alias-separator-primary, #8883);\n}\n", "/* Scoped styles for the status bar settings section; isolated from [data-dsbs-metrics]. */\n[data-dsbs-settings] {\n  box-sizing: border-box;\n  display: flex;\n  flex-direction: column;\n  gap: 16px;\n  max-width: 640px;\n  color: var(--dsw-alias-label-primary, #1f2328);\n  font: inherit;\n  font-size: 13px;\n  line-height: 20px;\n}\n[data-ds-dark-theme] [data-dsbs-settings],\n[data-dsbs-settings][data-ds-dark-theme] {\n  color: var(--dsw-alias-label-primary, #e6edf3);\n}\n[data-dsbs-settings] .dsbs-settings-head {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n}\n[data-dsbs-settings] .dsbs-settings-title {\n  margin: 0;\n  font-size: 16px;\n  font-weight: 600;\n  line-height: 24px;\n}\n[data-dsbs-settings] .dsbs-settings-desc,\n[data-dsbs-settings] .dsbs-settings-hint {\n  margin: 0;\n  font-size: 12px;\n  line-height: 18px;\n  color: var(--dsw-alias-label-tertiary, #656d76);\n}\n[data-ds-dark-theme] [data-dsbs-settings] .dsbs-settings-desc,\n[data-ds-dark-theme] [data-dsbs-settings] .dsbs-settings-hint,\n[data-dsbs-settings][data-ds-dark-theme] .dsbs-settings-desc,\n[data-dsbs-settings][data-ds-dark-theme] .dsbs-settings-hint {\n  color: var(--dsw-alias-label-tertiary, #9aa4b2);\n}\n[data-dsbs-settings] .dsbs-settings-card {\n  display: flex;\n  flex-direction: column;\n  gap: 12px;\n  padding: 16px;\n  border-radius: var(--dsw-radius-lg, 12px);\n  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.24));\n  background: var(--dsw-alias-bg-secondary, rgba(128, 128, 128, 0.06));\n}\n[data-dsbs-settings] .dsbs-settings-row {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  flex-wrap: wrap;\n}\n[data-dsbs-settings] .dsbs-settings-label {\n  font-weight: 600;\n  font-size: 13px;\n}\n[data-dsbs-settings] .dsbs-update-meta {\n  display: inline-flex;\n  align-items: center;\n  gap: 8px;\n  flex-wrap: wrap;\n}\n[data-dsbs-settings] .dsbs-update-version {\n  font-size: 12px;\n  line-height: 18px;\n  font-variant-numeric: tabular-nums;\n  color: var(--dsw-alias-label-secondary, #4b5563);\n}\n[data-ds-dark-theme] [data-dsbs-settings] .dsbs-update-version,\n[data-dsbs-settings][data-ds-dark-theme] .dsbs-update-version {\n  color: var(--dsw-alias-label-secondary, #c9d1d9);\n}\n[data-dsbs-settings] .dsbs-update-summary {\n  margin: 0;\n  font-size: 13px;\n  line-height: 20px;\n  font-weight: 500;\n  color: var(--dsw-alias-label-primary, inherit);\n}\n[data-dsbs-settings] .dsbs-settings-badge {\n  display: inline-flex;\n  align-items: center;\n  padding: 2px 8px;\n  border-radius: 999px;\n  font-size: 12px;\n  line-height: 18px;\n  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.14));\n  color: var(--dsw-alias-label-secondary, inherit);\n}\n[data-dsbs-settings] .dsbs-settings-badge[data-dsbs-key-state=\"configured\"],\n[data-dsbs-settings] .dsbs-settings-badge[data-dsbs-update-badge=\"up-to-date\"],\n[data-dsbs-settings] .dsbs-settings-badge[data-dsbs-update-badge=\"succeeded\"] {\n  background: rgba(34, 154, 91, 0.16);\n  color: #1a7f4b;\n}\n[data-ds-dark-theme] [data-dsbs-settings] .dsbs-settings-badge[data-dsbs-key-state=\"configured\"],\n[data-dsbs-settings][data-ds-dark-theme] .dsbs-settings-badge[data-dsbs-key-state=\"configured\"],\n[data-ds-dark-theme] [data-dsbs-settings] .dsbs-settings-badge[data-dsbs-update-badge=\"up-to-date\"],\n[data-dsbs-settings][data-ds-dark-theme] .dsbs-settings-badge[data-dsbs-update-badge=\"up-to-date\"],\n[data-ds-dark-theme] [data-dsbs-settings] .dsbs-settings-badge[data-dsbs-update-badge=\"succeeded\"],\n[data-dsbs-settings][data-ds-dark-theme] .dsbs-settings-badge[data-dsbs-update-badge=\"succeeded\"] {\n  background: rgba(63, 185, 118, 0.2);\n  color: #56d38a;\n}\n[data-dsbs-settings] .dsbs-settings-badge[data-dsbs-update-badge=\"available\"],\n[data-dsbs-settings] .dsbs-settings-badge[data-dsbs-update-badge=\"updating\"],\n[data-dsbs-settings] .dsbs-settings-badge[data-dsbs-update-badge=\"checking\"] {\n  background: rgba(31, 111, 235, 0.14);\n  color: #1559c2;\n}\n[data-ds-dark-theme] [data-dsbs-settings] .dsbs-settings-badge[data-dsbs-update-badge=\"available\"],\n[data-dsbs-settings][data-ds-dark-theme] .dsbs-settings-badge[data-dsbs-update-badge=\"available\"],\n[data-ds-dark-theme] [data-dsbs-settings] .dsbs-settings-badge[data-dsbs-update-badge=\"updating\"],\n[data-dsbs-settings][data-ds-dark-theme] .dsbs-settings-badge[data-dsbs-update-badge=\"updating\"],\n[data-ds-dark-theme] [data-dsbs-settings] .dsbs-settings-badge[data-dsbs-update-badge=\"checking\"],\n[data-dsbs-settings][data-ds-dark-theme] .dsbs-settings-badge[data-dsbs-update-badge=\"checking\"] {\n  background: rgba(88, 166, 255, 0.2);\n  color: #79c0ff;\n}\n[data-dsbs-settings] .dsbs-settings-badge[data-dsbs-update-badge=\"rolled-back\"] {\n  background: rgba(191, 135, 0, 0.16);\n  color: #8c5a00;\n}\n[data-ds-dark-theme] [data-dsbs-settings] .dsbs-settings-badge[data-dsbs-update-badge=\"rolled-back\"],\n[data-dsbs-settings][data-ds-dark-theme] .dsbs-settings-badge[data-dsbs-update-badge=\"rolled-back\"] {\n  background: rgba(210, 153, 34, 0.22);\n  color: #e3b341;\n}\n[data-dsbs-settings] .dsbs-settings-badge[data-dsbs-update-badge=\"failed\"] {\n  background: rgba(201, 59, 59, 0.14);\n  color: #b42318;\n}\n[data-ds-dark-theme] [data-dsbs-settings] .dsbs-settings-badge[data-dsbs-update-badge=\"failed\"],\n[data-dsbs-settings][data-ds-dark-theme] .dsbs-settings-badge[data-dsbs-update-badge=\"failed\"] {\n  background: rgba(255, 123, 114, 0.2);\n  color: #ff7b72;\n}\n[data-dsbs-settings] .dsbs-update-progress-wrap {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n[data-dsbs-settings] .dsbs-update-progress-head {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n}\n[data-dsbs-settings] .dsbs-update-progress {\n  position: relative;\n  width: 100%;\n  height: 6px;\n  border-radius: 999px;\n  overflow: hidden;\n  background: var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.22));\n}\n[data-dsbs-settings] .dsbs-update-progress-bar {\n  height: 100%;\n  border-radius: 999px;\n  background: var(--dsw-alias-interactive-bg-primary, #1f6feb);\n  transition: width 180ms ease;\n}\n[data-dsbs-settings] .dsbs-update-progress[data-dsbs-progress-mode=\"indeterminate\"] .dsbs-update-progress-bar,\n[data-dsbs-settings] .dsbs-update-progress[data-dsbs-progress-mode=\"verifying\"] .dsbs-update-progress-bar {\n  position: absolute;\n  top: 0;\n  left: 0;\n  width: 38%;\n  animation: dsbs-update-slide 1.2s ease-in-out infinite;\n}\n[data-dsbs-settings] .dsbs-update-progress[data-dsbs-progress-mode=\"verifying\"] .dsbs-update-progress-bar {\n  background: #1a7f4b;\n}\n[data-ds-dark-theme] [data-dsbs-settings] .dsbs-update-progress[data-dsbs-progress-mode=\"verifying\"] .dsbs-update-progress-bar,\n[data-dsbs-settings][data-ds-dark-theme] .dsbs-update-progress[data-dsbs-progress-mode=\"verifying\"] .dsbs-update-progress-bar {\n  background: #56d38a;\n}\n@keyframes dsbs-update-slide {\n  0% { transform: translateX(0%); }\n  50% { transform: translateX(163%); }\n  100% { transform: translateX(0%); }\n}\n[data-dsbs-settings] .dsbs-settings-input {\n  box-sizing: border-box;\n  width: 100%;\n  padding: 8px 10px;\n  border-radius: var(--dsw-radius-md, 8px);\n  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.32));\n  background: var(--dsw-alias-bg-primary, transparent);\n  color: inherit;\n  font: inherit;\n  font-size: 13px;\n  line-height: 20px;\n}\n[data-dsbs-settings] .dsbs-settings-input:focus-visible {\n  outline: 2px solid currentColor;\n  outline-offset: 1px;\n}\n[data-dsbs-settings] .dsbs-settings-actions {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  flex-wrap: wrap;\n}\n[data-dsbs-settings] .dsbs-settings-btn {\n  appearance: none;\n  cursor: pointer;\n  padding: 6px 14px;\n  border-radius: var(--dsw-radius-md, 8px);\n  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.32));\n  background: transparent;\n  color: inherit;\n  font: inherit;\n  font-size: 13px;\n  line-height: 18px;\n}\n[data-dsbs-settings] .dsbs-settings-btn-primary {\n  background: var(--dsw-alias-interactive-bg-primary, #1f6feb);\n  border-color: transparent;\n  color: #ffffff;\n}\n[data-dsbs-settings] .dsbs-settings-btn:disabled {\n  opacity: 0.5;\n  cursor: not-allowed;\n}\n[data-dsbs-settings] .dsbs-settings-notice {\n  margin: 0;\n  font-size: 12px;\n  line-height: 18px;\n  color: var(--dsw-alias-label-secondary, inherit);\n}\n[data-dsbs-settings] .dsbs-settings-notice[data-dsbs-tone=\"neutral\"] {\n  color: var(--dsw-alias-label-tertiary, #656d76);\n}\n[data-ds-dark-theme] [data-dsbs-settings] .dsbs-settings-notice[data-dsbs-tone=\"neutral\"],\n[data-dsbs-settings][data-ds-dark-theme] .dsbs-settings-notice[data-dsbs-tone=\"neutral\"] {\n  color: var(--dsw-alias-label-tertiary, #9aa4b2);\n}\n[data-dsbs-settings] .dsbs-settings-notice[data-dsbs-tone=\"ok\"] {\n  color: #1a7f4b;\n}\n[data-ds-dark-theme] [data-dsbs-settings] .dsbs-settings-notice[data-dsbs-tone=\"ok\"],\n[data-dsbs-settings][data-ds-dark-theme] .dsbs-settings-notice[data-dsbs-tone=\"ok\"] {\n  color: #56d38a;\n}\n[data-dsbs-settings] .dsbs-settings-notice[data-dsbs-tone=\"error\"] {\n  color: #c93b3b;\n}\n[data-ds-dark-theme] [data-dsbs-settings] .dsbs-settings-notice[data-dsbs-tone=\"error\"],\n[data-dsbs-settings][data-ds-dark-theme] .dsbs-settings-notice[data-dsbs-tone=\"error\"] {\n  color: #ff7b72;\n}\n", "0.2.2")
    return Object.defineProperty(plugin, Symbol.toStringTag, {value: 'Module'})
  }
})