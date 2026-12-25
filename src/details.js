import { detailAvailable, detailHit, display, duration, validMetric } from './metrics.js'
import { compact, grouped, visibleSpeed } from './view.js'
import { quotaPercent } from './quota.js'

const dsbsTitles = {activity:'会话统计', usage:'Token 用量', context:'上下文已用'}
const detailNumber = value => value === undefined ? '—' : grouped.format(value) + ' tok'
const dsbsParts = [['system','系统提示词'],['tools','工具定义'],['messages','对话消息']]

export function getDetails(kind, v) {
  if (!detailAvailable(kind,v)) return undefined
  const rows = []
  const title = dsbsTitles[kind]
  if (kind === 'activity') {
    if (v.llmMs > 0) rows.push(['模型用时', duration(v.llmMs)])
    if (v.toolMs > 0) rows.push(['工具调用用时', duration(v.toolMs)])
    if (v.ttft !== undefined) rows.push(['首 token 平均（TTFT）', duration(v.ttft)])
    if (v.speed !== undefined) rows.push(['输出速度（TPS）', visibleSpeed(v.speed) + ' tok/s'])
    return {title, headline:display(v.turns) + ' 轮 ' + display(v.steps) + ' 步', rows}
  }
  if (kind === 'usage') {
    const hit = detailHit(v.uncached,v.read,v.write)
    if (hit !== undefined) rows.push(['缓存命中率',hit])
    rows.push(['未缓存输入', detailNumber(v.uncached)], ['缓存读取', detailNumber(v.read)])
    if (v.write > 0) rows.push(['缓存写入', detailNumber(v.write)])
    rows.push(['输出',detailNumber(v.output)])
    return {title, headline:detailNumber(v.tokens), rows}
  }
  const values = dsbsParts.map(([key]) => v[key])
  const available = values.every(validMetric)
  const max = available ? Math.max(...values) : 0
  const fractions = max > 0 ? values.map(x => x / max) : []
  const sum = fractions.reduce((a,b) => a+b,0)
  const segments = max > 0 ? dsbsParts.map(([key],i) => [key, v.context * fractions[i] / sum]) : [['total',v.context]]
  if (available) dsbsParts.forEach(([key,label]) => rows.push([label,'~' + compact(v[key]),key]))
  return {title, headline:'~' + compact(v.used) + ' / ' + compact(v.capacity),
    percent:v.context, segments:segments.filter(([,width]) => width > 0), rows}
}

let dsbsPanelId = 0

// All DOM reads and writes are scoped to this plugin and its composer anchor.
// Shared by the host component and the offline visual fixture.
export function mountDetails(root, readQuota, changeQuotaVisibility, checkQuota) {
  const doc = root.ownerDocument, win = doc.defaultView
  const selector = '[data-dsbs-reading]'
  let values, panel, trigger, hint, hintAnchor, observer
  const id = 'dsbs-details-' + ++dsbsPanelId
  const node = (tag, cls, text) => {
    const el = doc.createElement(tag)
    if (cls) el.className = cls
    if (text !== undefined) el.textContent = text
    return el
  }
  const quotaTrigger = root.querySelector('button[data-dsbs-reading="quota"]')
  const quotaPanel = quotaTrigger && node('div')
  const names = {codex:'Codex',go:'OpenCode Go',deepseek:'DeepSeek',zen:'Zen'}
  const reasons = {
    'host-cache-miss':'缓存为空', 'host-quota-unavailable':'没有可用缓存',
    'missing-credential':'凭据引用未解析', 'permission-denied':'宿主拒绝访问',
    'service-unavailable':'宿主凭据或配置服务不可用',
    'reference-unconfigured':'凭据未配置或官方端点未确认',
    'resolve-failed':'宿主凭据解析失败', 'invalid-result':'宿主返回的凭据信息无效',
    'request-failed':'读取失败', 'invalid-response':'返回格式不符',
    'timeout':'读取超时', 'backend-unavailable':'后端未连通', 'unsupported':'不支持（未发请求）',
  }
  let checkRun, checkRows
  let renderCheck
  const offCheckInvalidate = checkQuota?.onInvalidate?.(() => {
    checkRun = undefined
    checkRows = undefined
    renderCheck?.()
  })
  function appendSelfCheck(footer) {
    if (!checkQuota) return
    const action = node('button','dsbs-pill','额度自检')
    action.type = 'button'
    action.dataset.dsbsSelfCheck = ''
    const result = node('div','dsbs-quota-note')
    result.setAttribute('role','status')
    const render = () => {
      action.disabled = !!checkRun
      result.replaceChildren()
      if (!checkRows) {
        result.textContent = checkRun ? '正在自检…' : '手动运行一次；Go、Zen 和 DeepSeek 官方 API 仅在凭据条件满足时查询。'
        return
      }
      for (const row of checkRows) {
        if (!Object.hasOwn(names,row.provider)) continue
        const value = row.status === 'unknown' ? '未知 · ' + reasons[row.reason]
          : row.provider === 'zen' && row.amounts ? [
            ['可用余额',row.amounts.availableBalance], ['账户余额',row.amounts.balance], ['信用额度',row.amounts.creditLimit],
          ].map(([label,amount]) => label + ' ' + (amount === null ? '未知' : amount + ' USD')).join(' / ')
          : row.balances ? row.balances.map(x => x.amount + ' ' + x.currency).join(' / ')
          : row.windows ? row.windows.map(x => x.window + ' ' + (x.percent === null ? '未知' : x.percent + '%')
            + (x.resetAt ? '（重置 ' + x.resetAt.slice(0,16).replace('T',' ') + ' UTC）' : '')).join(' / ')
            + (row.access?.startsAt || row.access?.endsAt ? '；有效期 ' + [row.access.startsAt,row.access.endsAt]
              .map(date => date ? date.slice(0,16).replace('T',' ') + ' UTC' : '未知').join(' 至 ') : '')
          : row.percent + '%' + (row.status === 'stale' ? '（旧缓存）' : '')
        result.append(node('div',null,names[row.provider] + '：' + value))
      }
    }
    const show = () => { if (result.isConnected) { render(); place() } }
    renderCheck = show
    action.addEventListener('click', () => {
      checkRun ??= Promise.resolve().then(checkQuota).then(rows => { checkRows = rows }, () => {
        checkRows = ['codex','go','deepseek','zen'].map(provider => ({provider,status:'unknown',
          reason:'request-failed'}))
      })
      render()
      checkRun.then(show)
    })
    if (checkRun && !checkRows) checkRun.then(show)
    render()
    footer.append(action,result)
  }
  const quotaTitle = '本机订阅额度'
  if (quotaPanel) {
    quotaPanel.id = id + '-quota'
    quotaPanel.hidden = true
    root.append(quotaPanel)
    quotaTrigger.setAttribute('aria-controls',quotaPanel.id)
  }
  function paintSurface(el, anchor) {
    const r = anchor.getBoundingClientRect()
    const inset = 12, gap = 8, width = doc.documentElement.clientWidth, height = doc.documentElement.clientHeight
    const topInset = Math.max(inset, Number.parseFloat(win.getComputedStyle(el).getPropertyValue('--dsh-frame-overlay-top')) || 0)
    const above = Math.max(0, r.top - topInset - gap)
    const below = Math.max(0, height - inset - gap - r.bottom)
    const preferAbove = above >= 92 || above >= below
    const room = preferAbove ? above : below
    const max = Math.max(1, room)
    el.style.maxHeight = max + 'px'
    const w = el.offsetWidth, h = el.offsetHeight
    el.style.left = Math.max(inset, Math.min(r.left, width - inset - w)) + 'px'
    el.style.top = (preferAbove ? Math.max(topInset,r.top - gap - h) : r.bottom + gap) + 'px'
    el.dataset.side = preferAbove ? 'top' : 'bottom'
  }
  function place() {
    if (panel && trigger?.isConnected) paintSurface(panel,trigger)
    if (hint && hintAnchor?.isConnected) paintSurface(hint,hintAnchor)
  }
  function showSurface(el) {
    root.append(el)
    if (typeof el.showPopover === 'function') el.showPopover()
    else el.removeAttribute('popover')
  }
  function dropHint() {
    if (!hint) return
    hint.remove()
    hint = undefined
    hintAnchor = undefined
    if (!panel) stopPosition()
  }
  function stopPosition() {
    observer?.disconnect()
    observer = undefined
    win.removeEventListener('resize',place)
    doc.removeEventListener('scroll',place,true)
  }
  function watchPosition() {
    stopPosition()
    win.addEventListener('resize',place)
    doc.addEventListener('scroll',place,true)
    if (typeof win.ResizeObserver === 'function') {
      observer = new win.ResizeObserver(place)
      observer.observe(root)
      const seat = root.closest('[data-composer-seat]')
      if (seat) observer.observe(seat)
      if (panel) observer.observe(panel)
    }
  }
  function dismiss(focus = false) {
    if (!panel) return
    const last = trigger
    if (panel === quotaPanel) {
      panel.hidePopover?.()
      panel.hidden = true
      panel.className = ''
      panel.removeAttribute('popover')
      panel.replaceChildren()
    } else {
      panel.remove()
      last.removeAttribute('aria-controls')
    }
    panel = trigger = undefined
    if (last.matches('button')) last.setAttribute('aria-expanded','false')
    doc.removeEventListener('pointerdown',outside,true)
    doc.removeEventListener('click',outside,true)
    doc.removeEventListener('keydown',escape,true)
    stopPosition()
    if (focus && last.isConnected) last.focus({preventScroll:true})
  }
  function outside(e) {
    if (panel === quotaPanel && e.type === 'pointerdown') return
    if (!panel.contains(e.target) && !root.contains(e.target)) dismiss(panel === quotaPanel)
  }
  function escape(e) {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    dismiss(true)
  }
  function paint(detail, kind, target) {
    const heading = node('div','dsbs-heading')
    heading.append(node('span','dsbs-heading-label',detail.title))
    if (kind === 'context') heading.append(node('strong','dsbs-context-percent',detail.percent + '%'))
    heading.append(node('strong','dsbs-headline',detail.headline))
    target.replaceChildren(heading)
    if (kind === 'context') {
      const bar = node('div','dsbs-progress')
      bar.setAttribute('aria-hidden','true')
      for (const [key,width] of detail.segments) {
        const segment = node('div','dsbs-segment dsbs-tint-' + key)
        segment.style.width = width + '%'
        bar.append(segment)
      }
      target.append(bar)
    }
    if (detail.rows.length) {
      const list = node('dl','dsbs-rows')
      for (const [label, reading, color] of detail.rows) {
        const entry = node('div','dsbs-detail-row'), term = node('dt',null,label)
        if (color) term.prepend(node('span','dsbs-swatch dsbs-tint-' + color))
        entry.append(term,node('dd',null,reading))
        list.append(entry)
      }
      target.append(list)
    }
  }
  const timeLabel = (value, options) => value ? new Date(value).toLocaleString(undefined,options) : '—'
  function paintQuota(data) {
    const heading = node('div','dsbs-heading')
    heading.append(node('strong',null,quotaTitle))
    if (data.fetchedAt) heading.append(node('span',null,'更新于 ' + timeLabel(data.fetchedAt,
      {hour:'2-digit',minute:'2-digit',hour12:false})))
    const content = node('div','dsbs-quota-content')
    if (data.stale) content.append(node('p','dsbs-quota-note','数据较旧'))
    if (!data.count) content.append(node('p',null,'暂时没有可读的额度缓存'))
    if (data.services.length) content.append(node('p','dsbs-quota-note','勾选要在底部状态栏显示的服务（这里只影响底栏）'))
    for (const service of data.services) {
      const section = node('section','dsbs-quota-section')
      const title = node('div','dsbs-detail-row')
      const label = node('label','dsbs-quota-choice')
      const checkbox = node('input')
      checkbox.type = 'checkbox'
      checkbox.dataset.quotaChoice = service.name
      checkbox.checked = !values.hiddenQuota?.includes(service.name)
      checkbox.addEventListener('change',() => changeQuotaVisibility?.(service.name,checkbox.checked))
      label.append(checkbox,node('strong',null,service.name))
      title.append(label)
      if (service.planType) title.append(node('span',null,service.planType))
      section.append(title)
      if (service.percent === undefined) section.append(node('div','dsbs-quota-note','暂无可读缓存 · —'))
      for (const group of service.groups ?? []) {
        const pool = node('div','dsbs-quota-group')
        if (group.label) pool.append(node('h4','dsbs-quota-group-title',group.label))
        if (group.description) pool.append(node('p','dsbs-quota-note dsbs-quota-group-description',group.description))
        for (const w of group.windows) {
          const row = node('div','dsbs-detail-row')
          row.append(node('span',null,w.label),node('span',null,quotaPercent(w.percent)))
          pool.append(row)
          if (w.percent !== undefined) {
            const progress = node('div','dsbs-progress')
            progress.setAttribute('aria-hidden','true')
            const segment = node('div','dsbs-segment')
            segment.style.width = w.percent + '%'
            progress.append(segment)
            pool.append(progress)
          }
          pool.append(node('div','dsbs-quota-note','重置：' + timeLabel(w.resetAt,
            {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})))
        }
        section.append(pool)
      }
      content.append(section)
    }
    if (data.services.length > data.count) {
      content.append(node('p','dsbs-quota-note','到 DS Bot 设置页刷新宿主缓存后再点读缓存'))
    }
    const previous = quotaPanel.querySelector('.dsbs-quota-content')
    if (previous) {
      const focused = previous.contains(doc.activeElement) ? doc.activeElement.dataset.quotaChoice : undefined
      quotaPanel.querySelector('.dsbs-heading').replaceWith(heading)
      previous.replaceWith(content)
      if (focused) {
        const choice = [...content.querySelectorAll('[data-quota-choice]')].find(input => input.dataset.quotaChoice === focused)
        ;(choice ?? quotaPanel).focus({preventScroll:true})
      }
      return
    }
    const footer = node('div','dsbs-quota-footer')
    const refresh = node('button','dsbs-pill','↻ 读缓存')
    refresh.type = 'button'
    const feedback = node('div','dsbs-quota-note')
    feedback.setAttribute('role','status')
    refresh.addEventListener('click',async () => {
      const status = await readQuota?.()
      if (!feedback.isConnected) return
      feedback.textContent = status === 'deduped' ? '60 秒内不重复读取'
        : status === 'loaded' ? '已读取缓存' : '暂时没有可读的额度缓存'
      place()
    })
    footer.append(node('div','dsbs-quota-note','同步自 DS Bot 缓存（不额外发请求）'),refresh,feedback)
    appendSelfCheck(footer)
    quotaPanel.append(heading,content,footer)
  }
  function activate(e) {
    const next = e.target.closest?.('button' + selector)
    if (!next || !root.contains(next)) return
    dropHint()
    if (next === trigger) return dismiss(true)
    dismiss()
    const kind = next.dataset.dsbsReading, quota = kind === 'quota'
    const detail = quota ? values?.quota : getDetails(kind,values)
    if (!detail) return
    trigger = next
    panel = quota ? quotaPanel : node('div')
    panel.className = 'dsbs-panel dsbs-panel-' + kind
    if (quota) panel.hidden = false
    else panel.id = id
    panel.tabIndex = -1
    panel.setAttribute('role','dialog')
    panel.setAttribute('aria-label',quota ? quotaTitle : detail.title)
    panel.setAttribute('popover','manual')
    if (quota) paintQuota(detail)
    else paint(detail,kind,panel)
    showSurface(panel)
    trigger.setAttribute('aria-expanded','true')
    trigger.setAttribute('aria-controls',panel.id)
    place()
    watchPosition()
    doc.addEventListener('pointerdown',outside,true)
    doc.addEventListener('click',outside,true)
    doc.addEventListener('keydown',escape,true)
    // Leave the trigger focused: Enter/Space can toggle it again, and Tab
    // reaches a scrollable panel in DOM order without trapping the user.
    if (panel.scrollHeight > panel.clientHeight) panel.tabIndex = 0
    if (quota) readQuota?.()
  }
  function trackHover(e) {
    if (panel || (e.pointerType && e.pointerType !== 'mouse')) return
    const anchor = e.target.closest?.(selector)
    if (!anchor || anchor === hintAnchor) return
    dropHint()
    const kind = anchor.dataset.dsbsReading, reading = anchor.querySelector('.dsbs-reading')
    if (kind === 'quota') return
    if (kind === 'context' ? values.context === undefined : reading.scrollWidth <= reading.clientWidth + 1) return
    hintAnchor = anchor
    hint = node('div','dsbs-tooltip',anchor.getAttribute('aria-label'))
    hint.setAttribute('aria-hidden','true')
    hint.setAttribute('popover','manual')
    showSurface(hint)
    place()
    watchPosition()
  }
  function leave(e) {
    if (hintAnchor && !hintAnchor.contains(e.relatedTarget)) dropHint()
  }
  root.addEventListener('click',activate)
  root.addEventListener('pointerover',trackHover)
  root.addEventListener('pointerout',leave)
  return {
    update(next) {
      const previous = values
      values = next
      if (hint) dropHint()
      if (!panel) return
      if (panel === quotaPanel) {
        if (previous.quota !== next.quota) {
          const scroll = panel.scrollTop
          paintQuota(next.quota)
          place()
          panel.tabIndex = panel.scrollHeight > panel.clientHeight ? 0 : -1
          panel.scrollTop = scroll
        }
        if (previous.hiddenQuota !== next.hiddenQuota) place()
        return
      }
      const kind = trigger.dataset.dsbsReading, detail = getDetails(kind,values)
      if (!detail || !trigger.isConnected || !trigger.matches('button')) return dismiss()
      const scroll = panel.scrollTop
      paint(detail,kind,panel)
      place()
      panel.tabIndex = panel.scrollHeight > panel.clientHeight ? 0 : -1
      panel.scrollTop = scroll
    },
    destroy() {
      offCheckInvalidate?.()
      renderCheck = undefined
      dismiss()
      dropHint()
      quotaPanel?.remove()
      quotaTrigger?.removeAttribute('aria-controls')
      root.removeEventListener('click',activate)
      root.removeEventListener('pointerover',trackHover)
      root.removeEventListener('pointerout',leave)
    },
  }
}
