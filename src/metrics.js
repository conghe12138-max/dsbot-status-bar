export const contracts = [
  ['轮次/步数', 'sessionStats', 'turns / steps：step/end 结算，同轮不重复计轮'],
  ['均速', 'sessionStats', 'decodeTokens × 1000 / decodeMs；仅整段有效样本，耗时须正'],
  ['Token', 'tokenUsage', 'I = uncachedInputTokens + cacheReadTokens + cacheWriteTokens；总量 I + outputTokens，四桶互斥，推理不另加'],
  ['命中', 'tokenUsage', 'cacheReadTokens / I × 100；I 须正，非全命中不进位至 100%'],
  ['上下文', 'contextPressure', '(优先有效 projectedTokens，次选 pressureTokens) / contextWindow × 100；窗口须正，四舍五入，环封顶 100']
]

const validMetric = value => Number.isFinite(value) && value >= 0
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
