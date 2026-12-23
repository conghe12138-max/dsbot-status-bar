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
const quotaPercent = value => value === undefined ? '—' : value + '%'

function normalizeQuota(response) {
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
function createQuotaCache(request = requestQuota, now = Date.now) {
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

function quotaButton(h, {services,stale}) {
  const label = services.map(x => x.name + ' 剩余 ' + quotaPercent(x.percent)).join('，')
  return h('button', {type:'button',className:'dsbs-pill dsbs-quota',
    'data-dsbs-reading':'quota','aria-haspopup':'dialog','aria-expanded':'false',
    'aria-label':label ? '本机订阅额度：' + label + (stale ? '，数据较旧' : '') : '本机订阅额度：暂无数据'},
  h('span',{className:'dsbs-quota-wide','aria-hidden':'true'}, ...(services.length
    ? services.map(({name,percent}) => h('span',{key:name,className:'dsbs-quota-service'},
      h('svg',{width:12,height:12,viewBox:'0 0 12 12',fill:'none',focusable:'false'},
        h('path',{d:'M2 3.5h8v5H2zM4 6h4',stroke:'currentColor',strokeLinecap:'round'})),
      name + ' ' + quotaPercent(percent)))
    : ['额度 —'])),
  h('span',{className:'dsbs-quota-narrow','aria-hidden':'true'},services.length ? '额度 · ' + services.length + ' ▾' : '额度 —'))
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
        model.quota ? quotaButton(h,model.quota) : null)))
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
function mountDetails(root, readQuota) {
  const doc = root.ownerDocument, win = doc.defaultView
  const selector = '[data-dsbs-reading]'
  let values, panel, trigger, hint, hintAnchor, observer
  const id = 'dsbs-details-' + ++dsbsPanelId
  const card = () => {
    const prev = root.closest('[data-composer-dock]')?.previousElementSibling
    return prev?.matches('[data-composer-card][data-bt-composer]') ? prev : undefined
  }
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
    const r = anchor.getBoundingClientRect(), composer = card()?.getBoundingClientRect()
    const inset = 12, gap = 8, width = doc.documentElement.clientWidth, height = doc.documentElement.clientHeight
    const topInset = Math.max(inset, Number.parseFloat(win.getComputedStyle(el).getPropertyValue('--dsh-frame-overlay-top')) || 0)
    const upperEdge = Math.min(r.top, composer?.top ?? r.top, height - inset)
    const lowerEdge = Math.max(r.bottom, composer?.bottom ?? r.bottom)
    const above = Math.max(0, upperEdge - topInset - gap)
    const below = Math.max(0, height - inset - gap - lowerEdge)
    const preferAbove = above >= 92 || above >= below
    const room = preferAbove ? above : below
    const max = Math.max(1, room)
    el.style.maxHeight = max + 'px'
    const w = el.offsetWidth, h = el.offsetHeight
    el.style.left = Math.max(inset, Math.min(r.left, width - inset - w)) + 'px'
    el.style.top = (preferAbove ? Math.max(topInset,upperEdge - gap - h) : lowerEdge + gap) + 'px'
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
      const anchorCard = card()
      if (anchorCard) observer.observe(anchorCard)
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
  const timeLabel = (value, options) => value ? new Date(value).toLocaleString(undefined,options) : '—'
  function paintQuota(data) {
    const heading = node('div','dsbs-heading')
    heading.append(node('strong',null,quotaTitle))
    if (data.fetchedAt) heading.append(node('span',null,'更新于 ' + timeLabel(data.fetchedAt,
      {hour:'2-digit',minute:'2-digit',hour12:false})))
    const content = node('div','dsbs-quota-content')
    if (data.stale) content.append(node('p','dsbs-quota-note','数据较旧'))
    if (!data.services.length) content.append(node('p',null,'暂时没有可读的额度缓存'))
    for (const service of data.services) {
      const section = node('section','dsbs-quota-section')
      const title = node('div','dsbs-detail-row')
      title.append(node('strong',null,service.name))
      if (service.planType) title.append(node('span',null,service.planType))
      section.append(title)
      for (const w of service.windows) {
        const row = node('div','dsbs-detail-row')
        row.append(node('span',null,w.label),node('span',null,quotaPercent(w.percent)))
        section.append(row)
        if (w.percent !== undefined) {
          const progress = node('div','dsbs-progress')
          progress.setAttribute('aria-hidden','true')
          const segment = node('div','dsbs-segment')
          segment.style.width = w.percent + '%'
          progress.append(segment)
          section.append(progress)
        }
        section.append(node('div','dsbs-quota-note','重置：' + timeLabel(w.resetAt,
          {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})))
      }
      content.append(section)
    }
    const previous = quotaPanel.querySelector('.dsbs-quota-content')
    if (previous) {
      quotaPanel.querySelector('.dsbs-heading').replaceWith(heading)
      previous.replaceWith(content)
      return
    }
    const footer = node('div','dsbs-quota-footer')
    const refresh = node('button','dsbs-pill','↻ 读缓存')
    refresh.type = 'button'
    const feedback = node('div','dsbs-quota-note')
    feedback.setAttribute('role','status')
    refresh.addEventListener('click',async () => {
      const status = await readQuota?.()
      if (!feedback.isConnected) return
      feedback.textContent = status === 'deduped' ? '60 秒内不重复读取'
        : status === 'loaded' ? '已读取缓存' : '暂时没有可读的额度缓存'
      place()
    })
    footer.append(node('div','dsbs-quota-note','同步自 DS Bot 缓存（不额外发请求）'),refresh,feedback)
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

    // Factory receives host React, projection contract and scoped CSS at build time.
function createPlugin({ createElement: h, memo, useRef, useState, useLayoutEffect }, summarize, renderBar, visibleSpeed, detailInputs, alignBar, mountDetails, css) {
  const dock = 'conversation.composer.dock'
  const inputDock = 'conversation.input.dock'
  const left = 'conversation.input.left'
  const quotaCache = createQuotaCache()

  const DisplayBar = memo(function DisplayBar({ sessionId, ...values }) {
    const ref = useRef(null)
    const detail = useRef(null)
    const [quota, setQuota] = useState(() => quotaCache.data)
    useLayoutEffect(() => {
      if (!ref.current) return undefined
      const unalign = alignBar(ref.current, sessionId)
      let live = true
      async function readQuota() {
        const result = await quotaCache.read()
        if (live) setQuota(result.data)
        return result.status
      }
      const controller = mountDetails(ref.current, readQuota)
      detail.current = controller
      readQuota()
      return () => {
        live = false
        controller.destroy()
        detail.current = null
        unalign()
      }
    }, [sessionId])
    const model = {...values,quota}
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
    ctx.effect(() => {
      const style = document.createElement('style')
      style.textContent = css
      document.head.append(style)
      return () => style.remove()
    }, 'dsbot-status-bar:css')
    ctx.slots.inject(dock, () => watch(ctx.slots))
  }
  return { inject: ['slots'], apply }
}

    const plugin = createPlugin(require('react'), summarize, renderBar, visibleSpeed, detailInputs, alignBar, mountDetails, "/* Match InputBar's lower dock and the slot renderer's list wrappers.\n   Fail closed for unfamiliar structure; expose only this plugin's item. */\n[data-composer-seat] [data-composer-dock]:has(> [data-slot=\"conversation.composer.dock\"] > [data-slot-item] > [data-dsbs-metrics]) {\n  display: block !important;\n  box-sizing: border-box;\n  width: 100%; min-height: 0; margin-block: 4px 0; padding: 0;\n}\n[data-composer-seat] [data-composer-dock]:has(> [data-slot=\"conversation.composer.dock\"] > [data-slot-item] > [data-dsbs-metrics])\n  > :not([data-slot=\"conversation.composer.dock\"]),\n[data-composer-seat] [data-composer-dock] > [data-slot=\"conversation.composer.dock\"]:has(> [data-slot-item] > [data-dsbs-metrics])\n  > :not([data-slot-item]:has(> [data-dsbs-metrics])) {\n  display: none !important;\n}\n[data-dsbs-metrics] {\n  display: block; min-width: 0; contain: inline-size; color: var(--dsw-alias-label-tertiary, inherit);\n  font: inherit; font-size: 12px; line-height: 20px; font-variant-numeric: tabular-nums;\n}\n[data-dsbs-metrics] .dsbs-frame {\n  container: dsbs / inline-size;\n  width: var(--dsbs-width, 100%);\n  margin-left: var(--dsbs-left, auto); margin-right: auto;\n}\n[data-dsbs-metrics] .rail {\n  display: flex; align-items: center; justify-content: center; gap: 12px;\n  min-height: 20px; white-space: nowrap; box-sizing: border-box; overflow: hidden;\n  background: transparent; border: 0; box-shadow: none;\n}\n[data-dsbs-metrics] :is(.speed, .hit) {\n  display: inline-flex; align-items: center; gap: 6px; flex: none;\n}\n[data-dsbs-metrics] .dsbs-icon { width: 14px; height: 14px; flex: none }\n@container dsbs (max-width: 320px) {\n  [data-dsbs-metrics] :is(.speed, .hit) { display: none }\n}\n[data-dsbs-metrics] .rail > .dsbs-pill {\n  appearance: none; display: inline-flex; align-items: center; gap: 6px;\n  min-width: 0; padding: 0; border: 0; border-radius: var(--dsw-radius-sm, 4px);\n  background: transparent; color: inherit; font: inherit; line-height: inherit;\n  font-variant-numeric: inherit; text-align: start;\n}\n[data-dsbs-metrics] .dsbs-reading { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis }\n[data-dsbs-metrics] button.dsbs-pill { cursor: pointer }\n[data-dsbs-metrics] button.dsbs-pill:is(:hover,[aria-expanded=\"true\"]) {\n  background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, currentColor 10%, transparent));\n  color: var(--dsw-alias-label-secondary, inherit);\n}\n[data-dsbs-metrics] button.dsbs-pill:focus-visible { outline: 2px solid currentColor; outline-offset: -2px }\n[data-dsbs-metrics] .dsbs-track { opacity: 1; stroke: var(--dsw-alias-border-l3, color-mix(in srgb, currentColor 26%, transparent)) }\n[data-dsbs-metrics] .dsbs-ring-fill { stroke: var(--dsw-alias-label-tertiary, currentColor); stroke-linecap: round }\n[data-dsbs-metrics] :is(.dsbs-panel,.dsbs-tooltip) {\n  position: fixed; z-index: 1100; inset: auto; margin: 0; box-sizing: border-box;\n  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);\n  background: var(--dsw-specific-menu, #fcfcfc); color: var(--dsw-alias-label-secondary, #333);\n  box-shadow: var(--dsw-elevation-prominent, 0 5px 24px #0003);\n  border: 0; border-radius: var(--dsw-radius-lg, 12px); backdrop-filter: var(--dsw-menu-backdrop-filter, none);\n  font: inherit; font-size: 12px; line-height: 18px; max-width: calc(100vw - 24px);\n  white-space: normal; overflow-wrap: anywhere;\n}\n[data-ds-dark-theme] [data-dsbs-metrics] :is(.dsbs-panel,.dsbs-tooltip),\n[data-dsbs-metrics]:is([data-ds-dark-theme]) :is(.dsbs-panel,.dsbs-tooltip) {\n  background: var(--dsw-specific-menu, #262626); color: var(--dsw-alias-label-secondary, #eee);\n}\n[data-dsbs-metrics] .dsbs-panel {\n  width: max-content; min-width: min(300px, calc(100vw - 24px)); max-width: min(440px, calc(100vw - 24px));\n  padding: 16px; overflow: hidden auto; overscroll-behavior: contain;\n}\n[data-dsbs-metrics] .dsbs-panel-context { width: min(264px, calc(100vw - 24px)); min-width: 0; padding: 12px }\n[data-dsbs-metrics] .dsbs-heading,\n[data-dsbs-metrics] .dsbs-detail-row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px }\n[data-dsbs-metrics] .dsbs-heading { border-bottom: 1px solid var(--dsw-alias-separator-primary, #8884); padding-bottom: 6px }\n[data-dsbs-metrics] .dsbs-panel-context .dsbs-heading { justify-content: start; border: 0; padding: 0 }\n[data-dsbs-metrics] .dsbs-headline { margin-inline-start: auto; text-align: end }\n[data-dsbs-metrics] .dsbs-context-percent { white-space: nowrap }\n[data-dsbs-metrics] .dsbs-rows { margin: 8px 0 0 }\n[data-dsbs-metrics] .dsbs-detail-row { padding: 2px 0 }\n[data-dsbs-metrics] .dsbs-detail-row > :is(dt,dd) { min-width: 0 }\n[data-dsbs-metrics] .dsbs-detail-row > dd { margin: 0; text-align: end }\n[data-dsbs-metrics] .dsbs-progress {\n  display: flex; height: 4px; margin: 10px 0; border-radius: 999px; overflow: hidden;\n  background: var(--dsw-alias-interactive-bg-hover, #8884);\n}\n[data-dsbs-metrics] .dsbs-segment { flex: none; height: 100%; background: var(--dsbs-tint, currentColor) }\n[data-dsbs-metrics] .dsbs-swatch {\n  display: inline-block; width: 8px; height: 8px; border-radius: 2px;\n  margin-inline-end: 6px; background: var(--dsbs-tint, currentColor);\n}\n[data-dsbs-metrics] .dsbs-tint-system { --dsbs-tint: var(--dsw-alias-chart-system, #8b75de) }\n[data-dsbs-metrics] .dsbs-tint-tools { --dsbs-tint: var(--dsw-alias-chart-tools, #7197e1) }\n[data-dsbs-metrics] .dsbs-tint-messages { --dsbs-tint: var(--dsw-alias-chart-messages, #43a988) }\n[data-dsbs-metrics] .dsbs-tooltip {\n  padding: 4px 8px; pointer-events: none; opacity: 0; overflow: hidden;\n  transition: opacity 1ms 200ms;\n}\n[data-dsbs-metrics] .dsbs-tooltip:popover-open,\n[data-dsbs-metrics] .dsbs-tooltip:not([popover]) { opacity: 1; transition-behavior: allow-discrete }\n@starting-style {\n  [data-dsbs-metrics] .dsbs-tooltip:popover-open,\n  [data-dsbs-metrics] .dsbs-tooltip:not([popover]) { opacity: 0 }\n}\n\n[data-dsbs-quota] .rail { flex-wrap: wrap; row-gap: 0 }\n[data-dsbs-quota] .dsbs-quota { max-width: 100%; flex: none }\n[data-dsbs-quota] .dsbs-quota-wide { display: inline-flex; flex-wrap: wrap; justify-content: center; column-gap: 8px }\n[data-dsbs-quota] .dsbs-quota-service { display: inline-flex; align-items: center; gap: 3px }\n[data-dsbs-quota] .dsbs-quota-narrow { display: none }\n@media (max-width: 400px) {\n  [data-dsbs-quota] .rail { display: grid; grid-template-columns: repeat(3, minmax(0,max-content)); column-gap: 5px }\n  [data-dsbs-quota] .rail > .dsbs-pill { gap: 3px }\n  [data-dsbs-quota] .dsbs-reading { white-space: normal; overflow: visible; overflow-wrap: anywhere }\n  [data-dsbs-quota] .dsbs-quota { grid-column: 1 / -1; justify-self: center }\n  [data-dsbs-quota] .dsbs-quota-wide { display: none }\n  [data-dsbs-quota] .dsbs-quota-narrow { display: inline }\n}\n[data-dsbs-quota] :is(.speed,.hit) { display: inline-flex; gap: 3px }\n[data-dsbs-metrics] .dsbs-panel-quota { width: min(340px, calc(100vw - 24px)); min-width: 0 }\n[data-dsbs-metrics] .dsbs-quota-section { margin: 8px 0; padding: 4px 0; border-bottom: 1px solid var(--dsw-alias-separator-primary, #8884) }\n[data-dsbs-metrics] .dsbs-quota-section .dsbs-progress { margin: 2px 0 }\n[data-dsbs-metrics] .dsbs-quota-note { color: var(--dsw-alias-label-tertiary, inherit) }\n[data-dsbs-metrics] .dsbs-quota-footer button { font: inherit; color: inherit; border: 0; border-radius: 4px; padding: 1px 4px; background: transparent }\n")
    return Object.defineProperty(plugin, Symbol.toStringTag, {value: 'Module'})
  }
})