import { mkdir, readFile, writeFile } from 'node:fs/promises'
const path = file => new URL(file, import.meta.url)
// Normalize line endings so Windows checkouts and Git archives build identical bytes.
const read = async file => (await readFile(path(file), 'utf8')).replace(/\r\n/g, '\n')
const out = 'dist/dsbot-status-bar/'
await mkdir(path(out + 'lib/'), { recursive: true })
await mkdir(path('lib/'), { recursive: true })
await mkdir(path(out + 'backend-ledger/'), { recursive: true })
for (const file of ['backend-ledger/index.mjs', 'backend-ledger/LICENSE.dsh-provider-usage']) {
  await writeFile(path(out + file), await read(file))
}
for (const file of ['package.json', 'cordis.patch.yml', 'README.md', 'LICENSE']) {
  await writeFile(path(out + file), await read(file))
}
const pkg = JSON.parse(await read('package.json'))
const pluginVersion = typeof pkg.version === 'string' && pkg.version ? pkg.version : '0.0.0'
const index = await read('src/index.js')

// Only these local named exports are bundled; no dependency resolution or network.
const source = async file => (await read('src/' + file + '.js'))
  .replace(/^import \{ [\w, ]+ \} from '\.\/(?:metrics|view|quota|update|settings)\.js'$/gm, '')
  .replace(/^export (?=function |const )/gm, '')
const shared = await source('metrics') + '\n' + await source('quota') + '\n' + await source('view') + '\n' + await source('align') + '\n' + await source('details') + '\n' + await source('update') + '\n' + await source('settings')
const css = await read('src/bar.css')
const settingsCss = await read('src/settings.css')
const client = `window.__ModuleLoader__.load({
  id: 'dsbot-status-bar',
  factory(require) {
    ${shared}
    ${await source('client')}
    const plugin = createPlugin(require('react'), summarize, renderBar, visibleSpeed, detailInputs, alignBar, mountDetails, createSettingsSection, ${JSON.stringify(css)}, ${JSON.stringify(settingsCss)}, ${JSON.stringify(pluginVersion)})
    return Object.defineProperty(plugin, Symbol.toStringTag, {value: 'Module'})
  }
})`
for (const [name, content] of [['index.js',index],['client.js',client],['backend-quota.mjs',await read('src/backend-quota.mjs')]]) {
  await writeFile(path('lib/' + name), content)
  await writeFile(path(out + 'lib/' + name), content)
}
const preview = (await read('tests/preview.html'))
  .replace('/* BAR */', () => css + '\n' + settingsCss)
  .replace('/* VERSION */', () => JSON.stringify(pluginVersion))
  .replace('/* SHARED */', () => shared)
await writeFile(path('dist/preview.html'), preview)
console.log('Built lib/, ' + out + ' and dist/preview.html')
