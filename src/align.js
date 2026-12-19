const conversationScope = '[data-conversation-content]'
const composerSeat = '[data-composer-seat]'
const composerCard = '[data-composer-card][data-bt-composer]'

// The stock ConversationContent places the dock and composer in one seat.
// No global lookup: ambiguous or unavailable cards go to the CSS fallback.
export function alignBar(root, sessionId) {
  const scope = root.closest(conversationScope)
  const seat = root.closest(composerSeat)
  if (!scope || !seat || seat.closest(conversationScope) !== scope ||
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
        node.closest(conversationScope) === scope && node.closest(composerSeat) === seat && !root.contains(node))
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
  if (root.parentElement) size.observe(root.parentElement)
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
