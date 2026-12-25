import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function currentUserPattern() {
  try {
    const name = os.userInfo().username || process.env.USERNAME || process.env.USER || ''
    if (typeof name === 'string' && name.length >= 3 && !/^(?:root|user|admin|runner|node|build|ci)$/i.test(name)) {
      return new RegExp(`(?<![A-Za-z0-9])${escapeRegex(name)}(?![A-Za-z0-9])`, 'i')
    }
  } catch {}
  return null
}

export function buildRules({ allowTestFixtures = false } = {}) {
  const userPattern = currentUserPattern()
  const bearerGuard = allowTestFixtures ? '(?!(?:synthetic-|zen-)?fixture(?:-[\\w-]+)?\\b)' : ''
  const secretGuard = allowTestFixtures ? '(?!(?:fixture-only|private-error|synthetic-fixture)["\'])' : ''
  return {
    credential: [
      new RegExp('-----BEGIN (?:[A-Z]+ )*PRIVATE ' + 'KEY-----', 'i'),
      new RegExp('\\b(?:' + 'sk-(?:proj-)?[\\w-]{18,}|sk_(?:live|test)_[\\w-]{18,}|gh[pousr]_[\\w-]{20,}|github_' + 'pat_[\\w-]{20,}|npm_[a-z\\d]{20,}|AKIA[A-Z0-9]{16}|AIza[\\w-]{30,}|xox[baprs]-[\\w-]{20,}|oc_(?!fixture)[\\w-]{20,})\\b'),
      new RegExp('\\beyJ[\\w-]{9,}\\.eyJ[\\w-]{9,}\\.[\\w-]{12,}\\b'),
      new RegExp('\\bBearer\\s+' + bearerGuard + '[\\w.+/=-]{16,}\\b', 'i'),
      new RegExp('(?:api[_-]?key|_authToken|access[_-]?token|refresh[_-]?token|secret|password)["\']?\\s*[:=]\\s*["\']' + secretGuard + '[^"\'\\r\\n]{10,}["\']', 'i'),
      new RegExp('https?://[^/?#\\s"\'@]+:[^/?#\\s"\'@]+@', 'i'),
    ],
    cookie: [
      new RegExp('\\b(?:set-cookie|cookie)\\s*[:=]\\s*[\'"][^\'"\\r\\n]+', 'i'),
      new RegExp('\\bdocument\\.' + 'cookie\\b'),
    ],
    personalPath: [
      new RegExp('(?:\\b[A-Z]:[\\\\/]|file:' + '///|' + '/Use' + 'rs/|' + '/ho' + 'me/)[^\\r\\n"\'<>]{2,}', 'i'),
      new RegExp('(?:~[\\\\/](?:\\.dsh|Documents|Desktop)|\\b(?:USERPROFILE|APPDATA)[\\\\/])', 'i'),
      ...(userPattern ? [userPattern] : []),
    ],
    internalDocument: [
      new RegExp('Codex' + '-Handoff|team/' + 'MEMORY\\.md|\\bW\\d{3,}\\b|[\\w.-]+@(?:localhost|[^\\s"\'@]+\\.internal)\\b', 'i'),
    ],
  }
}

export function scanFiles(root, files, rules = buildRules({ allowTestFixtures: false })) {
  const summary = Object.fromEntries(Object.keys(rules).map(category => [category, 0]))
  const scannedFiles = files.map(file => {
    const abs = join(root, file)
    const bytes = readFileSync(abs)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const contents = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    assert.equal(contents.includes('\0'), false, 'Unexpected binary content: ' + file)
    const matches = Object.entries(rules)
      .filter(([, patterns]) => patterns.some(rule => rule.test(contents)))
      .map(([category]) => category)
    for (const category of matches) summary[category]++
    return { file, bytes: bytes.length, sha256, matches }
  })
  return { summary, files: scannedFiles }
}

function scanRepoFiles(root, files) {
  const strictRules = buildRules({ allowTestFixtures: false })
  const testRules = buildRules({ allowTestFixtures: true })
  const summary = Object.fromEntries(Object.keys(strictRules).map(category => [category, 0]))
  const scannedFiles = files.map(file => {
    const abs = join(root, file)
    const bytes = readFileSync(abs)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const contents = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    assert.equal(contents.includes('\0'), false, 'Unexpected binary content: ' + file)
    const activeRules = file.startsWith('tests/') ? testRules : strictRules
    const matches = Object.entries(activeRules)
      .filter(([, patterns]) => patterns.some(rule => rule.test(contents)))
      .map(([category]) => category)
    for (const category of matches) summary[category]++
    return { file, bytes: bytes.length, sha256, matches }
  })
  return { summary, files: scannedFiles }
}

function listDirFiles(root) {
  const files = []
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) files.push(relative(root, full).split(sep).join('/'))
    }
  }
  walk(root)
  return files.sort()
}

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 })
  if (result.error) throw result.error
  return result
}

export function scanRepo(root) {
  const rules = buildRules({ allowTestFixtures: false })
  const requiredIgnored = [
    '.tmp/probe.txt',
    'evidence/probe.txt',
    'nested/evidence/probe.txt',
    'scratch/probe.txt',
    'dist/probe.txt',
    'candidate.tgz',
    '.npmrc',
    '.env',
    '.env.local',
    '.credentials.yaml',
    '.credentials.local.yaml',
    'secret.pem',
    'private.key',
    'STATUS.md',
    'docs/internal.md',
    'todos/task.md',
  ]
  const ignoreChecks = requiredIgnored.map(sample => {
    const res = git(root, ['check-ignore', '--no-index', '-q', sample])
    return { path: sample, ignored: res.status === 0 }
  })
  const unignored = ignoreChecks.filter(x => !x.ignored).map(x => x.path)

  const listed = git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z'])
  assert.equal(listed.status, 0, listed.stderr)
  const files = listed.stdout.split('\0').filter(Boolean).filter(file => existsSync(join(root, file))).sort()
  const fileScan = scanRepoFiles(root, files)

  const forbiddenTracked = files.filter(file =>
    /(?:^|\/)(?:\.tmp|evidence|scratch|dist)\/|\.(?:tgz|log|pem|key)$|(?:^|\/)\.npmrc$|^\.env(?:\.|$)|(?:^|\/)\.credentials|^STATUS\.md$|^docs\/|^todos\//.test(file))

  const logRes = git(root, ['log', '-n', '20', '--format=%H %an <%ae> %cn <%ce> %s%n%b'])
  assert.equal(logRes.status, 0, logRes.stderr)
  const commitMatches = Object.entries(rules)
    .filter(([, patterns]) => patterns.some(rule => rule.test(logRes.stdout)))
    .map(([category]) => category)

  return {
    mode: 'git-repo-pre-push',
    ignoreChecks,
    unignored,
    forbiddenTracked,
    commitMatches,
    summary: fileScan.summary,
    fileCount: fileScan.files.length,
    files: fileScan.files,
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
if (isMain) {
  const args = process.argv.slice(2)
  const outIndex = args.indexOf('--out')
  const outPath = outIndex >= 0 ? args[outIndex + 1] : undefined
  const dirIndex = args.indexOf('--dir')
  let report
  if (dirIndex >= 0) {
    const target = resolve(args[dirIndex + 1] || '.')
    const { summary, files } = scanFiles(target, listDirFiles(target))
    report = { mode: 'directory', fileCount: files.length, summary, files }
    if (outPath) {
      mkdirSync(dirname(resolve(outPath)), { recursive: true })
      writeFileSync(resolve(outPath), JSON.stringify(report, null, 2) + '\n')
    }
    assert.deepEqual(report.summary, { credential: 0, cookie: 0, personalPath: 0, internalDocument: 0 },
      'Privacy scan flagged files: ' + JSON.stringify(report.files.filter(f => f.matches.length)))
    console.log(`PASS privacy-scan (dir): ${report.fileCount} files scanned, 0 hits`)
  } else {
    const target = resolve('.')
    report = scanRepo(target)
    if (outPath) {
      mkdirSync(dirname(resolve(outPath)), { recursive: true })
      writeFileSync(resolve(outPath), JSON.stringify(report, null, 2) + '\n')
    }
    assert.deepEqual(report.unignored, [], 'Required paths not ignored by .gitignore: ' + report.unignored.join(', '))
    assert.deepEqual(report.forbiddenTracked, [], 'Forbidden paths tracked or unignored: ' + report.forbiddenTracked.join(', '))
    assert.deepEqual(report.commitMatches, [], 'Privacy pattern matched in recent commit messages: ' + report.commitMatches.join(', '))
    assert.deepEqual(report.summary, { credential: 0, cookie: 0, personalPath: 0, internalDocument: 0 },
      'Privacy scan flagged repo files: ' + JSON.stringify(report.files.filter(f => f.matches.length)))
    console.log(`PASS privacy-scan (repo): ${report.fileCount} files scanned, ${report.ignoreChecks.length}/${report.ignoreChecks.length} ignore rules enforced, 0 hits`)
  }
}
