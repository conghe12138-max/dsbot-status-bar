import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

const [, , npmCli, evidence = 'evidence/package-audit'] = process.argv
assert.ok(npmCli, 'Usage: node tests/package-audit.mjs <npm-cli.js> [evidence directory]')
const dist = resolve('dist')
const staging = join(dist,'dsbot-status-bar')
const out = resolve(evidence)
mkdirSync(out,{recursive:true})
mkdirSync('.tmp',{recursive:true})
const tmp = mkdtempSync(resolve('.tmp/package-audit-'))
const mock = join(tmp,'isolated-fixture')
const archiveRoot = join(tmp,'unpacked')
const installed = join(mock,'node_modules','dsbot-status-bar')
const config = join(mock,'plugins.json')
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const list = root => {
  const files = []
  function walk(dir) {
    for (const entry of readdirSync(dir,{withFileTypes:true})) {
      const file = join(dir,entry.name)
      if (entry.isDirectory()) walk(file)
      else {
        assert.ok(entry.isFile(),'Unexpected non-file: ' + file)
        files.push(relative(root,file).split(sep).join('/'))
      }
    }
  }
  walk(root)
  return files.sort()
}
const snapshot = root => Object.fromEntries(list(root).map(f => [f,hash(join(root,f))]))
const deadline = Date.now() + 170000
const exits = {}
function run(label, exe, args, options = {}) {
  const timeout = Math.max(1, Math.min(60000, deadline - Date.now()))
  const result = spawnSync(exe,args,{encoding:'utf8',windowsHide:true,timeout,maxBuffer:1024*1024,...options})
  exits[label] = result.status
  if (result.status !== 0 || result.error) {
    throw new Error(label + ' exit=' + result.status + ': ' + (result.error || result.stderr).toString().split('\n').slice(-50).join('\n'))
  }
  return result.stdout
}
try {
  mkdirSync(join(mock,'node_modules'),{recursive:true})
  mkdirSync(archiveRoot)
  const baseConfig = '{ "plugins": [] }\n'
  writeFileSync(config,baseConfig)
  writeFileSync(join(mock,'fixture-host.marker'),'isolated host boundary fixture\n')
  const baseline = snapshot(mock)

  // npm receives only a minimal environment and synthetic configuration files.
  // It cannot use the user's auth config, project cache or package registry.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    /^(?:PATH|SYSTEMROOT|WINDIR|COMSPEC|SYSTEMDRIVE|PATHEXT)$/i.test(k)))
  Object.assign(env,{TEMP:tmp,TMP:tmp,HOME:tmp,USERPROFILE:tmp})
  const user = join(tmp,'user.npmrc'), global = join(tmp,'global.npmrc')
  writeFileSync(user,''); writeFileSync(global,'')
  const npm = JSON.parse(run('npm pack --offline',process.execPath,[
    resolve(npmCli),'pack','--offline','--ignore-scripts','--json',
    '--no-audit','--no-fund','--update-notifier=false',
    '--userconfig',user,'--globalconfig',global,'--cache',join(tmp,'cache'),
    '--pack-destination',tmp,
  ],{env,cwd:staging}))
  assert.equal(npm.length,1)
  const manifest = JSON.parse(readFileSync(join(staging,'package.json'),'utf8'))
  assert.equal(npm[0].filename,'dsbot-status-bar-' + manifest.version + '.tgz')
  const candidate = join(tmp,npm[0].filename)
  const tar = process.platform === 'win32' ? 'tar.exe' : 'tar'
  const files = ['LICENSE','README.md','cordis.patch.yml','lib/client.js','lib/index.js','package.json']
  const members = run('tar list',tar,['-tzf',candidate]).trim().split(/\r?\n/).sort()
  assert.deepEqual(members, files.map(f => 'package/' + f))
  run('tar extract',tar,['-xzf',candidate,'-C',archiveRoot])
  renameSync(join(archiveRoot,'package'),installed)
  const stagedHashes = snapshot(staging)
  const installedHashes = snapshot(installed)
  assert.deepEqual(Object.keys(stagedHashes),files)
  assert.deepEqual(installedHashes,stagedHashes)
  const checkoutLib = snapshot(resolve('lib'))
  assert.deepEqual(checkoutLib, {'client.js':installedHashes['lib/client.js'],'index.js':installedHashes['lib/index.js']})
  assert.equal(readFileSync(join(installed,'LICENSE'),'utf8'),readFileSync('LICENSE','utf8').replace(/\r\n/g,'\n'))

  const pkg = JSON.parse(readFileSync(join(installed,'package.json'),'utf8'))
  assert.equal(pkg.name,'dsbot-status-bar')
  assert.equal(pkg.version,'0.2.0')
  assert.equal(pkg.dependencies,undefined)
  assert.equal(pkg.private,true)
  assert.equal(pkg.scripts?.prepare,undefined)
  assert.equal(pkg.main,'./lib/index.js')
  assert.equal(pkg.exports['.'],'./lib/index.js')
  assert.equal(pkg.exports['./client'],'./lib/client.js')
  assert.equal(pkg.dsh.bundle.patch,'./cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform,'web')
  assert.deepEqual(pkg.dsh.client.inject,['@deepseek-ai/dsh-client-ui-conversation'])
  assert.match(readFileSync(join(installed,'cordis.patch.yml'),'utf8'),/^\s*- insert:\s+- id: dsbot-status-bar\s+name: dsbot-status-bar\s+config: \{\}\s*$/)
  assert.equal(readFileSync(config,'utf8'),baseConfig)

  writeFileSync(config,JSON.stringify({plugins:[{name:pkg.name,enabled:true}]}))
  assert.equal(JSON.parse(readFileSync(config,'utf8')).plugins[0].enabled,true)
  const mounted = run('installed bundle lifecycle',process.execPath,[resolve('tests/check.mjs'),installed])
  writeFileSync(config,JSON.stringify({plugins:[{name:pkg.name,enabled:false}]}))
  assert.equal(JSON.parse(readFileSync(config,'utf8')).plugins[0].enabled,false)
  // The extracted bundle lifecycle self-test above verifies disposal; this step
  // removes only the synthetic installed directory and restores its config.
  rmSync(installed,{recursive:true})
  writeFileSync(config,baseConfig)
  assert.equal(existsSync(installed),false)
  const restored = snapshot(mock)
  assert.deepEqual(restored,baseline)

  const file = join(dist,npm[0].filename.replace(/\.tgz$/,'-rc.1.tgz'))
  if (existsSync(file)) assert.equal(hash(file),hash(candidate),'Existing candidate differs; no overwrite')
  else renameSync(candidate,file)
  const sha256 = hash(file)
  writeFileSync(join(out,'package-audit.json'),JSON.stringify({
    mode:'isolated simulated install and lifecycle; no real DSH manager or host',
    file,bytes:npm[0].size,sha256,entries:members,stagedHashes,installedHashes,checkoutLib,baseline,restored,exits,
  },null,2)+'\n')
  process.stdout.write(mounted)
  console.log('PASS package: 6 byte-identical entries (including LICENSE and root lib match), isolated install/lifecycle/uninstall, 2/2 baseline file hashes restored')
  console.log(file + ' SHA-256 ' + sha256)
} finally {
  rmSync(tmp,{recursive:true,force:true,maxRetries:4,retryDelay:200})
}
