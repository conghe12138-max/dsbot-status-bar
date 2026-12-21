import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [, , chrome, destination = 'evidence/stage4-native-bottom-bar'] = process.argv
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
  const resize = width => cdp('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:1,mobile:false})
  async function navigate(theme, before = false) {
    const url = pathToFileURL(resolve('dist/preview.html'))
    url.searchParams.set('theme',theme)
    if (before) url.searchParams.set('layout','before')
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
  const remote = events.filter(e => e.method === 'Network.requestWillBeSent' && !/^file:/.test(e.params.request.url))
  const problems = events.filter(e => e.method === 'Runtime.exceptionThrown' ||
    e.method === 'Runtime.consoleAPICalled' && ['error','warning'].includes(e.params.type) ||
    e.method === 'Log.entryAdded' && ['error','warning'].includes(e.params.entry.level))
  assert.deepEqual(remote, [])
  assert.deepEqual(problems, [])
  writeFileSync(join(out,'chrome-layout-audit.json'), JSON.stringify({
    browser:browser.product, page:'dist/preview.html', before, cases, liveResize, sidebars,
    replacement:replacement.rows[0], fallback:fallback.result.value, restored:restored.rows[0],
    remoteRequests:remote.length, consoleProblems:problems.length,
  },null,2) + '\n')
  console.log('PASS ' + browser.product + ': ' + cases.length + ' screenshots, ' + cases.reduce((n,x) => n+x.rows.length,0) + ' layouts, 36 live resize + 18 sidebar layouts, card replacement, theme fallback, 0 remote page requests, 0 console problems')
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
