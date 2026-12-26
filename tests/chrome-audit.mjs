import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { quotaLogos } from '../src/quota.js'
import { fixtureHost } from './rc5-host-fixture.mjs'

const [, , chrome, destination = 'evidence/chrome-audit'] = process.argv
assert.ok(chrome, 'Usage: node tests/chrome-audit.mjs <chrome executable> [evidence directory]')
const out = resolve(destination)
mkdirSync(out, {recursive:true})
mkdirSync('.tmp', {recursive:true})
const profile = mkdtempSync(resolve('.tmp/stage2-chrome-'))
const child = spawn(chrome, [
  '--headless', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-component-update', '--disable-sync',
  '--disable-extensions', '--disable-default-apps', '--proxy-server=http://127.0.0.1:9',
  '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-quic',
  '--disable-features=MediaRouter,OptimizationHints,Translate',
  '--user-data-dir=' + profile, 'about:blank',
], {stdio:['ignore','ignore','pipe','pipe','pipe'], windowsHide:true})
const closed = new Promise(resolve => child.once('close', resolve))
let errorLog = ''
child.stderr.on('data', buf => { errorLog = (errorLog + buf).slice(-5000) })
const waiting = new Map(), listeners = new Set()
let seq = 0, incoming = ''
const sender = child.stdio[3]
function abort(error) {
  for (const { reject } of waiting.values()) reject(error)
}
child.on('error', abort)
sender.on('error', abort)
child.on('exit', () => abort(new Error('Chrome exited')))
child.stdio[4].setEncoding('utf8').on('data', data => {
  incoming += data
  for (let end; (end = incoming.indexOf('\0')) !== -1;) {
    const message = JSON.parse(incoming.slice(0,end))
    incoming = incoming.slice(end+1)
    if (message.id) {
      const pending = waiting.get(message.id)
      if (message.error) pending?.reject(new Error(JSON.stringify(message.error)))
      else pending?.resolve(message.result)
    } else for (const listener of listeners) listener(message)
  }
})
function call(method, params = {}, sessionId) {
  const id = ++seq
  return new Promise((resolve,reject) => {
    const timer = setTimeout(() => reject(new Error(method + ' timed out')), 12000)
    const finish = fn => value => { clearTimeout(timer); waiting.delete(id); fn(value) }
    waiting.set(id, {resolve:finish(resolve),reject:finish(reject)})
    sender.write(JSON.stringify({id,method,params,sessionId}) + '\0')
  })
}
function once(method, sessionId) {
  return new Promise((resolve,reject) => {
    const timeout = setTimeout(() => { listeners.delete(handler); reject(new Error(method + ' timed out')) }, 12000)
    function handler(msg) {
      if (msg.method !== method || msg.sessionId !== sessionId) return
      clearTimeout(timeout); listeners.delete(handler); resolve()
    }
    listeners.add(handler)
  })
}
const events = []
listeners.add(msg => {
  if (['Runtime.exceptionThrown','Runtime.consoleAPICalled','Log.entryAdded','Network.requestWillBeSent'].includes(msg.method)) events.push(msg)
})
function pageAudit() {
  const box = el => {
    const {x,y,width,height,right,bottom} = el.getBoundingClientRect()
    return {x,y,width,height,right,bottom,client:el.clientWidth,scroll:el.scrollWidth}
  }
  const visible = el => el.getClientRects().length > 0
  const doc = document.documentElement
  return {viewport:innerWidth,scrollWidth:doc.scrollWidth,pageHeight:doc.scrollHeight,
    theme:getComputedStyle(document.body).backgroundColor,
    rows:[...document.querySelectorAll('[data-fixture]')].map(stack => {
      const get = s => stack.querySelector(s)
      const base = {scenario:stack.dataset.fixture,lowerDock:getComputedStyle(get('[data-composer-dock]')).display,
        native:visible(get('.fixture-native-ring')),other:visible(get('.fixture-other'))}
      const rail = get('.rail')
      if (!rail) return base
      const b = box(rail), c = box(get('[data-composer-card]')), css = getComputedStyle(rail)
      return {...base,bar:b,card:c,input:box(get('[data-input-scroll]')),gap:b.y-c.bottom,
        delta:{left:Math.abs(b.x-c.x),right:Math.abs(b.right-c.right),width:Math.abs(b.width-c.width)},
        label:get('[data-dsbs-metrics]').getAttribute('aria-label'),speed:visible(get('.speed')),hit:visible(get('.hit')),
        fill:get('.context svg circle:last-child').getAttribute('stroke-dasharray'),
        css:[css.backgroundColor,css.borderTopWidth,css.boxShadow,css.gap,css.justifyContent,css.fontSize,css.lineHeight,css.color,css.whiteSpace],
        items:[...rail.children].map(el => ({text:el.innerText.replace(/\s+/g,' ').trim(),
          rect:box(el),icon:box(el.querySelector('svg')),gap:getComputedStyle(el).gap})),
        obstacles:[...stack.querySelectorAll('.fixture-approval,.fixture-queue,.fixture-attachment')].map(box)}
    })}
}
function alpha2Artwork() {
  const baseline = 'bfa441c08d955b88569854740219d634e140cf3d'
  const git = (args, input) => {
    const result = spawnSync('git',args,{input,timeout:5000,encoding:'utf8',windowsHide:true})
    if (result.error) throw result.error
    return result
  }
  const top = git(['rev-parse','--show-toplevel'])
  if (top.status !== 0) {
    if (!existsSync('.git') && top.status === 128 && /^fatal: not a git repository\b/im.test(top.stderr)) {
      return {reason:'source snapshot without Git metadata'}
    }
    assert.equal(top.status,0,top.stderr)
  }
  if (realpathSync(top.stdout.trim()) !== realpathSync('.')) {
    assert.ok(!existsSync('.git'),'unexpected Git worktree root')
    return {reason:'source snapshot nested under another checkout'}
  }
  const object = git(['cat-file','--batch-check'],baseline + '\n')
  assert.equal(object.status,0,object.stderr)
  if (object.stdout.trim() === baseline + ' missing') return {reason:'alpha.2 commit missing'}
  assert.match(object.stdout.trim(),new RegExp('^' + baseline + ' commit [0-9]+$'))
  const show = git(['show',baseline + ':src/view.js'])
  assert.equal(show.status,0,show.stderr)
  const legacy = show.stdout.match(/function icon[\s\S]*?(?=export function renderBar)/)?.[0]
  assert.ok(legacy,'alpha.2 icon factory not found')
  return {legacy}
}

const cutoff = setTimeout(() => {
  abort(new Error('Chrome audit exceeded 110 seconds'))
  child.kill()
}, 110000)
try {
  const browser = await call('Browser.getVersion')
  const {targetId} = await call('Target.createTarget', {url:'about:blank'})
  const {sessionId} = await call('Target.attachToTarget', {targetId,flatten:true})
  const cdp = (method,params) => call(method,params,sessionId)
  for (const domain of ['Page','Runtime','Log','Network']) await cdp(domain + '.enable')
  await cdp('Network.setBlockedURLs', {urls:['http://*','https://*','ws://*','wss://*']})
  const height = 1280, widths = [1440,1024,780,400,320]
  const resize = (width, h = height) => cdp('Emulation.setDeviceMetricsOverride', {width,height:h,deviceScaleFactor:1,mobile:false})
  async function navigate(theme, before = false, interaction = false, quota = '') {
    const url = pathToFileURL(resolve('dist/preview.html'))
    url.searchParams.set('theme',theme)
    if (before) url.searchParams.set('layout','before')
    if (interaction) url.searchParams.set('layout','interaction')
    if (quota) url.searchParams.set('quota',quota)
    const loaded = once('Page.loadEventFired',sessionId)
    await Promise.all([loaded, cdp('Page.navigate',{url:url.href})])
  }
  async function readAudit(settle = false) {
    const fn = '(' + pageAudit.toString() + ')()'
    // Two frames in the test driver only, to sample after observer delivery.
    const expression = settle ? 'new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(' + fn + '))))' : fn
    const result = await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
    assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  function aligned(audit, label) {
    assert.equal(audit.rows.length,6)
    for (const row of audit.rows) for (const [axis,delta] of Object.entries(row.delta)) {
      assert.ok(delta <= 2, `${label}/${row.scenario} ${axis} error ${delta}px (bar=${JSON.stringify(row.bar)}, card=${JSON.stringify(row.card)})`)
    }
  }
  const before = [], cases = []
  for (const width of widths) {
    await resize(width)
    await navigate('light',true)
    const audit = await readAudit()
    assert.equal(audit.rows.length,6)
    assert.ok(audit.rows.every(row => row.lowerDock === 'none' && !row.native && !row.other))
    before.push({viewport:width,rows:audit.rows})
  }
  for (const theme of ['light','dark']) for (const width of widths) {
    await resize(width)
    await navigate(theme)
    const audit = await readAudit(true)
    assert.equal(audit.rows.length,6)
    assert.equal(audit.viewport,width)
    aligned(audit,theme + '/' + width)
    assert.equal(audit.theme,theme === 'light' ? 'rgb(252, 252, 252)' : 'rgb(20, 20, 20)')
    assert.ok(audit.scrollWidth <= width && audit.pageHeight <= height,
      `${theme}/${width}: page scroll area ${audit.scrollWidth} × ${audit.pageHeight}, viewport ${width} × ${height}`)
    for (const row of audit.rows) {
      const msg = theme + '/' + width + '/' + row.scenario
      assert.equal(row.label,'轮次/步数 12 轮 36 步，均速 48 tok/s，Token 1,007,166，命中 85%，上下文 42%（上下文为参考值）',msg)
      assert.deepEqual([row.bar.height,row.gap,row.lowerDock,row.native,row.other,row.fill],[20,4,'block',false,false,'42 100'],msg)
      assert.deepEqual(row.css,['rgba(0, 0, 0, 0)','0px','none','12px','center','12px','20px',
        theme==='light'?'rgb(96, 96, 96)':'rgb(163, 163, 163)','nowrap'],msg)
      for (const r of [row.bar,row.card,row.input,...row.obstacles])
        assert.ok(r.x >= 0 && r.right <= width && r.scroll <= r.client,msg)
      for (const r of row.obstacles) assert.ok(r.bottom <= row.bar.y || r.y >= row.bar.bottom,msg)
      assert.deepEqual([row.speed,row.hit],[width > 320,width > 320],msg)
      assert.deepEqual(row.items.map(x => x.text),width===320 ? ['12 轮 36 步','1M tok','42%']
        : ['12 轮 36 步 · 48 tok/s','1M tok · 缓存命中 85%','42%'],msg)
      assert.ok(Math.abs((row.items[0].rect.x + row.items.at(-1).rect.right) / 2 - (row.bar.x + row.bar.right) / 2) <= 1,msg)
      for (const item of row.items) {
        assert.deepEqual([item.icon.width,item.icon.height,item.gap],[14,14,'6px'],msg)
        assert.ok(item.rect.x >= row.bar.x && item.rect.right <= row.bar.right,msg)
      }
    }
    const shot = await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})
    const file = 'chrome-' + theme + '-' + width + '.png'
    writeFileSync(join(out,file), Buffer.from(shot.data,'base64'))
    cases.push({theme,width,screenshot:file,...audit})
  }
  await resize(1440)
  await navigate('light')
  const liveResize = []
  for (const width of [...widths,1440]) {
    await resize(width)
    const audit = await readAudit(true)
    assert.equal(audit.viewport,width)
    aligned(audit,'live/' + width)
    liveResize.push({width,rows:audit.rows.map(({scenario,bar,card,delta}) => ({scenario,bar,card,delta}))})
  }
  await resize(1024)
  const sidebars = []
  for (const open of [false,true,false]) {
    await cdp('Runtime.evaluate',{expression:`document.querySelector('main').toggleAttribute('data-sidebar', ${open})`})
    const audit = await readAudit(true)
    aligned(audit,'sidebar/' + open)
    sidebars.push({open, rows:audit.rows.map(({scenario,bar,card,delta}) => ({scenario,bar,card,delta}))})
  }
  assert.ok(sidebars[1].rows[0].card.width < sidebars[0].rows[0].card.width)
  assert.equal(sidebars[2].rows[0].card.width,sidebars[0].rows[0].card.width)
  // Exercise a late marker plus a card replacement in a live seat (other seats are untouched).
  await cdp('Runtime.evaluate',{expression:`window.fixtureCard = document.querySelector('[data-composer-card]');
    window.fixtureCard.removeAttribute('data-bt-composer')`})
  const missing = await readAudit(true)
  assert.ok(missing.rows[0].delta.width > 2)
  assert.ok(missing.rows.slice(1).every(row => row.delta.width <= 2))
  await cdp('Runtime.evaluate',{expression:`(() => {
    const next = window.fixtureCard.cloneNode(true);
    next.setAttribute('data-bt-composer','');
    next.style.width = '73%';
    window.fixtureCard.replaceWith(next)
  })()`})
  const replacement = await readAudit(true)
  aligned(replacement,'replacement card')
  assert.ok(replacement.rows[0].bar.width < replacement.rows[1].bar.width)
  const fallback = await cdp('Runtime.evaluate',{returnByValue:true,expression:`(() => {
    const el = document.querySelector('[data-dsbs-metrics]')
    el.style.setProperty('--dsw-alias-label-tertiary','initial')
    return getComputedStyle(el).color === getComputedStyle(el.parentElement).color
  })()`})
  assert.equal(fallback.result.value,true)
  const unload = await cdp('Runtime.evaluate',{returnByValue:true,expression:'window.fixtureUnload()'})
  assert.equal(unload.result.value,'--dsw-alias-label-tertiary: initial;')
  const restored = await readAudit(true)
  assert.deepEqual(restored.rows[0],{scenario:'plain',lowerDock:'none',native:false,other:false})
  assert.ok(restored.rows.slice(1).every(row => row.lowerDock === 'block' && !row.native && !row.other))

  let interactionAssertions = 0
  const verify = (actual, message) => { assert.ok(actual,message); interactionAssertions++ }
  const panels = [], icons = []
  const kinds = ['activity','usage','context']
  const select = key => '[data-fixture="plain"] button[data-dsbs-reading="' + key + '"]'
  async function evaluate(expression) {
    const result = await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
    assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  async function move(selector, click = false) {
    const pos = await evaluate('(() => { const r=document.querySelector('+JSON.stringify(selector)+').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2} })()')
    await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',...pos})
    if (click) for (const type of ['mousePressed','mouseReleased'])
      await cdp('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...pos})
  }
  async function key(key, keyCode, code = key) {
    for (const type of ['keyDown','keyUp']) await cdp('Input.dispatchKeyEvent',{
      type,key,code,windowsVirtualKeyCode:keyCode,nativeVirtualKeyCode:keyCode,
      ...((key === ' ' || key === 'Enter') && type === 'keyDown' ? {text:key === 'Enter' ? '\r' : ' '} : {})
    })
  }
  async function picture(file) {
    const shot = await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})
    writeFileSync(join(out,file),Buffer.from(shot.data,'base64'))
  }
  async function panelAudit() {
    return evaluate(String.raw`(() => {
      const stack = document.querySelector('[data-fixture="plain"]')
      const panel = stack.querySelector('.dsbs-panel')
      if (!panel) return null
      const trigger = stack.querySelector('[aria-expanded="true"]')
      const box = el => el.getBoundingClientRect().toJSON()
      return {
        id:trigger.dataset.dsbsReading, label:panel.getAttribute('aria-label'),
        text:panel.innerText, side:panel.dataset.side, layer:panel.matches(':popover-open'),
        panel:box(panel), trigger:box(trigger), rail:box(stack.querySelector('.rail')), card:box(stack.querySelector('[data-composer-card]')),
        color:getComputedStyle(panel).backgroundColor, segmentColors:[...panel.querySelectorAll('.dsbs-segment')].map(el=>getComputedStyle(el).backgroundColor),
        control:trigger.getAttribute('aria-controls')===panel.id,
        segments:panel.querySelectorAll('.dsbs-segment').length, client:panel.clientHeight, scroll:panel.scrollHeight,
      }
    })()`)
  }
  const titles = ['会话统计','Token 用量','上下文已用']
  for (const theme of ['light','dark']) for (const [w,h] of [...widths.map(w=>[w,height]),[820,720],[1024,720]]) {
    await resize(w,h)
    await navigate(theme,false,true)
    const railBefore = await evaluate("document.querySelector('.rail').getBoundingClientRect().toJSON()")
    for (const [i,kind] of kinds.entries()) {
      await move(select(kind),true)
      const a = await panelAudit()
      const msg = theme+'/'+w+'x'+h+'/'+kind+' '+JSON.stringify(a)
      verify(a?.id === kind && a.label === titles[i] && a.layer && a.control,msg)
      verify(a.side === 'top' && Math.abs(a.panel.bottom + 8 - a.trigger.top)<=1,msg)
      verify(a.panel.x >= 11.9 && a.panel.right <= w-11.9 && a.panel.y >= 11.9 && a.panel.bottom <= h-11.9,msg)
      verify(a.rail.x===railBefore.x && a.rail.width===railBefore.width && a.rail.y===railBefore.y,msg)
      verify(a.scroll === a.client && a.color === (theme==='light'?'rgb(252, 252, 252)':'rgb(38, 38, 38)'),msg)
      verify(kind==='activity' ? ['12 轮 36 步','45.2 秒','2 分 4 秒','0.8 秒','48 tok/s'].every(x=>a.text.includes(x)) :
        kind==='usage' ? ['1,007,166 tok','85%','10,000 tok','85,000 tok','5,000 tok','907,166 tok'].every(x=>a.text.includes(x)) :
        ['42%','~84 / 200','系统提示词','工具定义','对话消息'].every(x=>a.text.includes(x)) && a.segments===3 && new Set(a.segmentColors).size===3,msg)
      if ([320,1440].includes(w) || h===720) {
        a.screenshot = 'popover-' + theme + '-' + w+'x'+h+'-'+kind+'.png'
        await picture(a.screenshot)
      }
      panels.push({theme,w,h,...a})
    }
  }
  await resize(820,720)
  await navigate('light',false,true)
  const act = select('activity'), use = select('usage'), ctx = select('context')
  await move(act,true)
  await move(act,true)
  verify(!await panelAudit(),'same trigger toggles closed')
  await move(act,true)
  await move(use,true)
  verify((await panelAudit())?.id==='usage' && await evaluate("document.querySelectorAll('.dsbs-panel').length")===1,'only one when switching')
  await move('.fixture-toolbar',true)
  verify(!await panelAudit(),'outside click closes')
  await evaluate("document.querySelector('#sidebar').focus()")
  await key('Tab',9)
  verify(await evaluate("document.activeElement.dataset.dsbsReading === 'activity' && document.activeElement.matches(':focus-visible')"),'Tab and focus-visible')
  await picture('keyboard-focus.png')
  await key('Enter',13)
  verify((await panelAudit())?.id==='activity','Enter opens')
  await key('Escape',27)
  verify(!await panelAudit() && await evaluate("document.activeElement.dataset.dsbsReading === 'activity'"),'Escape restores focus')
  await key('Tab',9)
  verify(await evaluate("document.activeElement.dataset.dsbsReading === 'usage'"),'Tab reaches sibling')
  await key(' ',32,'Space')
  verify((await panelAudit())?.id==='usage','Space opens')
  await key(' ',32,'Space')
  verify(!await panelAudit(),'Space also closes')
  await move(act)
  verify(await evaluate("!document.querySelector('.dsbs-tooltip')"),'unclipped activity has no tooltip')
  await evaluate("document.querySelector("+JSON.stringify(act)+").style.maxWidth='54px'")
  await move('.fixture-title')
  await move(act)
  await new Promise(r=>setTimeout(r,260))
  verify(await evaluate("document.querySelector('.dsbs-tooltip')?.textContent.includes('48 tok/s')"),'clipped activity tooltip')
  await picture('hover-clipped-activity.png')
  await evaluate("document.querySelector("+JSON.stringify(act)+").style.maxWidth=''")
  await move(ctx)
  await new Promise(r=>setTimeout(r,260))
  verify(await evaluate("document.querySelector('.dsbs-tooltip')?.textContent.includes('42%') && getComputedStyle(document.querySelector('.dsbs-tooltip')).opacity==='1'"),'context hover tooltip')
  await picture('hover-context.png')
  await move(ctx,true)
  verify(!await evaluate("document.querySelector('.dsbs-tooltip') !== null"),'open panel suppresses tooltip')
  await evaluate("window.fixtureInvalidate()")
  verify(!await panelAudit(),'projection invalidation closes active detail')
  await move(ctx,true)
  await evaluate("window.fixtureSwitch('replacement',{contextPressure:{projectedTokens:3,contextWindow:10}})")
  verify(!await panelAudit(),'session change closes, no stale details')
  await move(ctx,true)
  let contextResult = await panelAudit()
  verify(contextResult?.segments===1 && contextResult.text.includes('30%') && !contextResult.text.includes('工具定义'),'new session missing fourth projection uses one segment')
  await evaluate("window.fixtureUpdate({...window.fixtureSample,contextBreakdown:{systemTokens:0,toolsTokens:0,messageTokens:0}})")
  await move(ctx,true)
  contextResult = await panelAudit()
  verify(contextResult?.segments===1 && (contextResult.text.match(/~0/g)||[]).length===3,'real zero breakdown is displayed')
  await evaluate("window.fixtureUnload()")
  verify(!await panelAudit(),'unload clears the open surface')
  await navigate('dark',false,true)
  await move(ctx,true)
  verify((await panelAudit())?.text.includes('42%'),'reopen uses only the current sample')
  await key('Escape',27)
  // Scrollability in constrained space; browser fixtures above use the requested window sizes.
  await resize(400,225)
  await navigate('light',false,true)
  await move(use,true)
  const constrained = await panelAudit()
  verify(constrained?.scroll > constrained?.client && Math.abs(constrained.panel.bottom + 8 - constrained.trigger.top)<=1,'severely constrained surface scrolls above trigger')
  await resize(1024,720)
  await navigate('light',false,true)
  const history = alpha2Artwork()
  const historicalComparison = history.legacy
    ? {status:'passed'} : {status:'skipped',reason:history.reason}
  if (!history.legacy) console.log('SKIP alpha.2 historical comparison: ' + history.reason)
  icons.push(...await evaluate('(() => {const hasHistory = ' + Boolean(history.legacy) + ';' + (history.legacy ?? '') + String.raw`
    const track = document.querySelector('[data-fixture="plain"] .rail')
    const comparison = hasHistory ? document.createElement('article') : null
    if (comparison) {
      comparison.setAttribute('data-dsbs-metrics','')
      comparison.style.cssText = 'position:absolute;inset:70px 32px auto;padding:16px;font:14px system-ui;border:1px solid #aaa;border-radius:12px'
      const title = document.createElement('h2'); title.textContent = '三图标放大对照：alpha.2 → 0.1.0（DSH 原生规格）'; comparison.append(title)
      document.body.append(comparison)
    }
    const measure = (svg, node) => {
      const r=svg.getBoundingClientRect(), text=document.createRange()
      text.selectNodeContents(node)
      const t=text.getBoundingClientRect(), b=svg.getBBox()
      const stroke=[...svg.children].map(el=>parseFloat(getComputedStyle(el).strokeWidth))
      return {viewBox:svg.getAttribute('viewBox'),width:r.width,height:r.height,stroke:stroke[0],
        vector:svg.firstElementChild.getAttribute('vector-effect'),bbox:[b.width,b.height].map(x=>+x.toFixed(3)),
        renderedPath:[b.width*r.width/svg.viewBox.baseVal.width,b.height*r.height/svg.viewBox.baseVal.height].map(x=>+x.toFixed(3)),
        textSize:getComputedStyle(node).fontSize,delta:+((r.top+r.bottom-t.top-t.bottom)/2).toFixed(3)}
    }
    return ['activity','usage','context'].map((kind,i) => {
      const btn=track.querySelector('.'+kind), svg=btn.querySelector('svg'), read=btn.querySelector('.dsbs-reading')
      const current=measure(svg,read)
      if (!hasHistory) return {kind,before:null,current}
      const row=document.createElement('div')
      row.style.cssText='display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:12px 0'
      comparison.append(row)
      const beforeIcon=icon(h,kind,42)
      const label=['仪表盘','数据库','上下文圆环'][i]
      const attach=(shape, version, live) => {
        const sample=document.createElement('div')
        sample.style.cssText='display:flex;align-items:center;font:12px/20px system-ui;gap:6px;height:20px;width:max-content'
        const text=document.createElement('span');text.textContent=label
        sample.append(shape,text)
        const box=document.createElement('div')
        box.style.cssText='padding:8px;background:#8881;min-height:73px'
        box.append(sample)
        row.append(box)
        const data=live ?? measure(shape,text)
        const annot=document.createElement('div')
        annot.style.cssText='margin-top:34px;font:12px system-ui'
        annot.textContent=version+' | '+data.viewBox+' | '+data.width+'×'+data.height+' px | stroke '+data.stroke+' | ΔY '+data.delta+' px | 路径 '+data.renderedPath.join('×')
        sample.style.transform='scale(2.5)'
        sample.style.transformOrigin='top left'
        box.append(annot)
        return data
      }
      const oldTrack=beforeIcon.querySelector('.dsbs-track')
      if (oldTrack) { oldTrack.style.stroke='currentColor'; oldTrack.style.opacity='.26' }
      const before=attach(beforeIcon,'alpha.2')
      attach(svg.cloneNode(true),'0.1.0',current)
      return {kind,before,current}
    })
  })()`))
  for (const {kind,before,current} of icons) {
    verify(current.width===14 && current.height===14 && current.textSize==='12px' && Math.abs(current.delta)<=1,'icon aligned: '+JSON.stringify(current))
    verify(current.viewBox===(kind==='context'?'0 0 14 14':'0 0 16 16') &&
      current.stroke===(kind==='context'?2:1) &&
      (kind==='context'||current.vector==='non-scaling-stroke'),'native icon geometry '+kind)
    if (before && kind==='activity') verify(current.renderedPath[1]>before.renderedPath[1],'native gauge is taller')
    if (before && kind==='usage') verify(Math.abs(current.renderedPath[1]-icons[0].current.renderedPath[1])<2.5,'native glyph path heights closer')
  }
  if (history.legacy) await picture('icons-magnified-before-after.png')

  let quotaAssertions = 0
  const quotaVerify = (actual,message) => { assert.ok(actual,message); quotaAssertions++ }
  const quotaLayouts = []
  const quota = select('quota')
  for (const theme of ['light','dark']) for (const w of [1440,1024,820,400,320]) {
    await resize(w,720)
    await navigate(theme,false,true,'stale')
    await readAudit(true)
    const layout = await evaluate(`(() => {
      const button=document.querySelector('${quota}'), rail=button.parentElement, r=rail.getBoundingClientRect()
      const core=[...rail.querySelectorAll('[data-dsbs-reading]:not(.dsbs-quota)')]
      return {text:button.innerText, label:button.getAttribute('aria-label'), expanded:button.getAttribute('aria-expanded'),
        controls:!!document.getElementById(button.getAttribute('aria-controls')),
        core:core.map(x=>x.innerText.replace(/\\s+/g,' ')),
        visible:core.every(x=>{const a=x.getBoundingClientRect(), t=x.querySelector('.dsbs-reading')
          return a.left >= r.left-1 && a.right <= r.right+1 && t.scrollWidth <= t.clientWidth+1}),
        calls:window.fixtureQuotaCalls(), overflow:document.documentElement.scrollWidth > innerWidth}
    })()`)
    const label = theme + '/' + w
    quotaVerify(w <= 400 ? layout.text.includes('额度 · 3 ▾')
      : ['Codex 62%','Claude 85%','Antigravity 42%'].every(x=>layout.text.includes(x)),label+' collapsed rail')
    quotaVerify(layout.core.length===3 && layout.core[0].includes('48 tok/s') &&
      layout.core[1].includes('缓存命中 85%') && layout.core[2].includes('42%') && layout.visible && !layout.overflow,label+' five metrics, no clipping')
    quotaVerify(layout.label.includes('Codex 剩余 62%') && layout.controls && layout.expanded==='false',label+' accessible name/controls')
    quotaVerify(layout.calls===1,label+' one initial cache read')
    await picture('quota-'+theme+'-'+w+'-rail.png')
    await move(quota,true)
    const panel = await panelAudit()
    quotaVerify(panel.id==='quota' && panel.layer && panel.control && panel.label==='本机订阅额度' &&
      panel.side==='top' && Math.abs(panel.panel.bottom + 8 - panel.trigger.top)<=1 && panel.panel.left>=12 && panel.panel.right<=w-12 &&
      panel.panel.bottom < panel.rail.top,
    label+' quota panel geometry/top layer')
    quotaVerify(['更新于','北京时间','数据较旧','Plus','Pro','5 小时','每周','每月','重置：','3 分钟内存缓存'].every(x=>panel.text.includes(x)) &&
      !panel.text.includes('10%') && !panel.text.includes('UTC'),label+' detail fields, Beijing time and disabled window')
    quotaVerify(await evaluate('fixtureQuotaCalls()===1'),label+' opening deduped')
    if (w===320 || w===1440) await picture('quota-'+theme+'-'+w+'-panel.png')
    quotaLayouts.push({theme,w,layout,panel})
  }
  await resize(320,320)
  await navigate('light',false,true,'grok')
  await evaluate(`document.querySelector('${select('context')}').focus()`)
  await key('Tab',9)
  quotaVerify(await evaluate("document.activeElement.dataset.dsbsReading==='quota' && document.activeElement.matches(':focus-visible')"),'Tab to visible quota focus')
  await key('Enter',13)
  const short = await panelAudit()
  quotaVerify(short.scroll>short.client && short.panel.top>=12 && short.text.includes('Grok'),'short-window internal scroll/Grok')
  await key('Tab',9)
  quotaVerify(await evaluate("document.activeElement.matches('.dsbs-panel-quota')"),'Tab into scrollable panel')
  await key('Tab',9)
  quotaVerify(await evaluate("document.activeElement.matches('input[type=checkbox][data-quota-choice]')"),'Tab reaches first service checkbox')
  for (let i=0;i<4;i++) await key('Tab',9)
  await key('Enter',13)
  quotaVerify(await evaluate("document.querySelector('.dsbs-panel-quota [role=status]').textContent==='已刷新最新额度' && fixtureQuotaCalls()===2"),'manual refresh bypasses 3-minute cache')
  await key('Escape',27)
  quotaVerify(!(await panelAudit()) && await evaluate("document.activeElement.dataset.dsbsReading==='quota'"),'Escape restores quota focus')
  await key(' ',32,'Space')
  quotaVerify((await panelAudit())?.id==='quota','Space opens quota')
  await key(' ',32,'Space')
  quotaVerify(!(await panelAudit()),'same trigger closes')
  await move(quota,true)
  await move(select('context'),true)
  quotaVerify((await panelAudit())?.id==='context','quota→context mutually exclusive')
  await move(quota,true)
  quotaVerify((await panelAudit())?.id==='quota','context→quota mutually exclusive')
  // Click in the viewport gutter: the title can sit beneath the top-layer panel.
  for (const type of ['mousePressed','mouseReleased']) {
    await cdp('Input.dispatchMouseEvent',{type,x:5,y:32,button:'left',clickCount:1})
  }
  quotaVerify(!(await panelAudit()) && await evaluate("document.activeElement.dataset.dsbsReading==='quota'"),'outside click restores quota focus')
  await evaluate("fixtureQuotaAdvance(180000); new Promise(resolve=>setTimeout(resolve,150))")
  quotaVerify(await evaluate('fixtureQuotaCalls()===2'),'idle after 180 seconds does not poll')
  await evaluate("fixtureSwitch('quota-replacement',fixtureSample)")
  quotaVerify(await evaluate('fixtureQuotaCalls()===3'),'session switch may read after 3-minute cooldown')
  await evaluate('fixtureQuotaAdvance(180000)')
  await move(quota,true)
  quotaVerify(await evaluate('fixtureQuotaCalls()===4'),'opening may read after 3-minute cooldown')
  for (const mode of ['empty','failure']) {
    await navigate('light',false,true,mode)
    quotaVerify(await evaluate(`document.querySelector('${quota}').innerText==='额度 —' && fixtureQuotaCalls()===1`),mode+' quiet fallback')
    await move(quota,true)
    quotaVerify((await panelAudit())?.text.includes('暂时没有已识别的订阅或可用额度'),mode+' fallback detail')
  }
  await resize(1024,720)
  await navigate('light',false,true,'partial')
  const marks = await evaluate(`(() => {
    const button=document.querySelector('${quota}')
    return [...button.querySelectorAll('.dsbs-quota-service')].map(x=>[x.innerText,
      x.querySelector('img')?.naturalWidth > 0, x.querySelector('svg path')?.getAttribute('fill') ?? null])
  })()`)
  quotaVerify(marks.length===3 && marks[0][0]==='Codex 62%' && marks[0][1] && marks[1][0]==='Claude —' &&
    marks[1][2]==='#D97757' && marks[2][0]==='Antigravity —' && marks[2][1],'inline PNGs and official Claude path with both unavailable states')
  await picture('quota-partial-wide.png')

  // v0.2.2 unified auto-discovery mode: Codex + Antigravity + merged OpenCode (Go _ Zen with official logo) on rail,
  // Claude Code via OpenCode note in popover only, Gemini CLI collapsed, signed-out Grok & DeepSeek Account hidden, Beijing time (0 UTC).
  await navigate('light',false,true,'discovery')
  const openCodeOfficialPath = 'M22 24H2V0h20zM17 4.8H7v14.4h10z'
  const discRail = await evaluate(`(() => {
    const button=document.querySelector('${quota}'), rail=button.parentElement
    const railRect=rail.getBoundingClientRect()
    const ocGroup=button.querySelector('[data-dsbs-quota-group="opencode"]')
    const ocSvg=ocGroup?.querySelector('svg.dsbs-quota-mark')
    const sep=ocGroup?.querySelector('.dsbs-quota-oc-sep')
    const sepRect=sep ? sep.getBoundingClientRect() : null
    return {
      text:button.innerText,
      initials:[...button.querySelectorAll('.dsbs-quota-initial')].map(x=>x.textContent),
      svgs:button.querySelectorAll('svg.dsbs-quota-mark').length,
      svgHtml:button.innerHTML,
      ocGroups:button.querySelectorAll('[data-dsbs-quota-group="opencode"]').length,
      ocPath:ocSvg?.querySelector('path')?.getAttribute('d') ?? null,
      ocFill:ocSvg?.querySelector('path')?.getAttribute('fill') ?? null,
      ocRectFill:ocSvg?.querySelector('rect')?.getAttribute('fill') ?? null,
      sepAriaHidden:sep?.getAttribute('aria-hidden') ?? null,
      sepRect:sepRect ? { x:sepRect.x, y:sepRect.y, width:sepRect.width, height:sepRect.height, bottom:sepRect.bottom } : null,
      railBottom:railRect.bottom,
      ocItems:[...(ocGroup?.querySelectorAll('.dsbs-quota-oc-item') || [])].map(x=>x.textContent),
    }
  })()`)
  quotaVerify(['Codex 62%','Antigravity 42%','Go 95%','Zen $9.85'].every(x=>discRail.text.includes(x))
    && !discRail.text.includes('Claude') && !discRail.text.includes('Grok') && !discRail.text.includes('Gemini')
    && discRail.initials.length === 0 && discRail.svgs === 1 && discRail.ocGroups === 1
    && discRail.ocPath === openCodeOfficialPath && discRail.ocFill === '#000000' && discRail.ocRectFill === '#fff'
    && !discRail.svgHtml.includes('#10b981') && !discRail.svgHtml.includes('#6366f1')
    && discRail.sepAriaHidden === 'true' && discRail.sepRect && discRail.sepRect.width >= 6 && discRail.sepRect.width <= 8
    && discRail.sepRect.height >= 1 && discRail.sepRect.height <= 2.5 && discRail.sepRect.bottom <= discRail.railBottom + 0.5
    && discRail.ocItems.join('|') === 'Go 95%|Zen $9.85',
    'discovery rail merges OpenCode Go/Zen with 1 official logo and in-bounds low short horizontal separator')
  await move(quota,true)
  const discPanel = await panelAudit()
  quotaVerify(['OpenCode','OpenCode Go','OpenCode Zen','可用余额','9.846937 USD','Claude Code','走 OpenCode 计费','北京时间','2027-01-01 08:00 北京时间','已识别本地 Agent']
    .every(x=>discPanel?.text.includes(x)) && !discPanel.text.includes('UTC') && !discPanel.text.includes('Grok') && !discPanel.text.includes('DeepSeek 账号'),
    'discovery popover unifies Go/Zen/Claude-note/collapsed-unsupported with Beijing time and zero UTC')
  const ocSectionAudit = await evaluate(`(() => {
    const sec=document.querySelector('.dsbs-panel-quota .dsbs-quota-section-opencode')
    const svg=sec?.querySelector('.dsbs-quota-oc-head svg.dsbs-quota-mark')
    const rect=svg ? svg.getBoundingClientRect() : null
    return {
      exists:Boolean(sec),
      headText:sec?.querySelector('.dsbs-quota-oc-head')?.textContent || '',
      svgPath:svg?.querySelector('path')?.getAttribute('d') ?? null,
      svgSize:rect ? [Math.round(rect.width), Math.round(rect.height)] : null,
      subs:sec?.querySelectorAll('.dsbs-quota-oc-sub').length ?? 0,
      choices:[...(sec?.querySelectorAll('input[data-quota-choice]') || [])].map(x=>[x.dataset.quotaChoice, x.checked]),
    }
  })()`)
  quotaVerify(ocSectionAudit.exists && ocSectionAudit.headText.trim() === 'OpenCode'
    && ocSectionAudit.svgPath === openCodeOfficialPath && ocSectionAudit.svgSize?.[0] === 12 && ocSectionAudit.svgSize?.[1] === 12
    && ocSectionAudit.subs === 2
    && ocSectionAudit.choices.length === 2 && ocSectionAudit.choices[0][0] === 'OpenCode Go' && ocSectionAudit.choices[1][0] === 'OpenCode Zen',
    'popover merges OpenCode Go and Zen under 12px official logo with independent checkboxes')
  quotaVerify(await evaluate("document.querySelector('[data-dsbs-unsupported-agents]').open === false && document.querySelector('[data-dsbs-unsupported-agents]').textContent.includes('Gemini CLI')"),
    'unsupported CLI agents collapsed by default')
  await picture('quota-v021-discovery-light.png')

  // Verify all 4 OpenCode visibility combinations via independent popover checkboxes and restore clean state.
  const readOcRail = () => evaluate(`(() => {
    const button=document.querySelector('${quota}')
    const g=button.querySelector('[data-dsbs-quota-group="opencode"]')
    return {
      groups:button.querySelectorAll('[data-dsbs-quota-group="opencode"]').length,
      svgs:button.querySelectorAll('svg.dsbs-quota-mark').length,
      seps:button.querySelectorAll('.dsbs-quota-oc-sep').length,
      items:[...(g?.querySelectorAll('.dsbs-quota-oc-item') || [])].map(x=>x.textContent),
      narrow:button.querySelector('.dsbs-quota-narrow')?.textContent || '',
    }
  })()`)
  await evaluate("document.querySelector('[data-quota-choice=\"OpenCode Zen\"]').click()")
  const ocOnlyGo = await readOcRail()
  quotaVerify(ocOnlyGo.groups === 1 && ocOnlyGo.svgs === 1 && ocOnlyGo.seps === 0 && ocOnlyGo.items.join('|') === 'Go 95%' && ocOnlyGo.narrow === '额度 · 3 ▾',
    'hiding Zen leaves Go with official icon and zero dangling separator')
  await evaluate("document.querySelector('[data-quota-choice=\"OpenCode Go\"]').click()")
  const ocNone = await readOcRail()
  quotaVerify(ocNone.groups === 0 && ocNone.svgs === 0 && ocNone.seps === 0 && ocNone.narrow === '额度 · 2 ▾',
    'hiding both Go and Zen removes the OpenCode group container completely')
  await evaluate("document.querySelector('[data-quota-choice=\"OpenCode Zen\"]').click()")
  const ocOnlyZen = await readOcRail()
  quotaVerify(ocOnlyZen.groups === 1 && ocOnlyZen.svgs === 1 && ocOnlyZen.seps === 0 && ocOnlyZen.items.join('|') === 'Zen $9.85' && ocOnlyZen.narrow === '额度 · 3 ▾',
    'showing only Zen renders official icon with zero dangling separator')
  await evaluate("document.querySelector('[data-quota-choice=\"OpenCode Go\"]').click()")
  const ocRestored = await readOcRail()
  quotaVerify(ocRestored.groups === 1 && ocRestored.svgs === 1 && ocRestored.seps === 1 && ocRestored.items.join('|') === 'Go 95%|Zen $9.85' && ocRestored.narrow === '额度 · 4 ▾',
    'restoring Go brings back both items and separator cleanly')
  quotaVerify(await evaluate('readQuotaHidden().length === 0'), 'checkbox round-trip restores empty hidden preference')

  await navigate('dark',false,true,'discovery')
  await move(quota,true)
  await picture('quota-v021-discovery-dark.png')

  // v0.2.2 OpenCode rail screenshots across light/dark x 1440/1024/420/400/320 + 2x wide quota capsule close-ups.
  for (const theme of ['light', 'dark']) {
    for (const w of [1440, 1024, 420, 400, 320]) {
      await resize(w, 720)
      await navigate(theme, false, true, 'discovery')
      await readAudit(true)
      await picture('opencode-rail-' + theme + '-' + w + '.png')
      if (w === 1440) {
        const clip = await evaluate(`(() => {
          const r = document.querySelector('${quota}').getBoundingClientRect()
          return { x: Math.max(0, Math.floor(r.left - 16)), y: Math.max(0, Math.floor(r.top - 14)), width: Math.ceil(r.width + 32), height: Math.ceil(r.height + 28), scale: 2 }
        })()`)
        const shot = await cdp('Page.captureScreenshot', { format: 'png', clip })
        writeFileSync(join(out, 'opencode-closeup-' + theme + '-2x.png'), Buffer.from(shot.data, 'base64'))
      }
    }
  }

  await resize(400,720)
  await navigate('dark',false,true,'unavailable')
  quotaVerify(await evaluate(`document.querySelector('${quota}').innerText==='额度 —'`),'all-placeholder compact reading')
  await move(quota,true)
  const shortFallback = await panelAudit()
  quotaVerify(['Codex','Claude','暂无可读数据'].every(x=>(shortFallback.text||'').includes(x)), 'all-placeholder names in dialog')

  const tallComposer = []
  for (const [w,h,theme] of [[1024,720,'light'],[320,320,'dark']]) {
    await resize(w,h)
    await navigate(theme,false,true,'grok')
    const initialHeight = await evaluate("document.querySelector('[data-fixture=plain] [data-composer-card]').getBoundingClientRect().height")
    quotaVerify(await evaluate("document.querySelector('.dsbs-quota-initial').textContent==='GX'"),'Grok uses GX, not a vendor mark')
    for (const kind of [...kinds,'quota']) {
      await move(select(kind),true)
      if (kind===kinds[0]) {
        await evaluate('fixtureGrowComposer()')
        await readAudit(true)
      }
      const a = await panelAudit()
      quotaVerify(a?.id===kind && a.layer && a.side==='top' && a.card.height>=initialHeight+100 &&
        Math.abs(a.panel.bottom+8-a.trigger.top)<=1 && a.panel.bottom < a.rail.top &&
        a.panel.bottom>a.card.top && a.panel.top<a.card.bottom && a.panel.top>=12 &&
        a.rail.bottom<h && a.panel.left>=12 && a.panel.right<=w-12,'tall composer '+w+'/'+kind+' '+JSON.stringify(a))
      a.screenshot = 'tall-composer-'+w+'x'+h+'-'+kind+'.png'
      await picture(a.screenshot)
      tallComposer.push({w,h,theme,...a})
    }
  }
  const filterEvidence = []
  const filterState = () => evaluate(`(() => {
    const button=document.querySelector('${quota}')
    const panel=document.querySelector('.dsbs-panel-quota')
    return {rail:button.innerText,choices:[...(panel?.querySelectorAll('[data-quota-choice]')??[])].map(x=>[x.dataset.quotaChoice,x.checked]),
      groups:[...(panel?.querySelectorAll('.dsbs-quota-group-title')??[])].map(x=>[x.textContent,x.parentElement.innerText]),
      stored:readQuotaHidden(),calls:fixtureQuotaCalls()}
  })()`)
  await resize(1024,720)
  await navigate('light',false,true,'grouped')
  await move(quota,true)
  const groups = await filterState()
  quotaVerify(groups.groups.length===2 && groups.groups[0][0]==='Gemini Models' && groups.groups[1][0]==='Claude and GPT models' &&
    ['weekly','5h','Pool A fixture','72%'].every(x=>groups.groups[0][1].includes(x)) &&
    ['weekly','5h','Pool B fixture','42%'].every(x=>groups.groups[1][1].includes(x)) && groups.rail.includes('Antigravity 42%'),'host group titles, descriptions and lowest percent')
  await picture('quota-grouped-wide.png')
  await evaluate("document.querySelector('[data-quota-choice=Codex]').focus()")
  await key(' ',32,'Space')
  const hidden = await filterState()
  quotaVerify(!hidden.rail.includes('Codex') && hidden.choices.length===3 && hidden.choices[0][0]==='Codex' &&
    hidden.choices[0][1]===false && hidden.stored.join(',')==='Codex' && hidden.calls===1,'keyboard hides only the rail and writes preference without reloading quota')
  quotaVerify(await evaluate("document.activeElement.dataset.quotaChoice==='Codex'"),'checkbox keeps keyboard focus when the rail updates')
  await evaluate("for (const el of document.querySelectorAll('[data-quota-choice]:checked')) el.click()")
  const allHidden = await filterState()
  quotaVerify(allHidden.rail==='额度 · 0 ▾' && allHidden.choices.length===3 && allHidden.choices.every(x=>!x[1]),'all hidden retains entry and every checkbox')
  filterEvidence.push({state:'all-hidden-wide',...allHidden})
  await key('Escape',27)
  await resize(320,320)
  await Promise.all([once('Page.loadEventFired',sessionId),cdp('Page.reload')])
  quotaVerify((await filterState()).rail==='额度 · 0 ▾','all hidden persists after reload on narrow viewport')
  await move(quota,true)
  await picture('quota-filter-all-hidden-320.png')
  await evaluate("document.querySelector('[data-quota-choice=Antigravity]').click()")
  const restoredFilter = await filterState()
  quotaVerify(restoredFilter.rail==='额度 · 1 ▾' && restoredFilter.choices.length===3 && restoredFilter.choices[2][1] &&
    restoredFilter.stored.join(',')==='Codex,Claude','restore one service directly from narrow empty selection')
  filterEvidence.push({state:'restored-one-narrow',...restoredFilter})
  await navigate('dark',false,true,'unavailable')
  quotaVerify((await filterState()).rail==='额度 · 0 ▾','stored filter also applies to placeholders')
  await move(quota,true)
  await evaluate("document.querySelector('[data-quota-choice=Codex]').click()")
  quotaVerify((await filterState()).rail==='额度 —','selected placeholder shows no-value entry, not zero selected')
  await navigate('dark',false,true,'blocked')
  const blocked = await filterState()
  quotaVerify(blocked.rail==='额度 · 3 ▾' && !blocked.stored.length,'blocked storage defaults to all visible')
  await move(quota,true)
  await evaluate("document.querySelector('[data-quota-choice=Claude]').click()")
  quotaVerify((await filterState()).rail==='额度 · 2 ▾' && !(await filterState()).stored.length,'blocked write keeps current view responsive without persistence')
  console.log('PASS quota: ' + quotaLayouts.length + ' layouts, ' + quotaAssertions + ' assertions')

  // v0.2.2 settings update card light/dark audit & screenshot capture.
  const settingsEvidence = []
  let settingsAssertions = 0
  const settingsVerify = (actual, message) => { assert.ok(actual, message); settingsAssertions++ }
  const settingsStates = [
    ['up-to-date', 'up-to-date'],
    ['available', 'available'],
    ['updating-percent', 'updating'],
    ['updating-verifying', 'updating'],
    ['succeeded-restart-on', 'succeeded'],
    ['succeeded-restart-off', 'succeeded'],
    ['failed-rollback', 'failed'],
    ['rolled-back', 'rolled-back'],
    ['degraded', 'degraded'],
  ]
  await resize(760, 680)
  for (const theme of ['light', 'dark']) {
    for (const [scenario, expectedState] of settingsStates) {
      const url = pathToFileURL(resolve('dist/preview.html'))
      url.searchParams.set('layout', 'settings')
      url.searchParams.set('theme', theme)
      url.searchParams.set('updateState', scenario)
      const loaded = once('Page.loadEventFired', sessionId)
      await Promise.all([loaded, cdp('Page.navigate', { url: url.href })])
      await evaluate('window.fixtureSettingsReady')
      const snap = await evaluate(`(() => {
        const root = document.querySelector('[data-dsbs-settings]')
        const card = root?.querySelector('[data-dsbs-update-card]')
        const keyForm = root?.querySelector('form.dsbs-settings-card')
        const notice = card?.querySelector('[data-dsbs-update-notice]')
        const progress = card?.querySelector('[data-dsbs-progress-mode]')
        return {
          state: card?.dataset.dsbsUpdateState || null,
          version: card?.querySelector('[data-dsbs-current-version]')?.textContent || '',
          badge: card?.querySelector('[data-dsbs-update-badge]')?.textContent || '',
          buttons: [...(card?.querySelectorAll('button') || [])].map(b => ({
            text: b.textContent,
            type: b.getAttribute('type'),
            disabled: b.disabled,
            restart: b.hasAttribute('data-dsbs-update-restart'),
            rollback: b.hasAttribute('data-dsbs-update-rollback'),
            start: b.hasAttribute('data-dsbs-update-start'),
          })),
          noticeTone: notice?.dataset.dsbsTone || null,
          noticeText: notice?.textContent || '',
          progressMode: progress?.dataset.dsbsProgressMode || null,
          progressNow: progress?.getAttribute('aria-valuenow') || null,
          hasKeyCard: Boolean(keyForm && keyForm.querySelector('#dsbs-opencode-key')),
          keyState: keyForm?.querySelector('[data-dsbs-key-state]')?.dataset.dsbsKeyState || null,
          overflow: document.documentElement.scrollWidth > innerWidth,
        }
      })()`)
      const tag = theme + '/' + scenario
      settingsVerify(snap.state === expectedState, tag + ' state=' + snap.state)
      settingsVerify(snap.version === '当前版本 v0.2.3', tag + ' version=' + snap.version)
      settingsVerify(snap.hasKeyCard && snap.keyState === 'configured', tag + ' key card coexists')
      settingsVerify(!snap.overflow, tag + ' no horizontal overflow')
      settingsVerify(snap.buttons.every(b => b.type === 'button'), tag + ' all update buttons type=button')
      if (scenario === 'available') {
        settingsVerify(snap.buttons.some(b => b.start && b.text === '一键更新'), tag + ' one-click update button')
      }
      if (scenario === 'updating-percent') {
        settingsVerify(snap.progressMode === 'determinate' && snap.progressNow === '64', tag + ' determinate progress')
      }
      if (scenario === 'updating-verifying') {
        settingsVerify(snap.progressMode === 'verifying', tag + ' verifying progress')
      }
      if (scenario === 'succeeded-restart-on') {
        settingsVerify(snap.buttons.some(b => b.restart), tag + ' restart shown when supported=true')
      }
      if (scenario === 'succeeded-restart-off') {
        settingsVerify(!snap.buttons.some(b => b.restart) && snap.noticeText.includes('请重启客户端或宿主服务后生效'), tag + ' restart hidden when supported=false')
      }
      if (scenario === 'failed-rollback') {
        settingsVerify(snap.noticeTone === 'error' && snap.buttons.some(b => b.rollback) && !snap.noticeText.includes('synthetic fixture detail'), tag + ' failed rollback + sanitized message')
      }
      if (scenario === 'rolled-back') {
        settingsVerify(snap.noticeTone === 'ok' && snap.buttons.some(b => b.restart), tag + ' rolled-back state')
      }
      if (scenario === 'degraded') {
        settingsVerify(snap.buttons.length === 0 && snap.noticeTone === 'neutral' && snap.noticeText.includes('插件详情页或插件市场'), tag + ' quiet degraded fallback')
      }
      const file = 'settings-' + theme + '-' + scenario + '.png'
      await picture(file)
      settingsEvidence.push({ theme, scenario, screenshot: file, ...snap })
    }
  }
  console.log('PASS settings: ' + settingsEvidence.length + ' screenshots, ' + settingsAssertions + ' assertions')

  const inlineMarks = new Set(Object.values(quotaLogos).filter(mark=>mark.kind==='image').map(mark=>mark.src))
  const remote = events.filter(e => e.method === 'Network.requestWillBeSent' &&
    !/^file:/.test(e.params.request.url) && !inlineMarks.has(e.params.request.url))
  const problems = events.filter(e => e.method === 'Runtime.exceptionThrown' ||
    e.method === 'Runtime.consoleAPICalled' && ['error','warning'].includes(e.params.type) ||
    e.method === 'Log.entryAdded' && ['error','warning'].includes(e.params.entry.level))
  assert.deepEqual(remote, [])
  assert.deepEqual(problems, [])
  writeFileSync(join(out,'chrome-layout-audit.json'), JSON.stringify({
    browser:browser.product, page:'dist/preview.html', before, cases, liveResize, sidebars,
    replacement:replacement.rows[0], fallback:fallback.result.value, restored:restored.rows[0],
    remoteRequests:remote.length, consoleProblems:problems.length, panels, interactionAssertions, icons, historicalComparison,
    quotaLayouts, quotaAssertions, tallComposer, filterEvidence, settingsEvidence, settingsAssertions,
  },null,2) + '\n')
  console.log('PASS ' + browser.product + ': ' + cases.length + ' rail screenshots, ' + panels.length + ' panel layouts, ' + interactionAssertions + ' interaction assertions, ' + cases.reduce((n,x) => n+x.rows.length,0) + ' layouts, 36 live resize + 18 sidebar layouts, card replacement, theme fallback, 0 remote page requests, 0 console problems')
} finally {
  clearTimeout(cutoff)
  if (child.pid && child.exitCode === null) {
    let shutdown
    await Promise.race([call('Browser.close').catch(() => {}), new Promise(r => { shutdown = setTimeout(r,3000) })])
    clearTimeout(shutdown)
    await Promise.race([closed, new Promise(r => { shutdown = setTimeout(r,3000) })])
    clearTimeout(shutdown)
    if (child.exitCode === null && child.signalCode === null) {
      if (process.platform === 'win32') spawnSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{timeout:5000,windowsHide:true})
      else child.kill('SIGKILL')
    }
  }
  try { rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}) }
  catch (err) { console.error(errorLog); throw err }
}
