/**
 * 工作台的排布样式。
 *
 * 为什么用内联样式 + CSS 变量，而不是注入一张样式表：
 * 1. 变量全部来自 DSH 自己的设计令牌（`--dsw-*` / `--dsh-*`），所以跟随主题与深色模式，
 *    不另造视觉系统（P-050）；
 * 2. 客户端插件 bundle 的 CSS 副作用要在 factory 物化时注入、卸载时收回，而面板结构还在演进；
 *    内联样式没有注入点、没有全局类名，也就没有泄漏和清理问题。
 *    等到需要 hover 与媒体查询时，再统一引入样式表。
 */
import type { CSSProperties } from 'react'


/** 页面外壳：可滚动、限宽，背景交给框架（自己刷底色会和主题打架）。 */
export const page: CSSProperties = {
  boxSizing: 'border-box',
  height: '100%',
  overflowY: 'auto',
  padding: '32px 32px 56px',
  background: 'transparent',
  color: 'var(--dsw-alias-label-primary)',
  fontFamily: 'var(--dsw-font-family)',
  fontSize: 'var(--dsh-content-font-size, 14px)',
  lineHeight: 1.6,
}

/** 内容列：限宽以保证可读性，居中。 */
export const column: CSSProperties = {
  maxWidth: 880,
  margin: '0 auto',
}

/** 标题行：标题与右侧操作按钮同排。 */
export const titleRow: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
}

/**
 * 排版分级：**全套界面只用这六级**（用户 2026-11-30：字号与粗细要有统一区分）。
 *
 * 之前每个页面自己写 `fontSize: 13` / `'0.9em'` / `12`，同一层意思在不同页面上
 * 大小不一，扫过去是花的。这里定死六档，各页只许引用、不许再写裸数字：
 *
 * | 用途 | 字号 | 粗细 | 颜色 |
 * |---|---|---|---|
 * | 页面标题 | 22 | 600 | 主 |
 * | 区块标题（卡片） | 14 | 600 | 主 |
 * | 小节标题（卡片内） | 13 | 600 | 主 |
 * | 正文 | 13 | 400 | 主 |
 * | 数值 | 13 | 600 | 主（等宽数字） |
 * | 次要文字（原因、单位、来源） | 12 | 400 | 次 |
 * | 提示与空态 | 12 | 400 | 三级 |
 *
 * 数值单独一档是因为**数字要对齐**：`tabular-nums` 比"看起来粗一点"更影响可读性。
 */
export const type = {
  /** 页面主标题（外壳用）。 */
  pageTitle: {
    margin: 0,
    fontSize: 22,
    fontWeight: 600,
    letterSpacing: '0.01em',
  } as CSSProperties,
  /** 区块标题：一张卡片的标题。 */
  blockTitle: {
    fontSize: 16,
    fontWeight: 600,
    lineHeight: 1.4,
    color: 'var(--dsw-alias-label-primary)',
  } as CSSProperties,
  /** 小节标题：同一个卡片内部的分组名。 */
  subTitle: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--dsw-alias-label-primary)',
  } as CSSProperties,
  /** 正文。 */
  body: {
    fontSize: 13,
    lineHeight: 1.6,
    color: 'var(--dsw-alias-label-primary)',
  } as CSSProperties,
  /** 数值：等宽数字，不会因为位数变化而左右跳。 */
  value: {
    fontSize: 13,
    fontWeight: 600,
    fontVariantNumeric: 'tabular-nums',
    color: 'var(--dsw-alias-label-primary)',
  } as CSSProperties,
  /** 次要文字：原因、单位、来源这类"没有也能读"的信息。 */
  note: {
    fontSize: 12,
    lineHeight: 1.5,
    color: 'var(--dsw-alias-label-secondary)',
  } as CSSProperties,
  /** 提示与空态："还没有…"，比次要文字再淡一级。 */
  empty: {
    fontSize: 12,
    lineHeight: 1.5,
    color: 'var(--dsw-alias-label-tertiary)',
  } as CSSProperties,
} as const

/** 页面主标题。 */
export const title: CSSProperties = type.pageTitle

/** 标题下的一句说明。 */
export const subtitle: CSSProperties = {
  ...type.note,
  margin: '8px 0 0',
}

/** 一块内容面板：细边框 + 卡片底色，与 DSH 的层叠关系一致。 */
export const panel: CSSProperties = {
  marginTop: 24,
  padding: '16px 20px',
  border: '1px solid var(--dsw-alias-border-l1)',
  borderRadius: 12,
  background: 'var(--dsw-alias-bg-layer-1)',
}

/** 面板内的小标题。 */
export const panelTitle: CSSProperties = {
  ...type.blockTitle,
  margin: '0 0 8px',
}

/**
 * 标题与它的「?」同一行（用户 2026-09-26：解释文字收进提示气泡，标题旁只留一个圈问号）。
 * 用 flex 而不是 `verticalAlign`：SVG 图标的基线在不同字号下会飘，flex 对齐是确定的。
 */
export const headingWithHint: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
}

/** 字段下方的辅助说明（次要字号）。 */
export const hint: CSSProperties = {
  margin: 0,
  ...type.note,
}

/**
 * 页面导航条：七个按钮一行排开，右侧挂当前模式。
 *
 * 为什么是 7 列固定网格而不是自适应：内容列固定 880px，七张卡各约 118px 排得下；
 * 写成自适应在窄视口会折行，出现"最后一张单独一行"的参差。
 */
export const navBar: CSSProperties = {  display: 'flex',
  alignItems: 'center',
  gap: 16,
  marginTop: 24,
}

/** 导航条的按钮网格（占满导航条剩下的宽度）。 */
export const navGrid: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
  gap: 8,
  flex: 1,
  minWidth: 0,
}

/**
 * 一行工具条（搜索框 + 下拉 + 翻页）。
 *
 * 记忆页与作品栏共用这一套：两处各写一遍必然一个好看一个难看
 * （用户 2026-11-30：「你做的搜索、筛选啥的组件没有记忆做的好看，好像是无样式的」）。
 */
export const toolbar: CSSProperties = {
  display: 'flex',
  gap: 8,
  alignItems: 'center',
  flexWrap: 'wrap',
  margin: '10px 0 6px',
}

