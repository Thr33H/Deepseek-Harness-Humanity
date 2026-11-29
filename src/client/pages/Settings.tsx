/**
 * 设置页：**她怎么运行**。
 *
 * 这一页只有一件事要保证：**每一项都能看出"改了会怎样"**，以及"现在按什么在跑"。
 * 所以每一行都是「名称 + 问号（为什么）+ 当前值 + 控件」，没有别的东西。
 *
 * 模式控制在这里最细：沉浸模式只放开五项白名单（时区 / 房间 / 醒来次数 / 记忆条数 / 独立判断），
 * 其余一律不可写 —— 而且**模式本身永远可写**，否则切进沉浸就出不来。
 * @module deepseek-harness-humanity/client/pages/Settings
 */
import { Button, Input, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { CSSProperties, ReactNode } from 'react'
import { useEffect, useSyncExternalStore } from 'react'

import type { WorkbenchMode } from '../../host/config.js'
import { InfoHint } from '../InfoHint.js'
import { NS } from '../locales.js'
import { MODES, modeHintKey, modeLabelKey, policyOf, type ModePolicy } from '../mode.js'
import type { SettingsWorkbenchController } from '../settings-controller.js'
import { headingWithHint, hint, panel, panelTitle, subtitle, titleRow } from '../styles.js'

/** 设置页属性。 */
export interface SettingsPageProps extends PropsLocale<typeof NS> {
  controller: SettingsWorkbenchController
  /** 当前模式允许的动作；缺省（测试直接渲染）时按最保守的只读处理。 */
  policy?: ModePolicy
  /** 时间基准的真相（从自主那一份投影里读；不传就只显示偏好，不编时区名）。 */
  timeBase?: { effective: string; source: string; learnedAt: string }
}

/** 一行设置：名称在左（带问号），控件在右。 */
const row: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 16,
  padding: '10px 0',
  borderTop: '1px solid var(--dsw-alias-border-l1)',
}

/** 行内左侧的文字块。 */
const rowText: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }

/** 行内的次要说明。 */
const rowHint: CSSProperties = { margin: 0, fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }

/** 数字输入框。 */
const numberInput: CSSProperties = { width: 88 }

/**
 * 一行开关。
 * @param props - 名称、说明、当前值与回调。
 * @returns 一行设置。
 */
function SwitchRow({
  label,
  hintText,
  checked,
  disabled,
  onChange,
}: {
  label: ReactNode
  hintText?: string
  checked: boolean
  disabled: boolean
  onChange(next: boolean): void
}) {
  return (
    <div style={row}>
      <div style={rowText}>
        <span style={headingWithHint}>
          {label}
          {hintText === undefined ? null : <InfoHint label={hintText} />}
        </span>
      </div>
      <Switch checked={checked} disabled={disabled} label={String(label)} onChange={onChange} />
    </div>
  )
}

/**
 * 一行数字。提交时机是"回车"或"离开输入框"，不是每次敲键：
 * 每敲一下写一次会把修订号打满，也让宿主的校验来不及。
 * @param props - 名称、说明、当前值、上下限与提交回调。
 * @returns 一行设置。
 */
function NumberRow({
  label,
  hintText,
  value,
  min,
  max,
  disabled,
  unit,
  onCommit,
}: {
  label: ReactNode
  hintText?: string
  value: number
  min: number
  max: number
  disabled: boolean
  unit?: string
  onCommit(next: number): void
}) {
  return (
    <div style={row}>
      <div style={rowText}>
        <span style={headingWithHint}>
          {label}
          {hintText === undefined ? null : <InfoHint label={hintText} />}
        </span>
        {unit === undefined ? null : <p style={rowHint}>{unit}</p>}
      </div>
      <Input
        type="number"
        style={numberInput}
        defaultValue={String(value)}
        disabled={disabled}
        aria-label={String(label)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          ;(event.target as HTMLInputElement).blur()
        }}
        onBlur={(event) => {
          const raw = Number(event.target.value)
          if (!Number.isFinite(raw)) return
          const next = Math.min(max, Math.max(min, Math.round(raw)))
          if (next !== value) onCommit(next)
        }}
      />
    </div>
  )
}

/** 时区来源 → 文案键（写成显式映射：`t` 的键是字面量集合，拼字符串过不了类型检查）。 */
const SOURCE_KEYS = {
  auto: 'settings.time.source.auto',
  manual: 'settings.time.source.manual',
  env: 'settings.time.source.env',
  default: 'settings.time.source.default',
} as const

/**
 * 设置页（只返回内容块；容器与标题由外壳提供）。
 * @param props - 字典座位、设置控制器、当前模式权限与时间基准真相。
 */
export function SettingsPage({
  t,
  controller,
  policy = policyOf('immersive'),
  timeBase,
}: SettingsPageProps) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)

  useEffect(() => {
    void controller.load()
  }, [controller])

  const config = state.config
  const editable = state.writable && !state.saving
  /** 实际生效的时区（空串 = 还没学到，界面如实说"还不知道"，不编一个名字）。 */
  const effective = timeBase?.effective ?? ''

  if (state.status === 'unavailable') return <p style={subtitle}>{t('settings.unavailable')}</p>
  if (state.status === 'failed') {
    return <p style={subtitle}>{t('settings.failed', { message: state.error ?? '' })}</p>
  }
  if (config === undefined) return <p style={subtitle}>{t('settings.loading')}</p>

  const mode: WorkbenchMode = config.workbenchMode ?? 'standard'

  return (
    <>
      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('settings.mode.title')}
          <InfoHint label={t('settings.mode.hint')} />
        </h2>
        <div style={{ ...titleRow, marginTop: 8 }}>
          {MODES.map((id) => (
            <Button
              key={id}
              size="sm"
              variant={mode === id ? 'primary' : 'outline'}
              aria-current={mode === id ? 'page' : undefined}
              // 模式本身**永远可写**：沉浸模式里别的项全关，但切模式的入口不能关。
              disabled={!policy.switchMode || state.writable !== true || state.saving}
              onClick={() => void controller.setMode(id)}
            >
              {t(modeLabelKey(id))}
            </Button>
          ))}
        </div>
        <p style={{ ...rowHint, marginTop: 8 }}>{t(modeHintKey(mode))}</p>
        {state.error === undefined ? null : (
          <p style={{ ...hint, marginTop: 8, color: 'var(--dsw-alias-state-warn-label)' }} role="alert">
            {state.error}
          </p>
        )}
      </section>

      <section style={panel}>
        <h2 style={panelTitle}>{t('settings.time.title')}</h2>
        <SwitchRow
          label={t('settings.time.auto')}
          hintText={t('settings.time.autoHint')}
          checked={config.timeZone.auto}
          disabled={!policy.timeZone || !editable}
          onChange={(next) => void controller.patch({ timeZone: { auto: next } })}
        />
        <div style={row}>
          <div style={rowText}>
            <span style={headingWithHint}>
              {t('settings.time.fixed')}
              <InfoHint label={t('settings.time.fixedHint')} />
            </span>
          </div>
          <Input
            style={{ width: 200 }}
            defaultValue={config.timeZone.fixed}
            placeholder={t('settings.time.fixedPlaceholder')}
            // 自动跟随开着时这一项不生效：仍显示，但禁用（灰着的输入框比隐藏更能说明"有这么一项"）。
            disabled={!policy.timeZone || !editable || config.timeZone.auto}
            aria-label={t('settings.time.fixed')}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              void controller.patch({ timeZone: { fixed: (event.target as HTMLInputElement).value.trim() } })
            }}
          />
        </div>
        <div style={row}>
          <div style={rowText}>
            <span style={headingWithHint}>
              {t('settings.time.effective')}
              <InfoHint label={t('settings.time.effectiveHint')} />
            </span>
          </div>
          {/* 这一行是**结果**，不是偏好：自动跟随时它由浏览器上报推动，所以只能读。 */}
          <span style={{ fontVariantNumeric: 'tabular-nums', fontSize: 13 }}>
            {effective === '' ? t('settings.time.unknown') : effective}
            {effective === '' ? '' : ` · ${t(SOURCE_KEYS[(timeBase?.source ?? '') as keyof typeof SOURCE_KEYS] ?? 'settings.time.source.default')}`}
          </span>
        </div>
      </section>

      <section style={panel}>
        <h2 style={panelTitle}>{t('settings.persona.title')}</h2>
        <SwitchRow
          label={t('settings.persona.enabled')}
          hintText={t('settings.persona.enabledHint')}
          checked={config.modules.persona.enabled}
          disabled={!policy.moduleSwitch || !editable}
          onChange={(next) => void controller.patch({ modules: { persona: { enabled: next } } })}
        />
        <NumberRow
          label={t('settings.persona.retention')}
          hintText={t('settings.persona.retentionHint')}
          value={config.modules.persona.historyRetentionDays}
          min={0}
          max={3650}
          disabled={!policy.advanced || !editable}
          unit={t('settings.unit.days')}
          onCommit={(next) => void controller.patch({ modules: { persona: { historyRetentionDays: next } } })}
        />
      </section>

      <section style={panel}>
        <h2 style={panelTitle}>{t('settings.emotion.title')}</h2>
        <SwitchRow
          label={t('settings.emotion.enabled')}
          hintText={t('settings.emotion.enabledHint')}
          checked={config.modules.emotion.enabled}
          disabled={!policy.moduleSwitch || !editable}
          onChange={(next) => void controller.patch({ modules: { emotion: { enabled: next } } })}
        />
      </section>

      <section style={panel}>
        <h2 style={panelTitle}>{t('settings.memory.title')}</h2>
        <SwitchRow
          label={t('settings.memory.enabled')}
          hintText={t('settings.memory.enabledHint')}
          checked={config.modules.memory.enabled}
          disabled={!policy.moduleSwitch || !editable}
          onChange={(next) => void controller.patch({ modules: { memory: { enabled: next } } })}
        />
        <NumberRow
          label={t('settings.memory.maxInject')}
          hintText={t('settings.memory.maxInjectHint')}
          value={config.modules.memory.maxInject}
          min={0}
          max={3}
          disabled={!policy.memoryInject || !editable}
          unit={t('settings.unit.entries')}
          onCommit={(next) => void controller.patch({ modules: { memory: { maxInject: next } } })}
        />
        <SwitchRow
          label={t('settings.memory.decay')}
          hintText={t('settings.memory.decayHint')}
          checked={config.modules.memory.decay}
          disabled={!policy.advanced || !editable}
          onChange={(next) => void controller.patch({ modules: { memory: { decay: next } } })}
        />
      </section>

      <section style={panel}>
        <h2 style={panelTitle}>{t('settings.autonomy.title')}</h2>
        <SwitchRow
          label={t('settings.autonomy.enabled')}
          hintText={t('settings.autonomy.enabledHint')}
          checked={config.modules.evolution.enabled}
          disabled={!policy.moduleSwitch || !editable}
          onChange={(next) => void controller.patch({ modules: { evolution: { enabled: next } } })}
        />
        <NumberRow
          label={t('settings.autonomy.wakes')}
          hintText={t('settings.autonomy.wakesHint')}
          value={config.modules.evolution.maxWakesPerDay}
          min={0}
          max={24}
          disabled={!policy.wakes || !editable}
          unit={t('settings.unit.timesPerDay')}
          onCommit={(next) => void controller.patch({ modules: { evolution: { maxWakesPerDay: next } } })}
        />
        <NumberRow
          label={t('settings.autonomy.minGap')}
          hintText={t('settings.autonomy.gapHint')}
          value={config.modules.evolution.minGapMinutes}
          min={1}
          max={1440}
          disabled={!policy.advanced || !editable}
          unit={t('settings.unit.minutes')}
          onCommit={(next) => void controller.patch({ modules: { evolution: { minGapMinutes: next } } })}
        />
        <NumberRow
          label={t('settings.autonomy.maxGap')}
          value={config.modules.evolution.maxGapMinutes}
          min={1}
          max={1440}
          disabled={!policy.advanced || !editable}
          unit={t('settings.unit.minutes')}
          onCommit={(next) => void controller.patch({ modules: { evolution: { maxGapMinutes: next } } })}
        />
        <div style={row}>
          <div style={rowText}>
            <span style={headingWithHint}>
              {t('settings.autonomy.room')}
              <InfoHint label={t('settings.autonomy.roomHint')} />
            </span>
          </div>
          <Input
            style={{ width: 240 }}
            defaultValue={config.modules.evolution.room}
            placeholder={t('settings.autonomy.roomPlaceholder')}
            disabled={!policy.room || !editable}
            aria-label={t('settings.autonomy.room')}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              void controller.patch({ modules: { evolution: { room: (event.target as HTMLInputElement).value.trim() } } })
            }}
          />
        </div>
      </section>

      <p style={{ ...subtitle, marginTop: 12 }}>
        {state.saving
          ? t('settings.saving')
          : state.savedAt === ''
            ? t('settings.readonly')
            : t('settings.saved')}
      </p>
    </>
  )
}
