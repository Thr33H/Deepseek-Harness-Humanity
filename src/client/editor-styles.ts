/**
 * 人格**编辑区**的样式（字段行、问题列表、底栏）。
 *
 * 与 `styles.ts` 的分工：那边是页面外壳（标题/面板/指标/页面表），这边是编辑器内部。
 * 仍然全部走内联样式 + DSH 设计令牌（P-050），不注入样式表 —— 理由见 `styles.ts` 的文件头。
 * @module deepseek-harness-humanity/client/editor-styles
 */
import type { CSSProperties } from 'react'

/* ── 人格编辑区（M2 步 6）──────────────────────────────────────────────── */



/**
 * **动作栏**：「改名」「删除」左右并排（真机反馈："要并排"，不要一个占一行）。
 *
 * 它坐在每一行的名称行右端（`verticalHead` 的右侧）；`flexWrap: 'nowrap'` 保证两个按钮永远在同一行。
 */
export const itemActions: CSSProperties = {
  display: 'flex',
  flexDirection: 'row',
  alignItems: 'center',
  flexWrap: 'nowrap',
  gap: 4,
}

/** 改名被拦下的原因（一行小字，横跨三栏跟在该项下面；原来在名字输入框下方）。 */
export const renameIssueText: CSSProperties = {
  fontSize: 12,
  color: 'var(--dsw-alias-state-warn-label)',
  overflowWrap: 'anywhere',
}

/**
 * 内容控件的包装层（`Content`）：**撑满内容列，并且把里面的控件也撑满**。
 *
 * ⚠️ **真机缺陷的根因就在这一行**（2026-10-09 用户截图："底色的输入框内容被截断得厉害、
 * 信息的多行框正常"）：原语 `Input` 的真实结构是
 * `<span class="wrap" style="display:inline-flex">` + 内层 `<input style="flex:1">`
 * （见 `@deepseek-ai/dsh-client-ui-primitives/lib/Input.module.css`）——
 * 外层是 **inline-flex（收缩到内容宽）**。0.1.12 时 `Input` 是**grid 的直接子项**，
 * grid 的 `justify-self: stretch` 会把它拉满那一列，所以看不出问题；0.1.13 给它加了一层
 * `data-persona-content` 包装（为了可机械复核），包装层是 `display:block` ——
 * **block 不会拉伸子元素**，于是 `.wrap` 退回收缩宽（≈ 输入框默认 20 字符 ≈ 135px），
 * 长值就被"框"截住了。`<textarea>` 没事，是因为它自带 `width: 100%`（见 {@link textarea}）。
 *
 * 修法：包装层改成**纵向 flex**（`align-items: stretch` 默认就会把子项在横向上拉满）——
 * 一处修好所有走这个包装的控件（底色值 / 词条值 / 改名输入框 / 底部添加表单的两个输入框）。
 * `width: 100%` 只是把意图写明；**真正起作用的是 flex 列拉伸**（只加 `width:100%` 而不改 flex
 * 仍然是坏的 —— 判据 V15 的阴性对照就钉这一点）。
 */
export const editorCell: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  width: '100%',
  minWidth: 0,
}

/** 删除的二次确认带：横跨整项、警示边框、确认与取消并排。 */
export const deleteBand: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 8,
  marginTop: 6,
  padding: '8px 10px',
  border: '0.5px solid var(--dsw-alias-border-l4)',
  borderRadius: 8,
  background: 'var(--dsw-alias-bg-layer-1)',
  fontSize: 13,
  color: 'var(--dsw-alias-label-secondary)',
}

/**
 * 底部**添加入口展开后的外框**：横跨三栏的一行，只在上方加一条虚线把它和上面的项分开。
 *
 * 为什么不用旧版的"带边框的面板"（`addForm`）：面板的内边距会把里面的输入框整体右移
 * ≈10px，与上面那些项的三栏**对不齐**（用户要的"整齐"就毁在这 10px 上）。
 * 现在只加 `paddingTop` + 虚线：纵向有分隔，横向**零偏移**，内部网格与列表网格严格对上。
 */
/** 添加入口展开后的那一块：与列表同一套纵向排布，不要分隔线（2026-12-02 用户："分割线删掉"）。 */
export const addBand: CSSProperties = {
  marginTop: 12,
}

/** 左列的标签（字段名 / 小节名）。 */
export const fieldLabel: CSSProperties = {
  fontSize: 13,
  color: 'var(--dsw-alias-label-secondary)',
  overflowWrap: 'anywhere',
}

/** 多行输入：原语里没有 Textarea，用主题令牌自绘一个，视觉与 `Input` 对齐。 */
export const textarea: CSSProperties = {
  boxSizing: 'border-box',
  width: '100%',
  minHeight: 64,
  padding: '7px 10px',
  // 令牌与官方 `Input` 对齐（用户 2026-09-26：控件尽量走原生，别让表单里出现两种底色）——
  // 官方没有多行原语，所以这里是唯一一处自己画边框的输入控件，样式按原语抄。
  border: '0.5px solid var(--dsw-alias-border-l4)',
  borderRadius: 8,
  background: 'var(--dsw-alias-bg-layer-1)',
  color: 'var(--dsw-alias-label-primary)',
  font: 'inherit',
  fontSize: 13,
  lineHeight: 1.5,
  resize: 'vertical',
}

/** 底部动作条：右侧对齐的按钮组与左侧状态文字。 */
export const footer: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
  marginTop: 20,
  paddingTop: 12,
  borderTop: '1px solid var(--dsw-alias-border-l2)',
}

/** 底部操作区：右对齐的按钮组。 */
export const actions: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
}

/** 状态与错误文案的排版。 */
export const statusText: CSSProperties = {
  margin: 0,
  fontSize: 13,
  color: 'var(--dsw-alias-label-secondary)',
}

/** 问题清单：拒绝项用告警色，警告项用次要色。 */
export const issueList: CSSProperties = {
  margin: '8px 0 0',
  paddingInlineStart: 20,
  fontSize: 13,
}

/** 阻断级问题（红色，必须处理后才能保存）。 */
export const issueRejected: CSSProperties = {
  color: 'var(--dsw-alias-label-error, var(--dsw-alias-label-primary))',
}

/** 警告级问题（不阻断保存）。 */
export const issueWarning: CSSProperties = {
  color: 'var(--dsw-alias-label-secondary)',
}

/** 问题条目的定位后缀（`path`），等宽以便对齐阅读。 */
export const issuePath: CSSProperties = {
  fontFamily: 'var(--dsw-font-family-mono, monospace)',
  fontSize: 12,
  color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
}

/**
 * **只读模式下的值**：普通文本，不是禁用的输入框。
 *
 * 为什么不做成 `disabled` 的控件：禁用的输入框仍然长得像"可以改，只是现在不让"，
 * 而沉浸模式的语义是"这里没有编辑这件事"。控件整个不渲染，用户才不会去找入口。
 * `pre-wrap` + `anywhere` 让长内容和换行照原样保留（人格底色本来就允许换行）。
 */
export const readOnlyValue: CSSProperties = {
  display: 'block',
  width: '100%',
  minHeight: 22,
  fontSize: 13,
  lineHeight: 1.7,
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
  color: 'var(--dsw-alias-label-primary)',
}

/**
 * 纵向字段列表（0.10.13）：名称在上、输入框在下，块与块之间一条分割线。
 *
 * 与「性格」那一块对齐 —— 那一块一直是"轴名在上、内容在下"。两种排布并列在同一页，
 * 读起来像两组不相干的东西。
 */
export const verticalList: CSSProperties = { display: 'flex', flexDirection: 'column' }

/**
 * 纵向列表里的一块。
 *
 * 2026-12-01 用户："输入框之间的分割线删掉" —— 条目之间只用留白分开。
 * 原先每块上方有一条 1px 实线，合并成一张卡之后，那条线横在"基本信息"和"人格偏好"之间，
 * 看起来像卡里又套了一个区域，把刚合并的版式又切开了。
 */
export const verticalRow: CSSProperties = {
  padding: '12px 0 4px',
}

/** 一块的标题行：名称在左、动作在右。 */
export const verticalHead: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  marginBottom: 6,
}
