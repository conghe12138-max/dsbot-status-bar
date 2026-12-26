// Factory receives host React, projection contract and scoped CSS at build time.
export function createPlugin({ createElement: h, memo, useRef, useState, useEffect, useLayoutEffect }, summarize, renderBar, visibleSpeed, detailInputs, alignBar, mountDetails, createSettingsSection, css, settingsCss, pluginVersion) {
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
