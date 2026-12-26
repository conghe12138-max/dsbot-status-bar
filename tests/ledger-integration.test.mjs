import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBackendCheck } from '../src/backend-quota.mjs'
import { createQuotaCache, createQuotaSelfCheck } from '../src/quota.js'
import { fixtureHost } from './rc5-host-fixture.mjs'
import { createLedger } from '../backend-ledger/index.mjs'

test('rc.6 DeepSeek Account is a fixed zero-request branch, distinct from the official API', async () => {
  let touched = 0
  const trap = () => { touched++; throw Error('unexpected account access') }
  const ledger = createLedger({resolveCredential:trap,fetchImpl:trap,readHostQuota:trap})
  const account = {provider:'deepseek-account',status:'unknown',reason:'account-unsupported'}
  const row = await ledger.query('deepseek-account')
  assert.deepEqual({provider:row.provider,status:row.status,reason:row.reason},account)
  const fixture = fixtureHost()
  fixture.list.splice(0,fixture.list.length,{provider:'deepseek-account',settingsNs:'models',settingsPath:['ds']})
  Object.defineProperty(fixture.services,'deepseekAccount',{get:trap})
  const rows = await fixture.check()
  assert.deepEqual(fixture.calls,{describe:['DSBOT_OPENCODE_USAGE_KEY','DSBOT_OPENCODE_USAGE_KEY'],resolve:[],fetch:[]})
  assert.equal(touched,0)
  assert.equal(rows.find(r => r.provider === account.provider)?.reason,account.reason)
  const panel = await createQuotaSelfCheck({readCodex:async () => null,readBackend:async () => rows})()
  assert.equal(panel.some(r => r.provider === account.provider),false)
  assert.equal(panel.find(r => r.provider === 'deepseek').reason,'reference-unconfigured')
})

test('rc.5 host checks classify all fixed failures and frontend preserves them', async () => {
  for (const [options, reason] of [
    [{missingService:'credentials'}, 'service-unavailable'],
    [{usage:{configured:false},go:{profile:{apiKeyEnv:'GO_FIXTURE'}}}, 'reference-unconfigured'],
    [{usage:{resolution:() => { throw Error('fixture-private') }}}, 'resolve-failed'],
    [{usage:{description:() => ({})}}, 'invalid-result'],
    [{usage:{resolution:() => ({value:'   '})}}, 'invalid-result'],
    [{usage:{resolution:() => ({value:17})}}, 'invalid-result'],
  ]) {
    const fixture = fixtureHost(options)
    const backend = await fixture.check()
    const panel = await createQuotaSelfCheck({readCodex:async () => null, readBackend:async () => backend})()
    assert.equal(backend[0].reason,reason)
    assert.deepEqual(panel[1],{provider:'go',status:'unknown',reason})
    assert.equal(fixture.calls.fetch.some(([url]) => url.includes('opencode.ai')),false)
    assert.doesNotMatch(JSON.stringify({backend,panel}),/fixture-private|synthetic-fixture|UNKNOWN_FIXTURE/)
  }
})

test('rc.5 exact configured routes use only fixed official endpoints and reject unknown origin', async () => {
  const good = fixtureHost()
  const backend = await good.check()
  assert.deepEqual(good.calls.describe.sort(),['DSBOT_OPENCODE_USAGE_KEY','DSBOT_OPENCODE_USAGE_KEY','DS_FIXTURE'])
  assert.deepEqual(good.calls.resolve,['DS_FIXTURE'])
  assert.deepEqual(good.calls.fetch.sort(), [
    ['https://api.deepseek.com/user/balance','error',true],
  ])
  assert.deepEqual(backend.map(row => row.status),['unknown','ok','unknown','unknown'])
  const blocked = fixtureHost({getOverride:name => name === 'DEEPSEEK_BASE_URL' ? {
    get value() { assert.fail('endpoint env value must not be read') },
  } : undefined})
  assert.equal((await blocked.check())[1].reason,'reference-unconfigured')
  assert.deepEqual(blocked.calls.resolve,[])
  const missing = fixtureHost({missingService:'launchEnvironment'})
  assert.equal((await missing.check())[1].reason,'service-unavailable')
  assert.equal(missing.calls.resolve.includes('DS_FIXTURE'),false)
})

test('rc.5 missing or duplicate descriptors and missing or malformed services fail closed', async () => {
  for (const service of ['settings','llm','credentials']) {
    const fixture = fixtureHost()
    fixture.services[service] = {}
    assert.equal((await fixture.check()).find(row => row.provider === 'deepseek').reason,'service-unavailable')
    assert.equal(fixture.calls.fetch.length,0)
  }
  for (const entries of [[],[1,1]]) {
    const fixture = fixtureHost()
    fixture.list.splice(2,1,...entries.map(() => fixture.list[2]))
    assert.equal((await fixture.check()).find(row => row.provider === 'deepseek').reason,'reference-unconfigured')
    assert.equal(fixture.calls.describe.includes('OTHER_FIXTURE'),false)
    assert.equal(fixture.calls.fetch.some(([url]) => url.includes('opencode.ai')),false)
  }
})

test('backend deduplicates; only fixed providers attempt credential resolution', async () => {
  const lookups = [], urls = []
  const check = createBackendCheck({
    resolveCredential: async provider => { lookups.push(provider); return provider === 'deepseek'
      ? {value:'fixture-only'} : {reason:'reference-unconfigured'} },
    fetchImpl: async (url, options) => {
      urls.push(url)
      assert.equal(options.redirect, 'error')
      assert.equal(options.headers.authorization, 'Bearer fixture-only')
      return {ok:true, json:async () => ({balance_infos:[
        {currency:'USD', total_balance:'2.50', granted_balance:'1.00', topped_up_balance:'1.50'},
      ], secret:'fixture-only'})}
    },
  })
  const first = check()
  assert.equal(check(), first)
  const result = await first
  assert.equal(check(), first)
  assert.deepEqual(lookups.sort(), ['deepseek','go','zen'])
  assert.deepEqual(urls, ['https://api.deepseek.com/user/balance'])
  assert.deepEqual(result.map(x => [x.provider,x.status,x.reason]), [
    ['go','unknown','reference-unconfigured'], ['deepseek','ok',undefined],
    ['deepseek-account','unknown','account-unsupported'], ['zen','unknown','reference-unconfigured'],
  ])
  assert.equal(JSON.stringify(result).includes('fixture-only'), false)
})

test('manual check is lazy and one-shot; failures and injected fields are sanitized', async () => {
  const calls = []
  const check = createQuotaSelfCheck({
    readCodex: async route => {
      calls.push(route)
      throw Error('private-error')
    },
    readBackend: async () => {
      calls.push('backend')
      return [{provider:'go',status:'error',reason:'private-error', secret:'private-error'}]
    },
  })
  assert.deepEqual(calls, [])
  const first = check()
  assert.equal(check(), first)
  const rows = await first
  assert.equal(check(), first)
  assert.deepEqual(calls.sort(), ['backend', 'local-codex-cli'])
  assert.deepEqual(rows.map(x => [x.provider,x.status,x.reason]), [
    ['codex','unknown','request-failed'], ['go','unknown','request-failed'],
    ['deepseek','unknown','backend-unavailable'],
    ['zen','unknown','backend-unavailable'],
  ])
  assert.equal(JSON.stringify(rows).includes('private-error'), false)
})

test('Codex check sends exactly one route and never adds refresh; cache miss and hit stay distinct', async () => {
  const oldFetch = globalThis.fetch
  const requests = []
  try {
    globalThis.fetch = async (url, options) => {
      requests.push([url, JSON.parse(options.body)])
      return {ok:true, json:async () => ({ok:true, value:{quotas:{'local-codex-cli':
        requests.length === 1 ? null : {status:'ok', groups:[{windows:[{remainingFraction:.67}]}]},
      }}})}
    }
    assert.equal((await createQuotaSelfCheck()())[0].reason,'host-cache-miss')
    assert.deepEqual((await createQuotaSelfCheck()())[0], {provider:'codex',status:'ok',percent:67})
    assert.deepEqual(requests, Array.from({length:2}, () => ['api/bot', {
      endpoint:'local-agent-quotas', payload:{routes:['local-codex-cli']},
    }]))
  } finally { globalThis.fetch = oldFetch }
})

test('timeout returns a fixed reason and never starts a late authenticated request', async () => {
  const resolves = []; let requests = 0
  const check = createBackendCheck({timeoutMs:20,
    resolveCredential:() => new Promise(done => { resolves.push(done) }),
    fetchImpl:() => { requests++ },
  })
  const rows = await check()
  for (const resolve of resolves) resolve({value:'late-fixture'})
  await Promise.resolve()
  assert.deepEqual(rows.map(row => row.reason),['timeout','timeout','account-unsupported','timeout'])
  assert.equal(requests,0)
})

test('normal quota rail requests an explicit list of the four rc.3 display routes', async () => {
  const oldFetch = globalThis.fetch
  const calls = []
  try {
    globalThis.fetch = async (_url, options) => {
      calls.push(JSON.parse(options.body))
      return {ok:true,json:async () => ({ok:true,value:{quotas:{}}})}
    }
    await createQuotaCache().read()
    assert.deepEqual(calls,[{endpoint:'local-agent-quotas',payload:{routes:[
      'local-codex-cli','local-claude-code','local-antigravity','local-grok-cli',
    ]}}])
  } finally { globalThis.fetch = oldFetch }
})

test('401/403 survive as fixed permission-denied and error bodies are never read', async () => {
  let bodies = 0
  const check = createBackendCheck({resolveCredential:async () => ({value:'fixture-only'}),
    fetchImpl: async url => ({ok:false,status:url.includes('opencode.ai') ? 401 : 403,
      json:async () => { bodies++ }}),
  })
  const backend = await check()
  const panel = await createQuotaSelfCheck({readCodex:async () => ({reason:'permission-denied'}),
    readBackend:async () => backend})()
  assert.equal(bodies,0)
  assert.deepEqual(backend.map(row => row.reason),['permission-denied','permission-denied','account-unsupported','permission-denied'])
  assert.deepEqual(panel.map(row => [row.status,row.reason]),
    Array.from({length:4},() => ['unknown','permission-denied']))
})

test('configured profiles are explicitly requested and the rail shows the lowest remaining quota', async () => {
  const oldFetch = globalThis.fetch
  const calls = []
  const quota = remainingFraction => ({status:'ok', groups:[{windows:[{remainingFraction}]}]})
  try {
    globalThis.fetch = async (_url, options) => {
      calls.push(JSON.parse(options.body).payload)
      return {ok:true,json:async () => ({ok:true,value:{quotas:{
        'local-codex-cli':quota(.87), 'local-codex-cli@work':quota(.32), 'local-codex-cli@personal':quota(.64),
      }}})}
    }
    const cache = createQuotaCache(undefined,Date.now,async () => ['local-codex-cli@work',
      'local-codex-cli@personal','local-codex-cli@work','local-codex-cli@bad@id','local-unrelated@work'])
    const result = await cache.read()
    assert.deepEqual(calls,[{routes:['local-codex-cli','local-claude-code',
      'local-antigravity','local-grok-cli','local-codex-cli@work','local-codex-cli@personal']}])
    assert.equal(result.data.services.find(row => row.name === 'Codex')?.percent,32)
  } finally { globalThis.fetch = oldFetch }
})

test('rc.8 Zen makes no request when unconfigured and distinguishes all three exact USD amounts', async () => {
  const calls = []
  const resolveCredential = async provider => {
    calls.push(provider)
    return provider === 'zen' ? {value:'zen-fixture-only'} : {reason:'reference-unconfigured'}
  }
  const rejectNetwork = async () => { assert.fail('unexpected real transport') }
  const quiet = createBackendCheck({resolveCredential:async provider => {calls.push(provider); return {reason:'reference-unconfigured'}},fetchImpl:rejectNetwork})
  assert.equal((await quiet()).find(row => row.provider === 'zen')?.reason,'reference-unconfigured')
  assert.deepEqual(calls,['go','deepseek','zen'])
  const readBackend = createBackendCheck({resolveCredential,fetchImpl:async (url,options) => {
    assert.equal(url,'https://opencode.ai/console/api/billing/status')
    assert.equal(options.method,'GET')
    assert.equal(options.redirect,'error')
    assert.equal(options.headers.authorization,'Bearer zen-fixture-only')
    return {ok:true,json:async () => ({
      availableMicroCents:'123456789',balanceMicroCents:'200000000',creditLimitMicroCents:'300000000',
      account:'fixture-private',
    })}
  }})
  const visible = await createQuotaSelfCheck({readCodex:async () => null,readBackend})()
  assert.deepEqual(visible.find(row => row.provider === 'zen'),{
    provider:'zen',status:'ok',amounts:{currency:'USD',balance:'2',availableBalance:'1.23456789',creditLimit:'3'},
  })
  assert.equal(visible.some(row => row.provider === 'deepseek-account'),false)
  assert.equal(JSON.stringify(await readBackend()).includes('fixture-'),false)
})

test('rc.7 Zen mocked missing, auth, timeout and malformed data fail closed', async () => {
  const goodKey = async () => ({value:'fixture-only'})
  let fetches = 0, bodies = 0, aborts = 0
  const run = (resolveCredential,fetchImpl,timeoutMs=1000) =>
    createLedger({resolveCredential,fetchImpl,timeoutMs}).query('zen')
  const row = await run(async () => ({reason:'reference-unconfigured'}),async () => {fetches++})
  assert.equal(row.reason,'reference-unconfigured')
  assert.equal(fetches,0)
  for (const status of [401,403]) {
    assert.equal((await run(goodKey,async () => ({
      ok:false,status,get json() { bodies++; throw Error('private') },
    }))).reason,'permission-denied')
  }
  assert.equal(bodies,0)
  assert.equal((await run(goodKey,async (_, {signal}) => new Promise(() =>
    signal.addEventListener('abort',() => { aborts++ },{once:true})),40)).reason,'timeout')
  assert.equal(aborts,1)
  for (const value of [123,'1e8','1.25','+1',' 1','999999999999999999999999999999999']) {
    assert.equal((await run(goodKey,async () => ({ok:true,json:async () => ({
      availableMicroCents:value,balanceMicroCents:'100000000',
    })}))).reason,'invalid-response')
  }
  assert.equal((await run(goodKey,async () => ({ok:true,json:async () => {
    throw Error('private parse failure')
  }}))).reason,'invalid-response')
  assert.deepEqual((await run(goodKey,async () => ({ok:true,json:async () => ({
    availableMicroCents:'0',
  })}))).amounts,{currency:'USD',balance:null,availableBalance:'0',creditLimit:null})
  assert.deepEqual((await run(goodKey,async () => ({ok:true,json:async () => ({
    availableMicroCents:'-1',
  })}))).amounts,{currency:'USD',balance:null,availableBalance:'-0.00000001',creditLimit:null})
})


test('rc.7 official DeepSeek desktop descriptor is an empty settings path and fails closed', async () => {
  for (const mode of ['default','explicit','override','wrong-origin','missing-ref','missing-service','unconfigured']) {
    const watches = [];
    const host = fixtureHost({
      missingService: mode === 'missing-service' ? 'credentials' : undefined,
      deepseek:{configured:mode !== 'unconfigured'},
      getOverride:name => {
        watches.push(name)
        if (mode === 'explicit') assert.fail('explicit profile should take precedence')
        return mode === 'override' ? {value:'https://fixture.invalid'} : undefined
      },
    })
    const profile = {
      ...(mode === 'missing-ref' ? {} : {apiKeyEnv:'DS_FIXTURE'}),
      ...(mode === 'explicit' ? {baseURL:'https://api.deepseek.com/anthropic'} : {}),
      ...(mode === 'wrong-origin' ? {baseURL:'https://fixture.invalid'} : {}),
    }
    host.list.splice(0,host.list.length,{
      provider:'deepseek-official',settingsNs:'llm-deepseek-api-key',settingsPath:[],
    })
    host.services.settings.describe = options => {
      assert.deepEqual(options,{redactSecrets:true})
      return [{ns:'llm-deepseek-api-key',value:profile}]
    }
    const row = (await host.check()).find(row => row.provider === 'deepseek')
    const passes = ['default','explicit'].includes(mode)
    assert.equal(row.status,passes ? 'ok' : 'unknown',mode)
    assert.deepEqual(host.calls.fetch,passes ? [['https://api.deepseek.com/user/balance','error',true]] : [],mode)
    assert.deepEqual(host.calls.resolve,passes ? ['DS_FIXTURE'] : [],mode)
    assert.deepEqual(watches,['default','override','unconfigured'].includes(mode) ? ['DEEPSEEK_BASE_URL'] : [])
    assert.equal(JSON.stringify(row).includes('fixture.invalid'),false)
  }
})

test('rc.7.1 Zen missing values remain unknown; credit never fills balances', async () => {
  const run = async body => {
    const ledger = createLedger({resolveCredential:async () => ({value:'fixture-only'}),
      fetchImpl:async () => ({ok:true,json:async () => body})})
    const backend = await ledger.query('zen')
    const panel = await createQuotaSelfCheck({readCodex:async () => null,readBackend:async () => [backend]})()
    return {backend,visible:panel.find(row => row.provider === 'zen')}
  }
  for (const [body,expected] of [
    [{creditLimitMicroCents:'100000000'}, {balance:null,availableBalance:null,creditLimit:'1'}],
    [{balanceMicroCents:'-0',availableMicroCents:null}, {balance:'0',availableBalance:null,creditLimit:null}],
    [{balanceMicroCents:'99999999999999999999999999999999',creditLimitMicroCents:'0'},
      {balance:'999999999999999999999999.99999999',availableBalance:null,creditLimit:'0'}],
  ]) {
    const {backend,visible} = await run(body)
    const amounts = {currency:'USD',...expected}
    assert.deepEqual(backend.amounts,amounts)
    assert.deepEqual(visible,{provider:'zen',status:'ok',amounts})
  }
  for (const body of [{}, {balanceMicroCents:null}, {balanceMicroCents:'bad',availableMicroCents:'1'},
    {creditLimitMicroCents:1,balanceMicroCents:'1'}]) {
    const {backend,visible} = await run(body)
    assert.equal(backend.reason,'invalid-response')
    assert.deepEqual(visible,{provider:'zen',status:'unknown',reason:'invalid-response'})
  }
})

// Contract tests for the OpenCode account usage endpoints (all upstream responses mocked).
test('rc.8 Go and Zen use one host-only reference and never use a configured model URL', async () => {
  const ref = 'DSBOT_OPENCODE_USAGE_KEY'
  for (const baseURL of ['https://other.invalid/go','https://x@opencode.ai/go',
    'https://opencode.ai/go?x=1','https://opencode.ai/go#fragment','http://opencode.ai/go']) {
    const f = fixtureHost({go:{profile:{baseURL}}})
    f.list.length = 0
    f.services.credentials.describe = async name => {
      f.calls.describe.push(name)
      return {configured:name === ref}
    }
    f.services.credentials.resolve = async name => {
      f.calls.resolve.push(name)
      return {value:'synthetic-fixture'}
    }
    const rows = await f.check()
    assert.ok(f.calls.describe.length && f.calls.describe.every(x => x === ref))
    assert.ok(f.calls.resolve.length && f.calls.resolve.every(x => x === ref))
    assert.deepEqual(f.calls.fetch.sort(), [
      ['https://opencode.ai/console/api/billing/status','error',true],
      ['https://opencode.ai/console/api/go/status','error',true],
    ])
    assert.equal(rows.find(x => x.provider === 'go').status,'ok')
    assert.equal(rows.find(x => x.provider === 'zen').status,'ok')
    assert.doesNotMatch(JSON.stringify(rows),/synthetic-fixture|other\.invalid/)
  }
})

test('rc.8 Go reports three independent windows, reset and subscription dates; zero and missing are distinct', async () => {
  const date='2026-12-25T00:00:00Z'
  const starts='2026-12-01T00:00:00Z', ends='2027-01-01T00:00:00Z'
  const read = body => createLedger({resolveCredential:async () => ({value:'fixture-only'}),
    fetchImpl:async () => ({ok:true,json:async () => body})}).query('go')
  const go = await read({access:{startsAt:starts,endsAt:ends,meters:{
    fiveHour:{usedMicroCents:'0',limitMicroCents:'900719925474099300000000',resetsAt:date},
    week:{usedMicroCents:'9007199254740991',limitMicroCents:'9007199254740990'},
    month:{usedMicroCents:'0',limitMicroCents:'0'},
  }}})
  assert.deepEqual(go.windows,[
    {window:'5h',remainingPercent:100,resetAt:'2026-12-25T00:00:00.000Z'},
    {window:'weekly',remainingPercent:0,resetAt:null},
    {window:'monthly',remainingPercent:null,resetAt:null},
  ])
  assert.deepEqual(go.access,{startsAt:'2026-12-01T00:00:00.000Z',endsAt:'2027-01-01T00:00:00.000Z'})
  const panel = await createQuotaSelfCheck({readCodex:async()=>null,readBackend:async()=>[go]})()
  assert.deepEqual(panel[1].windows.map(x=>x.percent),[100,0,null])
  const partial = await read({access:{meters:{week:{usedMicroCents:2,limitMicroCents:3,resetsAt:date}}}})
  assert.deepEqual(partial.windows.map(x=>x.remainingPercent),[null,33,null])
  const validDates = await read({access:{endsAt:ends}})
  assert.equal(validDates.status,'ok')
  assert.deepEqual(validDates.windows.map(x=>x.remainingPercent),[null,null,null])
  for (const bad of [{},{access:{meters:{week:{usedMicroCents:'1e2',limitMicroCents:'200'}}}}]) {
    assert.equal((await read(bad)).reason,'invalid-response')
  }
})


test('rc.8 OpenCode failures never inspect rejected bodies and do not affect the other service', async () => {
  for (const status of [401,403,503]) {
    let reads = 0
    const check = createBackendCheck({
      resolveCredential:async provider => provider === 'deepseek'
        ? {reason:'reference-unconfigured'} : {value:'fixture-only'},
      fetchImpl:async (url,options) => {
        assert.equal(options.redirect,'error')
        if (url.endsWith('/billing/status')) return {ok:true,json:async()=>({availableMicroCents:'0'})}
        return {ok:false,status,get json(){reads++;throw new Error('fixture-private')}}
      },
    })
    const rows = await check()
    assert.equal(rows[0].reason,status === 503 ? 'http-503' : 'permission-denied')
    assert.equal(rows.at(-1).amounts.availableBalance,'0')
    assert.equal(reads,0)
    assert.doesNotMatch(JSON.stringify(rows),/fixture-/)
  }
  for (const provider of ['go','zen']) {
    let reads=0
    const ledger=createLedger({
      resolveCredential:async()=>({value:'fixture-only'}),
      fetchImpl:async()=>({ok:true,redirected:true,get json(){reads++;throw Error('fixture-private')}}),
    })
    assert.equal((await ledger.query(provider)).reason,'invalid-response')
    assert.equal(reads,0)
  }
})

test('rc.9 fixed-key RPC enforces DSBOT_OPENCODE_USAGE_KEY, rejects arbitrary keys/invalid inputs and never echoes secrets', async () => {
  const host = fixtureHost({usage:{configured:false}})
  const service = host.mount()
  const canary = 'oc_fixture_canary_998877665544'

  // Status query returns ONLY { configured: boolean }, never masked/source/extra fields.
  const initial = await service.openCodeKeyStatus()
  assert.deepEqual(initial, {configured:false})
  assert.deepEqual(Object.keys(initial), ['configured'])
  assert.deepEqual(host.calls.describe, ['DSBOT_OPENCODE_USAGE_KEY'])

  // Reject custom ref / extra args on status and clear.
  for (const badArgs of [['OTHER_KEY'], [{ref:'OTHER_KEY'}], [{key:'DSBOT_OPENCODE_USAGE_KEY'}], [null], [123], [{}, 'extra']]) {
    await assert.rejects(() => service.openCodeKeyStatus(...badArgs), {code:'invalid-input'})
    await assert.rejects(() => service.clearOpenCodeKey(...badArgs), {code:'invalid-input'})
  }

  // Reject invalid save payloads: empty, whitespace, control chars, overlong, non-string, custom ref objects, extra positional arg.
  for (const badArgs of [
    [],
    [''],
    ['   '],
    ['oc_fixture with space'],
    ['oc_fixture\nnewline'],
    ['oc_fixture\rreturn'],
    ['oc_fixture\x00null'],
    ['oc_fixture\ttab'],
    ['a'.repeat(513)],
    [null],
    [12345],
    [{value:canary, ref:'OTHER_KEY'}],
    [{value:canary}],
    [canary, 'OTHER_KEY'],
  ]) {
    await assert.rejects(() => service.setOpenCodeKey(...badArgs), err => {
      assert.equal(err.code, 'invalid-input')
      assert.equal(err.message.includes(canary), false)
      return true
    })
  }
  assert.deepEqual(host.writes.set, [])
  assert.deepEqual(host.writes.unset, [])

  // Unconfigured check makes 0 resolve and 0 fetch for Go/Zen.
  const beforeRows = await host.check()
  assert.equal(beforeRows.find(r => r.provider === 'go').reason, 'reference-unconfigured')
  assert.equal(beforeRows.find(r => r.provider === 'zen').reason, 'reference-unconfigured')
  assert.equal(host.calls.resolve.includes('DSBOT_OPENCODE_USAGE_KEY'), false)
  assert.equal(host.calls.fetch.some(([url]) => url.includes('opencode.ai')), false)

  // Save valid key -> writes ONLY DSBOT_OPENCODE_USAGE_KEY, returns ONLY { configured: true }, invalidates backend check cache.
  const saved = await service.setOpenCodeKey(canary)
  assert.deepEqual(saved, {configured:true})
  assert.deepEqual(Object.keys(saved), ['configured'])
  assert.equal(JSON.stringify(saved).includes(canary), false)
  assert.deepEqual(host.writes.set, [['DSBOT_OPENCODE_USAGE_KEY', canary]])

  const statusAfterSave = await service.openCodeKeyStatus()
  assert.deepEqual(statusAfterSave, {configured:true})
  assert.deepEqual(Object.keys(statusAfterSave), ['configured'])
  assert.equal(JSON.stringify(statusAfterSave).includes('oc_fix'), false)

  // Check now resolves DSBOT_OPENCODE_USAGE_KEY and fetches Go + Zen.
  const afterSaveRows = await host.check()
  assert.equal(afterSaveRows.find(r => r.provider === 'go').status, 'ok')
  assert.equal(afterSaveRows.find(r => r.provider === 'zen').status, 'ok')
  assert.equal(host.calls.resolve.filter(r => r === 'DSBOT_OPENCODE_USAGE_KEY').length, 2)

  // Clear key -> unsets ONLY DSBOT_OPENCODE_USAGE_KEY, invalidates backend check cache -> immediately 0 resolve / 0 fetch.
  const resolveCountBeforeClear = host.calls.resolve.length
  const fetchCountBeforeClear = host.calls.fetch.length
  const cleared = await service.clearOpenCodeKey()
  assert.deepEqual(cleared, {configured:false})
  assert.deepEqual(Object.keys(cleared), ['configured'])
  assert.deepEqual(host.writes.unset, ['DSBOT_OPENCODE_USAGE_KEY'])

  const afterClearRows = await host.check()
  assert.equal(afterClearRows.find(r => r.provider === 'go').reason, 'reference-unconfigured')
  assert.equal(afterClearRows.find(r => r.provider === 'zen').reason, 'reference-unconfigured')
  assert.equal(host.calls.resolve.slice(resolveCountBeforeClear).includes('DSBOT_OPENCODE_USAGE_KEY'), false)
  assert.equal(host.calls.fetch.slice(fetchCountBeforeClear).some(([url]) => url.includes('opencode.ai')), false)
})

test('rc.9 fixed-key RPC sanitizes host service unavailability and provider errors without leaking secrets', async () => {
  const canary = 'oc_fixture_secret_never_leak'
  const missing = fixtureHost({missingService:'credentials'})
  const missingSvc = missing.mount()
  await assert.rejects(() => missingSvc.openCodeKeyStatus(), {code:'service-unavailable'})
  await assert.rejects(() => missingSvc.setOpenCodeKey(canary), {code:'service-unavailable'})
  await assert.rejects(() => missingSvc.clearOpenCodeKey(), {code:'service-unavailable'})

  const failing = fixtureHost({usage:{
    description:() => { throw new Error('raw-host-leak-' + canary) },
    onSet:() => { throw new Error('write-leak-' + canary) },
    onUnset:() => { throw new Error('unset-leak-' + canary) },
  }})
  const failingSvc = failing.mount()
  for (const call of [
    () => failingSvc.openCodeKeyStatus(),
    () => failingSvc.setOpenCodeKey(canary),
    () => failingSvc.clearOpenCodeKey(),
  ]) {
    await assert.rejects(call, err => {
      assert.equal(err.code, 'credential-operation-failed')
      assert.equal(err.message.includes(canary), false)
      assert.equal(err.message.includes('leak'), false)
      return true
    })
  }
})

test('rc.9 settings UI clears draft on save, clear and unmount and invalidates quotaCache and checkQuota', async () => {
  const { createSettingsSection } = await import('../src/settings.js')
  let quotaCalls = 0, checkCalls = 0, invalidateNotified = 0
  const quotaCache = createQuotaCache(async () => {
    quotaCalls++
    return {ok:true, json:async () => ({ok:true, value:{quotas:{'local-codex-cli':{status:'ok',groups:[{windows:[{remainingFraction:0.5}]}]}}}})}
  }, () => 1000)
  await quotaCache.read()
  assert.equal(quotaCalls, 1)
  assert.equal((await quotaCache.read()).status, 'deduped')
  assert.equal(quotaCalls, 1)

  const checkQuota = createQuotaSelfCheck({
    readCodex:async () => ({status:'ok', percent:50}),
    readBackend:async () => { checkCalls++; return [] },
  })
  checkQuota.onInvalidate(() => { invalidateNotified++ })
  await checkQuota()
  await checkQuota()
  assert.equal(checkCalls, 1)

  // Mini React hooks harness to drive OpenCodeKeySettings deterministically.
  const states = [], refs = []
  let effects = [], cleanups = [], stateIdx = 0, refIdx = 0
  const mockReact = {
    createElement: (type, props, ...children) => ({type, props:props ?? {}, children}),
    useState: init => {
      const i = stateIdx++
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init
      return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next }]
    },
    useRef: init => {
      const i = refIdx++
      if (!(i in refs)) refs[i] = {current:init}
      return refs[i]
    },
    useEffect: fn => { effects.push(fn) },
  }
  const findNode = (tree, pred) => {
    if (!tree || typeof tree !== 'object') return null
    if (pred(tree)) return tree
    for (const child of tree.children ?? []) {
      const found = findNode(child, pred)
      if (found) return found
    }
    return null
  }
  let stored = false
  const rpcLog = []
  const Component = createSettingsSection(mockReact, {
    readStatus: async () => { rpcLog.push('status'); return {ok:true, configured:stored} },
    saveKey: async value => { rpcLog.push(['save', value]); stored = true; return {ok:true, configured:true} },
    clearKey: async () => { rpcLog.push('clear'); stored = false; return {ok:true, configured:false} },
    onChanged: () => { quotaCache.invalidate(); checkQuota.invalidate() },
  })
  const render = () => { stateIdx = 0; refIdx = 0; effects = []; return Component() }
  let tree = render()
  for (const fn of effects) { const c = fn(); if (typeof c === 'function') cleanups.push(c) }
  await new Promise(resolve => setImmediate(resolve))
  tree = render()

  const input = findNode(tree, n => n.type === 'input')
  assert.equal(input.props.type, 'password')
  assert.equal(input.props.autoComplete, 'new-password')
  assert.equal(input.props.value, '')
  const badge = findNode(tree, n => n.props?.['data-dsbs-key-state'])
  assert.equal(badge.props['data-dsbs-key-state'], 'unconfigured')

  // Simulate DOM input ref and typing secret.
  const domInput = {value:''}
  input.props.ref.current = domInput
  const canary = 'oc_fixture_ui_secret_123456'
  domInput.value = canary
  input.props.onChange({target:{value:canary}})
  tree = render()
  assert.equal(findNode(tree, n => n.type === 'input').props.value, canary)

  // Save -> clears draft & DOM input, invalidates quotaCache and checkQuota, never echoes secret.
  const form = findNode(tree, n => n.type === 'form')
  await form.props.onSubmit({preventDefault(){}})
  tree = render()
  assert.equal(findNode(tree, n => n.type === 'input').props.value, '')
  assert.equal(domInput.value, '')
  assert.equal(findNode(tree, n => n.props?.['data-dsbs-key-state']).props['data-dsbs-key-state'], 'configured')
  assert.equal(JSON.stringify(tree).includes(canary), false)
  assert.equal(invalidateNotified, 1)
  assert.deepEqual(quotaCache.data.services, [])
  await quotaCache.read()
  assert.equal(quotaCalls, 2)
  await checkQuota()
  assert.equal(checkCalls, 2)

  // Clear -> clears draft & invalidates caches again.
  domInput.value = 'temp_draft'
  findNode(tree, n => n.type === 'input').props.onChange({target:{value:'temp_draft'}})
  tree = render()
  await findNode(tree, n => n.props?.['data-dsbs-key-clear'] !== undefined).props.onClick()
  tree = render()
  assert.equal(findNode(tree, n => n.type === 'input').props.value, '')
  assert.equal(domInput.value, '')
  assert.equal(findNode(tree, n => n.props?.['data-dsbs-key-state']).props['data-dsbs-key-state'], 'unconfigured')
  assert.equal(invalidateNotified, 2)

  // Unmount -> wipes draft ref & DOM input immediately.
  domInput.value = 'unsaved_secret_on_unmount'
  findNode(tree, n => n.type === 'input').props.onChange({target:{value:'unsaved_secret_on_unmount'}})
  for (const cleanup of cleanups) cleanup()
  assert.equal(domInput.value, '')
})

test('v0.2.1 auto-discovery includes signed-in agents, excludes signed-out Grok, merges Go/Zen, marks Claude via OpenCode, collapses unsupported CLI and formats Beijing time', async () => {
  const { formatBeijingTime, formatCurrencyRail, normalizeQuota } = await import('../src/quota.js')
  const { quotaMark, renderBar } = await import('../src/view.js')

  // Beijing time formatting (Asia/Shanghai) with and without year, zero UTC.
  assert.equal(formatBeijingTime('2026-12-25T13:00:00.000Z'), '12-25 21:00 北京时间')
  assert.equal(formatBeijingTime('2027-01-01T00:00:00.000Z', { withYear: true }), '2027-01-01 08:00 北京时间')
  assert.equal(formatBeijingTime(null), '—')

  // Fixed-point 2-decimal currency formatting (no float precision drift).
  assert.equal(formatCurrencyRail('USD', '9.846937'), '$9.85')
  assert.equal(formatCurrencyRail('USD', '0'), '$0.00')
  assert.equal(formatCurrencyRail('USD', '-0'), '$0.00')
  assert.equal(formatCurrencyRail('USD', '9.999'), '$10.00')
  assert.equal(formatCurrencyRail('CNY', '12.3'), '¥12.30')

  const requestedQuotaRoutes = []
  let localAgentsCalls = 0, backendCheckCalls = 0, backendRefreshCalls = 0, clock = 1000
  const localAgentsPayload = {
    ok: true,
    value: {
      available: true,
      detected: [
        { route: 'local-codex-cli', name: 'Codex', signedIn: true, supportsQuota: true },
        { route: 'local-antigravity', name: 'Antigravity', signedIn: true, supportsQuota: true },
        { route: 'local-claude-code', name: 'Claude Code', signedIn: false, supportsQuota: true },
        { route: 'local-grok-cli', name: 'Grok CLI', signedIn: false, supportsQuota: true },
        { route: 'local-opencode', name: 'OpenCode', signedIn: true, supportsQuota: false },
        { route: 'local-gemini-cli', name: 'Gemini CLI', signedIn: true, supportsQuota: false },
      ],
      profiles: [
        { id: 'work', baseRoute: 'local-codex-cli', route: 'local-codex-cli@work', name: 'work', available: true, signedIn: true, supportsQuota: true },
      ],
      custom: [],
    },
  }
  const backendRows = [
    {
      provider: 'go', status: 'ok',
      windows: [
        { window: '5h', remainingPercent: 98, resetAt: '2026-12-25T13:00:00.000Z' },
        { window: 'weekly', remainingPercent: 95, resetAt: '2026-12-31T16:00:00.000Z' },
        { window: 'monthly', remainingPercent: 97, resetAt: '2027-01-24T16:00:00.000Z' },
      ],
      access: { startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2027-01-01T00:00:00.000Z' },
    },
    { provider: 'deepseek', status: 'unknown', reason: 'reference-unconfigured' },
    { provider: 'deepseek-account', status: 'unknown', reason: 'account-unsupported' },
    { provider: 'zen', status: 'ok', amounts: { currency: 'USD', balance: '9.846937', availableBalance: '9.846937', creditLimit: null } },
  ]
  const cache = createQuotaCache(
    async routes => {
      requestedQuotaRoutes.push(routes)
      return { ok: true, json: async () => ({ ok: true, value: { quotas: {
        'local-codex-cli': { status: 'ok', groups: [{ windows: [{ window: '5h', remainingFraction: 0.8 }] }] },
        'local-codex-cli@work': { status: 'ok', groups: [{ windows: [{ window: '5h', remainingFraction: 0.25 }] }] },
        'local-antigravity': { status: 'ok', groups: [{ label: 'Gemini', windows: [{ window: '5h', remainingFraction: 0.65, resetAt: '2026-12-25T14:00:00.000Z' }] }] },
      } } }) }
    },
    () => clock,
    undefined,
    {
      fetchLocalAgents: async () => { localAgentsCalls++; return { ok: true, json: async () => localAgentsPayload } },
      readBackend: async () => { backendCheckCalls++; return backendRows },
      refreshBackend: async () => { backendRefreshCalls++; return backendRows },
      readClaudeBilling: async () => ({ claudeViaOpenCode: true }),
    },
  )

  const first = await cache.read()
  assert.equal(first.status, 'loaded')
  assert.equal(localAgentsCalls, 1)
  assert.equal(backendCheckCalls, 1)
  assert.equal(backendRefreshCalls, 0)
  // Signed-out Grok and unsigned Claude are not queried for local-agent-quotas; signed-in Codex + @work + Antigravity are queried.
  assert.deepEqual(requestedQuotaRoutes, [['local-codex-cli', 'local-codex-cli@work', 'local-antigravity']])

  const ids = first.data.services.map(s => s.id)
  assert.deepEqual(ids, ['Codex', 'Antigravity', 'Claude', 'OpenCode Go', 'OpenCode Zen'])
  assert.equal(ids.includes('Grok'), false)
  assert.equal(ids.includes('DeepSeek'), false)
  assert.equal(ids.includes('deepseek-account'), false)

  // Lowest Codex profile = 25%, Antigravity = 65%, Go = 95%, Zen = $9.85, Claude is note-only (railEligible: false).
  assert.equal(first.data.services.find(s => s.id === 'Codex').percent, 25)
  assert.equal(first.data.services.find(s => s.id === 'Antigravity').percent, 65)
  assert.equal(first.data.services.find(s => s.id === 'OpenCode Go').percent, 95)
  assert.equal(first.data.services.find(s => s.id === 'OpenCode Zen').railText, '$9.85')
  const claude = first.data.services.find(s => s.id === 'Claude')
  assert.equal(claude.kind, 'note')
  assert.equal(claude.railEligible, false)
  assert.match(claude.note, /OpenCode/)

  // local-opencode merged away because OpenCode Go/Zen configured; Gemini CLI stays in unsupportedAgents.
  assert.deepEqual(first.data.unsupportedAgents.map(a => a.name), ['Gemini CLI'])

  // 3-minute (180s) throttle: within 180s auto read dedupes; manual force bypasses TTL and calls refreshBackend.
  clock += 179999
  assert.equal((await cache.read()).status, 'deduped')
  assert.equal(localAgentsCalls, 1)
  assert.equal(backendCheckCalls, 1)
  assert.equal(backendRefreshCalls, 0)

  const forced = await cache.read({ force: true })
  assert.equal(forced.status, 'loaded')
  assert.equal(localAgentsCalls, 2)
  assert.equal(backendRefreshCalls, 1)

  // Rail rendering & icon mark check: ONLY Grok gets 'GX'; Go/Zen/DeepSeek/custom never fall back to 'GX'.
  const h = (type, props, ...children) => ({ type, props: props ?? {}, children })
  const bar = renderBar(h, { quota: first.data, hiddenQuota: [] })
  const barJson = JSON.stringify(bar)
  assert.match(barJson, /Codex 25%/)
  assert.match(barJson, /Antigravity 65%/)
  assert.match(barJson, /Go 95%/)
  assert.match(barJson, /Zen \$9\.85/)
  assert.equal(barJson.includes('Claude'), false)
  assert.equal(barJson.includes('Gemini CLI'), false)
  assert.equal(barJson.includes('"GX"'), false)

  assert.equal(JSON.stringify(quotaMark(h, { id: 'Grok', name: 'Grok' })).includes('"GX"'), true)
  for (const svc of [
    { id: 'OpenCode Go', name: 'Go', logo: 'OpenCode Go' },
    { id: 'OpenCode Zen', name: 'Zen', logo: 'OpenCode Zen' },
    { id: 'DeepSeek', name: 'DeepSeek', logo: 'DeepSeek' },
    { id: 'Cursor', name: 'Cursor' },
  ]) {
    assert.equal(JSON.stringify(quotaMark(h, svc)).includes('"GX"'), false)
  }

  // Claude with Anthropic OAuth quota takes priority over OpenCode billing note.
  const oauth = normalizeQuota(
    { ok: true, value: { quotas: { 'local-claude-code': { status: 'ok', groups: [{ windows: [{ window: '5h', remainingFraction: 0.77 }] }] } } } },
    {
      localAgents: { ok: true, value: { detected: [{ route: 'local-claude-code', name: 'Claude Code', signedIn: true, supportsQuota: true }] } },
      claudeViaOpenCode: true,
    },
  )
  assert.equal(oauth.services[0].kind, 'percent')
  assert.equal(oauth.services[0].railEligible, true)
  assert.equal(oauth.services[0].percent, 77)
})

test('v0.2.1 detectClaudeViaOpenCode checks only URL hostname via injected reader and never returns secrets', async () => {
  const { detectClaudeViaOpenCode } = await import('../src/index.js')
  assert.equal(await detectClaudeViaOpenCode({ readText: async () => JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://opencode.ai/zen/v1', ANTHROPIC_AUTH_TOKEN: 'secret-never-returned' } }) }), true)
  assert.equal(await detectClaudeViaOpenCode({ readText: async () => JSON.stringify({ baseURL: 'https://api.opencode.ai/v1' }) }), true)
  assert.equal(await detectClaudeViaOpenCode({ readText: async () => JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' } }) }), false)
  assert.equal(await detectClaudeViaOpenCode({ readText: async () => JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://evil-opencode.ai.example.com' } }) }), false)
  assert.equal(await detectClaudeViaOpenCode({ readText: async () => 'not json' }), false)
  assert.equal(await detectClaudeViaOpenCode({ readText: async () => { throw new Error('ENOENT') } }), false)

  const host = fixtureHost({ claudeViaOpenCode: true })
  const svc = host.mount()
  assert.deepEqual(await svc.claudeBilling(), { claudeViaOpenCode: true })
  await assert.rejects(() => svc.claudeBilling('unexpected'), { code: 'invalid-input' })
})

test('v0.2.1 backend check respects 180s TTL and refresh bypasses settled cache with single-flight dedupe', async () => {
  let calls = 0, t = 1000
  const check = createBackendCheck({
    ttlMs: 180000,
    now: () => t,
    resolveCredential: async () => ({ reason: 'reference-unconfigured' }),
    fetchImpl: async () => { assert.fail('unconfigured must not fetch') },
  })
  const first = check()
  assert.equal(check(), first)
  await first
  t += 179999
  assert.equal(check(), first)
  const manual = check.refresh()
  assert.notEqual(manual, first)
  assert.equal(check.refresh(), manual)
  await manual
  t += 180000
  const expired = check()
  assert.notEqual(expired, manual)
  await expired
  assert.equal(calls, 0)
})

test('v0.2.1 local-agent-accounts boundRoutes discovers bound null-signIn agents, discards account metadata, forwards refresh on force only and never locks 180s empty cache on failure', async () => {
  const { extractBoundRoutes } = await import('../src/quota.js')

  // 1. extractBoundRoutes keeps ONLY route strings where refs.bots > 0 or refs.classic > 0, discarding accountLabel/configDir.
  const bound = extractBoundRoutes({
    ok: true,
    value: {
      accounts: [
        { route: 'local-cursor-cli', refs: { bots: 2, classic: 0 }, accountLabel: 'private-user@example.com', configDir: '/private/path' },
        { route: 'local-antigravity', refs: { bots: 0, classic: 1 }, accountLabel: 'private-ag@example.com' },
        { route: 'local-grok-cli', refs: { bots: 1, classic: 0 }, accountLabel: 'grok-signed-out' },
        { route: 'local-unused-cli', refs: { bots: 0, classic: 0 } },
      ],
    },
  })
  assert.deepEqual([...bound].sort(), ['local-antigravity', 'local-cursor-cli', 'local-grok-cli'])
  assert.equal(extractBoundRoutes(null).size, 0)

  // 2. Real fetch path verifies timeouts (15s/25s) and refresh:true ONLY when force:true.
  const oldFetch = globalThis.fetch
  const fetchLog = []
  let failPhase = true, clock = 1000
  try {
    globalThis.fetch = async (url, options) => {
      const body = JSON.parse(options.body)
      fetchLog.push({ url, endpoint: body.endpoint, payload: body.payload })
      if (failPhase) throw new Error('cold-start-timeout-fixture')
      if (body.endpoint === 'local-agents') {
        return { ok: true, json: async () => ({ ok: true, value: {
          available: true,
          detected: [
            // signedIn === null (e.g. ACP engine without sign-in check) + bound via local-agent-accounts -> INCLUDED!
            { route: 'local-antigravity', name: 'Antigravity', signedIn: null, supportsQuota: true },
            { route: 'local-cursor-cli', name: 'Cursor', signedIn: null, supportsQuota: false },
            // signedIn === false (explicitly signed out) -> EXCLUDED even if refs.bots > 0!
            { route: 'local-grok-cli', name: 'Grok CLI', signedIn: false, supportsQuota: true },
            // signedIn === null and NOT bound -> EXCLUDED!
            { route: 'local-unused-cli', name: 'Unused CLI', signedIn: null, supportsQuota: false },
          ],
          profiles: [],
          custom: [],
        } }) }
      }
      if (body.endpoint === 'local-agent-accounts') {
        return { ok: true, json: async () => ({ ok: true, value: {
          accounts: [
            { route: 'local-antigravity', refs: { bots: 1, classic: 0 }, accountLabel: 'secret-label-never-store', configDir: '/secret/dir' },
            { route: 'local-cursor-cli', refs: { bots: 0, classic: 1 }, accountLabel: 'secret-cursor' },
            { route: 'local-grok-cli', refs: { bots: 1, classic: 0 } },
          ],
        } }) }
      }
      if (body.endpoint === 'local-agent-quotas') {
        return { ok: true, json: async () => ({ ok: true, value: { quotas: {
          'local-antigravity': { status: 'ok', groups: [{ windows: [{ window: '5h', remainingFraction: 0.75 }] }] },
        } } }) }
      }
      throw new Error('unexpected endpoint: ' + body.endpoint)
    }

    const cache = createQuotaCache(undefined, () => clock, undefined, {
      useDiscovery: true,
      readBackend: async () => { if (failPhase) throw new Error('backend-down'); return [] },
      refreshBackend: async () => [],
      readClaudeBilling: async () => ({ claudeViaOpenCode: false }),
    })

    // Failure on cold start must NOT lock 180s empty cache!
    const failed = await cache.read()
    assert.equal(failed.status, 'empty')
    clock += 1000
    failPhase = false

    // Immediate retry within 1s succeeds (not deduped by 180s throttle!) and does NOT send refresh:true on auto read.
    const autoRead = await cache.read()
    assert.equal(autoRead.status, 'loaded')
    assert.deepEqual(autoRead.data.services.map(s => [s.id, s.percent]), [['Antigravity', 75]])
    assert.deepEqual(autoRead.data.unsupportedAgents.map(a => a.name), ['Cursor'])
    assert.equal(JSON.stringify(autoRead.data).includes('secret-label'), false)
    assert.equal(JSON.stringify(autoRead.data).includes('secret-cursor'), false)
    assert.equal(JSON.stringify(autoRead.data).includes('Grok'), false)
    assert.equal(JSON.stringify(autoRead.data).includes('Unused'), false)

    const autoQuotaCall = fetchLog.filter(x => x.endpoint === 'local-agent-quotas').at(-1)
    assert.deepEqual(autoQuotaCall.payload, { routes: ['local-antigravity'] })
    assert.equal('refresh' in autoQuotaCall.payload, false)

    // Within 180s, second auto read IS deduped (0 new fetches).
    const beforeDedupe = fetchLog.length
    clock += 5000
    assert.equal((await cache.read()).status, 'deduped')
    assert.equal(fetchLog.length, beforeDedupe)

    // Manual refresh (force: true) bypasses 180s AND forwards refresh: true to local-agent-quotas!
    const manualRead = await cache.read({ force: true })
    assert.equal(manualRead.status, 'loaded')
    const manualQuotaCall = fetchLog.filter(x => x.endpoint === 'local-agent-quotas').at(-1)
    assert.deepEqual(manualQuotaCall.payload, { routes: ['local-antigravity'], refresh: true })
  } finally {
    globalThis.fetch = oldFetch
  }
})

test('v0.2.1 cold-start local-agents or local-agent-quotas failures reset lastRead even when backend returns cloud rows, while healthy path keeps 180s throttle', async () => {
  const unconfiguredBackend = [
    { provider: 'go', status: 'unknown', reason: 'reference-unconfigured' },
    { provider: 'deepseek', status: 'unknown', reason: 'reference-unconfigured' },
    { provider: 'deepseek-account', status: 'unknown', reason: 'account-unsupported' },
    { provider: 'zen', status: 'unknown', reason: 'reference-unconfigured' },
  ]
  const configuredCloudBackend = [
    { provider: 'go', status: 'ok', windows: [{ window: '5h', remainingPercent: 90, resetAt: '2026-12-25T13:00:00.000Z' }] },
    { provider: 'deepseek', status: 'unknown', reason: 'reference-unconfigured' },
    { provider: 'deepseek-account', status: 'unknown', reason: 'account-unsupported' },
    { provider: 'zen', status: 'ok', amounts: { currency: 'USD', balance: '9.85', availableBalance: '9.85', creditLimit: null } },
  ]

  // Case 1: local-agents fails while backend returns 4-item unconfigured array -> must NOT lock 180s dedupe.
  let clock1 = 1000, agentsAttempts1 = 0, failAgents1 = true
  const cache1 = createQuotaCache(
    async () => ({ ok: true, json: async () => ({ ok: true, value: { quotas: {
      'local-codex-cli': { status: 'ok', groups: [{ windows: [{ window: '5h', remainingFraction: 0.8 }] }] },
    } } }) }),
    () => clock1,
    undefined,
    {
      fetchLocalAgents: async () => {
        agentsAttempts1++
        if (failAgents1) throw new Error('local-agents-timeout')
        return { ok: true, json: async () => ({ ok: true, value: {
          available: true,
          detected: [{ route: 'local-codex-cli', name: 'Codex', signedIn: true, supportsQuota: true }],
          profiles: [], custom: [],
        } }) }
      },
      fetchLocalAgentAccounts: async () => ({ ok: true, json: async () => ({ ok: true, value: { accounts: [] } }) }),
      readBackend: async () => unconfiguredBackend,
      readClaudeBilling: async () => ({ claudeViaOpenCode: false }),
    },
  )
  assert.equal((await cache1.read()).status, 'empty')
  assert.equal(agentsAttempts1, 1)
  clock1 += 1000
  failAgents1 = false
  const recovered1 = await cache1.read()
  assert.equal(recovered1.status, 'loaded')
  assert.equal(agentsAttempts1, 2)
  assert.deepEqual(recovered1.data.services.map(s => [s.id, s.percent]), [['Codex', 80]])
  // Once healthy, 180s throttle applies normally.
  clock1 += 60000
  assert.equal((await cache1.read()).status, 'deduped')
  assert.equal(agentsAttempts1, 2)

  // Case 2: local-agents succeeds and cloud Go/Zen has count > 0, but local-agent-quotas times out ->
  // preserves cloud Go/Zen display AND resets lastRead so next read retries immediately instead of locking Antigravity at — for 180s.
  let clock2 = 1000, quotaAttempts2 = 0, failQuota2 = true
  const cache2 = createQuotaCache(
    async () => {
      quotaAttempts2++
      if (failQuota2) throw new Error('agy-cold-start-timeout')
      return { ok: true, json: async () => ({ ok: true, value: { quotas: {
        'local-antigravity': { status: 'ok', groups: [{ windows: [{ window: '5h', remainingFraction: 0.65 }] }] },
      } } }) }
    },
    () => clock2,
    undefined,
    {
      fetchLocalAgents: async () => ({ ok: true, json: async () => ({ ok: true, value: {
        available: true,
        detected: [{ route: 'local-antigravity', name: 'Antigravity', signedIn: true, supportsQuota: true }],
        profiles: [], custom: [],
      } }) }),
      fetchLocalAgentAccounts: async () => ({ ok: true, json: async () => ({ ok: true, value: { accounts: [] } }) }),
      readBackend: async () => configuredCloudBackend,
      readClaudeBilling: async () => ({ claudeViaOpenCode: false }),
    },
  )
  const partial2 = await cache2.read()
  assert.equal(partial2.status, 'loaded')
  assert.equal(partial2.data.count, 2)
  assert.equal(partial2.data.services.find(s => s.id === 'OpenCode Go').percent, 90)
  assert.equal(partial2.data.services.find(s => s.id === 'OpenCode Zen').railText, '$9.85')
  assert.equal(partial2.data.services.find(s => s.id === 'Antigravity').percent, undefined)
  assert.equal(quotaAttempts2, 1)

  // Immediate retry within 2s is NOT deduped and recovers Antigravity.
  clock2 += 2000
  failQuota2 = false
  const recovered2 = await cache2.read()
  assert.equal(recovered2.status, 'loaded')
  assert.equal(quotaAttempts2, 2)
  assert.equal(recovered2.data.services.find(s => s.id === 'Antigravity').percent, 65)

  // Now healthy: within 180s is deduped cleanly.
  clock2 += 10000
  assert.equal((await cache2.read()).status, 'deduped')
  assert.equal(quotaAttempts2, 2)
})

test('v0.2.1 HTTP 200 ok:false local-agent-quotas envelope resets throttle in discovery and fallback branches', async () => {
  const configuredCloudBackend = [
    { provider: 'go', status: 'ok', windows: [{ window: '5h', remainingPercent: 90, resetAt: '2026-12-25T13:00:00.000Z' }] },
    { provider: 'deepseek', status: 'unknown', reason: 'reference-unconfigured' },
    { provider: 'deepseek-account', status: 'unknown', reason: 'account-unsupported' },
    { provider: 'zen', status: 'ok', amounts: { currency: 'USD', balance: '9.85', availableBalance: '9.85', creditLimit: null } },
  ]

  // Discovery branch: local-agent-quotas returns HTTP 200 with { ok: false, error: ... } while cloud rows exist.
  let clock1 = 1000, quotaAttempts1 = 0, returnBusinessError1 = true
  const cache1 = createQuotaCache(
    async () => {
      quotaAttempts1++
      if (returnBusinessError1) {
        return { ok: true, json: async () => ({ ok: false, error: { code: 'unavailable' } }) }
      }
      return { ok: true, json: async () => ({ ok: true, value: { quotas: {
        'local-antigravity': { status: 'ok', groups: [{ windows: [{ window: '5h', remainingFraction: 0.72 }] }] },
      } } }) }
    },
    () => clock1,
    undefined,
    {
      fetchLocalAgents: async () => ({ ok: true, json: async () => ({ ok: true, value: {
        available: true,
        detected: [{ route: 'local-antigravity', name: 'Antigravity', signedIn: true, supportsQuota: true }],
        profiles: [], custom: [],
      } }) }),
      fetchLocalAgentAccounts: async () => ({ ok: true, json: async () => ({ ok: true, value: { accounts: [] } }) }),
      readBackend: async () => configuredCloudBackend,
      readClaudeBilling: async () => ({ claudeViaOpenCode: false }),
    },
  )

  const partial1 = await cache1.read()
  assert.equal(partial1.status, 'loaded')
  assert.equal(partial1.data.count, 2)
  assert.equal(partial1.data.services.find(s => s.id === 'OpenCode Go').percent, 90)
  assert.equal(partial1.data.services.find(s => s.id === 'OpenCode Zen').railText, '$9.85')
  assert.equal(partial1.data.services.find(s => s.id === 'Antigravity').percent, undefined)
  assert.equal(quotaAttempts1, 1)

  // Immediate retry within 180s must NOT be deduped and recovers Antigravity once envelope is ok:true.
  clock1 += 2000
  returnBusinessError1 = false
  const recovered1 = await cache1.read()
  assert.equal(recovered1.status, 'loaded')
  assert.equal(quotaAttempts1, 2)
  assert.equal(recovered1.data.services.find(s => s.id === 'Antigravity').percent, 72)

  // Once healthy, 180s throttle applies normally.
  clock1 += 10000
  assert.equal((await cache1.read()).status, 'deduped')
  assert.equal(quotaAttempts1, 2)

  // Non-discovery fallback branch: HTTP 200 { ok: false } also resets lastRead even when backend rows exist.
  let clock2 = 1000, quotaAttempts2 = 0, returnBusinessError2 = true
  const cache2 = createQuotaCache(
    async () => {
      quotaAttempts2++
      if (returnBusinessError2) {
        return { ok: true, json: async () => ({ ok: false, error: { code: 'unavailable' } }) }
      }
      return { ok: true, json: async () => ({ ok: true, value: { quotas: {
        'local-codex-cli': { status: 'ok', groups: [{ windows: [{ window: '5h', remainingFraction: 0.88 }] }] },
      } } }) }
    },
    () => clock2,
    undefined,
    {
      readBackend: async () => configuredCloudBackend,
      readClaudeBilling: async () => ({ claudeViaOpenCode: false }),
    },
  )

  const partial2 = await cache2.read()
  assert.equal(partial2.status, 'loaded')
  assert.equal(partial2.data.services.find(s => s.id === 'OpenCode Go').percent, 90)
  assert.equal(partial2.data.services.find(s => s.id === 'Codex'), undefined)
  assert.equal(quotaAttempts2, 1)

  clock2 += 2000
  returnBusinessError2 = false
  const recovered2 = await cache2.read()
  assert.equal(recovered2.status, 'loaded')
  assert.equal(quotaAttempts2, 2)
  assert.equal(recovered2.data.services.find(s => s.id === 'Codex').percent, 88)

  clock2 += 10000
  assert.equal((await cache2.read()).status, 'deduped')
  assert.equal(quotaAttempts2, 2)
})

test('v0.2.2 update client validates endpoints, semver three-way verification, error mapping and restart gating', async () => {
  const {
    isValidMarketEndpoint,
    normalizeCapabilities,
    compareSemver,
    verifyUpdatedVersion,
    canShowRestartButton,
    formatMarketError,
    allowMarketForceUpdate,
    describeMarketProgress,
    createMarketUpdateClient,
  } = await import('../src/update.js')

  // Endpoint whitelist: strictly /dsh-market/api/v1/ same-origin relative path without traversal.
  assert.equal(isValidMarketEndpoint('/dsh-market/api/v1/updates'), true)
  assert.equal(isValidMarketEndpoint('/dsh-market/api/v1/operations'), true)
  assert.equal(isValidMarketEndpoint('/dsh-market/update'), false)
  assert.equal(isValidMarketEndpoint('/dsh-market/restart'), false)
  assert.equal(isValidMarketEndpoint('/dsh-market/api/v1/../update'), false)
  assert.equal(isValidMarketEndpoint('https://example.invalid/dsh-market/api/v1/updates'), false)
  assert.equal(isValidMarketEndpoint(''), false)

  // Capabilities normalization: accepts beta & stable, respects restart.supported regardless of runtime.
  const baseCaps = {
    schema: 'dsh-market/update-api/v1',
    apiVersion: 1,
    stability: 'beta',
    runtime: 'web',
    features: { check: true, update: true, progress: true, rollback: true, restart: true },
    restart: { supported: false, managedBy: 'desktop-host' },
    endpoints: {
      updates: '/dsh-market/api/v1/updates',
      operations: '/dsh-market/api/v1/operations',
      rollback: '/dsh-market/api/v1/rollback',
      restart: '/dsh-market/api/v1/restart',
    },
  }
  const desktopCaps = normalizeCapabilities(baseCaps)
  assert.equal(desktopCaps.ok, true)
  assert.equal(desktopCaps.restartSupported, false)
  assert.equal(desktopCaps.endpoints.restart, null)
  assert.equal(canShowRestartButton(desktopCaps, 'succeeded', true, false), false)

  const webCaps = normalizeCapabilities({ ...baseCaps, stability: 'stable', restart: { supported: true, managedBy: 'market' } })
  assert.equal(webCaps.ok, true)
  assert.equal(webCaps.restartSupported, true)
  assert.equal(canShowRestartButton(webCaps, 'succeeded', true, false), true)
  assert.equal(canShowRestartButton(webCaps, 'rolled-back', true, false), true)
  assert.equal(canShowRestartButton(webCaps, 'succeeded', false, false), false)
  assert.equal(canShowRestartButton(webCaps, 'failed', true, false), false)
  assert.equal(canShowRestartButton(webCaps, 'succeeded', true, true), false)

  // Bad schema / version / endpoints degrade cleanly.
  assert.equal(normalizeCapabilities({ ...baseCaps, schema: 'wrong' }).ok, false)
  assert.equal(normalizeCapabilities({ ...baseCaps, apiVersion: 2 }).ok, false)
  assert.equal(normalizeCapabilities({ ...baseCaps, features: { check: false, update: true } }).ok, false)
  assert.equal(normalizeCapabilities({ ...baseCaps, endpoints: { ...baseCaps.endpoints, updates: '/dsh-market/update' } }).ok, false)

  // Semver comparison and 3-way verification.
  assert.equal(compareSemver('0.2.2', '0.2.3'), -1)
  assert.equal(compareSemver('0.2.3', '0.2.2'), 1)
  assert.equal(compareSemver('0.2.2-beta.1', '0.2.2'), -1)
  assert.equal(compareSemver('0.2.2', '0.2.2'), 0)
  assert.deepEqual(verifyUpdatedVersion('0.2.2', '0.2.3', '0.2.3'), { ok: true, installedVersion: '0.2.3' })
  assert.deepEqual(verifyUpdatedVersion('0.2.2', '0.2.3', '0.2.4'), { ok: true, installedVersion: '0.2.4' })
  assert.deepEqual(verifyUpdatedVersion('0.2.2', '0.2.3', '0.2.1'), { ok: false, code: 'DOWNGRADE_DETECTED' })
  assert.deepEqual(verifyUpdatedVersion('0.2.2', '0.2.3', '0.2.2'), { ok: false, code: 'RESOLVED_VERSION_MISMATCH' })
  assert.deepEqual(verifyUpdatedVersion('0.2.2', '0.2.3', ''), { ok: false, code: 'VERSION_VERIFY_FAILED' })

  // Error sanitization & force-update whitelist.
  assert.equal(allowMarketForceUpdate('RELEASE_TOO_FRESH'), true)
  assert.equal(allowMarketForceUpdate('VERSION_UNCHANGED'), true)
  assert.equal(allowMarketForceUpdate('OPERATION_BUSY'), false)
  assert.equal(formatMarketError('OPERATION_BUSY').includes('其他任务'), true)
  assert.equal(formatMarketError('CUSTOM_CODE').includes('CUSTOM_CODE'), true)
  assert.equal(formatMarketError('bad/stderr /secret/path').includes('secret'), false)

  // Progress description covers queued/agents, determinate percent, null percent and verifying phase.
  assert.match(describeMarketProgress({ state: 'queued', wait: { reason: 'agents', activeCount: 2 } }).label, /2 个活跃任务/)
  assert.deepEqual(describeMarketProgress({ state: 'running', progress: { phase: 'verifying', percent: null } }),
    { mode: 'verifying', percent: null, label: '正在校验已安装版本…' })
  assert.deepEqual(describeMarketProgress({ state: 'running', progress: { phase: 'downloading', percent: 55.6 } }),
    { mode: 'determinate', percent: 56, label: '正在下载更新… 56%' })
  assert.deepEqual(describeMarketProgress({ state: 'running', progress: { phase: 'installing', percent: null } }),
    { mode: 'indeterminate', percent: null, label: '正在安装更新…' })

  // Client calls only capabilities.endpoints paths and respects poll timeout.
  const called = []
  let clock = 0
  const timers = []
  const client = createMarketUpdateClient({
    now: () => clock,
    pollIntervalMs: 1000,
    pollTimeoutMs: 2500,
    schedule: fn => { const id = timers.length + 1; timers.push({ id, fn, cleared: false }); return id },
    cancelSchedule: id => { const t = timers.find(x => x.id === id); if (t) t.cleared = true },
    fetchImpl: async (path, opts) => {
      called.push([opts.method, path, opts.body])
      if (path.startsWith('/dsh-market/api/v1/operations')) {
        return { ok: true, status: 200, json: async () => ({
          schema: 'dsh-market/update-api/v1',
          operation: { operationId: 'op-1', state: 'running', progress: { phase: 'installing', percent: 40 } },
        }) }
      }
      return { ok: false, status: 404, json: async () => ({ error: 'not found' }) }
    },
  })
  const notManaged = await client.checkUpdate(webCaps)
  assert.deepEqual(notManaged, { ok: false, degraded: true, reason: 'not-managed' })
  assert.equal(called[0][1], '/dsh-market/api/v1/updates?name=dsbot-status-bar&force=1')

  let timeoutErr = null, progressUpdates = 0
  client.pollOperation(webCaps, 'op-1', {
    onUpdate: () => { progressUpdates++ },
    onError: err => { timeoutErr = err },
  })
  clock = 1000
  await timers[0].fn()
  assert.equal(progressUpdates, 1)
  clock = 3000
  await timers[1].fn()
  assert.equal(timeoutErr.code, 'UPDATE_TIMEOUT')
  assert.equal(timeoutErr.retryable, true)
})

test('v0.2.2 settings update card drives 8-state machine, 3-way verify, rollback, force-update, restart gating, quiet degrade and unmount cleanup', async () => {
  const { createSettingsSection } = await import('../src/settings.js')

  function mountSettings(updateClient, pluginVersion = '0.2.2') {
    const states = [], refs = []
    let effects = [], cleanups = [], stateIdx = 0, refIdx = 0
    const mockReact = {
      createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
      useState: init => {
        const i = stateIdx++
        if (!(i in states)) states[i] = typeof init === 'function' ? init() : init
        return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next }]
      },
      useRef: init => {
        const i = refIdx++
        if (!(i in refs)) refs[i] = { current: init }
        return refs[i]
      },
      useEffect: fn => { effects.push(fn) },
    }
    const Component = createSettingsSection(mockReact, {
      pluginVersion,
      updateClient,
      readStatus: async () => ({ ok: true, configured: true }),
      saveKey: async () => ({ ok: true, configured: true }),
      clearKey: async () => ({ ok: true, configured: false }),
    })
    const render = () => { stateIdx = 0; refIdx = 0; effects = []; return Component() }
    const find = (tree, pred) => {
      if (!tree || typeof tree !== 'object') return null
      if (pred(tree)) return tree
      for (const child of tree.children ?? []) {
        const hit = find(child, pred)
        if (hit) return hit
      }
      return null
    }
    const findAll = (tree, pred, out = []) => {
      if (!tree || typeof tree !== 'object') return out
      if (pred(tree)) out.push(tree)
      for (const child of tree.children ?? []) findAll(child, pred, out)
      return out
    }
    let tree = render()
    for (const fn of effects) { const c = fn(); if (typeof c === 'function') cleanups.push(c) }
    const tick = async () => { await new Promise(r => setImmediate(r)); tree = render(); return tree }
    const unmount = () => { for (const c of cleanups) c(); cleanups = [] }
    return { get tree() { return tree }, render, find, findAll, tick, unmount }
  }

  const caps = restartSupported => ({
    ok: true,
    stability: 'beta',
    features: { check: true, update: true, progress: true, rollback: true, restart: restartSupported },
    restartSupported,
    endpoints: {
      updates: '/dsh-market/api/v1/updates',
      operations: '/dsh-market/api/v1/operations',
      rollback: '/dsh-market/api/v1/rollback',
      restart: restartSupported ? '/dsh-market/api/v1/restart' : null,
    },
  })

  // 1. Quiet degradation when dshmarket is unavailable: zero buttons, neutral tone, no error tone.
  {
    const h = mountSettings({ probeCapabilities: async () => ({ ok: false, reason: 'unavailable' }) })
    await h.tick()
    const card = h.find(h.tree, n => n.props?.['data-dsbs-update-card'] !== undefined)
    assert.equal(card.props['data-dsbs-update-state'], 'degraded')
    assert.equal(h.findAll(card, n => n.type === 'button').length, 0)
    const notice = h.find(card, n => n.props?.['data-dsbs-update-notice'] !== undefined)
    assert.equal(notice.props['data-dsbs-tone'], 'neutral')
    assert.match(notice.children.join(''), /插件详情页或插件市场/)
    assert.match(JSON.stringify(card), /当前版本 v0\.2\.2/)
    // OpenCode Key card coexists cleanly.
    assert.ok(h.find(h.tree, n => n.type === 'form'))
    h.unmount()
  }

  // 2. Full happy path: idle -> available -> updating (percent -> verifying) -> succeeded -> restart (supported=true vs false).
  for (const restartSupported of [true, false]) {
    let pollHandlers = null, restartCalls = 0
    const h = mountSettings({
      probeCapabilities: async () => caps(restartSupported),
      checkUpdate: async () => ({ ok: true, installedVersion: '0.2.2', latestVersion: '0.2.3', updateAvailable: true }),
      startUpdate: async () => ({ ok: true, operation: {
        operationId: 'op-happy', state: 'running', beforeVersion: '0.2.2',
        progress: { phase: 'downloading', percent: 45 },
      } }),
      pollOperation: (_c, _id, handlers) => { pollHandlers = handlers; return () => {} },
      restart: async () => { restartCalls++; return { ok: true } },
    })
    await h.tick()
    const cardIdle = h.find(h.tree, n => n.props?.['data-dsbs-update-card'] !== undefined)
    assert.equal(cardIdle.props['data-dsbs-update-state'], 'idle')
    // All buttons inside update card must have type="button" (never submit).
    for (const btn of h.findAll(cardIdle, n => n.type === 'button')) assert.equal(btn.props.type, 'button')

    await h.find(h.tree, n => n.props?.['data-dsbs-update-check'] !== undefined).props.onClick()
    await h.tick()
    assert.equal(h.find(h.tree, n => n.props?.['data-dsbs-update-card'] !== undefined).props['data-dsbs-update-state'], 'available')
    assert.equal(h.find(h.tree, n => n.props?.['data-dsbs-update-target'])?.props['data-dsbs-update-target'], '0.2.3')

    await h.find(h.tree, n => n.props?.['data-dsbs-update-start'] !== undefined).props.onClick()
    await h.tick()
    let card = h.find(h.tree, n => n.props?.['data-dsbs-update-card'] !== undefined)
    assert.equal(card.props['data-dsbs-update-state'], 'updating')
    assert.equal(h.find(card, n => n.props?.['data-dsbs-progress-mode'])?.props['data-dsbs-progress-mode'], 'determinate')

    pollHandlers.onUpdate({ operationId: 'op-happy', state: 'running', progress: { phase: 'verifying', percent: null } })
    await h.tick()
    card = h.find(h.tree, n => n.props?.['data-dsbs-update-card'] !== undefined)
    assert.equal(h.find(card, n => n.props?.['data-dsbs-progress-mode'])?.props['data-dsbs-progress-mode'], 'verifying')

    pollHandlers.onDone({
      operationId: 'op-happy', state: 'succeeded', beforeVersion: '0.2.2', installedVersion: '0.2.3',
      outcome: { restartRequired: true, refreshRequired: false, rollback: { available: true } },
    })
    await h.tick()
    card = h.find(h.tree, n => n.props?.['data-dsbs-update-card'] !== undefined)
    assert.equal(card.props['data-dsbs-update-state'], 'succeeded')
    const restartBtn = h.find(card, n => n.props?.['data-dsbs-update-restart'] !== undefined)
    assert.equal(Boolean(restartBtn), restartSupported)
    if (restartSupported) {
      await restartBtn.props.onClick()
      await h.tick()
      assert.equal(restartCalls, 1)
      assert.equal(h.find(h.tree, n => n.props?.['data-dsbs-update-restart'] !== undefined).props.disabled, true)
    } else {
      const notice = h.find(card, n => n.props?.['data-dsbs-update-notice'] !== undefined)
      assert.match(notice.children.join(''), /请重启客户端或宿主服务后生效/)
    }
    h.unmount()
  }

  // 3. 3-way version verification blocks misleading restart if installedVersion < targetVersion.
  {
    const h = mountSettings({
      probeCapabilities: async () => caps(true),
      checkUpdate: async () => ({ ok: true, installedVersion: '0.2.2', latestVersion: '0.2.3', updateAvailable: true }),
      startUpdate: async () => ({ ok: true, operation: {
        operationId: 'op-mismatch', state: 'succeeded', beforeVersion: '0.2.2', installedVersion: '0.2.2',
        outcome: { restartRequired: true, refreshRequired: false, rollback: { available: true } },
      } }),
    })
    await h.tick()
    await h.find(h.tree, n => n.props?.['data-dsbs-update-check'] !== undefined).props.onClick()
    await h.tick()
    await h.find(h.tree, n => n.props?.['data-dsbs-update-start'] !== undefined).props.onClick()
    await h.tick()
    const card = h.find(h.tree, n => n.props?.['data-dsbs-update-card'] !== undefined)
    assert.equal(card.props['data-dsbs-update-state'], 'failed')
    assert.equal(h.find(card, n => n.props?.['data-dsbs-update-restart'] !== undefined), null)
    assert.ok(h.find(card, n => n.props?.['data-dsbs-update-rollback'] !== undefined))
    h.unmount()
  }

  // 4. Failed with RELEASE_TOO_FRESH shows force button, never renders raw failure.message, and rollback transitions to rolled-back.
  {
    const startCalls = []
    let rollbackCalls = 0
    const h = mountSettings({
      probeCapabilities: async () => caps(true),
      checkUpdate: async () => ({ ok: true, installedVersion: '0.2.2', latestVersion: '0.2.3', updateAvailable: true }),
      startUpdate: async (_c, opts) => {
        startCalls.push(opts.force)
        return { ok: true, operation: {
          operationId: 'op-fresh', state: 'failed', beforeVersion: '0.2.2',
          failure: { code: 'RELEASE_TOO_FRESH', message: 'PRIVATE_STDERR_PATH_NEVER_SHOW', retryable: true },
          outcome: { restartRequired: false, refreshRequired: false, rollback: { available: true } },
        } }
      },
      rollback: async () => {
        rollbackCalls++
        return { ok: true, operation: {
          operationId: 'op-fresh', state: 'rolled-back', beforeVersion: '0.2.2', installedVersion: '0.2.2',
          outcome: { restartRequired: true, rollback: { available: false, state: 'succeeded' } },
        } }
      },
    })
    await h.tick()
    await h.find(h.tree, n => n.props?.['data-dsbs-update-check'] !== undefined).props.onClick()
    await h.tick()
    await h.find(h.tree, n => n.props?.['data-dsbs-update-start'] !== undefined).props.onClick()
    await h.tick()
    let card = h.find(h.tree, n => n.props?.['data-dsbs-update-card'] !== undefined)
    assert.equal(card.props['data-dsbs-update-state'], 'failed')
    assert.equal(JSON.stringify(card).includes('PRIVATE_STDERR_PATH_NEVER_SHOW'), false)
    const forceBtn = h.find(card, n => n.props?.['data-dsbs-update-force'] !== undefined)
    assert.ok(forceBtn)
    await forceBtn.props.onClick()
    await h.tick()
    assert.deepEqual(startCalls, [false, true])

    await h.find(h.tree, n => n.props?.['data-dsbs-update-rollback'] !== undefined).props.onClick()
    await h.tick()
    assert.equal(rollbackCalls, 1)
    card = h.find(h.tree, n => n.props?.['data-dsbs-update-card'] !== undefined)
    assert.equal(card.props['data-dsbs-update-state'], 'rolled-back')
    assert.ok(h.find(card, n => n.props?.['data-dsbs-update-restart'] !== undefined))
    h.unmount()
  }

  // 5. Unmount immediately stops polling and aborts active signal.
  {
    let pollStopped = false, seenSignal = null
    const h = mountSettings({
      probeCapabilities: async () => caps(true),
      checkUpdate: async () => ({ ok: true, installedVersion: '0.2.2', latestVersion: '0.2.3', updateAvailable: true }),
      startUpdate: async (_c, opts) => {
        seenSignal = opts.signal
        return { ok: true, operation: { operationId: 'op-unmount', state: 'running', progress: { percent: 10 } } }
      },
      pollOperation: () => () => { pollStopped = true },
    })
    await h.tick()
    await h.find(h.tree, n => n.props?.['data-dsbs-update-check'] !== undefined).props.onClick()
    await h.tick()
    await h.find(h.tree, n => n.props?.['data-dsbs-update-start'] !== undefined).props.onClick()
    await h.tick()
    assert.equal(pollStopped, false)
    assert.equal(seenSignal.aborted, false)
    h.unmount()
    assert.equal(pollStopped, true)
    assert.equal(seenSignal.aborted, true)
  }
})

test('v0.2.2 OpenCode official logo merges Go and Zen with low short horizontal separator across all 4 visibility combinations', async () => {
  const { quotaLogos, normalizeQuota } = await import('../src/quota.js')
  const { renderBar, quotaMark } = await import('../src/view.js')

  const officialPath = 'M22 24H2V0h20zM17 4.8H7v14.4h10z'
  const logoDump = JSON.stringify(quotaLogos)
  assert.equal(logoDump.includes('#10b981'), false)
  assert.equal(logoDump.includes('#6366f1'), false)
  assert.deepEqual(quotaLogos['OpenCode'], { kind: 'path', d: officialPath, hex: '000000', title: 'OpenCode' })
  assert.equal(quotaLogos['OpenCode Go'], quotaLogos['OpenCode'])
  assert.equal(quotaLogos['OpenCode Zen'], quotaLogos['OpenCode'])

  const h = (type, props, ...children) => ({ type, props: props ?? {}, children })
  const findAll = (tree, pred, out = []) => {
    if (!tree || typeof tree !== 'object') return out
    if (pred(tree)) out.push(tree)
    for (const child of tree.children ?? []) findAll(child, pred, out)
    return out
  }

  const ocMark = quotaMark(h, 'OpenCode')
  assert.equal(ocMark.type, 'svg')
  assert.equal(ocMark.props.viewBox, '0 0 64 64')
  assert.equal(findAll(ocMark, n => n.type === 'rect')[0].props.fill, '#fff')
  const ocPath = findAll(ocMark, n => n.type === 'path')[0]
  assert.equal(ocPath.props.d, officialPath)
  assert.equal(ocPath.props.fill, '#000000')

  const quota = normalizeQuota(
    { ok: true, value: { quotas: {
      'local-codex-cli': { status: 'ok', groups: [{ windows: [{ window: '5h', remainingFraction: 0.62 }] }] },
      'local-antigravity': { status: 'ok', groups: [{ windows: [{ window: '5h', remainingFraction: 0.42 }] }] },
    } } },
    {
      localAgents: { ok: true, value: { available: true, detected: [
        { route: 'local-codex-cli', name: 'Codex', signedIn: true, supportsQuota: true },
        { route: 'local-antigravity', name: 'Antigravity', signedIn: true, supportsQuota: true },
      ], profiles: [], custom: [] } },
      backendRows: [
        { provider: 'go', status: 'ok', windows: [{ window: 'weekly', remainingPercent: 95, resetAt: '2026-12-31T16:00:00.000Z' }] },
        { provider: 'zen', status: 'ok', amounts: { currency: 'USD', balance: '9.846937', availableBalance: '9.846937', creditLimit: null } },
      ],
    },
  )
  assert.equal(quota.services.find(s => s.id === 'OpenCode Go').groupKey, 'OpenCode')
  assert.equal(quota.services.find(s => s.id === 'OpenCode Zen').groupKey, 'OpenCode')

  // 1. Both Go and Zen visible -> 1 group container, 1 official SVG, 1 separator, 2 items, narrow count = 4.
  const bothTree = renderBar(h, { quota, hiddenQuota: [] })
  const bothGroups = findAll(bothTree, n => n.props?.['data-dsbs-quota-group'] === 'opencode')
  assert.equal(bothGroups.length, 1)
  assert.equal(findAll(bothGroups[0], n => n.type === 'svg').length, 1)
  assert.equal(findAll(bothGroups[0], n => n.type === 'path')[0].props.d, officialPath)
  const bothSeps = findAll(bothGroups[0], n => n.props?.className === 'dsbs-quota-oc-sep')
  assert.equal(bothSeps.length, 1)
  assert.equal(bothSeps[0].props['aria-hidden'], 'true')
  assert.deepEqual(findAll(bothGroups[0], n => n.props?.className === 'dsbs-quota-oc-item').map(n => n.children.join('')), ['Go 95%', 'Zen $9.85'])
  assert.equal(findAll(bothTree, n => n.props?.className === 'dsbs-quota-narrow')[0].children.join(''), '额度 · 4 ▾')

  // 2. Only Go visible -> 1 group container, 1 SVG, 0 separator, narrow count = 3.
  const onlyGo = renderBar(h, { quota, hiddenQuota: ['OpenCode Zen'] })
  const goGroups = findAll(onlyGo, n => n.props?.['data-dsbs-quota-group'] === 'opencode')
  assert.equal(goGroups.length, 1)
  assert.equal(findAll(goGroups[0], n => n.type === 'svg').length, 1)
  assert.equal(findAll(goGroups[0], n => n.props?.className === 'dsbs-quota-oc-sep').length, 0)
  assert.deepEqual(findAll(goGroups[0], n => n.props?.className === 'dsbs-quota-oc-item').map(n => n.children.join('')), ['Go 95%'])
  assert.equal(findAll(onlyGo, n => n.props?.className === 'dsbs-quota-narrow')[0].children.join(''), '额度 · 3 ▾')

  // 3. Only Zen visible -> 1 group container, 1 SVG, 0 separator, narrow count = 3.
  const onlyZen = renderBar(h, { quota, hiddenQuota: ['OpenCode Go'] })
  const zenGroups = findAll(onlyZen, n => n.props?.['data-dsbs-quota-group'] === 'opencode')
  assert.equal(zenGroups.length, 1)
  assert.equal(findAll(zenGroups[0], n => n.type === 'svg').length, 1)
  assert.equal(findAll(zenGroups[0], n => n.props?.className === 'dsbs-quota-oc-sep').length, 0)
  assert.deepEqual(findAll(zenGroups[0], n => n.props?.className === 'dsbs-quota-oc-item').map(n => n.children.join('')), ['Zen $9.85'])
  assert.equal(findAll(onlyZen, n => n.props?.className === 'dsbs-quota-narrow')[0].children.join(''), '额度 · 3 ▾')

  // 4. Both hidden -> 0 group containers, 0 separator, narrow count = 2.
  const noneOc = renderBar(h, { quota, hiddenQuota: ['OpenCode Go', 'OpenCode Zen'] })
  assert.equal(findAll(noneOc, n => n.props?.['data-dsbs-quota-group'] === 'opencode').length, 0)
  assert.equal(findAll(noneOc, n => n.props?.className === 'dsbs-quota-oc-sep').length, 0)
  assert.equal(findAll(noneOc, n => n.props?.className === 'dsbs-quota-narrow')[0].children.join(''), '额度 · 2 ▾')
})
