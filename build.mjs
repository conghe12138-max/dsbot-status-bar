import { mkdir, readFile, writeFile } from 'node:fs/promises'
const path = file => new URL(file, import.meta.url)
// Normalize line endings so Windows checkouts and Git archives build identical bytes.
const read = async file => (await readFile(path(file), 'utf8')).replace(/\r\n/g, '\n')
const out = 'dist/dsbot-status-bar/'
await mkdir(path(out + 'lib/'), { recursive: true })
await mkdir(path('lib/'), { recursive: true })
for (const file of ['package.json', 'cordis.patch.yml', 'README.md', 'LICENSE']) {
  await writeFile(path(out + file), await read(file))
}
const index = await read('src/index.js')

// Only these local named exports are bundled; no dependency resolution or network.
const source = async file => (await read('src/' + file + '.js'))
  .replace(/^import \{ [\w, ]+ \} from '\.\/(?:metrics|view|quota)\.js'$/gm, '')
  .replace(/^export (?=function |const )/gm, '')
const shared = await source('metrics') + '\n' + await source('quota') + '\n' + await source('view') + '\n' + await source('align') + '\n' + await source('details')
const css = await read('src/bar.css')
const client = `window.__ModuleLoader__.load({
  id: 'dsbot-status-bar',
  factory(require) {
    ${shared}
    ${await source('client')}
    const plugin = createPlugin(require('react'), summarize, renderBar, visibleSpeed, detailInputs, alignBar, mountDetails, ${JSON.stringify(css)})
    return Object.defineProperty(plugin, Symbol.toStringTag, {value: 'Module'})
  }
})`
for (const [name, content] of [['index.js',index],['client.js',client]]) {
  await writeFile(path('lib/' + name), content)
  await writeFile(path(out + 'lib/' + name), content)
}
const preview = (await read('tests/preview.html'))
  .replace('/* BAR */', () => css)
  .replace('/* SHARED */', () => shared)
await writeFile(path('dist/preview.html'), preview)
console.log('Built lib/, ' + out + ' and dist/preview.html')
