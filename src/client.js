// Factory receives host React, projection contract and scoped CSS at build time.
export function createPlugin(h, summarize, renderBar, css) {
  const dock = 'conversation.input.dock'
  const left = 'conversation.input.left'

  function SessionBar({ useProjection }) {
    const sessionStats = useProjection('sessionStats')
    const tokenUsage = useProjection('tokenUsage')
    const contextPressure = useProjection('contextPressure')
    return renderBar(h, summarize({ sessionStats, tokenUsage, contextPressure }))
  }

  function Entry(props) {
    if (!props.sessionId || typeof props.useProjection !== 'function') return null
    return h(SessionBar, { key: props.sessionId, useProjection: props.useProjection })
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
        const bot = owns(left, 'bot-plus') && owns(dock, 'bot-tail')
        if (bot && !release) {
          release = slots.register({ name: dock, id: 'dsbot-status-bar.metrics', order: 30 }, Entry)
        } else if (!bot && release) {
          release()
          release = undefined
        }
      })
    }
    const offLeft = slots.subscribe(left, schedule)
    const offDock = slots.subscribe(dock, schedule)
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
