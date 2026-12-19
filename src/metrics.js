// Field order and missing-value rules only. Business calculations remain for feature work.
export const contracts = [
  ['轮次/步数', 'sessionStats', 'turns / steps：step/end 结算，同轮不重复计轮'],
  ['均速', 'sessionStats', 'decodeTokens × 1000 / decodeMs；仅整段有效样本，耗时须正'],
  ['Token', 'tokenUsage', 'I = uncachedInputTokens + cacheReadTokens + cacheWriteTokens；总量 I + outputTokens，四桶互斥，推理不另加'],
  ['命中', 'tokenUsage', 'cacheReadTokens / I × 100；I 须正，非全命中不进位至 100%'],
  ['上下文', 'contextPressure', '(projectedTokens ?? pressureTokens) / contextWindow × 100；窗口须正，四舍五入，环封顶 100']
]

export function display(value) {
  return Number.isFinite(value) && value >= 0 ? String(value) : '—'
}

export function summarize({ sessionStats, tokenUsage, contextPressure }) {
  // TODO: derive speed, tokens, hit (percent) and context (percent) from projections.
  return { turns: sessionStats?.turns, steps: sessionStats?.steps,
    speed: undefined, tokens: undefined, hit: undefined, context: undefined }
}
