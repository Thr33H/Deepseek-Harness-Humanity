/**
 * 「性格」卡片：四根轴的范围（笼子）、此刻的位置、以及当初为什么这么定。
 *
 * ### 为什么单独一张卡
 *
 * 它和底色是两种数据：底色是**她是谁**（一段话，对 Agent 封存），性格是**她能变到哪儿**（四个范围）。
 * 但两者又在同一件事上咬合 —— 笼子是在初始化时**从底色推导出来的**，所以它与底色排在同一页、
 * 位置在最后。
 *
 * ### 三档模式在这里的分界
 *
 * - **沉浸**：整卡只读，理由也不显示输入框；
 * - **标准**：只有「理由」可改。范围是"天生"这一层——初始化时由她读自己的底色推导一次，
 *   之后就定住了；做成输入框会把它变成"随时可以调的属性面板"，而它本来的意思是
 *   **"像我这样一个人，这辈子只能到这儿"**（用户 2026-11-20 定）；
 * - **实验**：范围与当前值都放开。这一档存在的意义就是"直接调参"，所以不再假装它们不可动。
 * @module deepseek-harness-humanity/client/CharacterCard
 */
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { CSSProperties } from 'react'

import { CHARACTER_AXES, CHARACTER_AXIS_TEXT } from '../host/persona/constants.js'
import type { CharacterAxis } from '../host/persona/types.js'
import { CardSaveButton, type CardProps } from './PersonaCards.js'
import { readOnlyValue, textarea } from './editor-styles.js'
import { InfoHint } from './InfoHint.js'
import { headingWithHint, panel, panelTitle } from './styles.js'

/** 一根轴占一块：标题行（名字 + 范围）→ 轨道 → 当前值 → 理由。 */
const axisBlock: CSSProperties = {
  padding: '10px 0',
  borderTop: '1px solid var(--dsw-alias-border-l2)',
}

/** 标题行：轴名在左，范围在右。 */
const axisHead: CSSProperties = {
  display: 'flex',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: 12,
  fontSize: 13,
}

/** 轴名。 */
const axisName: CSSProperties = { color: 'var(--dsw-alias-label-primary)' }

/** 右上角那一串范围文字（只读时）/ 两个数字输入框的容器（实验模式）。 */
const axisRange: CSSProperties = {
  color: 'var(--dsw-alias-label-secondary)',
  fontSize: 12,
  display: 'flex',
  alignItems: 'center',
  gap: 6,
}

/** 实验模式下的数字输入（原生控件：两个小数点宽的格子，不值得为它引入一套包装）。 */
const numberBox: CSSProperties = {
  width: 64,
  fontVariantNumeric: 'tabular-nums',
  textAlign: 'right',
}

/**
 * 轨道：底色是一条浅横线，她天生的那一段用半透明的品牌色铺出来，当前值是一根竖线。
 *
 * 纯展示，不接鼠标事件 —— 它回答"我现在在哪儿、还剩多少余地"，不负责"我要把它拖到哪儿"。
 */
const track: CSSProperties = {
  position: 'relative',
  height: 6,
  margin: '10px 0 10px',
  borderRadius: 3,
  background: 'var(--dsw-alias-border-l2)',
}

/** 她天生能走的那一段。 */
const span: CSSProperties = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  borderRadius: 3,
  background: 'var(--dsw-alias-brand-primary)',
  opacity: 0.4,
}

/** 此刻的位置。 */
const marker: CSSProperties = {
  position: 'absolute',
  top: -4,
  width: 2,
  height: 14,
  borderRadius: 1,
  background: 'var(--dsw-alias-label-primary)',
  transform: 'translateX(-1px)',
}

/**
 * 理由那一格：贴着轨道下方、占满卡片宽度。
 *
 * `resize:vertical` + `overflow:auto` 是"能拖大"的两个必要条件（只声明 resize 还不够）：
 * 用户写理由时会写长，固定两行看不全（用户 2026-11-29：要能拖动大小）。
 */
const reasonBox: CSSProperties = { ...textarea, minHeight: 64, resize: 'vertical', overflow: 'auto' }

/** 实验模式下"此刻的值"那一行。 */
const valueRow: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  margin: '0 0 8px',
  fontSize: 12,
  color: 'var(--dsw-alias-label-secondary)',
}

/** 都没推导出来时的说明。 */
const pending: CSSProperties = { fontSize: 13, color: 'var(--dsw-alias-label-secondary)', margin: '6px 0 0' }

/** 把 `0–1` 的数变成轨道上的百分比文字。 */
const percent = (value: number): string => `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`

/** 范围的显示文字：两位小数，中间一个连接号。 */
const rangeText = (axis: CharacterAxis): string => `${axis.min.toFixed(2)} – ${axis.max.toFixed(2)}`

/**
 * 一根轴的轨道。
 * @param props - 这根轴。
 * @returns 轨道元素（天生区间 + 此刻位置）。
 */
function AxisTrack({ axis }: { axis: CharacterAxis }) {
  const low = Math.min(axis.min, axis.max)
  const high = Math.max(axis.min, axis.max)
  return (
    <div style={track} aria-hidden>
      <div style={{ ...span, left: percent(low), width: percent(high - low) }} />
      <div style={{ ...marker, left: percent(axis.value) }} />
    </div>
  )
}

/**
 * 一个 0–1 的数值输入框（回车或离开输入框时提交）。
 *
 * 当场夹到 `[0, 1]` 并保留两位小数：越界的值会被宿主拒绝，让用户自己看着输错的数字
 * 反复被"保存失败"挡住，不如在这里就把它变成合法值。
 * @param props - 标签、当前值与提交回调。
 * @returns 输入框。
 */
function UnitInput({ label, value, disabled, onCommit }: {
  label: string
  value: number
  disabled: boolean
  onCommit(next: number): void
}) {
  return (
    <Input
      type="number"
      step="0.01"
      min={0}
      max={1}
      style={numberBox}
      defaultValue={value.toFixed(2)}
      disabled={disabled}
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        ;(event.target as HTMLInputElement).blur()
      }}
      onBlur={(event) => {
        const raw = Number(event.target.value)
        if (!Number.isFinite(raw)) return
        const next = Math.round(Math.min(1, Math.max(0, raw)) * 100) / 100
        if (next !== Number(value.toFixed(2))) onCommit(next)
      }}
    />
  )
}

/**
 * 渲染性格卡片。
 * @param props - 字典座位、控制器、当前快照与当前模式权限。
 * @returns 性格卡片。
 */
export function CharacterCardEditor({ t, controller, state, policy }: CardProps) {
  const readOnly = state.saving || !state.writable
  const character = state.draft.character
  const ready = character.derivedAt !== '' && character.axes.length > 0
  const editable = !readOnly

  return (
    <section style={panel}>
      <h2 style={{ ...panelTitle, ...headingWithHint }}>
        {t('persona.characterCard')}
        <InfoHint label={t('persona.characterHint')} />
        {policy.characterReason ? (
          <CardSaveButton
            t={t}
            controller={controller}
            state={state}
            policy={policy}
            enabled={policy.characterReason}
          />
        ) : null}
      </h2>

      {ready ? (
        CHARACTER_AXES.map((key) => {
          const axis = character.axes.find((item) => item.key === key)
          const label = CHARACTER_AXIS_TEXT[key].name
          if (axis === undefined) {
            return (
              <div key={key} style={axisBlock}>
                <div style={axisHead}>
                  <span style={axisName}>{label}</span>
                  <span style={axisRange}>{t('persona.characterAxisMissing')}</span>
                </div>
              </div>
            )
          }
          return (
            <div key={key} style={axisBlock}>
              <div style={axisHead}>
                <span style={axisName}>{label}</span>
                {policy.characterRange ? (
                  <span style={axisRange}>
                    <UnitInput
                      label={`${label} ${t('persona.characterRange')} 下限`}
                      value={axis.min}
                      disabled={!editable}
                      onCommit={(next) => controller.setCharacterNumber(key, 'min', next)}
                    />
                    <span>–</span>
                    <UnitInput
                      label={`${label} ${t('persona.characterRange')} 上限`}
                      value={axis.max}
                      disabled={!editable}
                      onCommit={(next) => controller.setCharacterNumber(key, 'max', next)}
                    />
                  </span>
                ) : (
                  <span style={axisRange}>
                    {t('persona.characterRange')} {rangeText(axis)}
                  </span>
                )}
              </div>
              <AxisTrack axis={axis} />
              {policy.characterValue ? (
                <div style={valueRow}>
                  <span>{t('soul.characterValue')}</span>
                  <UnitInput
                    label={`${label} ${t('soul.characterValue')}`}
                    value={axis.value}
                    disabled={!editable}
                    onCommit={(next) => controller.setCharacterNumber(key, 'value', next)}
                  />
                </div>
              ) : null}
              {policy.characterReason ? (
                <textarea
                  style={reasonBox}
                  value={axis.reason}
                  rows={3}
                  aria-label={`${label} ${t('persona.characterReason')}`}
                  placeholder={t('persona.characterReasonPlaceholder')}
                  readOnly={!editable}
                  onChange={(event) => controller.setCharacterReason(key, event.target.value)}
                />
              ) : (
                <span style={{ ...readOnlyValue, fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
                  {axis.reason === '' ? '—' : axis.reason}
                </span>
              )}
            </div>
          )
        })
      ) : (
        <p style={pending}>{t('persona.characterPending')}</p>
      )}
    </section>
  )
}
