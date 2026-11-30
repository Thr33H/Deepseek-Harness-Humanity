/**
 * 自主页里几种"一行一条"的列表样式（待办、候选、提醒共用）。
 *
 * 为什么统一：它们原来各写各的 —— 有的用 `<ul>` + 行内小字，有的把元信息
 * 跟在正文后面用 `·` 串起来，结果一页里三种样子，看着挤、也对不齐
 * （用户 2026-11-30：「没有分割，看起来都挤在一起，也没什么对齐」）。
 *
 * 统一之后每一行是：**内容在上、元信息在下、删除靠右**，行与行之间一条细线。
 * @module deepseek-harness-humanity/client/list-styles
 */
import type { CSSProperties } from 'react'

/** 列表容器：纵向排列，行与行靠边框分隔。 */
export const rowList: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  margin: '4px 0 0',
}

/** 第一行：上面就是块标题，不要再画一条线。 */
export const rowFirst: CSSProperties = {
  padding: '6px 0 8px',
}

/** 其余行：上方一条细线。 */
export const row: CSSProperties = {
  padding: '10px 0 8px',
  borderTop: '1px solid var(--dsw-alias-border-l2)',
}

/** 行里的正文。 */
export const rowText: CSSProperties = {
  fontSize: 13,
  lineHeight: 1.7,
  overflowWrap: 'anywhere',
}

/** 行里的元信息（关于谁、提过几次、跨几天……）：单独一行，弱色小字。 */
export const rowMeta: CSSProperties = {
  marginTop: 4,
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  flexWrap: 'wrap',
  fontSize: 12,
  color: 'var(--dsw-alias-label-secondary)',
}
