import { registerHooks } from 'node:module'
const hook = registerHooks({
  resolve(specifier, context, next) {
    const source = {
      '@deepseek-ai/dsh-credentials': 'export const credentialRef = name => ({name})',
      '@deepseek-ai/dsh-typert-protocol': `
        export class TypertRemoteService { constructor(ctx) { ctx.register(this) } }
        export const Remote = () => () => {}
      `,
    }[specifier]
    return source ? {shortCircuit:true,url:'data:text/javascript,' + encodeURIComponent(source)}
      : next(specifier,context)
  },
})
let apply
try { ({apply} = await import('../src/index.js')) } finally { hook.deregister() }

export function fixtureHost({go = {}, usage = {configured:false}, deepseek = {}, missingService, getOverride, claudeViaOpenCode = false} = {}) {
  const calls = {describe:[], resolve:[], fetch:[]}
  const writes = {set:[], unset:[]}
  const store = new Map()
  if (usage.configured !== false) store.set('DSBOT_OPENCODE_USAGE_KEY', 'synthetic-fixture')
  const list = [
    {provider:'opencode',settingsNs:'models',settingsPath:['other']},
    {provider:'opencode-go',settingsNs:'models',settingsPath:['go'],defaultBaseURL:'https://opencode.ai/zen/go/v1'},
    {provider:'deepseek-official',settingsNs:'models',settingsPath:['ds']},
  ]
  const profiles = {
    other:{apiKeyEnv:'OTHER_FIXTURE',baseURL:'https://opencode.ai/zen/v1'},
    go:{apiKeyEnv:'GO_FIXTURE',...go.profile}, ds:{apiKeyEnv:'DS_FIXTURE',...deepseek.profile},
  }
  const target = ref => ref === 'DSBOT_OPENCODE_USAGE_KEY' ? usage : ref === 'DS_FIXTURE' ? deepseek : {configured:false}
  const services = {
    llm:{listConfigurableProviders:() => list},
    settings:{describe(options) {
      if (options?.redactSecrets !== true) throw Error('redaction required')
      return [{ns:'models',value:profiles}]
    }},
    credentials:{
      async describe(ref) {
        calls.describe.push(ref)
        const item = target(ref)
        if (item.description) return item.description()
        if (ref === 'DSBOT_OPENCODE_USAGE_KEY') {
          const has = store.has(ref)
          return has
            ? {configured:true, source:'file', writable:true, masked:'oc_fix••••••••ture'}
            : {configured:false, writable:true}
        }
        return {configured:item.configured ?? true}
      },
      async resolve(ref) {
        calls.resolve.push(ref)
        const item = target(ref)
        if (item.resolution) return item.resolution()
        if (ref === 'DSBOT_OPENCODE_USAGE_KEY') {
          return store.has(ref) ? {value:store.get(ref), source:'file'} : undefined
        }
        return {value:'synthetic-fixture'}
      },
      async set(ref, value) {
        writes.set.push([ref, value])
        if (usage.onSet) return usage.onSet(ref, value)
        store.set(ref, value)
      },
      async unset(ref) {
        writes.unset.push(ref)
        if (usage.onUnset) return usage.onUnset(ref)
        store.delete(ref)
      },
    },
    launchEnvironment:{get:getOverride ?? (() => undefined)},
  }
  let service
  function mount() {
    if (!service) {
      apply(
        {register(value) { service = value }, get:name => name === missingService ? undefined : services[name]},
        {detectClaudeViaOpenCode: async () => claudeViaOpenCode},
      )
    }
    return service
  }
  return {calls, writes, list, profiles, services, store, mount, async check() {
    const saved = globalThis.fetch
    try {
      globalThis.fetch = async (url, options) => {
        const expectedAuth = 'Bearer ' + (store.get('DSBOT_OPENCODE_USAGE_KEY') ?? 'synthetic-fixture')
        const expectedDs = 'Bearer synthetic-fixture'
        calls.fetch.push([url, options.redirect,
          options.headers.authorization === (url.includes('deepseek.com') ? expectedDs : expectedAuth)])
        if (url === 'https://api.deepseek.com/user/balance') return {ok:true,json:async () => ({
          balance_infos:[{currency:'USD',total_balance:'2.50',granted_balance:'1.00',topped_up_balance:'1.50'}],
        })}
        if (url === 'https://opencode.ai/console/api/go/status') return {ok:true,json:async () => ({
          access:{meters:Object.fromEntries(['fiveHour','week','month'].map(window => [window,
            {usedMicroCents:'24',limitMicroCents:'100',resetsAt:'2026-12-25T00:00:00Z'}]))},
        })}
        if (url === 'https://opencode.ai/console/api/billing/status') return {ok:true,json:async () => ({
          balanceMicroCents:'200000000',availableMicroCents:'100000000',creditLimitMicroCents:'300000000',
        })}
        throw Error('unexpected fixture endpoint')
      }
      return await mount().check()
    } finally { globalThis.fetch = saved }
  }}
}
