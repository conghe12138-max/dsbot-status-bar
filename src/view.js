import { contracts, display, detailAvailable } from './metrics.js'
import { quotaLogos, quotaPercent } from './quota.js'

export const grouped = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 21 })
export const compact = x => {
  if (display(x) === '—' || x < 1000) return display(x)
  const million = x >= 1e6
  const n = x / (million ? 1e6 : 1000)
  return (n >= 100 ? Math.round(n) : Number(n.toFixed(1))) + (million ? 'M' : 'K')
}
export const visibleSpeed = x => display(x) === '—' ? undefined : x >= 10 ? Math.round(x) : Number(x.toFixed(1))

// DSH regular gauge/database artwork: 16-unit contours, non-scaling 1px strokes.
// The composer renders both at 14px; context uses its own 14-unit, 2px ring.
const dsbsGlyphs = {
  "gauge": [
    [
      "M3.4041 13.096C2.49514 12.187 1.87614 11.0288 1.62537 9.76798C1.37459 8.50716 1.50331 7.20028 1.99525 6.01261C2.48719 4.82494 3.32025 3.80981 4.3891 3.09557C5.45795 2.38134 6.71458 2.00008 8.0001 2C9.28563 2.00008 10.5423 2.38134 11.6111 3.09557C12.68 3.80981 13.513 4.82494 14.005 6.01261C14.4969 7.20028 14.6256 8.50716 14.3748 9.76798C14.1241 11.0288 13.5051 12.187 12.5961 13.096",
      true
    ],
    [
      "M8 8.49994L11.6114 4.88855",
      true
    ],
    [
      "M8 9.75C8.69036 9.75 9.25 9.19036 9.25 8.5C9.25 7.80964 8.69036 7.25 8 7.25C7.30964 7.25 6.75 7.80964 6.75 8.5C6.75 9.19036 7.30964 9.75 8 9.75Z",
      false
    ]
  ],
  "database": [
    [
      "M13.1967 5.1869C13.7232 4.77378 14.0003 4.30517 14.0001 3.82819C14.0003 3.3512 13.7232 2.88259 13.1967 2.46947C12.6702 2.05635 11.9128 1.71328 11.0006 1.47475C10.0885 1.23621 9.05371 1.11062 8.00039 1.1106C6.94707 1.11057 5.9123 1.23612 5.00009 1.47461C4.08742 1.71301 3.32948 2.05604 2.80249 2.46919C2.2755 2.88235 1.99805 3.35106 1.99805 3.82819C1.99805 4.30531 2.2755 4.77402 2.80249 5.18718C3.32948 5.60033 4.08742 5.94336 5.00009 6.18176C5.9123 6.42025 6.94707 6.5458 8.00039 6.54578C9.05371 6.54575 10.0885 6.42016 11.0006 6.18163C11.9128 5.94309 12.6702 5.60002 13.1967 5.1869Z",
      true
    ],
    [
      "M2 3.80371V11.7848",
      true
    ],
    [
      "M14 3.80371V11.7848",
      true
    ],
    [
      "M2 7.81396C2 8.60524 2.63214 9.36411 3.75736 9.92363C4.88258 10.4832 6.4087 10.7975 8 10.7975C9.5913 10.7975 11.1174 10.4832 12.2426 9.92363C13.3679 9.36411 14 8.60524 14 7.81396",
      true
    ],
    [
      "M2 11.7847C2 12.6081 2.63214 13.3977 3.75736 13.98C4.88258 14.5622 6.4087 14.8893 8 14.8893C9.5913 14.8893 11.1174 14.5622 12.2426 13.98C13.3679 13.3977 14 12.6081 14 11.7847",
      true
    ]
  ]
}

function icon(h, kind, value) {
  const ring = kind === 'context'
  const attrs = { width:14, height:14, viewBox:ring ? '0 0 14 14' : '0 0 16 16', fill:'none',
    'aria-hidden':'true', focusable:'false', className:'dsbs-icon' }
  if (ring) {
    const circle = { cx:7, cy:7, r:5.5, strokeWidth:2 }
    return h('svg', attrs, h('circle', { ...circle, className:'dsbs-track' }),
      value > 0 ? h('circle', { ...circle, className:'dsbs-ring-fill', pathLength:100,
        strokeDasharray:value + ' 100', transform:'rotate(-90 7 7)' }) : null)
  }
  return h('svg', attrs, ...dsbsGlyphs[kind === 'activity' ? 'gauge' : 'database'].map(([d, outline], key) =>
    h('path', outline ? {key,d,vectorEffect:'non-scaling-stroke',stroke:'currentColor',strokeWidth:1}
      : {key,d,fill:'currentColor'})))
}

function fallbackInitial(name) {
  const parts = String(name || '').trim().split(/[\s_-]+/).filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  const clean = String(name || '').replace(/[^A-Za-z0-9]/g, '')
  return (clean.slice(0, 2) || '?').toUpperCase()
}

export function quotaMark(h, service) {
  const key = typeof service === 'string' ? service : (service?.logo ?? service?.id ?? service?.name)
  const mark = quotaLogos[key]
  if (mark?.kind === 'image') return h('img',{className:'dsbs-quota-mark',src:mark.src,alt:'',width:12,height:12})
  if (mark?.kind === 'path') return h('svg',{className:'dsbs-quota-mark',viewBox:'0 0 64 64',focusable:'false'},
    h('rect',{width:64,height:64,rx:16,fill:'#fff'}),
    h('path',{d:mark.d,fill:'#'+mark.hex,transform:'translate(14 14) scale(1.5)'}))
  if (mark?.kind === 'badge-svg') return h('svg',{className:'dsbs-quota-mark',viewBox:'0 0 16 16',focusable:'false'},
    h('rect',{width:16,height:16,rx:4,fill:mark.bg}),
    h('path',{d:mark.d,fill:mark.fg}))
  if (mark?.kind === 'text') return h('span',{className:'dsbs-quota-mark dsbs-quota-initial'},mark.text)
  return h('span',{className:'dsbs-quota-mark dsbs-quota-initial'},fallbackInitial(typeof service === 'string' ? service : service?.name))
}

function quotaReadingText(service) {
  if (service.kind === 'balance') return service.railText ?? '—'
  return quotaPercent(service.percent)
}

function quotaButton(h, data, hidden = []) {
  const eligible = data.services.filter(service => service.railEligible !== false)
  const services = eligible.filter(service => !hidden.includes(service.id ?? service.name))
  const count = services.filter(service => service.kind === 'balance'
    ? typeof service.railText === 'string'
    : service.percent !== undefined).length
  const allHidden = eligible.length > 0 && services.length === 0
  const blank = allHidden ? '额度 · 0 ▾' : '额度 —'
  const stale = services.some(service => service.stale)
  const label = services.map(x => {
    if (x.kind === 'balance') return x.name + (x.railText ? ' 余额 ' + x.railText : ' 暂无数据')
    return x.name + (x.percent === undefined ? ' 暂无数据' : ' 剩余 ' + quotaPercent(x.percent))
  }).join('，')
  const wideItems = []
  let openCodeRendered = false
  for (const service of services) {
    if (service.groupKey === 'OpenCode') {
      if (openCodeRendered) continue
      openCodeRendered = true
      const openCodeItems = services.filter(item => item.groupKey === 'OpenCode')
      const children = [quotaMark(h, 'OpenCode')]
      openCodeItems.forEach((item, index) => {
        if (index > 0) {
          children.push(h('span', { key: 'sep-' + index, className: 'dsbs-quota-oc-sep', 'aria-hidden': 'true' }))
        }
        children.push(h('span', { key: item.id ?? item.name, className: 'dsbs-quota-oc-item' },
          item.name + ' ' + quotaReadingText(item)))
      })
      wideItems.push(h('span', {
        key: 'OpenCode',
        className: 'dsbs-quota-service dsbs-quota-opencode',
        'data-dsbs-quota-group': 'opencode',
      }, ...children))
      continue
    }
    wideItems.push(h('span', { key: service.id ?? service.name, className: 'dsbs-quota-service' },
      quotaMark(h, service),
      service.name + ' ' + quotaReadingText(service)))
  }
  return h('button', {type:'button',className:'dsbs-pill dsbs-quota',
    'data-dsbs-reading':'quota','aria-haspopup':'dialog','aria-expanded':'false',
    'aria-label':label ? '本机订阅额度：' + label + (stale ? '，数据较旧' : '') :
      allHidden ? '本机订阅额度：状态栏已隐藏全部服务，可打开重新勾选' : '本机订阅额度：暂无数据'},
  h('span',{className:'dsbs-quota-wide','aria-hidden':'true'}, ...(wideItems.length ? wideItems : [blank])),
  h('span',{className:'dsbs-quota-narrow','aria-hidden':'true'},count ? '额度 · ' + count + ' ▾' : blank))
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
  const pill = (kind, name, main, extra) => {
    const clickable = detailAvailable(kind, model)
    const aria = { 'aria-label':name, 'data-dsbs-reading':kind }
    return h(clickable ? 'button' : 'span', {
      className:'dsbs-pill ' + kind, ...aria,
      ...(clickable ? {type:'button','aria-haspopup':'dialog','aria-expanded':'false'} : {}),
    }, icon(h,kind,context), h('span', {className:'dsbs-reading','aria-hidden':'true'}, main, extra))
  }
  return h('div', { ref, 'data-dsbs-metrics':'', ...(model.quota ? {'data-dsbs-quota':''} : {}), role:'group', 'aria-label':label },
    h('div', { className:'dsbs-frame' },
      h('div', { className:'rail' },
        pill('activity', counts + ' · ' + rate, counts, addon('speed', rate)),
        pill('usage', full[2] + ' tok · ' + cache, compact(tokens) + ' tok', addon('hit', cache)),
        pill('context', '上下文已用 ' + percent(context), percent(context)),
        model.quota ? quotaButton(h,model.quota,model.hiddenQuota) : null)))
}
