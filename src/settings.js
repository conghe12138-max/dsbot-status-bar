import { createMarketUpdateClient, formatMarketDegraded, formatMarketError, allowMarketForceUpdate, verifyUpdatedVersion, canShowRestartButton, describeMarketProgress, sanitizeMarketCode } from './update.js'

// Settings section: independent version/update card + write-only OpenCode usage key card.
// OpenCode key remains strictly bound to host reference DSBOT_OPENCODE_USAGE_KEY via plugin backend RPC.
const dsbsOpenCodeRef = 'DSBOT_OPENCODE_USAGE_KEY'
const dsbsMaxKeyLength = 512
const dsbsInvalidKeyPattern = /[\s\u0000-\u001F\u007F-\u009F\u2028\u2029]/
const dsbsSettingsErrors = {
  'invalid-input': '输入格式无效（不可为空、包含空白或控制字符，且长度不超过 512）。',
  'service-unavailable': '宿主凭据服务当前不可用。',
  'credential-operation-failed': '宿主凭据操作失败，请稍后重试。',
  'invalid-result': '宿主返回的状态无效。',
  'rpc-unavailable': '插件后端暂未连通，请稍后重试。',
}

function updateBadgeLabel(view) {
  if (view.probing) return '检测中'
  switch (view.state) {
    case 'checking': return '检查中'
    case 'up-to-date': return '已是最新'
    case 'available': return '有新版本'
    case 'updating': return view.progress?.mode === 'verifying' ? '校验中' : '更新中'
    case 'succeeded': return view.restartRequired ? '待重启' : '已更新'
    case 'failed': return '更新失败'
    case 'rolled-back': return '已回滚'
    case 'degraded': return '手动更新'
    default: return '就绪'
  }
}

export function createSettingsSection({ createElement: h, useState, useEffect, useRef }, api) {
  const initialVersion = typeof api.pluginVersion === 'string' && api.pluginVersion.trim()
    ? api.pluginVersion.trim() : '0.2.2'

  return function StatusBarSettings() {
    // Independent state for OpenCode Key card.
    const [configured, setConfigured] = useState(() => null)
    const [busy, setBusy] = useState(() => false)
    const [draft, setDraft] = useState(() => '')
    const [notice, setNotice] = useState(() => null)

    // Independent state for Version & Update card.
    const [updateView, setUpdateView] = useState(() => ({
      state: 'idle',
      probing: true,
      capabilities: null,
      installedVersion: initialVersion,
      beforeVersion: initialVersion,
      targetVersion: null,
      operationId: '',
      progress: null,
      restartRequired: false,
      refreshRequired: false,
      restarting: false,
      rollingBack: false,
      failureCode: '',
      retryable: false,
      allowForce: false,
      rollbackAvailable: false,
      notice: null,
    }))

    const mounted = useRef(true)
    const inputRef = useRef(null)
    const draftRef = useRef('')
    const updateClientRef = useRef(null)
    const updateAbortRef = useRef(null)
    const pollStopRef = useRef(null)
    const updateMetaRef = useRef({
      capabilities: null,
      beforeVersion: initialVersion,
      targetVersion: null,
      operationId: '',
    })

    function getUpdateClient() {
      if (!updateClientRef.current) {
        updateClientRef.current = api.updateClient || createMarketUpdateClient()
      }
      return updateClientRef.current
    }

    function stopUpdateActivity() {
      if (pollStopRef.current) {
        pollStopRef.current()
        pollStopRef.current = null
      }
      if (updateAbortRef.current) {
        updateAbortRef.current.abort()
        updateAbortRef.current = null
      }
    }

    function nextUpdateController() {
      stopUpdateActivity()
      const controller = typeof AbortController === 'function' ? new AbortController() : null
      updateAbortRef.current = controller
      return controller
    }

    function clearDraft() {
      draftRef.current = ''
      if (inputRef.current) inputRef.current.value = ''
      setDraft('')
    }

    function errorText(reason) {
      return dsbsSettingsErrors[reason] ?? dsbsSettingsErrors['credential-operation-failed']
    }

    function applyOperation(op, caps, beforeVersion, targetVersion) {
      const opState = op?.state
      const opId = typeof op?.operationId === 'string' && op.operationId
        ? op.operationId : updateMetaRef.current.operationId
      updateMetaRef.current.operationId = opId
      const rollbackAvailable = Boolean(
        caps?.features?.rollback
        && op?.outcome?.rollback?.available === true
        && opId
      )

      if (opState === 'queued' || opState === 'running') {
        const progress = describeMarketProgress(op)
        setUpdateView(prev => ({
          ...prev,
          state: 'updating',
          operationId: opId,
          progress,
          rollingBack: false,
          restarting: false,
          failureCode: '',
          retryable: false,
          allowForce: false,
          rollbackAvailable: false,
          notice: null,
        }))
        return
      }

      if (opState === 'succeeded') {
        const effectiveBefore = (typeof op?.beforeVersion === 'string' && op.beforeVersion.trim())
          || beforeVersion || initialVersion
        const verified = verifyUpdatedVersion(effectiveBefore, targetVersion, op?.installedVersion)
        if (!verified.ok) {
          setUpdateView(prev => ({
            ...prev,
            state: 'failed',
            operationId: opId,
            progress: null,
            rollingBack: false,
            restartRequired: false,
            refreshRequired: false,
            restarting: false,
            failureCode: verified.code,
            retryable: verified.code === 'RESOLVED_VERSION_MISMATCH',
            allowForce: false,
            rollbackAvailable,
            notice: { tone: 'error', text: formatMarketError(verified.code) },
          }))
          return
        }
        const restartRequired = op?.outcome?.restartRequired === true
        const refreshRequired = op?.outcome?.refreshRequired === true
        const canRestart = canShowRestartButton(caps, 'succeeded', restartRequired, false)
        const text = restartRequired
          ? (canRestart
            ? '已更新至 v' + verified.installedVersion + '，重启宿主后生效。'
            : '已安装完成，请重启客户端或宿主服务后生效。')
          : refreshRequired
            ? '已更新至 v' + verified.installedVersion + '，请刷新页面后生效。'
            : '已更新至 v' + verified.installedVersion + '，新版本已生效。'
        setUpdateView(prev => ({
          ...prev,
          state: 'succeeded',
          installedVersion: verified.installedVersion,
          operationId: opId,
          progress: null,
          rollingBack: false,
          restartRequired,
          refreshRequired,
          restarting: false,
          failureCode: '',
          retryable: false,
          allowForce: false,
          rollbackAvailable,
          notice: { tone: 'ok', text },
        }))
        return
      }

      if (opState === 'rolled-back') {
        const restored = (typeof op?.installedVersion === 'string' && op.installedVersion.trim())
          || (typeof op?.beforeVersion === 'string' && op.beforeVersion.trim())
          || beforeVersion || initialVersion
        const restartRequired = op?.outcome?.restartRequired !== false
        const canRestart = canShowRestartButton(caps, 'rolled-back', restartRequired, false)
        const text = canRestart
          ? '已回滚至 v' + restored + '，重启宿主后恢复生效。'
          : '已回滚至 v' + restored + '，请重启客户端或宿主服务后恢复生效。'
        setUpdateView(prev => ({
          ...prev,
          state: 'rolled-back',
          installedVersion: restored,
          operationId: opId,
          progress: null,
          rollingBack: false,
          restartRequired,
          refreshRequired: false,
          restarting: false,
          failureCode: '',
          retryable: false,
          allowForce: false,
          rollbackAvailable: false,
          notice: { tone: 'ok', text },
        }))
        return
      }

      const code = sanitizeMarketCode(op?.failure?.code)
        || (opState === 'cancelled' ? 'UPDATE_CANCELLED' : 'UPDATE_FAILED')
      const retryable = typeof op?.failure?.retryable === 'boolean' ? op.failure.retryable : false
      const allowForce = allowMarketForceUpdate(code)
      setUpdateView(prev => ({
        ...prev,
        state: 'failed',
        operationId: opId,
        progress: null,
        rollingBack: false,
        restartRequired: false,
        refreshRequired: false,
        restarting: false,
        failureCode: code,
        retryable,
        allowForce,
        rollbackAvailable,
        notice: { tone: 'error', text: formatMarketError(code) },
      }))
    }

    useEffect(() => {
      mounted.current = true
      let active = true

      // 1. Existing OpenCode key status check.
      Promise.resolve().then(() => api.readStatus()).then(result => {
        if (!active || !mounted.current) return
        if (result?.ok === true && typeof result.configured === 'boolean') {
          setConfigured(result.configured)
        } else {
          setConfigured(null)
          setNotice({ tone: 'error', text: errorText(result?.reason) })
        }
      }, () => {
        if (!active || !mounted.current) return
        setConfigured(null)
        setNotice({ tone: 'error', text: errorText('rpc-unavailable') })
      })

      // 2. Probe dshmarket v1 capabilities only after settings page mounts.
      const controller = nextUpdateController()
      Promise.resolve().then(() => getUpdateClient().probeCapabilities(controller?.signal)).then(caps => {
        if (!active || !mounted.current || controller?.signal?.aborted) return
        if (caps?.ok === true) {
          updateMetaRef.current.capabilities = caps
          setUpdateView(prev => ({
            ...prev,
            state: 'idle',
            probing: false,
            capabilities: caps,
            notice: null,
          }))
        } else {
          updateMetaRef.current.capabilities = null
          setUpdateView(prev => ({
            ...prev,
            state: 'degraded',
            probing: false,
            capabilities: null,
            progress: null,
            restartRequired: false,
            rollbackAvailable: false,
            notice: { tone: 'neutral', text: formatMarketDegraded(caps?.reason) },
          }))
        }
      }, () => {
        if (!active || !mounted.current || controller?.signal?.aborted) return
        updateMetaRef.current.capabilities = null
        setUpdateView(prev => ({
          ...prev,
          state: 'degraded',
          probing: false,
          capabilities: null,
          progress: null,
          restartRequired: false,
          rollbackAvailable: false,
          notice: { tone: 'neutral', text: formatMarketDegraded('unavailable') },
        }))
      })

      return () => {
        active = false
        mounted.current = false
        stopUpdateActivity()
        draftRef.current = ''
        if (inputRef.current) inputRef.current.value = ''
      }
    }, [])

    async function handleCheckUpdate() {
      const caps = updateMetaRef.current.capabilities
      if (!caps || updateView.probing || updateView.state === 'checking' || updateView.state === 'updating'
          || updateView.rollingBack || updateView.restarting) return
      const controller = nextUpdateController()
      setUpdateView(prev => ({
        ...prev,
        state: 'checking',
        progress: null,
        failureCode: '',
        retryable: false,
        allowForce: false,
        rollbackAvailable: false,
        restartRequired: false,
        refreshRequired: false,
        notice: null,
      }))
      const res = await getUpdateClient().checkUpdate(caps, controller?.signal)
      if (!mounted.current || controller?.signal?.aborted) return
      if (!res?.ok) {
        setUpdateView(prev => ({
          ...prev,
          state: 'degraded',
          progress: null,
          restartRequired: false,
          rollbackAvailable: false,
          notice: { tone: 'neutral', text: formatMarketDegraded(res?.reason) },
        }))
        return
      }
      const installed = res.installedVersion || initialVersion
      if (res.updateAvailable && res.latestVersion) {
        updateMetaRef.current.beforeVersion = installed
        updateMetaRef.current.targetVersion = res.latestVersion
        setUpdateView(prev => ({
          ...prev,
          state: 'available',
          installedVersion: installed,
          beforeVersion: installed,
          targetVersion: res.latestVersion,
          progress: null,
          notice: null,
        }))
      } else {
        updateMetaRef.current.beforeVersion = installed
        updateMetaRef.current.targetVersion = res.latestVersion || null
        setUpdateView(prev => ({
          ...prev,
          state: 'up-to-date',
          installedVersion: installed,
          beforeVersion: installed,
          targetVersion: res.latestVersion || null,
          progress: null,
          notice: { tone: 'ok', text: '当前已是最新版本。' },
        }))
      }
    }

    async function handleStartUpdate(force = false) {
      const caps = updateMetaRef.current.capabilities
      if (!caps || updateView.probing || updateView.state === 'checking' || updateView.state === 'updating'
          || updateView.rollingBack || updateView.restarting) return
      const beforeVersion = updateMetaRef.current.beforeVersion || initialVersion
      const targetVersion = updateMetaRef.current.targetVersion
      const controller = nextUpdateController()
      setUpdateView(prev => ({
        ...prev,
        state: 'updating',
        progress: { mode: 'indeterminate', percent: null, label: '正在发起更新…' },
        failureCode: '',
        retryable: false,
        allowForce: false,
        rollbackAvailable: false,
        restartRequired: false,
        refreshRequired: false,
        notice: null,
      }))
      const res = await getUpdateClient().startUpdate(caps, { force, signal: controller?.signal })
      if (!mounted.current || controller?.signal?.aborted) return
      if (!res?.ok) {
        if (res?.operation) {
          applyOperation(res.operation, caps, beforeVersion, targetVersion)
          return
        }
        const code = sanitizeMarketCode(res?.code) || 'UPDATE_FAILED'
        const opId = typeof res?.operationId === 'string' && res.operationId
          ? res.operationId : updateMetaRef.current.operationId
        if (opId) updateMetaRef.current.operationId = opId
        setUpdateView(prev => ({
          ...prev,
          state: 'failed',
          operationId: opId,
          progress: null,
          failureCode: code,
          retryable: Boolean(res?.retryable),
          allowForce: allowMarketForceUpdate(code),
          rollbackAvailable: Boolean(caps.features.rollback && res?.rollbackAvailable && opId),
          notice: { tone: 'error', text: formatMarketError(code) },
        }))
        return
      }

      const op = res.operation
      applyOperation(op, caps, beforeVersion, targetVersion)
      if ((op?.state === 'queued' || op?.state === 'running') && typeof op.operationId === 'string' && op.operationId) {
        pollStopRef.current = getUpdateClient().pollOperation(caps, op.operationId, {
          signal: controller?.signal,
          onUpdate: nextOp => {
            if (!mounted.current || controller?.signal?.aborted) return
            applyOperation(nextOp, caps, beforeVersion, targetVersion)
          },
          onDone: finalOp => {
            pollStopRef.current = null
            if (!mounted.current || controller?.signal?.aborted) return
            applyOperation(finalOp, caps, beforeVersion, targetVersion)
          },
          onError: err => {
            pollStopRef.current = null
            if (!mounted.current || controller?.signal?.aborted) return
            const code = sanitizeMarketCode(err?.code) || 'UPDATE_FAILED'
            const opId = typeof err?.operationId === 'string' && err.operationId
              ? err.operationId : updateMetaRef.current.operationId
            setUpdateView(prev => ({
              ...prev,
              state: 'failed',
              operationId: opId,
              progress: null,
              failureCode: code,
              retryable: Boolean(err?.retryable),
              allowForce: allowMarketForceUpdate(code),
              rollbackAvailable: Boolean(caps.features.rollback && err?.rollbackAvailable && opId),
              notice: { tone: 'error', text: formatMarketError(code) },
            }))
          },
        })
      }
    }

    async function handleRollback() {
      const caps = updateMetaRef.current.capabilities
      const opId = updateMetaRef.current.operationId || updateView.operationId
      if (!caps?.features?.rollback || !opId || !updateView.rollbackAvailable
          || updateView.rollingBack || updateView.restarting || updateView.state === 'updating') return
      const controller = nextUpdateController()
      setUpdateView(prev => ({
        ...prev,
        rollingBack: true,
        notice: { tone: 'neutral', text: '正在回滚到上一版本…' },
      }))
      const res = await getUpdateClient().rollback(caps, opId, controller?.signal)
      if (!mounted.current || controller?.signal?.aborted) return
      if (res?.ok && res.operation) {
        applyOperation(res.operation, caps, updateMetaRef.current.beforeVersion, updateMetaRef.current.targetVersion)
      } else {
        setUpdateView(prev => ({
          ...prev,
          rollingBack: false,
          rollbackAvailable: false,
          notice: { tone: 'error', text: '回滚恢复点已失效或未完成，请前往插件市场检查状态。' },
        }))
      }
    }

    async function handleRestart() {
      const caps = updateMetaRef.current.capabilities
      if (!canShowRestartButton(caps, updateView.state, updateView.restartRequired, updateView.restarting || updateView.rollingBack)) return
      const controller = nextUpdateController()
      setUpdateView(prev => ({
        ...prev,
        restarting: true,
        notice: { tone: 'neutral', text: '正在重启宿主，请稍候页面恢复…' },
      }))
      const res = await getUpdateClient().restart(caps, controller?.signal)
      if (!mounted.current || controller?.signal?.aborted) return
      if (res?.ok) {
        setUpdateView(prev => ({
          ...prev,
          restarting: true,
          notice: { tone: 'ok', text: '正在重启宿主，请稍候页面恢复…' },
        }))
      } else {
        setUpdateView(prev => ({
          ...prev,
          restarting: false,
          notice: { tone: 'error', text: '重启请求未完成，请手动重启客户端或宿主服务后生效。' },
        }))
      }
    }

    async function handleSave(event) {
      event?.preventDefault?.()
      if (busy) return
      const candidate = draftRef.current
      if (typeof candidate !== 'string' || candidate.length === 0
          || candidate.length > dsbsMaxKeyLength || dsbsInvalidKeyPattern.test(candidate)) {
        setNotice({ tone: 'error', text: dsbsSettingsErrors['invalid-input'] })
        return
      }
      setBusy(true)
      setNotice(null)
      try {
        const result = await api.saveKey(candidate)
        if (!mounted.current) return
        if (result?.ok === true && typeof result.configured === 'boolean') {
          clearDraft()
          setConfigured(result.configured)
          api.onChanged?.()
          setNotice({ tone: 'ok', text: '已保存至宿主凭据，后续额度自检将按新配置查询。' })
        } else {
          setNotice({ tone: 'error', text: errorText(result?.reason) })
        }
      } catch {
        if (mounted.current) setNotice({ tone: 'error', text: errorText('rpc-unavailable') })
      } finally {
        if (mounted.current) setBusy(false)
      }
    }

    async function handleClear() {
      if (busy) return
      setBusy(true)
      setNotice(null)
      try {
        const result = await api.clearKey()
        if (!mounted.current) return
        if (result?.ok === true && typeof result.configured === 'boolean') {
          clearDraft()
          setConfigured(result.configured)
          api.onChanged?.()
          setNotice({ tone: 'ok', text: '已清除宿主凭据，Go 与 Zen 已恢复零请求。' })
        } else {
          setNotice({ tone: 'error', text: errorText(result?.reason) })
        }
      } catch {
        if (mounted.current) setNotice({ tone: 'error', text: errorText('rpc-unavailable') })
      } finally {
        if (mounted.current) setBusy(false)
      }
    }

    const keyState = configured === true ? 'configured' : configured === false ? 'unconfigured' : 'unknown'
    const badgeText = configured === true ? '已配置' : configured === false ? '未配置' : '状态未知'
    const updateBusy = updateView.probing || updateView.state === 'checking' || updateView.state === 'updating'
      || updateView.rollingBack || updateView.restarting
    const showRestart = canShowRestartButton(
      updateView.capabilities,
      updateView.state,
      updateView.restartRequired,
      updateView.rollingBack,
    )

    function renderUpdateActions() {
      if (updateView.state === 'degraded') return null
      const buttons = []
      if (updateView.state === 'idle' || updateView.state === 'checking') {
        buttons.push(h('button', {
          key: 'check',
          type: 'button',
          className: 'dsbs-settings-btn dsbs-settings-btn-primary',
          'data-dsbs-update-check': '',
          disabled: updateBusy,
          onClick: handleCheckUpdate,
        }, updateView.state === 'checking' ? '检查中…' : '检查更新'))
      } else if (updateView.state === 'up-to-date') {
        buttons.push(h('button', {
          key: 'recheck',
          type: 'button',
          className: 'dsbs-settings-btn',
          'data-dsbs-update-check': '',
          disabled: updateBusy,
          onClick: handleCheckUpdate,
        }, '重新检查'))
      } else if (updateView.state === 'available') {
        buttons.push(h('button', {
          key: 'start',
          type: 'button',
          className: 'dsbs-settings-btn dsbs-settings-btn-primary',
          'data-dsbs-update-start': '',
          disabled: updateBusy,
          onClick: () => handleStartUpdate(false),
        }, '一键更新'))
        buttons.push(h('button', {
          key: 'recheck',
          type: 'button',
          className: 'dsbs-settings-btn',
          'data-dsbs-update-check': '',
          disabled: updateBusy,
          onClick: handleCheckUpdate,
        }, '重新检查'))
      } else if (updateView.state === 'updating') {
        buttons.push(h('button', {
          key: 'updating',
          type: 'button',
          className: 'dsbs-settings-btn dsbs-settings-btn-primary',
          'data-dsbs-update-start': '',
          disabled: true,
        }, '更新中…'))
      } else if (updateView.state === 'succeeded' || updateView.state === 'rolled-back') {
        if (showRestart) {
          buttons.push(h('button', {
            key: 'restart',
            type: 'button',
            className: 'dsbs-settings-btn dsbs-settings-btn-primary',
            'data-dsbs-update-restart': '',
            disabled: updateView.restarting || updateView.rollingBack,
            onClick: handleRestart,
          }, updateView.restarting ? '正在重启…' : '立即重启'))
        }
        buttons.push(h('button', {
          key: 'recheck',
          type: 'button',
          className: 'dsbs-settings-btn',
          'data-dsbs-update-check': '',
          disabled: updateBusy,
          onClick: handleCheckUpdate,
        }, '重新检查'))
      } else if (updateView.state === 'failed') {
        if (updateView.retryable) {
          buttons.push(h('button', {
            key: 'retry',
            type: 'button',
            className: 'dsbs-settings-btn dsbs-settings-btn-primary',
            'data-dsbs-update-retry': '',
            disabled: updateBusy,
            onClick: () => handleStartUpdate(false),
          }, '重试更新'))
        }
        if (updateView.allowForce) {
          buttons.push(h('button', {
            key: 'force',
            type: 'button',
            className: 'dsbs-settings-btn',
            'data-dsbs-update-force': '',
            disabled: updateBusy,
            onClick: () => handleStartUpdate(true),
          }, '跳过冷却强制更新'))
        }
        if (updateView.rollbackAvailable) {
          buttons.push(h('button', {
            key: 'rollback',
            type: 'button',
            className: 'dsbs-settings-btn',
            'data-dsbs-update-rollback': '',
            disabled: updateBusy,
            onClick: handleRollback,
          }, updateView.rollingBack ? '回滚中…' : '回滚到上一版本'))
        }
        buttons.push(h('button', {
          key: 'recheck',
          type: 'button',
          className: 'dsbs-settings-btn',
          'data-dsbs-update-check': '',
          disabled: updateBusy,
          onClick: handleCheckUpdate,
        }, '重新检查'))
      }
      return buttons.length > 0 ? h('div', { className: 'dsbs-settings-actions' }, ...buttons) : null
    }

    return h('section', { className: 'dsbs-settings', 'data-dsbs-settings': '' },
      h('div', { className: 'dsbs-settings-head' },
        h('h3', { className: 'dsbs-settings-title' }, '独立状态栏'),
        h('p', { className: 'dsbs-settings-desc' }, '管理插件版本更新与状态栏额度自检使用的固定宿主凭据引用，不修改模型推理配置。'),
      ),
      h('div', {
        className: 'dsbs-settings-card',
        'data-dsbs-update-card': '',
        'data-dsbs-update-state': updateView.state,
      },
        h('div', { className: 'dsbs-settings-row' },
          h('span', { className: 'dsbs-settings-label' }, '插件版本与更新'),
          h('div', { className: 'dsbs-update-meta' },
            h('span', {
              className: 'dsbs-update-version',
              'data-dsbs-current-version': '',
            }, '当前版本 v' + initialVersion),
            h('span', {
              className: 'dsbs-settings-badge',
              'data-dsbs-update-badge': updateView.state,
            }, updateBadgeLabel(updateView)),
          ),
        ),
        updateView.state === 'available' && updateView.targetVersion ? h('p', {
          className: 'dsbs-update-summary',
          'data-dsbs-update-target': updateView.targetVersion,
        }, '发现新版本 v' + updateView.targetVersion + '，可点击下方按钮通过插件市场原地更新。') : null,
        updateView.state === 'updating' && updateView.progress ? h('div', { className: 'dsbs-update-progress-wrap' },
          h('div', { className: 'dsbs-update-progress-head' },
            h('span', { className: 'dsbs-settings-hint', 'data-dsbs-update-progress-label': '' }, updateView.progress.label),
          ),
          h('div', {
            className: 'dsbs-update-progress',
            role: 'progressbar',
            'aria-valuemin': '0',
            'aria-valuemax': '100',
            ...(updateView.progress.mode === 'determinate' && updateView.progress.percent !== null
              ? { 'aria-valuenow': String(updateView.progress.percent) } : {}),
            'data-dsbs-progress-mode': updateView.progress.mode,
          },
            h('div', {
              className: 'dsbs-update-progress-bar',
              style: updateView.progress.mode === 'determinate' && updateView.progress.percent !== null
                ? { width: updateView.progress.percent + '%' } : undefined,
            }),
          ),
        ) : null,
        updateView.state === 'idle' && !updateView.probing ? h('p', { className: 'dsbs-settings-hint' },
          '通过插件市场公开接口检查并在线更新，支持进度查看与失败回滚。') : null,
        renderUpdateActions(),
        updateView.notice ? h('p', {
          className: 'dsbs-settings-notice',
          role: 'status',
          'data-dsbs-tone': updateView.notice.tone,
          'data-dsbs-update-notice': '',
        }, updateView.notice.text) : null,
      ),
      h('form', { className: 'dsbs-settings-card', onSubmit: handleSave },
        h('div', { className: 'dsbs-settings-row' },
          h('label', { className: 'dsbs-settings-label', htmlFor: 'dsbs-opencode-key' }, 'OpenCode 只读 Key'),
          h('span', { className: 'dsbs-settings-badge', 'data-dsbs-key-state': keyState }, badgeText),
        ),
        h('input', {
          ref: inputRef,
          id: 'dsbs-opencode-key',
          className: 'dsbs-settings-input',
          type: 'password',
          autoComplete: 'new-password',
          spellCheck: false,
          value: draft,
          disabled: busy,
          placeholder: '粘贴 OpenCode 只读 Key（单向写入，不回显明文）',
          onChange: event => {
            const next = typeof event?.target?.value === 'string' ? event.target.value : ''
            draftRef.current = next
            setDraft(next)
          },
        }),
        h('p', { className: 'dsbs-settings-hint' },
          '固定绑定宿主凭据引用 ' + dsbsOpenCodeRef
          + '，供 OpenCode Go 与 Zen 只读额度查询共用；不写入插件配置或浏览器存储，未配置或清除后保持零请求。'),
        h('div', { className: 'dsbs-settings-actions' },
          h('button', {
            type: 'submit',
            className: 'dsbs-settings-btn dsbs-settings-btn-primary',
            'data-dsbs-key-save': '',
            disabled: busy || draft.length === 0,
          }, busy ? '处理中…' : '保存'),
          h('button', {
            type: 'button',
            className: 'dsbs-settings-btn',
            'data-dsbs-key-clear': '',
            disabled: busy || configured !== true,
            onClick: handleClear,
          }, '清除'),
        ),
        notice ? h('p', {
          className: 'dsbs-settings-notice',
          role: 'status',
          'data-dsbs-tone': notice.tone,
          'data-dsbs-key-notice': '',
        }, notice.text) : null,
      ),
    )
  }
}
