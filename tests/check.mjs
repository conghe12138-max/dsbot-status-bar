import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { pathToFileURL } from 'node:url'
import { registerHooks } from 'node:module'
import { display, contracts, summarize, detailInputs, detailHit, duration } from '../src/metrics.js'
import { renderBar, visibleSpeed } from '../src/view.js'
import { createQuotaCache, normalizeQuota, readQuotaHidden, saveQuotaHidden, setQuotaVisibility } from '../src/quota.js'
import { getDetails } from '../src/details.js'
import { alignBar } from '../src/align.js'
const bundle = pathToFileURL(resolve(process.argv[2] || 'dist/dsbot-status-bar') + '/')
const hostFixtures = {
  '@deepseek-ai/dsh-credentials': 'export const credentialRef = name => ({name})',
  '@deepseek-ai/dsh-typert-protocol': `
    export class TypertRemoteService { constructor(ctx, namespace) { ctx.register(namespace, this) } }
    export const Remote = label => (_, decorator) => decorator.addInitializer(function () {
      (Object.getPrototypeOf(this).remoteLabels ??= []).push(label)
    })
  `,
}
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(hostFixtures,specifier)) return {shortCircuit:true,
      url:'data:text/javascript,' + encodeURIComponent(hostFixtures[specifier])}
    return next(specifier,context)
  },
})
const { apply } = await import(new URL('lib/index.js', bundle))
hook.deregister()
let service, lookups = 0
apply({register(namespace, value) { assert.equal(namespace,'statusBarQuota'); service = value },
  get(name) { lookups++; assert.equal(name,'llm'); return {listProviders:() => [
    {id:'local-codex-cli@work', ignored:'fixture-private'}, {id:'local-claude-code@personal'},
    {id:'local-codex-cli@work'}, {id:'local-antigravity'}, {id:'local-opencode'},
    {id:'local-gemini-cli@team'}, {id:'local-grok-cli@bad@id'}, {id:'not-local-provider'},
  ]} }}, {detectClaudeViaOpenCode: async () => false})
assert.equal(lookups,0)
assert.deepEqual(service.remoteLabels,['check','refresh','routes','claudeBilling','openCodeKeyStatus','setOpenCodeKey','clearOpenCodeKey'])
assert.deepEqual(await service.routes(),['local-codex-cli@work','local-claude-code@personal','local-antigravity','local-opencode','local-gemini-cli@team'])
assert.deepEqual(await service.claudeBilling(), {claudeViaOpenCode:false})
assert.equal(lookups,1)
assert.equal(contracts.length, 5)
const invalid = [undefined, null, Infinity, -Infinity, NaN, -1, '1', false, {}, []]
for (const x of invalid) assert.equal(display(x), '—')
assert.equal(display(0), '0')
assert.equal(display(-0), '0')

const fixed = {
  sessionStats: { turns: 2, steps: 3, decodeTokens: 600, decodeMs: 3000 },
  tokenUsage: { uncachedInputTokens: 60, cacheReadTokens: 30, cacheWriteTokens: 10, outputTokens: 50, reasoningTokens: 25 },
  contextPressure: { projectedTokens: 80, pressureTokens: 121, contextWindow: 200 },
}
const expected = { turns: 2, steps: 3, speed: 200, tokens: 150, hit: 30, context: 40 }
const empty = Object.fromEntries(Object.keys(expected).map(k => [k, undefined]))
assert.deepEqual(summarize(fixed), expected)
for (const x of invalid) {
  assert.deepEqual(summarize(x), empty)
  assert.deepEqual(summarize({ sessionStats:x, tokenUsage:x, contextPressure:x }), empty)
  const stats = summarize({ ...fixed, sessionStats: { turns:x, steps:0, decodeTokens:x, decodeMs:1 } })
  assert.equal(stats.turns, undefined)
  assert.equal(stats.steps, 0)
  assert.equal(stats.speed, undefined)
  const badInput = summarize({ tokenUsage: { ...fixed.tokenUsage, cacheWriteTokens:x } })
  assert.equal(badInput.tokens, undefined)
  assert.equal(badInput.hit, undefined)
  const badOutput = summarize({ tokenUsage: { ...fixed.tokenUsage, outputTokens:x } })
  assert.equal(badOutput.tokens, undefined)
  assert.equal(badOutput.hit, 30)
  assert.equal(summarize({ contextPressure: { pressureTokens:80, contextWindow:x } }).context, undefined)
}
const zero = summarize({
  sessionStats: { turns:0, steps:0, decodeTokens:0, decodeMs:1 },
  tokenUsage: { uncachedInputTokens:0, cacheReadTokens:0, cacheWriteTokens:0, outputTokens:0 },
  contextPressure: { projectedTokens:0, pressureTokens:80, contextWindow:100 },
})
assert.deepEqual(zero, { turns:0, steps:0, speed:0, tokens:0, hit:undefined, context:0 })
const context = (projectedTokens, pressureTokens, contextWindow) =>
  summarize({ contextPressure: { projectedTokens, pressureTokens, contextWindow } }).context
assert.equal(context(null, 81, 200), 41)
assert.equal(context(undefined, 300, 200), 100)
assert.equal(context(NaN, 80, 200), 40)
assert.equal(context(1, 80, 0), undefined)
assert.equal(summarize({ sessionStats:{ decodeTokens:1, decodeMs:0 } }).speed, undefined)
assert.equal(summarize({ sessionStats:{ decodeTokens:1, decodeMs:3 } }).speed, 1000 / 3)
const hit = (uncachedInputTokens, cacheReadTokens, cacheWriteTokens) =>
  summarize({ tokenUsage:{ uncachedInputTokens, cacheReadTokens, cacheWriteTokens } }).hit
assert.equal(hit(1, 9999, 0), 99.9)
assert.equal(hit(1, 1e20, 0), 99.9)
assert.equal(hit(0, 99, 0), 100)
assert.equal(hit(1, 0, 0), 0)
assert.equal(hit(Number.MAX_VALUE, Number.MAX_VALUE, 0), undefined)

const detailModel = data => {
  const summary = summarize(data)
  return {...summary,...detailInputs(data,summary)}
}
assert.deepEqual([0,1550,59900,60000,124400].map(duration),['0 秒','1.6 秒','59.9 秒','1 分 0 秒','2 分 4 秒'])
for (const key of ['activity','usage','context']) assert.equal(getDetails(key,detailModel({})),undefined)
assert.equal(getDetails('activity',detailModel({sessionStats:{steps:1,llmMs:0}})),undefined)
const times = getDetails('activity',detailModel({...fixed,sessionStats:{...fixed.sessionStats,llmMs:45100,toolMs:124100,ttftMs:0,ttftSteps:2}}))
assert.equal(times.headline,'2 轮 3 步')
assert.deepEqual(times.rows.map(x=>x[1]),['45.1 秒','2 分 4 秒','0 秒','200 tok/s'])
assert.deepEqual([detailHit(1,999,0),detailHit(1,99999,0),detailHit(1,1e20,0),detailHit(0,100,0),detailHit(0,0,0),detailHit(1,0,0)],['99.9%','99.999%','99.' + '9'.repeat(18) + '%','100%',undefined,'0%'])
assert.match(detailHit(Number.MIN_VALUE,Number.MAX_VALUE,0),/^99\.9+%$/)
const zeroUsage = getDetails('usage',detailModel({tokenUsage:{uncachedInputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,outputTokens:0}}))
assert.equal(zeroUsage.headline,'0 tok')
assert.deepEqual(zeroUsage.rows,[['未缓存输入','0 tok'],['缓存读取','0 tok'],['输出','0 tok']])
assert.equal(getDetails('usage',detailModel({tokenUsage:{uncachedInputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,outputTokens:1e20}})).headline,'100,000,000,000,000,000,000 tok')
const pressure = {contextPressure:{projectedTokens:250000,pressureTokens:1,contextWindow:200000}}
assert.deepEqual(getDetails('context',detailModel(pressure)),{title:'上下文已用',headline:'~250K / 200K',percent:100,segments:[['total',100]],rows:[]})
const withParts = (...[systemTokens,toolsTokens,messageTokens]) => getDetails('context',detailModel({...pressure,contextBreakdown:{systemTokens,toolsTokens,messageTokens}}))
assert.deepEqual(withParts(0,0,0).rows.map(x=>x[1]),['~0','~0','~0'])
assert.deepEqual(withParts(0,0,0).segments,[['total',100]])
assert.deepEqual(withParts(1,undefined,0).rows,[])
assert.deepEqual(withParts(Number.MAX_VALUE,Number.MAX_VALUE,0).segments,[['system',50],['tools',50]])
assert.deepEqual(withParts(1,2,1).segments,[['system',25],['tools',50],['messages',25]])
assert.deepEqual(getDetails('context',detailModel({contextPressure:{projectedTokens:0,pressureTokens:80,contextWindow:100},contextBreakdown:{systemTokens:10,toolsTokens:20,messageTokens:30}})).segments,[])
console.log('PASS 18 detail checks: timing, missing and zero values, exact large counts, near-full cache, context fallback and segments')

const h = (type, props, ...children) => ({ type, props, children })
const aria = node => node.props['aria-label']
const rail = node => node.children[0].children[0].children
assert.deepEqual([0, 8.26, 10.49, 10.5, undefined].map(visibleSpeed), [0, 8.3, 10, 11, undefined])
const sample = renderBar(h, { ...zero, hit:0 })
assert.match(aria(sample), /0 轮 0 步，均速 0 tok\/s，Token 0，命中 0%，上下文 0%/)
assert.equal(rail(sample)[2].children[1].children[0], '0%')
const over = renderBar(h, summarize({ ...fixed, contextPressure:{projectedTokens:Number.MAX_VALUE, contextWindow:1} }))
assert.match(aria(over), /上下文 100%/)
assert.equal(rail(over)[2].children[0].children[1].props.strokeDasharray, '100 100')
assert.equal(rail(over)[2].children[1].children[0], '100%')
const combined = renderBar(h, { ...expected, tokens:1007166 })
assert.equal(rail(combined)[1].children[1].children[0], '1M tok')
assert.match(aria(combined),/Token 1,007,166，/)
assert.equal(rail(renderBar(h,empty))[2].children[1].children[0], '—')
const read = file => readFileSync(new URL('../dist/' + file, import.meta.url), 'utf8')
const html = read('preview.html')
assert.ok(html.includes('@container dsbs'))
assert.ok(!html.includes('/* SHARED */'))
new Function(html.split('<script>')[1].split('</script>')[0])
console.log('PASS metrics, missing/invalid (10 inputs), valid zero, high hit, over-window, ARIA and preview syntax')

// Exercise both real layout observers via deterministic DOM-shaped fixtures.
const resize = [], tree = []
class Observer {
  constructor(bag, callback) { this.callback = callback; this.observed = new Set(); bag.push(this) }
  observe(node) { this.observed.add(node) }
  unobserve(node) { this.observed.delete(node) }
  disconnect() { this.observed.clear() }
}
globalThis.ResizeObserver = class extends Observer { constructor(fn) { super(resize,fn) } }
globalThis.MutationObserver = class extends Observer { constructor(fn) { super(tree,fn) } }
let activeSession = 'A', leftEdge = 104, width = 992, anchorLeft = 20
const props = new Map(), wrapper = {}
const outer = { parentElement:wrapper, closest:() => seat }
const scope = {getAttribute:() => activeSession}
const select = (selector,seat,scope) => selector === '[data-composer-seat]' ? seat : selector === '[data-composer-dock]' ? outer : scope
let candidates
const seat = {
  closest: () => scope,
  querySelectorAll: () => candidates,
}
const card = {
  isConnected:true, parentElement:wrapper, closest: selector => select(selector,seat,scope), contains: () => false,
  getBoundingClientRect: () => ({left:leftEdge,width}),
}
outer.previousElementSibling = card
const otherCard = {
  ...card, closest: selector => select(selector,{},{}),
  getBoundingClientRect: () => { throw new Error('other seat was measured') },
}
const root = {
  isConnected:true, parentElement:outer, closest: selector => select(selector,seat,scope),
  contains: target => target === root, getBoundingClientRect: () => ({left:anchorLeft,width:1440}),
  style:{
    getPropertyValue: key => props.get(key) || '',
    setProperty: (key,value) => props.set(key,value),
    removeProperty: key => props.delete(key),
  },
}
try {
  candidates = [otherCard]
  const stop = alignBar(root,'A')
  assert.deepEqual([...resize[0].observed],[root,outer,seat])
  assert.equal(props.size,0)
  candidates = [otherCard,card]
  tree[0].callback([{type:'childList',target:seat}])
  assert.equal(props.get('--dsbs-left'),'84px')
  assert.equal(props.get('--dsbs-width'),'992px')
  leftEdge = 312; anchorLeft = 296; width = 373
  resize[0].callback()
  assert.equal(props.get('--dsbs-left'),'16px')
  assert.equal(props.get('--dsbs-width'),'373px')
  activeSession = 'B'
  tree[0].callback([{type:'attributes',target:scope}])
  assert.equal(props.size,0)
  assert.ok(!resize[0].observed.has(card))
  stop()
  const stopB = alignBar(root,'B')
  assert.equal(props.get('--dsbs-width'),'373px')
  stopB()
  assert.equal(props.size,0)
  assert.ok([...resize,...tree].every(observer => observer.observed.size === 0))
  for (const observer of [...resize,...tree]) observer.callback([])
  assert.equal(props.size,0)
} finally {
  delete globalThis.ResizeObserver
  delete globalThis.MutationObserver
}
console.log('PASS alignment scope, late card, offset/size, session reset, disconnect and late callback cleanup')

const quotaWindow = (window, remainingFraction, extra = {}) => ({window,remainingFraction,...extra})
const quotaView = (windows, extra = {}) => ({status:'ok',groups:[{windows}],...extra})
const quotaEnvelope = {ok:true,value:{quotas:{
  'local-codex-cli':quotaView([quotaWindow('5 小时',.86)]),
  'local-codex-cli@work':quotaView([quotaWindow('5 小时',.624),quotaWindow('每周',.9),
    quotaWindow('每月',.03,{disabled:true,resetAt:'2026-12-23T00:00:00Z'}),quotaWindow('未识别窗口',null)],
  {planType:'Plus',fetchedAt:'2026-12-22T00:00:00Z',stale:true}),
  'local-claude-code':quotaView([quotaWindow('每周',1.2)],{fetchedAt:1797984000000}),
  'local-antigravity':{status:'ok',groups:[
    {label:'Gemini Models',description:'Models in pool A',windows:[quotaWindow('weekly',.8),quotaWindow('5h',.72)]},
    {label:'Claude and GPT models',description:'Models in pool B',windows:[quotaWindow('weekly',.97),quotaWindow('5h',-.1)]},
  ]},
  'local-grok-cli':quotaView([quotaWindow('每周',.1)],{status:'error'}),
  'local-grok-cli@null':null,
  'opencode-go':quotaView([quotaWindow('每周',.1)]),
}}}
const quotaData = normalizeQuota(quotaEnvelope)
assert.deepEqual(quotaData.services.map(x => [x.name,x.percent]), [['Codex',62],['Claude',100],['Antigravity',0],['Grok',undefined]])
assert.deepEqual(quotaData.services[0].groups[0].windows.map(x => x.percent), [62,90,undefined,undefined])
assert.equal(quotaData.services[0].groups[0].windows[2].resetAt, Date.parse('2026-12-23T00:00:00Z'))
assert.equal(quotaData.services[0].groups[0].windows[3].label,'未识别窗口')
assert.equal(quotaData.services[0].groups[0].label,'')
assert.deepEqual(quotaData.services[2].groups.map(g=>[g.label,g.description,g.windows.map(w=>[w.label,w.percent])]),[
  ['Gemini Models','Models in pool A',[['weekly',80],['5h',72]]],
  ['Claude and GPT models','Models in pool B',[['weekly',97],['5h',0]]],
])
assert.equal(quotaData.services[0].planType,'Plus')
assert.equal(quotaData.fetchedAt,1797984000000)
assert.equal(quotaData.stale,true)
const placeholders = normalizeQuota({ok:true,value:{quotas:{
  'local-codex-cli':null,
  'local-claude-code':quotaView([quotaWindow('每月',0,{disabled:true})]),
  'local-antigravity@fixture':{status:'unsupported'},
  'local-grok-cli-fake':null,
  'local-opencode-go':null,
  'local-opencode-zen':null,
}}})
assert.deepEqual(placeholders.services.map(x=>[x.name,x.percent]),[['Codex',undefined],['Claude',undefined],['Antigravity',undefined]])
assert.equal(placeholders.count,0)
assert.equal(quotaData.count,3)
assert.deepEqual(normalizeQuota({ok:false,value:quotaEnvelope.value}).services, [])
let quotaNow = 5, calls = 0, resolveQuota
let reply = () => new Promise(resolve => { resolveQuota = resolve })
const quotaCache = createQuotaCache(() => { calls++; return reply() }, () => quotaNow)
const readingQuota = quotaCache.read()
assert.equal(quotaCache.read(), readingQuota)
await Promise.resolve()
assert.equal(calls,1)
resolveQuota({ok:true,json:async () => quotaEnvelope})
assert.deepEqual((await readingQuota).data,quotaData)
quotaNow += 179999
assert.equal((await quotaCache.read()).status,'deduped')
assert.equal(calls,1)
for (const fail of [
  () => Promise.reject(new Error('network fixture')),
  () => ({ok:false,json:() => assert.fail('must not read non-success HTTP')}),
  () => ({ok:true,json:async () => { throw new SyntaxError('non-JSON fixture') }}),
  () => ({ok:true,json:async () => ({ok:false,error:'host fixture'})}),
]) {
  quotaNow += 180000
  reply = fail
  const result = await quotaCache.read()
  assert.equal(result.status,'empty')
  assert.deepEqual(result.data.services,[])
}
assert.equal(calls,5)
reply = () => ({ok:true,json:async () => quotaEnvelope})
assert.equal((await quotaCache.read({force:true})).status,'loaded')
assert.equal(calls,6)
console.log('PASS quota normalization, lowest route, disabled and missing values, clocks, 180s throttle, manual force refresh and silent failures')

const preferenceKey = 'dsbot-status-bar.quota.hidden.v1'
const storageState = Object.getOwnPropertyDescriptor(globalThis,'localStorage')
let rawPreference, storageWrites = 0
try {
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem(key) { assert.equal(key,preferenceKey); return rawPreference },
    setItem(key,value) { assert.equal(key,preferenceKey); storageWrites++; rawPreference = value },
  }})
  for (const invalid of [null,'bad JSON','{}','"Codex"','["Claude",null]','["bad/id"]','["' + 'a'.repeat(50) + '"]']) {
    rawPreference = invalid
    assert.deepEqual(readQuotaHidden(),[])
  }
  saveQuotaHidden(['Codex','bad/id'])
  saveQuotaHidden({key:'arbitrary'})
  saveQuotaHidden(Array.from({length:33},(_,i)=>'svc' + i))
  assert.equal(storageWrites,0)
  saveQuotaHidden(['Claude','Claude','Codex','OpenCode Go','OpenCode Zen'])
  assert.equal(rawPreference,'["Claude","Codex","OpenCode Go","OpenCode Zen"]')
  assert.deepEqual(readQuotaHidden(),['Claude','Codex','OpenCode Go','OpenCode Zen'])
  assert.deepEqual(setQuotaVisibility(readQuotaHidden(),'Claude',true),['Codex','OpenCode Go','OpenCode Zen'])
  assert.deepEqual(setQuotaVisibility(readQuotaHidden(),'bad/id',false),['Claude','Codex','OpenCode Go','OpenCode Zen'])
  Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){ throw new Error('blocked storage') }})
  assert.deepEqual(readQuotaHidden(),[])
  assert.doesNotThrow(()=>saveQuotaHidden(['Claude']))
} finally {
  if (storageState) Object.defineProperty(globalThis,'localStorage',storageState)
  else delete globalThis.localStorage
}
console.log('PASS quota preference: one exact key, controlled service ID whitelist, round trip and unavailable storage')

const body = readFileSync(new URL('lib/client.js', bundle), 'utf8')
const allowedAgentsRequest = [
  "  return fetch('api/bot', {",
  "    method:'POST',",
  "    credentials:'same-origin',",
  "    headers:{'content-type':'application/json'},",
  "    body: JSON.stringify({endpoint:'local-agents', payload:{}}),",
  "    ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'",
  "      ? {signal:AbortSignal.timeout(15000)} : {}),",
  '  })',
].join('\n')
const allowedAccountsRequest = [
  "  return fetch('api/bot', {",
  "    method:'POST',",
  "    credentials:'same-origin',",
  "    headers:{'content-type':'application/json'},",
  "    body: JSON.stringify({endpoint:'local-agent-accounts', payload:{}}),",
  "    ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'",
  "      ? {signal:AbortSignal.timeout(15000)} : {}),",
  '  })',
].join('\n')
const allowedQuotaRequest = [
  "  return fetch('api/bot', {",
  "    method:'POST',",
  "    credentials:'same-origin',",
  "    headers:{'content-type':'application/json'},",
  "    body: JSON.stringify({endpoint:'local-agent-quotas', payload: refresh ? {routes, refresh:true} : {routes}}),",
  "    ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'",
  "      ? {signal:AbortSignal.timeout(25000)} : {}),",
  '  })',
].join('\n')
const allowedStorage = [
  "localStorage.getItem('dsbot-status-bar.quota.hidden.v1')",
  "localStorage.setItem('dsbot-status-bar.quota.hidden.v1',JSON.stringify([...new Set(list)]))",
]
const allowedMarketFetch = [
  "function marketFetch(path, options) {",
  "  if (!isValidMarketEndpoint(path)) {",
  "    return Promise.reject(new Error('invalid-market-endpoint'))",
  "  }",
  "  return fetch(path, {",
  "    method: options?.method === 'POST' ? 'POST' : 'GET',",
  "    credentials: 'same-origin',",
  "    ...(options?.body !== undefined",
  "      ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(options.body) }",
  "      : {}),",
  "    ...(options?.signal ? { signal: options.signal } : {}),",
  "  })",
  "}",
].join('\n')
const allowedMarketPoll = [
  "function marketPollDelay(fn, ms) {",
  "  return setTimeout(fn, ms)",
  "}",
].join('\n')
function checkBoundaries(code) {
  assert.equal(code.split(allowedAgentsRequest).length,2,'exactly one allowlisted local-agents request')
  code = code.replace(allowedAgentsRequest,'')
  assert.equal(code.split(allowedAccountsRequest).length,2,'exactly one allowlisted local-agent-accounts request')
  code = code.replace(allowedAccountsRequest,'')
  assert.equal(code.split(allowedQuotaRequest).length,2,'exactly one allowlisted quota request')
  code = code.replace(allowedQuotaRequest,'')
  assert.equal(code.split(allowedMarketFetch).length,2,'exactly one allowlisted dshmarket v1 fetch wrapper')
  code = code.replace(allowedMarketFetch,'')
  assert.equal(code.split(allowedMarketPoll).length,2,'exactly one allowlisted dshmarket poll setTimeout wrapper')
  code = code.replace(allowedMarketPoll,'')
  for (const method of ['check','refresh','routes','claudeBilling','openCodeKeyStatus','clearOpenCodeKey']) {
    const rpc = "rpc.call('/api', 'statusBarQuota/" + method + "', {args:{}})"
    assert.equal(code.split(rpc).length,2,'exactly one allowlisted RPC per purpose: ' + method)
    code = code.replace(rpc,'')
  }
  const setKeyRpc = "rpc.call('/api', 'statusBarQuota/setOpenCodeKey', {args:{value}})"
  assert.equal(code.split(setKeyRpc).length,2,'exactly one allowlisted fixed-key write RPC')
  code = code.replace(setKeyRpc,'')
  assert.doesNotMatch(code,/\brpc\s*\.\s*call\b/)
  assert.doesNotMatch(code,/\bremote\s*\.\s*credentials\b|['"]credentials\/|plugins\.bundle\.config|plugins\.item|['"] UTC['"]|\/dsh-market\/(?!api\/v1\/)/)
  for (const allowed of allowedStorage) {
    assert.equal(code.split(allowed).length,2,'exactly one allowlisted preference operation')
    code = code.replace(allowed,'')
  }
  assert.doesNotMatch(code, /\b(?:fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|getItem|setItem|removeItem|useChat|sessionEvents|live-chunk|setTimeout|setInterval|requestAnimationFrame)\b|\.retain\s*\(/)
}
checkBoundaries(body)
for (const allowed of allowedStorage) {
  assert.throws(()=>checkBoundaries(body.replace(allowed,allowed.replace(preferenceKey,'unapproved'))))
}
assert.throws(()=>checkBoundaries(body + "\nlocalStorage.setItem('unapproved','[]')"))
assert.throws(()=>checkBoundaries(body + "\nwindow.localStorage.clear()"))
assert.throws(()=>checkBoundaries(body + "\nctx.remote.credentials.set('OTHER','x')"))
assert.throws(()=>checkBoundaries(body + "\nfetch('https://example.invalid/update')"))
assert.throws(()=>checkBoundaries(body + "\nsetTimeout(() => {}, 10)"))
assert.throws(()=>checkBoundaries(body + "\nsetInterval(() => {}, 10)"))
assert.throws(()=>checkBoundaries(body + "\nconst legacy = '/dsh-market/update'"))
assert.throws(()=>checkBoundaries(body.replace(allowedMarketFetch, "function marketFetch(p){ return fetch(p) }")))
let moduleDef
const forbidden = name => () => { throw new Error('Unexpected access: ' + name) }
const sandbox = { window:{__ModuleLoader__:{load(def){ moduleDef = def }}}, queueMicrotask }
for (const name of ['localStorage','sessionStorage','indexedDB','navigator']) {
  Object.defineProperty(sandbox, name, {get:forbidden(name)})
}
for (const name of ['setTimeout','setInterval','requestAnimationFrame','fetch','XMLHttpRequest','WebSocket']) {
  sandbox[name] = forbidden(name)
}
const styles = new Set()
sandbox.document = {
  createElement(tag) {
    assert.equal(tag, 'style')
    return { dataset:{}, remove() { assert.ok(styles.delete(this)) } }
  },
  head:{ append(node) { assert.match(node.textContent, /data-dsbs-(?:metrics|settings)/); styles.add(node) } },
}
runInNewContext(body, sandbox, {timeout:1000})
assert.equal(moduleDef.id, 'dsbot-status-bar')
const memo = render => ({ render })
const plugin = moduleDef.factory(id => {
  assert.equal(id, 'react')
  return {createElement:h, memo, useRef: init => ({current:init}), useState: init => [typeof init === 'function' ? init() : init, forbidden('setState')], useEffect: () => {}, useLayoutEffect: fn => fn()}
})

const lower = 'conversation.composer.dock', dock = 'conversation.input.dock', left = 'conversation.input.left', settingsSlot = 'settings.section'
const flush = () => Promise.resolve()
function windowFixture() {
  let entry, settingsEntry, settingsMeta, owner = {}, offDock, offSettings, styleOffs = [], registrations = 0, renders = 0, active
  const handlers = new Map(), reads = []
  const notify = key => handlers.get(key)?.()
  const snapshots = new Map([['A',fixed]])
  const slots = {
    inject(key, fn) {
      if (key === lower) { offDock = fn(); return }
      if (key === settingsSlot) { offSettings = fn(); return }
      assert.fail('Unexpected slot inject: ' + key)
    },
    entriesOfSlot(key) {
      return owner[key] ? [{module:owner[key],options:{id:key === left ? 'bot-plus' : 'bot-tail'}}] : []
    },
    subscribe(key, fn) { assert.ok(!handlers.has(key)); handlers.set(key, fn); return () => handlers.delete(key) },
    register(options, component) {
      if (options.name === settingsSlot) {
        assert.equal(options.id, 'dsbot-status-bar')
        assert.equal(typeof options.label, 'function')
        assert.equal(options.label(), '独立状态栏')
        assert.equal(settingsEntry, undefined)
        settingsMeta = options
        settingsEntry = component
        return () => { settingsEntry = undefined; settingsMeta = undefined }
      }
      assert.deepEqual([options.name,options.id,options.order], [lower,'dsbot-status-bar.metrics',30])
      assert.equal(entry, undefined)
      registrations++
      entry = component
      notify(dock)
      return () => { entry = undefined; active = undefined; notify(dock) }
    },
  }
  return {
    enable: () => { styleOffs = []; plugin.apply({ slots, effect(fn) { styleOffs.push(fn()) } }) },
    disable() { offDock?.(); offSettings?.(); for (const off of styleOffs) off(); styleOffs = [] },
    mode(l, d) { owner = {[left]:l,[dock]:d}; notify(left); notify(dock) },
    render(sessionId) {
      const props = { sessionId, useProjection:key => { reads.push(key); return snapshots.get(sessionId)?.[key] } }
      const child = entry?.(props)
      if (!child) { active = undefined; return null }
      assert.equal(child.props.key, sessionId)
      const node = child.type(child.props)
      // A small reconciler models React's key boundary and memo shallow equality.
      if (active?.key !== sessionId || Object.keys(node.props).some(k => !Object.is(node.props[k], active.props[k]))) {
        renders++
        active = { key:sessionId, props:node.props, output:node.type.render(node.props) }
      }
      return aria(active.output)
    },
    snapshots, reads,
    get count() { return renders },
    get listeners() { return handlers.size },
    get mounts() { return registrations },
    get visible() { return !!entry },
    get settingsVisible() { return !!settingsEntry },
    get settingsMeta() { return settingsMeta },
  }
}
const win = windowFixture()
win.enable()
await flush()
assert.equal(win.visible, false)
assert.equal(win.settingsVisible, true)
win.mode('ds-bot','other')
await flush()
assert.equal(win.visible, false)
win.mode('other','ds-bot')
await flush()
assert.equal(win.visible, false)
win.mode('ds-bot','ds-bot')
await flush()
assert.equal(win.visible, true)
assert.equal(win.mounts, 1)
assert.equal(styles.size, 2)
assert.equal(win.render(undefined), null)
assert.match(win.render('A'), /2 轮 3 步，均速 200 tok\/s，Token 150，命中 30%，上下文 40%/)
assert.deepEqual(win.reads, ['sessionStats','tokenUsage','contextPressure','contextBreakdown'])
const beforeStream = win.count
for (let i = 0; i < 1000; i++) {
  win.snapshots.set('A', { ...fixed, sessionStats:{ ...fixed.sessionStats, decodeMs:3000 + i % 2 / 100 } })
  assert.match(win.render('A'), /Token 150/)
}
assert.equal(win.count, beforeStream)
win.snapshots.set('A', { ...fixed, sessionStats:{ ...fixed.sessionStats, steps:4 } })
assert.match(win.render('A'), /2 轮 4 步/)
assert.equal(win.count, beforeStream + 1)
win.snapshots.set('A', { ...fixed, tokenUsage:{ ...fixed.tokenUsage, outputTokens:40 } })
assert.match(win.render('A'), /Token 140/)
assert.match(win.render('B'), /— 轮 — 步，均速 —，Token —/)
win.snapshots.set('B', { sessionStats:{turns:0,steps:0},
  tokenUsage:{uncachedInputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,outputTokens:0} })
assert.match(win.render('B'), /0 轮 0 步，均速 —，Token 0，命中 —，上下文 —/)
win.snapshots.set('B', { ...fixed, sessionStats:{...fixed.sessionStats,turns:9,steps:11} })
assert.match(win.render('B'), /9 轮 11 步，均速 200 tok\/s，Token 150，命中 30%，上下文 40%/)
assert.match(win.render('A'), /Token 140/)
const other = windowFixture()
other.mode('ds-bot','ds-bot'); other.enable()
await flush()
assert.match(other.render('A'), /Token 150/)
assert.match(win.render('A'), /Token 140/)
other.disable()
other.enable()
await flush()
assert.match(other.render('A'), /Token 150/)
other.disable()
assert.equal(other.listeners, 0)
win.mode('ds-bot',undefined)
await flush()
assert.equal(win.render('A'), null)
win.disable()
for (let i = 0; i < 10; i++) {
  win.mode('ds-bot','ds-bot'); win.enable()
  await flush()
  assert.equal(win.listeners, 2)
  assert.equal(win.visible, true)
  win.disable()
  await flush()
  assert.equal(win.listeners, 0)
  assert.equal(win.visible, false)
  assert.equal(win.settingsVisible, false)
  assert.equal(styles.size, 0)
}
win.enable(); win.disable()
await flush()
assert.equal(win.visible, false)
assert.equal(win.settingsVisible, false)
assert.equal(win.listeners, 0)
console.log('PASS built client: no prohibited APIs, settings.section cold-start gate, mode/owner gates, A→B→A, fresh window/reload, retry/error data, 1000 unchanged projections => 0 extra display renders, 10 toggles => 0 listeners/styles')
