import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { createBackendCheck } from './backend-quota.mjs'

const openCodeUsageRef = 'DSBOT_OPENCODE_USAGE_KEY'
const maxSecretLength = 512
const deepSeekRoute = {provider:'deepseek-official', origin:'https://api.deepseek.com',
  defaultBaseURL:'https://api.deepseek.com/anthropic', override:'DEEPSEEK_BASE_URL'}
const code = reason => ({reason})
const fail = reason => Object.assign(new Error(reason), {code:reason})
const validRef = value => typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value)
const isEmptyPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  && Reflect.ownKeys(value).length === 0
const assertNoExtraArgs = args => {
  if (args.length === 0) return
  if (args.length === 1 && isEmptyPlainObject(args[0])) return
  throw fail('invalid-input')
}
const validSecretInput = value => typeof value === 'string'
  && value.length > 0 && value.length <= maxSecretLength
  && !/[\s\u0000-\u001F\u007F-\u009F\u2028\u2029]/.test(value)

function officialURL(value, route) {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.origin === route.origin && !url.username && !url.password && !url.search && !url.hash
  } catch { return false }
}

function isOpenCodeHost(value) {
  if (typeof value !== 'string' || !value.trim()) return false
  try {
    const host = new URL(value.trim()).hostname.toLowerCase()
    return host === 'opencode.ai' || host.endsWith('.opencode.ai')
  } catch { return false }
}

// Read-only domain check on Claude Code settings; never reads or returns keys, tokens or paths.
export async function detectClaudeViaOpenCode({ readText } = {}) {
  try {
    const raw = typeof readText === 'function'
      ? await readText()
      : await readFile(join(homedir(), '.claude', 'settings.json'), 'utf8')
    if (typeof raw !== 'string' || !raw.trim()) return false
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false
    const env = parsed.env && typeof parsed.env === 'object' && !Array.isArray(parsed.env) ? parsed.env : {}
    const candidates = [
      env.ANTHROPIC_BASE_URL, env.ANTHROPIC_API_URL,
      parsed.baseURL, parsed.baseUrl, parsed.apiUrl,
    ]
    return candidates.some(isOpenCodeHost)
  } catch {
    return false
  }
}

async function readReference(credentials, ref, signal) {
  const info = await credentials.describe(ref)
  if (typeof info?.configured !== 'boolean') return code('invalid-result')
  if (!info.configured) return code('reference-unconfigured')
  if (signal.aborted) return code('resolve-failed')
  return {value:(await credentials.resolve(ref))?.value}
}

async function describeFixedOpenCodeKey(ctx) {
  const credentials = ctx.get?.('credentials')
  if (typeof credentials?.describe !== 'function') throw fail('service-unavailable')
  let info
  try { info = await credentials.describe(openCodeUsageRef) } catch { throw fail('credential-operation-failed') }
  if (typeof info?.configured !== 'boolean') throw fail('invalid-result')
  return {configured:info.configured}
}

async function readCredential(ctx, provider, signal) {
  if (provider === 'go' || provider === 'zen') {
    const credentials = ctx.get?.('credentials')
    if (typeof credentials?.describe !== 'function' || typeof credentials?.resolve !== 'function') {
      return code('service-unavailable')
    }
    return readReference(credentials,openCodeUsageRef,signal)
  }
  const route = deepSeekRoute
  const llm = ctx.get?.('llm'), settings = ctx.get?.('settings'), credentials = ctx.get?.('credentials')
  if (typeof llm?.listConfigurableProviders !== 'function' || typeof settings?.describe !== 'function'
      || typeof credentials?.describe !== 'function' || typeof credentials?.resolve !== 'function') {
    return code('service-unavailable')
  }
  const entries = llm.listConfigurableProviders()
  if (!Array.isArray(entries)) return code('invalid-result')
  const matches = entries.filter(entry => entry?.provider === route.provider)
  if (matches.length !== 1) return code('reference-unconfigured')
  const [entry] = matches
  if (typeof entry.settingsNs !== 'string' || !entry.settingsNs || !Array.isArray(entry.settingsPath)
      || !entry.settingsPath.every(key => typeof key === 'string' && key.length > 0)) return code('invalid-result')
  const sections = settings.describe({redactSecrets:true})
  if (!Array.isArray(sections)) return code('invalid-result')
  const matchingSections = sections.filter(section => section?.ns === entry.settingsNs)
  if (matchingSections.length !== 1) return code('reference-unconfigured')
  const profile = entry.settingsPath.reduce((value,key) =>
    value != null && Object.hasOwn(value,key) ? value[key] : undefined, matchingSections[0].value)
  const ref = profile?.apiKeyEnv
  if (!validRef(ref)) return code('reference-unconfigured')

  const explicit = profile.baseURL
  if (explicit != null && typeof explicit !== 'string') return code('invalid-result')
  const overrideNames = entry.baseURLEnv ?? []
  if (!Array.isArray(overrideNames) || !overrideNames.every(validRef)) return code('invalid-result')
  // The official DeepSeek adapter gives its explicit profile endpoint priority.
  // Otherwise an endpoint override makes ownership ambiguous; check presence only.
  if (!explicit?.trim()) {
    const watched = route.override ? [...overrideNames,route.override] : overrideNames
    if (watched.length) {
      const launchEnv = ctx.get?.('launchEnvironment')
      if (typeof launchEnv?.get !== 'function') return code('service-unavailable')
      if (watched.some(name => launchEnv.get(name) != null)) return code('reference-unconfigured')
    }
  }
  if (!officialURL(explicit?.trim() || (entry.defaultBaseURL ?? route.defaultBaseURL),route)) {
    return code('reference-unconfigured')
  }
  return readReference(credentials,ref,signal)
}

export const name = 'dsbot-status-bar'
export class StatusBarQuota extends TypertRemoteService {
  constructor(ctx, options = {}) {
    super(ctx, 'statusBarQuota')
    this.hostCtx = ctx
    this.listProviders = () => ctx.get('llm')?.listProviders?.()
    this.detectClaude = typeof options?.detectClaudeViaOpenCode === 'function'
      ? options.detectClaudeViaOpenCode
      : () => detectClaudeViaOpenCode()
    this.runCheck = createBackendCheck({
      resolveCredential: (provider,signal) => readCredential(ctx,provider,signal),
    })
    ctx.on?.('credentials/reference-updated', ref => {
      if (ref === openCodeUsageRef) this.runCheck.invalidate()
    })
  }
  async check() { return this.runCheck() }
  async refresh() { return this.runCheck.refresh() }
  async routes() {
    // The in-memory DSH provider registry lists registered local agent routes.
    // Do not trigger account sign-in checks, model discovery or executable scanning.
    const listed = this.listProviders()
    if (!Array.isArray(listed)) return []
    const allowed = /^local-[a-z0-9][a-z0-9-]{0,31}(?:@[a-z0-9][a-z0-9_-]{0,31})?$/
    return [...new Set(listed.map(row => row?.id)
      .filter(id => typeof id === 'string' && allowed.test(id)))]
  }
  async claudeBilling() {
    assertNoExtraArgs(arguments)
    try {
      return {claudeViaOpenCode:Boolean(await this.detectClaude())}
    } catch {
      return {claudeViaOpenCode:false}
    }
  }
  async openCodeKeyStatus() {
    assertNoExtraArgs(arguments)
    return describeFixedOpenCodeKey(this.hostCtx)
  }
  async setOpenCodeKey(value) {
    if (arguments.length !== 1 || !validSecretInput(value)) throw fail('invalid-input')
    const credentials = this.hostCtx.get?.('credentials')
    if (typeof credentials?.set !== 'function' || typeof credentials?.describe !== 'function') {
      throw fail('service-unavailable')
    }
    try { await credentials.set(openCodeUsageRef, value) } catch { throw fail('credential-operation-failed') }
    this.runCheck.invalidate()
    return describeFixedOpenCodeKey(this.hostCtx)
  }
  async clearOpenCodeKey() {
    assertNoExtraArgs(arguments)
    const credentials = this.hostCtx.get?.('credentials')
    if (typeof credentials?.unset !== 'function' || typeof credentials?.describe !== 'function') {
      throw fail('service-unavailable')
    }
    try { await credentials.unset(openCodeUsageRef) } catch { throw fail('credential-operation-failed') }
    this.runCheck.invalidate()
    return describeFixedOpenCodeKey(this.hostCtx)
  }
}
for (const label of ['check','refresh','routes','claudeBilling','openCodeKeyStatus','setOpenCodeKey','clearOpenCodeKey']) {
  const initializers = []
  Remote(label)(undefined, {
    kind: 'method', name: label, static: false, private: false,
    addInitializer: fn => initializers.push(fn),
  })
  for (const fn of initializers) fn.call(Object.create(StatusBarQuota.prototype))
}
export function apply(ctx, options) { new StatusBarQuota(ctx, options) }
