import { contracts, display } from './metrics.js'

const grouped = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 21 })
const compact = x => {
  if (display(x) === '—' || x < 1000) return display(x)
  const million = x >= 1e6
  const n = x / (million ? 1e6 : 1000)
  return (n >= 100 ? Math.round(n) : Number(n.toFixed(1))) + (million ? 'M' : 'K')
}
export const visibleSpeed = x => display(x) === '—' ? undefined : x >= 10 ? Math.round(x) : Number(x.toFixed(1))

function icon(h, kind, value) {
  const attrs = { width:14, height:14, viewBox:'0 0 14 14', fill:'none',
    'aria-hidden':'true', focusable:'false', className:'dsbs-icon', stroke:'currentColor' }
  if (kind === 'context') {
    const circle = { cx:7, cy:7, r:5.5, strokeWidth:2 }
    return h('svg', attrs, h('circle', { ...circle, className:'dsbs-track' }),
      value > 0 ? h('circle', { ...circle, pathLength:100, strokeDasharray:value + ' 100',
        transform:'rotate(-90 7 7)' }) : null)
  }
  const d = kind === 'activity'
    ? 'M2 11a5.5 5.5 0 1 1 10 0H2Zm5-2 2.4-2.8M3.5 7.6l.8.3M7 4.5v1'
    : 'M12 3.4C12 4.7 9.8 5.8 7 5.8S2 4.7 2 3.4 4.2 1 7 1s5 1.1 5 2.4Zm0 0v7.2c0 1.3-2.2 2.4-5 2.4s-5-1.1-5-2.4V3.4m10 3.6c0 1.3-2.2 2.4-5 2.4S2 8.3 2 7'
  return h('svg', attrs, h('path', { d, strokeWidth:1.15, strokeLinecap:'round', strokeLinejoin:'round' }))
}

export function renderBar(h, model, ref = null) {
  const { turns, steps, tokens, hit, context } = model
  const speed = visibleSpeed(model.speed)
  const percent = x => display(x) === '—' ? '—' : display(x) + '%'
  const counts = display(turns) + ' 轮 ' + display(steps) + ' 步'
  const rate = display(speed) === '—' ? '—' : display(speed) + ' tok/s'
  const cache = '缓存命中 ' + percent(hit)
  const full = [counts, rate, display(tokens) === '—' ? '—' : grouped.format(tokens), percent(hit), percent(context)]
  const label = contracts.map(([name], i) => name + ' ' + full[i]).join('，') + '（上下文为参考值）'
  const addon = (className, text) => h('span', { className },
    h('span', { className:'dsbs-separator' }, '·'), text)
  return h('div', { ref, 'data-dsbs-metrics':'', role:'group', 'aria-label':label },
    h('div', { className:'dsbs-frame' },
      h('div', { className:'rail', 'aria-hidden':'true' },
        h('span', { className:'activity' }, icon(h,'activity'), counts, addon('speed', rate)),
        h('span', { className:'usage' }, icon(h,'usage'), compact(tokens) + ' tok', addon('hit', cache)),
        h('span', { className:'context' }, icon(h,'context',context), percent(context)))))
}
