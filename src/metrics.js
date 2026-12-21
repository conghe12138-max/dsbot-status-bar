export const contracts = [
  ['轮次/步数', 'sessionStats', 'turns / steps：step/end 结算，同轮不重复计轮'],
  ['均速', 'sessionStats', 'decodeTokens × 1000 / decodeMs；仅整段有效样本，耗时须正'],
  ['Token', 'tokenUsage', 'I = uncachedInputTokens + cacheReadTokens + cacheWriteTokens；总量 I + outputTokens，四桶互斥，推理不另加'],
  ['命中', 'tokenUsage', 'cacheReadTokens / I × 100；I 须正，非全命中不进位至 100%'],
  ['上下文', 'contextPressure', '(优先有效 projectedTokens，次选 pressureTokens) / contextWindow × 100；窗口须正，四舍五入，环封顶 100']
]

export const validMetric = value => Number.isFinite(value) && value >= 0
const metric = value => validMetric(value) ? (value === 0 ? 0 : value) : undefined
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}

export function display(value) {
  return validMetric(value) ? String(value) : '—'
}

export function summarize(projections = {}) {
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

export function detailInputs(projections, summary) {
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

export function detailAvailable(kind, v) {
  if (kind === 'activity') return v.llmMs > 0 || v.toolMs > 0 || v.ttft !== undefined || v.speed !== undefined
  if (kind === 'usage') return v.tokens !== undefined
  return v.context !== undefined && v.used !== undefined && v.capacity !== undefined
}

export function duration(ms) {
  const seconds = ms / 1000
  if (seconds < 60) return (Math.round(seconds * 10) / 10) + ' 秒'
  const whole = Math.round(seconds)
  return Math.floor(whole / 60) + ' 分 ' + whole % 60 + ' 秒'
}

export function detailHit(uncached, read, write) {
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
