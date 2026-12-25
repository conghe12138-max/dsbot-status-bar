import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const scratch = join(root, '.tmp')
mkdirSync(scratch, {recursive:true})
const tmp = mkdtempSync(join(scratch, 'build-check-'))
const entries = ['backend-quota.mjs','client.js','index.js']
try {
  for (const file of ['build.mjs','package.json','cordis.patch.yml','README.md','LICENSE','src','backend-ledger','tests/preview.html']) {
    cpSync(join(root,file),join(tmp,file),{recursive:true})
  }
  const run = spawnSync(process.execPath, ['build.mjs'], {cwd:tmp, timeout:90000, encoding:'utf8', windowsHide:true})
  if (run.error) throw run.error
  assert.equal(run.status, 0, run.stderr)
  const rootLib = join(root,'lib')
  const lib = join(tmp,'lib')
  const packedLib = join(tmp,'dist','dsbot-status-bar','lib')
  for (const directory of [rootLib,lib,packedLib]) assert.deepEqual(readdirSync(directory).sort(),entries)
  for (const file of entries) {
    const rebuilt = readFileSync(join(lib,file))
    assert.ok(rebuilt.equals(readFileSync(join(rootLib,file))), 'Stale lib/' + file + '; run node build.mjs and include the updated lib/')
    assert.ok(rebuilt.equals(readFileSync(join(packedLib,file))), 'Library output mismatch: ' + file)
  }
  console.log('PASS build:check: checked-in lib/ matches a clean build and staged package byte-for-byte')
} finally {
  rmSync(tmp, {recursive:true,force:true})
}
