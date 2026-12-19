import { contracts, display } from './metrics.js'

export function renderBar(h, model) {
  const { turns, steps, speed, tokens, hit, context } = model
  const compact = x => display(x) === '—' || x < 1000 ? display(x)
    : new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 3 }).format(x)
  const values = fmt => [
    fmt(turns) + '/' + fmt(steps),
    display(speed) === '—' ? '—' : fmt(speed) + ' tok/s',
    fmt(tokens),
    ...[hit, context].map(x => display(x) === '—' ? '—' : display(x) + '%')
  ]
  const full = values(display), small = values(compact)
  const label = contracts.map(([name], i) => name + ' ' + full[i]).join('，')
  const ring = display(context) === '—' ? 0 : Math.min(context, 100)
  return h('div', { 'data-dsbs-metrics': '', role: 'group', 'aria-label': label },
    h('div', { className: 'rail', 'aria-hidden': 'true' },
      ...['turns','speed','tokens','hit','context'].map((key, i) =>
        h('span', { key, className: key },
          h('span', { className: 'caption' }, contracts[i][0] + ' '),
          i === 4 ? h('i', { style: { '--fill': ring + '%' } }) : null,
          h('span', { className: 'full' }, full[i]),
          h('span', { className: 'small' }, (i === 2 ? 'T ' : '') + small[i])))))
}
