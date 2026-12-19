import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [, , chrome, destination = 'evidence/stage2-implementation'] = process.argv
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
  const $ = (root,selector) => root.querySelector(selector)
  const audit = el => {
    const {x,y,width,height,right,bottom} = el.getBoundingClientRect()
    return {x,y,width,height,right,bottom,client:el.clientWidth,scroll:el.scrollWidth}
  }
  const doc = document.documentElement
  return {
    viewport: innerWidth, scrollWidth:doc.scrollWidth, pageHeight:doc.scrollHeight,
    theme:getComputedStyle(document.body).backgroundColor,
    rows:[...document.querySelectorAll('[data-fixture]')].map(stack => {
      const bar = $(stack,'[data-dsbs-metrics]'), rail = $(bar,'.rail')
      const card = $(stack,'[data-composer-card]'), input = $(stack,'[data-input-scroll]')
      const rs = getComputedStyle(rail), ring = $(rail,'.context i')
      const row = {
        scenario:stack.dataset.fixture, label:bar.getAttribute('aria-label'),
        bar:audit(rail), card:audit(card), input:audit(input), gap:audit(card).y-audit(rail).bottom,
        radius:rs.borderRadius, styleGap:rs.gap, padding:rs.paddingLeft, animation:rs.animationName,
        railBackground:rs.backgroundColor, railShadow:rs.boxShadow,
        circle:audit(ring), fill:ring.style.getPropertyValue('--fill'),
        lowerDock:getComputedStyle($(stack,'[data-composer-dock]')).display,
        obstacles:[...stack.querySelectorAll('.fixture-approval,.fixture-queue,.fixture-attachment')].map(audit),
        items:[...rail.children].map(item => ({
          name:item.className, display:getComputedStyle(item).display,
          rect:audit(item), full:getComputedStyle($(item,'.full')).display,
          compact:getComputedStyle($(item,'.small')).display, compactText:$(item,'.small').textContent,
        })),
      }
      return row
    }),
  }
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
  const cases = []
  for (const theme of ['light','dark']) for (const width of [1024,540,400,320]) {
    const height = 1280
    await cdp('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:1,mobile:false})
    const url = pathToFileURL(resolve('dist/preview.html'))
    url.searchParams.set('theme',theme)
    url.searchParams.set('width',width)
    const loaded = once('Page.loadEventFired',sessionId)
    await Promise.all([loaded, cdp('Page.navigate',{url:url.href})])
    const result = await cdp('Runtime.evaluate',{expression:'(' + pageAudit.toString() + ')()',returnByValue:true})
    assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
    const audit = result.result.value
    assert.equal(audit.rows.length,6)
    assert.equal(audit.viewport,width)
    assert.equal(audit.theme,theme === 'light' ? 'rgb(252, 252, 252)' : 'rgb(20, 20, 20)')
    assert.ok(audit.scrollWidth <= width && audit.pageHeight <= height,
      `${theme}/${width}: page scroll area ${audit.scrollWidth} × ${audit.pageHeight}, viewport ${width} × ${height}`)
    for (const row of audit.rows) {
      const msg = theme + '/' + width + '/' + row.scenario
      assert.equal(row.label, '轮次/步数 12/36，均速 48 tok/s，Token 123456，命中 85%，上下文 42%（上下文为参考值）',msg)
      assert.equal(row.bar.height,28,msg)
      assert.equal(row.radius,'14px',msg)
      assert.equal(row.styleGap,'6px',msg)
      assert.equal(row.padding,'8px',msg)
      assert.equal(row.lowerDock,'none',msg)
      assert.equal(row.animation,'none',msg)
      assert.notEqual(row.railShadow,'none',msg)
      assert.equal(row.fill,'42%',msg)
      assert.equal(row.circle.width,14,msg)
      assert.equal(row.circle.height,14,msg)
      assert.ok(row.gap > 0 && row.bar.y < row.input.y,msg)
      for (const rect of [row.bar,row.card,row.input,...row.obstacles]) {
        assert.ok(rect.x >= 0 && rect.right <= width && rect.scroll <= rect.client,msg)
      }
      for (const rect of row.obstacles) assert.ok(rect.bottom <= row.bar.y || rect.y >= row.bar.bottom,msg)
      assert.deepEqual(row.items.filter(x => x.display !== 'none').map(x => x.name),
        width === 320 ? ['turns','tokens','context'] : width === 400
          ? ['turns','tokens','hit','context'] : ['turns','speed','tokens','hit','context'],msg)
      for (const item of row.items.filter(x => x.display !== 'none')) {
        assert.ok(item.rect.scroll <= item.rect.client,msg + ': ' + item.name + ' truncated')
        assert.equal(item.full === 'none',width !== 1024,msg)
        assert.equal(item.compact !== 'none',width !== 1024,msg)
      }
    }
    const shot = await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})
    const file = 'chrome-' + theme + '-' + width + '.png'
    writeFileSync(join(out,file), Buffer.from(shot.data,'base64'))
    cases.push({theme,width,screenshot:file,...audit})
  }
  const fallback = await cdp('Runtime.evaluate', {returnByValue:true,expression:`(() => {
    const el = document.querySelector('[data-dsbs-metrics]')
    for (const name of ['bg','rim','shadow']) el.style.setProperty('--bt-glass-' + name, 'initial')
    el.style.setProperty('--bt-ink', 'initial')
    const rail = getComputedStyle(el.firstElementChild)
    return {bg:rail.backgroundColor,rim:rail.borderTopColor,shadow:rail.boxShadow,
      inherits:rail.color === getComputedStyle(el.parentElement).color}
  })()`})
  assert.deepEqual(fallback.result.value,{bg:'rgba(0, 0, 0, 0)',rim:'rgba(0, 0, 0, 0)',shadow:'none',inherits:true})
  const remote = events.filter(e => e.method === 'Network.requestWillBeSent' && !/^file:/.test(e.params.request.url))
  const problems = events.filter(e => e.method === 'Runtime.exceptionThrown' ||
    e.method === 'Runtime.consoleAPICalled' && ['error','warning'].includes(e.params.type) ||
    e.method === 'Log.entryAdded' && ['error','warning'].includes(e.params.entry.level))
  assert.deepEqual(remote, [])
  assert.deepEqual(problems, [])
  writeFileSync(join(out,'chrome-layout-audit.json'), JSON.stringify({
    browser:browser.product, page:'dist/preview.html', cases, fallback:fallback.result.value,
    remoteRequests:remote.length, consoleProblems:problems.length,
  },null,2) + '\n')
  console.log('PASS ' + browser.product + ': ' + cases.length + ' screenshots, ' + cases.reduce((n,x) => n+x.rows.length,0) + ' layouts, theme fallback, 0 remote page requests, 0 console problems')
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
