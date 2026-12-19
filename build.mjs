import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
const path = file => new URL(file, import.meta.url)
const read = file => readFile(path(file), 'utf8')
const out = 'dist/dsbot-status-bar/'
await mkdir(path(out + 'lib/'), { recursive: true })
for (const file of ['package.json', 'cordis.patch.yml', 'README.md']) {
  await copyFile(path(file), path(out + file))
}
await copyFile(path('src/index.js'), path(out + 'lib/index.js'))

// Only these local named exports are bundled; no dependency resolution or network.
const source = async file => (await read('src/' + file + '.js'))
  .replace(/^import \{ contracts, display \} from '\.\/metrics\.js'$/m, '')
  .replace(/^export (?=function |const )/gm, '')
const shared = await source('metrics') + '\n' + await source('view') + '\n' + await source('align')
const css = await read('src/bar.css')
const client = `window.__ModuleLoader__.load({
  id: 'dsbot-status-bar',
  factory(require) {
    ${shared}
    ${await source('client')}
    const plugin = createPlugin(require('react'), summarize, renderBar, visibleSpeed, alignBar, ${JSON.stringify(css)})
    return Object.defineProperty(plugin, Symbol.toStringTag, {value: 'Module'})
  }
})`
await writeFile(path(out + 'lib/client.js'), client)
const preview = (await read('tests/preview.html'))
  .replace('/* BAR */', () => css)
  .replace('/* SHARED */', () => shared)
await writeFile(path('dist/preview.html'), preview)
console.log('Built ' + out + ' and dist/preview.html')
