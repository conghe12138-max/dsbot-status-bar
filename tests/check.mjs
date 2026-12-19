import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { display, contracts } from '../src/metrics.js'
import { renderBar } from '../src/view.js'
import { apply } from '../dist/dsbot-status-bar/lib/index.js'
assert.equal(apply(), undefined)
assert.equal(contracts.length, 5)
for (const x of [undefined, null, Infinity, NaN, -1]) assert.equal(display(x), '—')
assert.equal(display(0), '0')
const h = (type, props, ...children) => ({ type, props, children })
const sample = renderBar(h, {turns:0, steps:1, speed:0, tokens:0, hit:0, context:0})
assert.match(sample.props['aria-label'], /0\/1，均速 0 tok\/s，Token 0，命中 0%，上下文 0%/)
const read = file => readFileSync(new URL('../dist/' + file, import.meta.url), 'utf8')
const html = read('preview.html')
assert.ok(html.includes('748,540,400,320') && html.includes('@container dsbs'))
assert.ok(!html.includes('/* SHARED */'))
new Function(html.split('<script>')[1].split('</script>')[0])
console.log('PASS host, contract, aria, preview script syntax (no browser)')

let moduleDef, dispose, entry, owner = 'other'
const handlers = new Map()
const dock = 'conversation.input.dock', left = 'conversation.input.left'
const slots = {
  inject(key, fn) { assert.equal(key, dock); dispose = fn() },
  entriesOfSlot(key) {
    return [{module:key === left ? 'ds-bot' : owner,
      options:{id:key === left ? 'bot-plus' : 'bot-tail'}}]
  },
  subscribe(key, fn) { handlers.set(key, fn); return () => handlers.delete(key) },
  register(options, component) {
    assert.equal(options.name, dock)
    assert.equal(entry, undefined)
    entry = component
    handlers.get(dock)()
    return () => { entry = undefined }
  }
}
runInNewContext(read('dsbot-status-bar/lib/client.js'), {
  window:{__ModuleLoader__:{load(def){ moduleDef = def }}}, queueMicrotask
}, {timeout:1000})
assert.equal(moduleDef.id, 'dsbot-status-bar')
const plugin = moduleDef.factory(id => { assert.equal(id, 'react'); return {createElement:h} })
plugin.apply({slots, effect() {}})
await Promise.resolve()
assert.equal(entry, undefined)
owner = 'ds-bot'
handlers.get(dock)()
await Promise.resolve()
assert.equal(entry({}), null)
const keys = []
const useProjection = k => { keys.push(k); return {turns:0,steps:3} }
for (const sessionId of ['A','B']) {
  const node = entry({ sessionId, useProjection })
  assert.equal(node.props.key, sessionId)
  assert.match(node.type(node.props).props['aria-label'], /0\/3，均速 —/)
}
assert.deepEqual(keys, Array(2).fill(['sessionStats','tokenUsage','contextPressure']).flat())
owner = 'other'
handlers.get(dock)()
await Promise.resolve()
assert.equal(entry, undefined)
owner = 'ds-bot'
handlers.get(left)()
dispose()
await Promise.resolve()
assert.equal(handlers.size, 0)
assert.equal(entry, undefined)
console.log('PASS simulated loader, mode gate, session keys, projections, unsubscribe and pending cleanup')
