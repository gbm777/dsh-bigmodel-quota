/**
 * bigmodel-quota client half — quota pill in the conversation composer dock.
 *
 * Talks to the host over the /bigmodel-quota Connection RPC channel. The key
 * never reaches the browser: the pill only receives the normalized snapshot.
 *
 * NOTE: the module factory is `factory(require) { ... return {...} }`. There are
 * no `module` / `exports` variables in here — returning the object directly is
 * what __ModuleLoader__.register stores as the factory result. Using the
 * CommonJS `exports.*` pattern makes evaluation throw and the plugin fails to
 * register ("loaded without registering ... via __ModuleLoader__.load").
 */
window.__ModuleLoader__.load({
  id: 'dsh-bigmodel-quota',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState, useCallback } = React

    const NS = 'bigmodel-quota'
    const RPC_CHANNEL = '/bigmodel-quota'
    const REFRESH_MS = 60_000

    const zh = {
      '套餐余量': '套餐余量',
      'BigModel GLM 编程套餐额度': 'BigModel GLM 编程套餐额度',
      '刷新': '刷新',
      '刷新中…': '刷新中…',
      '套餐等级': '套餐等级',
      '5 小时': '5 小时',
      '每周': '每周',
      '剩余': '剩余',
      '重置': '重置',
      '未配置凭据': '未配置 ZAI_CODING_CN_API_KEY 凭据',
      '凭据不可用': '凭据不可用',
      '读取失败': '读取失败',
      '加载中…': '加载中…',
    }
    const en = {
      '套餐余量': 'Plan quota',
      'BigModel GLM 编程套餐额度': 'BigModel GLM Coding Plan quota',
      '刷新': 'Refresh',
      '刷新中…': 'Refreshing…',
      '套餐等级': 'Plan level',
      '5 小时': '5h',
      '每周': 'Weekly',
      '剩余': 'Left',
      '重置': 'Resets',
      '未配置凭据': 'ZAI_CODING_CN_API_KEY credential not configured',
      '凭据不可用': 'Credential unavailable',
      '读取失败': 'Failed to load',
      '加载中…': 'Loading…',
    }

    function unwrap(result, fallbackMessage) {
      if (result == null || typeof result !== 'object') throw new Error(fallbackMessage)
      if (result.ok === true) return result.value
      const err = result.error ?? {}
      const message = typeof err.message === 'string' && err.message.length > 0
        ? err.message : fallbackMessage
      const error = new Error(message)
      error.code = err.code
      throw error
    }

    function unitLabel(unit) {
      if (unit === 3) return '5 小时'
      if (unit === 6) return '每周'
      return `unit ${unit ?? '?'}`
    }

    function formatClock(ms) {
      if (typeof ms !== 'number' || ms <= 0) return '—'
      const d = new Date(ms)
      return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString()
    }

    // Upstream row semantics (verified against the live API): usage = quota
    // TOTAL, currentValue = used, remaining = left (currentValue+remaining≈usage),
    // percentage = USED percent 0-100. So remaining% = remaining / usage.
    function remainingPercent(row) {
      const total = Number(row?.usage)
      const left = Number(row?.remaining)
      if (Number.isFinite(total) && total > 0 && Number.isFinite(left)) {
        return Math.max(0, Math.min(100, (left / total) * 100))
      }
      const used = Number(row?.percentage)
      if (Number.isFinite(used)) return Math.max(0, Math.min(100, 100 - used))
      return 0
    }

    /** The compact dock pill: click to open the full quota breakdown popover. */
    function QuotaPill({ rpcCall, t }) {
      const [state, setState] = useState({ loading: true, refreshing: false, snapshot: undefined, error: undefined, open: false })

      const load = useCallback(async (manual) => {
        setState((prev) => ({ ...prev, refreshing: Boolean(manual), error: undefined }))
        try {
          const value = unwrap(await rpcCall('quota.get', {}), '读取失败')
          setState((prev) => ({ ...prev, loading: false, refreshing: false, snapshot: value, error: undefined }))
        } catch (error) {
          setState((prev) => ({ ...prev, loading: false, refreshing: false, snapshot: undefined, error: { message: error.message, code: error.code } }))
        }
      }, [rpcCall])

      useEffect(() => {
        load(false)
        const timer = setInterval(() => load(false), REFRESH_MS)
        return () => clearInterval(timer)
      }, [load])

      const limits = state.snapshot?.limits ?? []
      const errorText = state.error?.message
      const missingCredential = state.error?.code === 'credential-missing' || state.error?.code === 'credentials-service-unavailable'

      // Headline = 5h remaining percentage, e.g. "余量 83%".
      const fiveHour = limits.find((row) => row.unit === 3) ?? limits[0]
      const headline = state.loading
        ? t('加载中…')
        : errorText
          ? (missingCredential ? t('未配置凭据') : t('读取失败'))
          : fiveHour
            ? `${t('剩余')} ${Math.round(remainingPercent(fiveHour))}%`
            : t('读取失败')

      return h('span', { className: 'bq-anchor', 'data-composer-stat': 'bigmodel-quota' },
        h('button', {
          type: 'button',
          className: 'bq-pill',
          'aria-haspopup': 'dialog',
          'aria-expanded': state.open,
          title: t('套餐余量'),
          onClick: () => {
            setState((prev) => ({ ...prev, open: !prev.open }))
            load(false)
          },
        },
          h('span', { className: 'bq-pill-icon', 'aria-hidden': 'true' }, '◔'),
          h('span', { className: 'bq-pill-label' }, headline),
        ),
        state.open
          ? h('div', { className: 'bq-popover', role: 'dialog', 'aria-label': t('套餐余量') },
              h('div', { className: 'bq-pop-head' },
                h('span', { className: 'bq-pop-title' }, t('套餐余量')),
                h('button', {
                  type: 'button',
                  className: 'bq-btn',
                  disabled: state.refreshing,
                  onClick: () => load(true),
                }, state.refreshing ? t('刷新中…') : t('刷新')),
              ),
              errorText
                ? h('div', { className: 'bq-error' },
                    missingCredential ? t('未配置凭据') : `${t('读取失败')}: ${errorText}`)
                : h('div', { className: 'bq-body' },
                    state.snapshot?.level
                      ? h('div', { className: 'bq-level' }, `${t('套餐等级')}: ${state.snapshot.level}`)
                      : null,
                    limits.length === 0
                      ? h('div', { className: 'bq-hint' }, '—')
                      : limits.map((row, index) => h('div', { className: 'bq-row', key: `${row.unit}-${index}` },
                          h('span', { className: 'bq-row-label' }, t(unitLabel(row.unit))),
                          h('span', { className: 'bq-row-bar' },
                            h('span', {
                              className: 'bq-row-fill',
                              style: { width: `${remainingPercent(row)}%` },
                            }),
                          ),
                          h('span', { className: 'bq-row-facts' },
                            `${t('剩余')} ${Math.round(remainingPercent(row))}%`,
                          ),
                          // Reset clock gets its own full-width line: inside the
                          // single `auto` column its nowrap text (~198px) exceeded
                          // the 194px available after the label, collapsing the
                          // `1fr` bar track to 0 and hiding the progress bar.
                          h('span', { className: 'bq-row-reset' },
                            `${t('重置')} ${formatClock(row.nextResetTime)}`,
                          ),
                        )),
                  ),
            )
          : null,
      )
    }

    const styles = [
      '.bq-anchor{position:relative;display:inline-flex;align-items:center;}',
      '.bq-pill{display:inline-flex;align-items:center;gap:5px;font:inherit;font-size:12px;line-height:1;padding:4px 9px;border-radius:999px;border:1px solid color-mix(in srgb,currentColor 24%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;cursor:pointer;}',
      '.bq-pill:hover{background:color-mix(in srgb,currentColor 12%,transparent);}',
      '.bq-pill-icon{font-size:13px;opacity:.8;}',
      '.bq-pill-label{white-space:nowrap;}',
      '.bq-popover{position:absolute;bottom:calc(100% + 8px);right:0;z-index:60;width:290px;padding:12px 14px;display:flex;flex-direction:column;gap:8px;border:1px solid color-mix(in srgb,currentColor 22%,transparent);border-radius:10px;background:var(--dsw-alias-bg-overlay,#1e1e1e);color:inherit;box-shadow:0 8px 28px rgba(0,0,0,.35);}',
      '.bq-pop-head{display:flex;align-items:center;justify-content:space-between;gap:8px;}',
      '.bq-pop-title{font-size:13px;font-weight:600;}',
      '.bq-btn{font-size:12px;padding:3px 9px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 30%,transparent);background:transparent;color:inherit;cursor:pointer;}',
      '.bq-btn:disabled{opacity:.5;cursor:default;}',
      '.bq-body{display:flex;flex-direction:column;gap:6px;font-size:12px;}',
      '.bq-level{opacity:.8;}',
      '.bq-row{display:grid;grid-template-columns:52px minmax(48px,1fr) auto;align-items:center;gap:6px 8px;}',
      '.bq-row-bar{height:6px;border-radius:3px;background:color-mix(in srgb,currentColor 14%,transparent);overflow:hidden;}',
      '.bq-row-fill{display:block;height:100%;background:var(--dsw-alias-brand-primary,#58a6ff);}',
      '.bq-row-facts{opacity:.85;white-space:nowrap;font-size:11px;}',
      '.bq-row-reset{grid-column:1 / -1;opacity:.7;white-space:nowrap;font-size:11px;overflow:hidden;text-overflow:ellipsis;}',
      '.bq-hint{font-size:12px;opacity:.75;}',
      '.bq-error{font-size:12px;color:var(--dsw-alias-state-error-primary,#f85149);word-break:break-all;}',
    ].join('\n')
    // Return the descriptor object directly — do NOT use `exports` / `module`.
    return {
      inject: ['slots', 'connection', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'bigmodel-quota: dictionaries')
        ctx.effect(() => {
          const styleElement = document.createElement('style')
          styleElement.textContent = styles
          document.head.appendChild(styleElement)
          return () => styleElement.remove()
        }, 'bigmodel-quota: styles')
        const t = ctx.locale.bind(NS)
        const rpcCall = (endpoint, payload) => ctx.connection.rpc.call(RPC_CHANNEL, endpoint, payload)
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'bigmodel-quota',
          order: 2,
          locale: NS,
          inject: () => ({ rpcCall, t }),
        }, QuotaPill))
      },
    }
  },
})
