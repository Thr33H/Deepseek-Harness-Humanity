/**
 * **指标行**的样式：「左边一个标签、右边一个当前值」这种一行一对的排版。
 *
 * 为什么从 `styles.ts` 拆出来：指标行在七个页面里复用，是一块能独立成篇的东西 ——
 * "页面外壳怎么排"与"一行指标怎么排"本来也是两件事；而 `styles.ts` 已经贴着
 * 文件行数质量门（≤200 行）。全部走 DSH 设计令牌（P-050），不注入样式表（理由见 `styles.ts` 文件头）。
 * @module deepseek-harness-humanity/client/metric-styles
 */
import type { CSSProperties } from 'react'

/**
 * 指标列表。
 *
 * 用 `dl/dt/dd` 而不是 div：这些行是"指标名 → 当前值"的语义对，读屏与复制粘贴都按对走。
 * `dd` 浏览器默认有 40px 起始缩进，必须显式清零，否则右侧取值会偏离对齐线。
 */
export const metricList: CSSProperties = {
  margin: '0 0 12px',
}

/** 指标行：名称与取值左右分布。 */
export const metricRow: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
  padding: '8px 0',
  borderBottom: '1px solid var(--dsw-alias-border-l2)',
}

/**
 * 指标名：次要色，让右侧的取值成为视觉落点。
 *
 * `nowrap + flexShrink:0`：**字段名永远不折行**。右侧内容一长，flex 就会把左边的名字
 * 压成一列竖字（"TA留 / 的话"），读起来像两个字段（用户 2026-11-30 指出）。
 */
export const metricLabel: CSSProperties = {
  margin: 0,
  color: 'var(--dsw-alias-label-secondary)',
  whiteSpace: 'nowrap',
  flexShrink: 0,
}

/**
 * 总览页的取值：比标签稍大、且加粗（用户 2026-09-26 —— 左侧一行小字、右侧一个醒目取值）。
 *
 * 2026-11-30 从 17 收到 15：17 比卡片标题（16）还大，一屏里"值"压过了"标题"，
 * 用户当场指出"内容字要小一些、标题字要大一些"。现在标题 16 / 取值 15 / 标签 13，
 * 层级是往下的，眼睛先看到分组名再看值。
 */
export const metricValueStrong: CSSProperties = {
  margin: 0,
  marginInlineStart: 0,
  fontSize: 15,
  fontWeight: 600,
  color: 'var(--dsw-alias-label-primary)',
}

/** 总览页的指标名：比取值小一号，让视觉落点落在右侧的值上。永不折行（见 `metricLabel`）。 */
export const metricLabelSmall: CSSProperties = {
  margin: 0,
  fontSize: 13,
  color: 'var(--dsw-alias-label-secondary)',
  whiteSpace: 'nowrap',
  flexShrink: 0,
}

/**
 * 长文本那一行：**名称一行、内容另起一行占满整宽**（用户 2026-11-30："字段名很多单位啥的各站一行"）。
 *
 * 为什么单独一档：「TA留的话」这种是一整段话，硬塞进右半边会被压成四五行碎句；
 * 而短字段（姓名、年龄）就该左右分居、占一行。两种形状是两回事，不合并。
 */
export const metricRowBlock: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'stretch',
  gap: 4,
  padding: '8px 0',
  borderBottom: '1px solid var(--dsw-alias-border-l2)',
}

/** 长文本的取值：正常字重、可换行、左对齐。 */
export const metricValueBlock: CSSProperties = {
  margin: 0,
  marginInlineStart: 0,
  fontSize: 13,
  lineHeight: 1.6,
  color: 'var(--dsw-alias-label-primary)',
  overflowWrap: 'anywhere',
}
