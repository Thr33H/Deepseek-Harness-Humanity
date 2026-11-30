/**
 * 设置页：**她怎么运行**，也是这一整套界面里**唯一能改参数**的地方。
 *
 * ### 为什么参数都收在这里
 *
 * 原来"独立判断"在灵魂页、"一天醒几次"在自主页、"每轮带进几条记忆"在这里 —— 同一类东西
 * 散在四个页面，想知道"她现在按什么在跑"得挨个翻。用户 2026-11-30 定了新分工：
 * **前面的页面只查，设置页只改**；内容（人格词条、性格理由、记忆条目）仍留在各自的页面编辑。
 *
 * ### 六栏，每栏标题自带开关
 *
 * 全局 / 人格 / 身份 / 情绪 / 记忆 / 自主。开关打开 = 启用该功能并展开可设置项；关掉只留标题。
 * 全局和身份没有开关：模式和时区关不掉，身份栏先占位（内容以后再加）。
 *
 * 模式（沉浸/标准/实验）仍然只管**内容编辑**那块 —— 参数在这里永远按模式的白名单放行或禁用。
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
import type { PersonaWorkbenchController } from '../persona-controller.js'
import type { PersonaWorkbenchState } from '../persona-document.js'
import type { SettingsWorkbenchController } from '../settings-controller.js'
import { headingWithHint, hint, panel, panelTitle, subtitle, titleRow, type as typography } from '../styles.js'

/** 设置页属性。 */
export interface SettingsPageProps extends PropsLocale<typeof NS> {
  controller: SettingsWorkbenchController
  /** 人格控制器：只为"独立判断"那一个开关（它存在人格文档里，不在套件配置里）。 */
  persona?: PersonaWorkbenchController
  /** 当前模式允许的动作；缺省（测试直接渲染）时按最保守的只读处理。 */
  policy?: ModePolicy
  /** 时间基准的真相（从自主那一份投影里读；不传就只显示偏好，不编时区名）。 */
  timeBase?: { effective: string; source: string; learnedAt: string }
}

/**
 * 一行设置：名称在左（带问号），控件在右。
 *
 * 上下各 12px（用户 2026-11-30：每行都要离分割线一段距离）。之前是 10px，而且标题行
 * 紧贴着下面第一条线，同一个卡片里出现了两种"行距"，扫下来不齐。
 */
const row: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 16,
  padding: '12px 0',
  borderTop: '1px solid var(--dsw-alias-border-l1)',
}

/** 行内左侧的文字块。 */
const rowText: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }

/** 行内的次要说明。 */
const rowHint: CSSProperties = { ...typography.note, margin: 0 }

/** 数字输入框。 */
const numberInput: CSSProperties = { width: 88 }

/** 一栏的标题行：左边标题、右边开关。标题与下面第一条线之间也留 12px，跟行距一致。 */
const layerHead: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 16,
  paddingBottom: 12,
}

/** 空栏的说明（身份栏现在就是这个状态）。 */
const layerEmpty: CSSProperties = {
  ...typography.empty,
  margin: '8px 0 0',
}

/** 没有人格控制器时的空订阅/空快照（`useSyncExternalStore` 不接受 undefined）。 */
const EMPTY_SUBSCRIBE = (): (() => void) => () => {}
const EMPTY_SNAPSHOT = (): undefined => undefined

/**
 * 一栏：标题 + 开关，开关决定这一栏的项露不露出来。
 *
 * 关掉之后**只留标题**：关了就是不用，不用就没什么可调（用户 2026-11-30 的规矩）。
 * 全局与身份两栏没有开关（`switchable === false`），它们永远展开。
 * @param props - 标题、说明、开关状态与这一栏的内容。
 */
function Layer({
  title,
  hintText,
  switchable = true,
  enabled,
  switchDisabled,
  onToggle,
  children,
}: {
  title: string
  hintText?: string
  switchable?: boolean
  enabled: boolean
  switchDisabled?: boolean
  onToggle?(next: boolean): void
  children: ReactNode
}) {
  return (
    <section style={panel}>
      <div style={layerHead}>
        <h2 style={{ ...panelTitle, ...headingWithHint, margin: 0 }}>
          {title}
          {hintText === undefined ? null : <InfoHint label={hintText} />}
        </h2>
        {switchable ? (
          <Switch
            checked={enabled}
            disabled={switchDisabled === true}
            label={title}
            onChange={(next) => onToggle?.(next)}
          />
        ) : null}
      </div>
      {enabled ? children : null}
    </section>
  )
}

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

/**
 * 一行文本（回车提交）。
 * @param props - 名称、说明、当前值、占位与提交回调。
 * @returns 一行设置。
 */
function TextRow({
  label,
  hintText,
  value,
  placeholder,
  width,
  disabled,
  onCommit,
}: {
  label: ReactNode
  hintText?: string
  value: string
  placeholder?: string
  width: number
  disabled: boolean
  onCommit(next: string): void
}) {
  return (
    <div style={row}>
      <div style={rowText}>
        <span style={headingWithHint}>
          {label}
          {hintText === undefined ? null : <InfoHint label={hintText} />}
        </span>
      </div>
      <Input
        style={{ width }}
        defaultValue={value}
        {...(placeholder === undefined ? {} : { placeholder })}
        disabled={disabled}
        aria-label={String(label)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          onCommit((event.target as HTMLInputElement).value.trim())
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
 * @param props - 字典座位、设置控制器、人格控制器、当前模式权限与时间基准真相。
 */
export function SettingsPage({
  t,
  controller,
  persona,
  policy = policyOf('immersive'),
  timeBase,
}: SettingsPageProps) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  // 独立判断存在人格文档里（不在套件配置里），所以这里单独订阅人格那一份。
  const personaState: PersonaWorkbenchState | undefined = useSyncExternalStore(
    persona?.subscribe ?? EMPTY_SUBSCRIBE,
    persona?.getSnapshot ?? EMPTY_SNAPSHOT,
    persona?.getSnapshot ?? EMPTY_SNAPSHOT,
  )

  useEffect(() => {
    void controller.load()
  }, [controller])

  useEffect(() => {
    if (persona === undefined) return
    void persona.load()
  }, [persona])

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
  /** 独立判断此刻是开还是关（读不到就当没开：宁可少说一句，也不编一个状态）。 */
  const independent = personaState?.independentJudgment ?? false
  const independentReady = personaState?.status === 'ready'

  return (
    <>
      {/* ① 全局：模式和时区。这两样关不掉，所以这一栏没有开关。 */}
      <Layer title={t('settings.global.title')} switchable={false} enabled>
        <div style={{ ...row, borderTop: 'none', paddingTop: 4 }}>
          <div style={rowText}>
            <span style={headingWithHint}>
              {t('settings.mode.title')}
              <InfoHint label={t('settings.mode.hint')} />
            </span>
          </div>
          <div style={{ ...titleRow, marginTop: 0 }}>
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
        </div>
        <p style={{ ...rowHint, marginTop: 4 }}>{t(modeHintKey(mode))}</p>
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
          <span style={{ ...typography.value }}>
            {effective === '' ? t('settings.time.unknown') : effective}
            {effective === ''
              ? ''
              : ` · ${t(SOURCE_KEYS[(timeBase?.source ?? '') as keyof typeof SOURCE_KEYS] ?? 'settings.time.source.default')}`}
          </span>
        </div>
        {state.error === undefined ? null : (
          <p style={{ ...hint, marginTop: 8, color: 'var(--dsw-alias-state-warn-label)' }} role="alert">
            {state.error}
          </p>
        )}
      </Layer>

      {/* ② 人格 */}
      <Layer
        title={t('settings.persona.title')}
        hintText={t('settings.persona.enabledHint')}
        enabled={config.modules.persona.enabled}
        switchDisabled={!policy.moduleSwitch || !editable}
        onToggle={(next) => void controller.patch({ modules: { persona: { enabled: next } } })}
      >
        <SwitchRow
          label={t('persona.independentJudgment')}
          hintText={t('persona.independentJudgmentHint')}
          checked={independent}
          disabled={persona === undefined || !independentReady || !editable}
          onChange={(next) => void persona?.setIndependentJudgment(next)}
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
      </Layer>

      {/* ③ 身份：先占位（用户 2026-11-30：身份相关的以后再加）。没有开关。 */}
      <Layer title={t('settings.identity.title')} switchable={false} enabled>
        <p style={layerEmpty}>{t('settings.identity.empty')}</p>
      </Layer>

      {/* ④ 情绪 */}
      <Layer
        title={t('settings.emotion.title')}
        hintText={t('settings.emotion.enabledHint')}
        enabled={config.modules.emotion.enabled}
        switchDisabled={!policy.moduleSwitch || !editable}
        onToggle={(next) => void controller.patch({ modules: { emotion: { enabled: next } } })}
      >
        <p style={{ ...layerEmpty, marginTop: 12 }}>{t('settings.emotion.empty')}</p>
      </Layer>

      {/* ⑤ 记忆 */}
      <Layer
        title={t('settings.memory.title')}
        hintText={t('settings.memory.enabledHint')}
        enabled={config.modules.memory.enabled}
        switchDisabled={!policy.moduleSwitch || !editable}
        onToggle={(next) => void controller.patch({ modules: { memory: { enabled: next } } })}
      >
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
      </Layer>

      {/* ⑥ 自主 */}
      <Layer
        title={t('settings.autonomy.title')}
        hintText={t('settings.autonomy.enabledHint')}
        enabled={config.modules.evolution.enabled}
        switchDisabled={!policy.moduleSwitch || !editable}
        onToggle={(next) => void controller.patch({ modules: { evolution: { enabled: next } } })}
      >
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
        <TextRow
          label={t('settings.autonomy.room')}
          hintText={t('settings.autonomy.roomHint')}
          value={config.modules.evolution.room}
          placeholder={t('settings.autonomy.roomPlaceholder')}
          width={240}
          disabled={!policy.room || !editable}
          onCommit={(next) => void controller.patch({ modules: { evolution: { room: next } } })}
        />
      </Layer>

      <p style={{ ...subtitle, marginTop: 12 }}>
        {state.saving
          ? t('settings.saving')
          : // 只有**真的不能写**时才说"改不了"：以前这一行看的是"有没有保存过"，
          // 于是每次刚打开都会说一句"当前部署的设置是只读的"，而上面的开关明明能点。
          state.writable
            ? state.savedAt === ''
              ? t('settings.ready')
              : t('settings.saved')
            : t('settings.readonly')}
      </p>
    </>
  )
}
