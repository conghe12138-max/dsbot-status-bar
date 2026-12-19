import { contracts, display } from './metrics.js'

const compactNumber = new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 3 })
const groupedToken = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 21 })
const compact = x => display(x) === '—' || x < 1000 ? display(x)
  : x >= 1e15 ? x.toExponential(1) : compactNumber.format(x)

// Presentation precision is also the shallow-memo comparison precision.
export const visibleSpeed = speed => display(speed) === '—' ? undefined : Number(speed.toFixed(1))

export function renderBar(h, model, ref = null) {
  const { turns, steps, tokens, hit, context } = model
  const speed = visibleSpeed(model.speed)
  const percent = (x, fmt) => display(x) === '—' ? '—' : fmt(x) + '%'
  const values = fmt => [
    fmt(turns) + '/' + fmt(steps),
    display(speed) === '—' ? '—' : fmt(speed) + ' tok/s',
    fmt(tokens),
    percent(hit, display),
    percent(context, fmt)
  ]
  const full = values(display), small = values(compact)
  const label = contracts.map(([name], i) => name + ' ' + full[i]).join('，') + '（上下文为参考值）'
  const ring = display(context) === '—' ? 0 : Math.min(context, 100)
  return h('div', { ref, 'data-dsbs-metrics': '', role: 'group', 'aria-label': label },
    h('div', { className: 'dsbs-frame' },
    h('div', { className: 'rail', 'aria-hidden': 'true' },
      ...['turns','speed','tokens','hit','context'].map((key, i) =>
        h('span', { key, className: key },
          h('span', { className: 'caption' }, contracts[i][0] + ' '),
          i === 4 ? h('i', { style: { '--fill': ring + '%' } }) : null,
          h('span', { className: 'full' }, i === 2 && full[i] !== '—' ? groupedToken.format(tokens) : full[i]),
          h('span', { className: 'small' }, (i === 2 ? 'T ' : '') + small[i]))))))
}
