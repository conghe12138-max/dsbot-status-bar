// Browser-only same-origin client for dshmarket public update API v1.
// Cold start makes zero requests and zero timers; callers invoke only after settings mount.
const dsbsMarketApiPrefix = '/dsh-market/api/v1/'
const dsbsMarketSchema = 'dsh-market/update-api/v1'
const dsbsMarketPackage = 'dsbot-status-bar'
const dsbsMarketCapabilitiesPath = '/dsh-market/api/v1/capabilities'
const dsbsMarketCodePattern = /^[A-Za-z0-9_-]{2,64}$/
const dsbsMarketPollIntervalMs = 1000
const dsbsMarketPollTimeoutMs = 180000
const dsbsMarketRequestTimeoutMs = 15000

const dsbsMarketDegradedText = {
  unavailable: '当前环境未启用插件市场在线更新，请前往插件详情页或插件市场检查并更新。',
  'not-managed': '当前插件未通过插件市场托管安装，请前往插件详情页或插件市场更新。',
}

const dsbsMarketErrorText = {
  OPERATION_BUSY: '插件市场正在执行其他任务，请稍后重试。',
  AGENTS_RUNNING: '当前有活跃任务运行中，请待空闲后重试。',
  AGENT_BARRIER_LOST: '当前有活跃任务运行中，请待空闲后重试。',
  RELEASE_TOO_FRESH: '新版本刚发布尚在冷却期，可稍后再试或选择强制更新。',
  VERSION_UNCHANGED: '目标版本与当前已安装版本一致。',
  TARGET_CHANGED: '可用版本已更新，请重新检查更新后再试。',
  RESOLVED_VERSION_MISMATCH: '镜像尚未同步至目标版本，已自动恢复原版本，请稍后重试。',
  DOWNGRADE_DETECTED: '解析版本低于当前版本，已自动拦截并恢复。',
  'incompatible-version': '新版本与当前宿主不兼容，请前往插件市场查看版本要求。',
  'update-incomplete': '更新中途宿主连接中断，下次启动时将由插件市场自动恢复。',
  UPDATE_TIMEOUT: '在线更新超时未返回结果，请稍后重试或前往插件市场查看状态。',
  PLUGIN_NOT_INSTALLED: '当前插件未通过插件市场托管安装，请前往插件详情页或插件市场更新。',
  VERSION_VERIFY_FAILED: '更新后版本核验未通过，暂不提供重启，请前往插件市场检查已安装版本。',
}

const dsbsMarketRetryableCodes = new Set([
  'AGENTS_RUNNING',
  'AGENT_BARRIER_LOST',
  'TARGET_CHANGED',
  'OPERATION_BUSY',
  'RELEASE_TOO_FRESH',
  'VERSION_UNCHANGED',
  'RESOLVED_VERSION_MISMATCH',
  'UPDATE_TIMEOUT',
])

const dsbsMarketForceCodes = new Set(['RELEASE_TOO_FRESH', 'VERSION_UNCHANGED'])

const dsbsMarketPhaseLabel = {
  queued: '更新任务排队中…',
  checking: '正在检查目标版本…',
  downloading: '正在下载更新…',
  extracting: '正在解压更新…',
  installing: '正在安装更新…',
  verifying: '正在校验已安装版本…',
  activating: '正在应用更新…',
}

export function isValidMarketEndpoint(path) {
  return typeof path === 'string'
    && path.startsWith(dsbsMarketApiPrefix)
    && !path.includes('..')
    && !path.includes('://')
    && !/[\s\u0000-\u001F\u007F]/.test(path)
}

export function formatMarketDegraded(reason) {
  return dsbsMarketDegradedText[reason] ?? dsbsMarketDegradedText.unavailable
}

export function sanitizeMarketCode(raw) {
  return typeof raw === 'string' && dsbsMarketCodePattern.test(raw) ? raw : ''
}

export function formatMarketError(code) {
  const safe = sanitizeMarketCode(code)
  if (safe && Object.hasOwn(dsbsMarketErrorText, safe)) return dsbsMarketErrorText[safe]
  return safe
    ? '在线更新未完成（' + safe + '），可重试或前往插件市场处理。'
    : '在线更新未完成，可重试或前往插件市场处理。'
}

export function allowMarketForceUpdate(code) {
  return dsbsMarketForceCodes.has(sanitizeMarketCode(code))
}

export function parseSemver(raw) {
  if (typeof raw !== 'string') return null
  const text = raw.trim().replace(/^v/i, '')
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(text)
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] ? match[4].split('.').map(part => (/^(?:0|[1-9]\d*)$/.test(part) ? Number(part) : part)) : [],
  }
}

export function compareSemver(a, b) {
  const left = parseSemver(a)
  const right = parseSemver(b)
  if (!left || !right) return null
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1
  }
  if (left.pre.length === 0 && right.pre.length === 0) return 0
  if (left.pre.length === 0) return 1
  if (right.pre.length === 0) return -1
  const len = Math.max(left.pre.length, right.pre.length)
  for (let i = 0; i < len; i++) {
    if (i >= left.pre.length) return -1
    if (i >= right.pre.length) return 1
    const l = left.pre[i], r = right.pre[i]
    if (l === r) continue
    if (typeof l === 'number' && typeof r === 'number') return l > r ? 1 : -1
    if (typeof l === 'number') return -1
    if (typeof r === 'number') return 1
    return l > r ? 1 : -1
  }
  return 0
}

export function verifyUpdatedVersion(beforeVersion, targetVersion, installedVersion) {
  const installed = typeof installedVersion === 'string' ? installedVersion.trim() : ''
  if (!parseSemver(installed)) {
    return { ok: false, code: 'VERSION_VERIFY_FAILED' }
  }
  if (typeof beforeVersion === 'string' && parseSemver(beforeVersion)) {
    const cmpBefore = compareSemver(installed, beforeVersion)
    if (cmpBefore === null || cmpBefore < 0) {
      return { ok: false, code: 'DOWNGRADE_DETECTED' }
    }
  }
  if (typeof targetVersion === 'string' && parseSemver(targetVersion)) {
    const cmpTarget = compareSemver(installed, targetVersion)
    if (cmpTarget === null || cmpTarget < 0) {
      return { ok: false, code: 'RESOLVED_VERSION_MISMATCH' }
    }
  }
  return { ok: true, installedVersion: installed }
}

export function canShowRestartButton(capabilities, state, restartRequired, busy = false) {
  return Boolean(
    !busy
    && (state === 'succeeded' || state === 'rolled-back')
    && restartRequired === true
    && capabilities?.features?.restart === true
    && capabilities?.restartSupported === true
    && isValidMarketEndpoint(capabilities?.endpoints?.restart)
  )
}

export function describeMarketProgress(operation) {
  const state = operation?.state
  if (state === 'queued') {
    if (operation?.wait?.reason === 'agents') {
      const count = typeof operation.wait.activeCount === 'number' && Number.isFinite(operation.wait.activeCount) && operation.wait.activeCount > 0
        ? Math.round(operation.wait.activeCount) : 0
      return {
        mode: 'indeterminate',
        percent: null,
        label: count > 0 ? '等待 ' + count + ' 个活跃任务结束后开始更新…' : '等待活跃任务结束后开始更新…',
      }
    }
    return { mode: 'indeterminate', percent: null, label: dsbsMarketPhaseLabel.queued }
  }
  const progress = operation?.progress && typeof operation.progress === 'object' ? operation.progress : null
  const phase = typeof progress?.phase === 'string' ? progress.phase : ''
  if (phase === 'verifying') {
    return { mode: 'verifying', percent: null, label: dsbsMarketPhaseLabel.verifying }
  }
  const rawPercent = progress?.percent
  if (typeof rawPercent === 'number' && Number.isFinite(rawPercent)) {
    const percent = Math.max(0, Math.min(100, Math.round(rawPercent)))
    const base = Object.hasOwn(dsbsMarketPhaseLabel, phase) ? dsbsMarketPhaseLabel[phase].replace(/…$/, '') : '正在更新'
    return { mode: 'determinate', percent, label: base + '… ' + percent + '%' }
  }
  return {
    mode: 'indeterminate',
    percent: null,
    label: Object.hasOwn(dsbsMarketPhaseLabel, phase) ? dsbsMarketPhaseLabel[phase] : '正在更新中…',
  }
}

export function normalizeCapabilities(data) {
  if (!data || typeof data !== 'object') return { ok: false, reason: 'unavailable' }
  if (data.schema !== dsbsMarketSchema || data.apiVersion !== 1) return { ok: false, reason: 'unavailable' }
  if (data.stability !== 'beta' && data.stability !== 'stable') return { ok: false, reason: 'unavailable' }
  const features = data.features && typeof data.features === 'object' ? data.features : null
  if (!features || features.check !== true || features.update !== true) return { ok: false, reason: 'unavailable' }
  const rawEndpoints = data.endpoints && typeof data.endpoints === 'object' ? data.endpoints : null
  if (!rawEndpoints || !isValidMarketEndpoint(rawEndpoints.updates) || !isValidMarketEndpoint(rawEndpoints.operations)) {
    return { ok: false, reason: 'unavailable' }
  }
  const rollbackEndpoint = features.rollback === true && isValidMarketEndpoint(rawEndpoints.rollback)
    ? rawEndpoints.rollback : null
  const restartSupported = features.restart === true
    && data.restart?.supported === true
    && isValidMarketEndpoint(rawEndpoints.restart)
  const restartEndpoint = restartSupported ? rawEndpoints.restart : null
  return {
    ok: true,
    stability: data.stability,
    features: {
      check: true,
      update: true,
      progress: features.progress !== false,
      rollback: Boolean(rollbackEndpoint),
      restart: restartSupported,
    },
    restartSupported,
    endpoints: {
      updates: rawEndpoints.updates,
      operations: rawEndpoints.operations,
      rollback: rollbackEndpoint,
      restart: restartEndpoint,
    },
  }
}

function marketFetch(path, options) {
  if (!isValidMarketEndpoint(path)) {
    return Promise.reject(new Error('invalid-market-endpoint'))
  }
  return fetch(path, {
    method: options?.method === 'POST' ? 'POST' : 'GET',
    credentials: 'same-origin',
    ...(options?.body !== undefined
      ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(options.body) }
      : {}),
    ...(options?.signal ? { signal: options.signal } : {}),
  })
}

function marketPollDelay(fn, ms) {
  return setTimeout(fn, ms)
}

function combineMarketSignal(signal, timeoutMs) {
  const hasTimeout = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
  const timeoutSignal = hasTimeout && timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined
  if (signal && timeoutSignal) {
    return typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeoutSignal]) : signal
  }
  return signal || timeoutSignal
}

function appendMarketQuery(path, key, value) {
  const sep = path.includes('?') ? '&' : '?'
  return path + sep + key + '=' + encodeURIComponent(value)
}

function extractFailureInfo(data, fallbackCode) {
  const op = data?.operation && typeof data.operation === 'object' ? data.operation : null
  const failure = op?.failure || data?.failure || null
  const code = sanitizeMarketCode(failure?.code)
    || sanitizeMarketCode(data?.code)
    || sanitizeMarketCode(typeof data?.error === 'object' ? data.error?.code : data?.error)
    || sanitizeMarketCode(fallbackCode)
  const retryable = typeof failure?.retryable === 'boolean'
    ? failure.retryable
    : dsbsMarketRetryableCodes.has(code)
  const rollbackAvailable = op?.outcome?.rollback?.available === true
  const operationId = typeof op?.operationId === 'string' && op.operationId ? op.operationId : ''
  return { code, retryable, rollbackAvailable, operationId, operation: op }
}

export function createMarketUpdateClient({
  fetchImpl = marketFetch,
  schedule = marketPollDelay,
  cancelSchedule = id => clearTimeout(id),
  now = Date.now,
  pollIntervalMs = dsbsMarketPollIntervalMs,
  pollTimeoutMs = dsbsMarketPollTimeoutMs,
  requestTimeoutMs = dsbsMarketRequestTimeoutMs,
  packageName = dsbsMarketPackage,
} = {}) {
  async function requestJson(path, options = {}) {
    const signal = combineMarketSignal(options.signal, requestTimeoutMs)
    const response = await fetchImpl(path, {
      method: options.method || 'GET',
      ...(options.body !== undefined ? { body: options.body } : {}),
      ...(signal ? { signal } : {}),
    })
    let data = null
    try {
      data = await response.json()
    } catch {
      data = null
    }
    return { ok: Boolean(response?.ok), status: Number(response?.status || 0), data }
  }

  async function probeCapabilities(signal) {
    try {
      const res = await requestJson(dsbsMarketCapabilitiesPath, { method: 'GET', signal })
      if (!res.ok || res.status !== 200) return { ok: false, reason: 'unavailable' }
      return normalizeCapabilities(res.data)
    } catch {
      return { ok: false, reason: 'unavailable' }
    }
  }

  async function checkUpdate(capabilities, signal) {
    const base = capabilities?.endpoints?.updates
    if (!isValidMarketEndpoint(base)) return { ok: false, degraded: true, reason: 'unavailable' }
    const path = appendMarketQuery(appendMarketQuery(base, 'name', packageName), 'force', '1')
    try {
      const res = await requestJson(path, { method: 'GET', signal })
      if (res.status === 404) return { ok: false, degraded: true, reason: 'not-managed' }
      if (!res.ok || res.status !== 200 || res.data?.schema !== dsbsMarketSchema) {
        return { ok: false, degraded: true, reason: 'unavailable' }
      }
      const pkg = res.data.package
      if (!pkg || typeof pkg !== 'object') return { ok: false, degraded: true, reason: 'unavailable' }
      const installedVersion = typeof pkg.installedVersion === 'string' && pkg.installedVersion.trim()
        ? pkg.installedVersion.trim() : null
      const latestVersion = typeof pkg.latestVersion === 'string' && pkg.latestVersion.trim()
        ? pkg.latestVersion.trim() : null
      const updateAvailable = pkg.updateAvailable === true && Boolean(latestVersion)
      return { ok: true, installedVersion, latestVersion, updateAvailable }
    } catch {
      return { ok: false, degraded: true, reason: 'unavailable' }
    }
  }

  async function startUpdate(capabilities, { force = false, signal } = {}) {
    const base = capabilities?.endpoints?.updates
    if (!isValidMarketEndpoint(base)) {
      return { ok: false, code: 'UPDATE_REJECTED', retryable: false, rollbackAvailable: false, operationId: '' }
    }
    const body = force ? { packageName, force: true } : { packageName }
    try {
      const res = await requestJson(base, { method: 'POST', body, signal })
      if ((res.status === 202 || res.status === 200) && res.data?.schema === dsbsMarketSchema && res.data?.operation) {
        return { ok: true, operation: res.data.operation }
      }
      const fallback = res.status === 409 ? 'OPERATION_BUSY'
        : res.status === 404 ? 'PLUGIN_NOT_INSTALLED'
        : res.status === 403 ? 'UPDATE_FORBIDDEN'
        : 'UPDATE_FAILED'
      return { ok: false, ...extractFailureInfo(res.data, fallback) }
    } catch {
      return { ok: false, code: 'UPDATE_FAILED', retryable: true, rollbackAvailable: false, operationId: '' }
    }
  }

  async function readOperation(capabilities, operationId, signal) {
    const base = capabilities?.endpoints?.operations
    if (!isValidMarketEndpoint(base) || typeof operationId !== 'string' || !operationId) {
      return { ok: false, code: 'UPDATE_FAILED', retryable: false }
    }
    const path = appendMarketQuery(base, 'operationId', operationId)
    try {
      const res = await requestJson(path, { method: 'GET', signal })
      if (res.status === 404) return { ok: false, code: 'update-incomplete', retryable: false }
      if (res.ok && res.data?.schema === dsbsMarketSchema && res.data?.operation) {
        return { ok: true, operation: res.data.operation }
      }
      return { ok: false, ...extractFailureInfo(res.data, 'UPDATE_FAILED') }
    } catch {
      return { ok: false, code: 'UPDATE_FAILED', retryable: true }
    }
  }

  function pollOperation(capabilities, operationId, { onUpdate, onDone, onError, signal } = {}) {
    const startedAt = now()
    let stopped = false
    let timer = null

    function stop() {
      if (stopped) return
      stopped = true
      if (signal) signal.removeEventListener('abort', stop)
      if (timer !== null) {
        cancelSchedule(timer)
        timer = null
      }
    }

    if (signal) {
      if (signal.aborted) {
        stop()
        return stop
      }
      signal.addEventListener('abort', stop, { once: true })
    }

    async function tick() {
      timer = null
      if (stopped || signal?.aborted) return
      if (now() - startedAt >= pollTimeoutMs) {
        stop()
        onError?.({ code: 'UPDATE_TIMEOUT', retryable: true, rollbackAvailable: false, operationId })
        return
      }
      const res = await readOperation(capabilities, operationId, signal)
      if (stopped || signal?.aborted) return
      if (!res.ok) {
        stop()
        onError?.({
          code: res.code || 'UPDATE_FAILED',
          retryable: Boolean(res.retryable),
          rollbackAvailable: Boolean(res.rollbackAvailable),
          operationId,
        })
        return
      }
      const op = res.operation
      if (op.state === 'queued' || op.state === 'running') {
        onUpdate?.(op)
        if (!stopped && !signal?.aborted) {
          timer = schedule(tick, pollIntervalMs)
        }
        return
      }
      stop()
      onDone?.(op)
    }

    timer = schedule(tick, pollIntervalMs)
    return stop
  }

  async function rollback(capabilities, operationId, signal) {
    const base = capabilities?.endpoints?.rollback
    if (!capabilities?.features?.rollback || !isValidMarketEndpoint(base) || typeof operationId !== 'string' || !operationId) {
      return { ok: false, status: 409 }
    }
    try {
      const res = await requestJson(base, { method: 'POST', body: { operationId }, signal })
      if (res.ok && res.data?.schema === dsbsMarketSchema && res.data?.operation) {
        return { ok: true, operation: res.data.operation }
      }
      return { ok: false, status: res.status || 400 }
    } catch {
      return { ok: false, status: 0 }
    }
  }

  async function restart(capabilities, signal) {
    const base = capabilities?.endpoints?.restart
    if (!capabilities?.restartSupported || !isValidMarketEndpoint(base)) {
      return { ok: false }
    }
    try {
      const res = await requestJson(base, { method: 'POST', body: {}, signal })
      return { ok: res.ok || res.status === 202 }
    } catch {
      return { ok: false }
    }
  }

  return {
    probeCapabilities,
    checkUpdate,
    startUpdate,
    readOperation,
    pollOperation,
    rollback,
    restart,
  }
}
