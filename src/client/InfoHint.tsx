/**
 * 「带圆圈的 ?」：卡片 / 条目旁边的**功能介绍入口**（用户 2026-09-26 定）。
 *
 * 为什么把解释文字收进提示气泡：一段段灰色说明文字会把真正要看的数据挤下去，而它们大多
 * "看一次就够"。收进 `?` 之后界面上只剩数据与控件；想了解的人悬停（或键盘聚焦）就能看到。
 *
 * 为什么用官方的 `Tooltip` 而不是自己写 hover：它已经处理了定位、翻转、边缘夹取与
 * 焦点可达性，并且只吃 DSH 的设计令牌 —— 自己再写一套只会多一份会漂移的实现（P-050）。
 * 提示内容同时写进 `aria-label`：读屏用户不必悬停也能听到同一句话。
 * @module deepseek-harness-humanity/client/info-hint
 */
import { Button, Input, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TooltipSide } from '@deepseek-ai/dsh-client-ui-primitives'
import type { CSSProperties } from 'react'

import { IconQuestion } from './icons.js'

/**
 * 图标按钮的**尺寸覆盖**：用官方 `Button`（拿到它的 hover 底色、焦点环、禁用态），
 * 只把内边距与高度压到与文字同级 —— 一个 `?` 不该把标题行撑高。
 */
const anchor: CSSProperties = {
  padding: '0 2px',
  height: 18,
  minHeight: 18,
  color: 'var(--dsw-alias-label-tertiary)',
  cursor: 'help',
  lineHeight: 0,
}

/** 提示气泡的属性。 */
export interface InfoHintProps {
  /** 这个卡片 / 条目是做什么的（纯文本；气泡里不渲染 Markdown）。 */
  label: string
  /** 气泡出现的方向，默认在上方（标题旁的位置不会被页面滚动区裁掉）。 */
  side?: TooltipSide
  /** 悬停多久才出现（毫秒）。默认 0：主动去点问号的人不需要再等。 */
  delayMs?: number
}

/**
 * 渲染一个圈问号。
 * @param props - 说明文案与气泡方向。
 * @returns 悬停 / 聚焦即显示说明的图标按钮。
 */
export function InfoHint({ label, side = 'top', delayMs = 0 }: InfoHintProps) {
  return (
    <Tooltip label={label} side={side} delayMs={delayMs} maxWidth={360}>
      <Button size="sm" variant="ghost" style={anchor} aria-label={label}>
        {/* 图标跨版本解析（见 icons.ts）：两版都没有时退回文字问号，绝不让 undefined 进 JSX（React #130）。 */}
        {IconQuestion ? <IconQuestion size={14} /> : <span aria-hidden>?</span>}
      </Button>
    </Tooltip>
  )
}

/** 倍率文字的样式：等宽数字，光标提示"这里有解释"。 */
const factorText: CSSProperties = {
  fontVariantNumeric: 'tabular-nums',
  fontSize: 12,
  cursor: 'help',
  whiteSpace: 'nowrap',
}

/**
 * 「×1.30」：把一颗敏感的放大倍数直接写在条目上，悬停才说原因（用户 2026-11-30）。
 *
 * 为什么不继续用圆圈问号：问号只表示"这里有点东西"，**值本身要展开一次才知道**。
 * 而这一栏真正想看的就是"这颗敏感被磨到几倍了"——那就把数字摊在外面，原因留给悬停。
 *
 * 可写模式下（实验模式）它变成一个**直接填倍率**的小输入框：看到的是 1.30，改的也是 1.30，
 * 不用在"倍率"和"水平"之间心算（内部换算成水平交给宿主）。
 * @param props - 倍率文字、悬停时的原因、"还没磨出来"的淡色标记，以及可写模式下的提交回调。
 */
export function FactorHint({
  factor,
  label,
  muted,
  side = 'top',
  editable = false,
  disabled = false,
  onCommit,
}: {
  /** 要显示的文字，如 `×1.30`。 */
  factor: string
  /** 悬停 / 读屏时的整句话。 */
  label: string
  /** `true` = 这一处还没被磨过（淡色显示，不抢眼）。 */
  muted?: boolean
  side?: TooltipSide
  /** 实验模式：允许直接改这颗敏感的倍率。 */
  editable?: boolean
  disabled?: boolean
  /** 提交新的倍率（如 `1.45`）；由调用方换算成敏感水平。 */
  onCommit?(factor: number): void
}) {
  /** 倍率文字（`×1.30` → `1.30`）。 */
  const numeric = Number(factor.replace('×', ''))
  if (editable && onCommit !== undefined) {
    return (
      <Tooltip label={label} side={side} delayMs={0} maxWidth={360}>
        <Input
          type="number"
          min={1}
          max={1.5}
          step={0.01}
          style={{ ...factorText, width: 64, textAlign: 'right' }}
          defaultValue={Number.isFinite(numeric) ? numeric.toFixed(2) : '1.00'}
          disabled={disabled}
          aria-label={label}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            ;(event.target as HTMLInputElement).blur()
          }}
          onBlur={(event) => {
            const next = Number(event.target.value)
            if (!Number.isFinite(next) || next === numeric) return
            onCommit(Math.min(1.5, Math.max(1, next)))
          }}
        />
      </Tooltip>
    )
  }
  return (
    <Tooltip label={label} side={side} delayMs={0} maxWidth={360}>
      <span
        style={{
          ...factorText,
          color: muted === true ? 'var(--dsw-alias-label-tertiary)' : 'var(--dsw-alias-label-primary)',
        }}
        aria-label={label}
      >
        {factor}
      </span>
    </Tooltip>
  )
}
