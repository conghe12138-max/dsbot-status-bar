// Write-only OpenCode usage key settings card.
// Bound strictly to host reference DSBOT_OPENCODE_USAGE_KEY via plugin backend RPC.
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

export function createSettingsSection({ createElement: h, useState, useEffect, useRef }, api) {
  return function OpenCodeKeySettings() {
    const [configured, setConfigured] = useState(() => null)
    const [busy, setBusy] = useState(() => false)
    const [draft, setDraft] = useState(() => '')
    const [notice, setNotice] = useState(() => null)
    const mounted = useRef(true)
    const inputRef = useRef(null)
    const draftRef = useRef('')

    function clearDraft() {
      draftRef.current = ''
      if (inputRef.current) inputRef.current.value = ''
      setDraft('')
    }

    function errorText(reason) {
      return dsbsSettingsErrors[reason] ?? dsbsSettingsErrors['credential-operation-failed']
    }

    useEffect(() => {
      mounted.current = true
      let active = true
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
      return () => {
        active = false
        mounted.current = false
        draftRef.current = ''
        if (inputRef.current) inputRef.current.value = ''
      }
    }, [])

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

    return h('section', { className: 'dsbs-settings', 'data-dsbs-settings': '' },
      h('div', { className: 'dsbs-settings-head' },
        h('h3', { className: 'dsbs-settings-title' }, '独立状态栏'),
        h('p', { className: 'dsbs-settings-desc' }, '仅管理状态栏额度自检使用的固定宿主凭据引用，不修改模型推理配置。'),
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
