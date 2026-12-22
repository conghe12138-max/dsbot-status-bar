// Factory receives host React, projection contract and scoped CSS at build time.
export function createPlugin({ createElement: h, memo, useRef, useLayoutEffect }, summarize, renderBar, visibleSpeed, detailInputs, alignBar, mountDetails, css) {
  const dock = 'conversation.composer.dock'
  const inputDock = 'conversation.input.dock'
  const left = 'conversation.input.left'

  const DisplayBar = memo(function DisplayBar({ sessionId, ...values }) {
    const ref = useRef(null)
    const detail = useRef(null)
    useLayoutEffect(() => {
      if (!ref.current) return undefined
      const unalign = alignBar(ref.current, sessionId)
      const controller = mountDetails(ref.current)
      detail.current = controller
      return () => {
        controller.destroy()
        detail.current = null
        unalign()
      }
    }, [sessionId])
    useLayoutEffect(() => detail.current?.update(values))
    return renderBar(h, values, ref)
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
