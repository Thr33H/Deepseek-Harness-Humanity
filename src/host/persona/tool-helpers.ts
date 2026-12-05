/**
 * 工具共用助手：把模型给的**快照**整理成可落盘的形态。
 *
 * 几张卡的工具都需要"把参数整理成完整内容"这一步，而这一步的语义（漏传 = 不动、
 * 显式 `[]` = 清空、原生字段永远存在）是**规则**而不是实现细节，单独放一处，
 * 避免每个工具各写一份、慢慢写歪。
 * @module humanity/persona/tool-helpers
 */
import type { CardEntry, CardSection } from './types.js'

/** 还没出生就想整理内容时给 Agent 的指引。 */
export const NOT_INITIALIZED_REASON =
  '你还没出生（固定字段还没写入）。请先在对话里了解对方，调用 humanity_init 写入之后再来整理。'

/** 固定字段已封存时给 Agent 的指引。 */
export const SEALED_REASON =
  '固定字段已封存：只有对方能改。要改你自己那一侧，先用 humanity_soul_profile 在对话里问对方。'

/**
 * 把模型给的快照整理成可落盘的完整小节列表。
 *
 * | 参数里 | 含义 | 结果 |
 * |---|---|---|
 * | 某节**完全没出现** | **不动这一节** | 原样保留它当前的条目 |
 * | 某节出现且 `items: []` | **显式清空这一节** | 校验层报 `card.section-cleared`，走对话内确认 |
 * | 某节出现且有条目 | 用这份条目替换该节 | 常规写入 |
 *
 * 为什么"漏传"等于"不动"而不是"清空"：这两个操作差别极大却都很隐晦，模型很容易以为
 * "漏传 = 清空"。现在各自有单一、可预期的含义：**不动就一个字都不用写，要删就必须显式写 `[]`**。
 *
 * 另外两条：原生小节按声明顺序排在最前（顺序是规则的一部分）；自定义小节保持参数顺序附在后面，
 * 漏传但当前有内容的也原样带回。同名小节**不在这里去重** —— 那是校验器的事。
 * @param raw - 模型给出的快照。
 * @param current - 当前生效的小节（"漏传 = 保留原值"要用它）。
 * @param titles - 该卡的原生小节。
 * @returns 补齐、排序后的完整小节。
 */
export function completeSections(
  raw: readonly CardSection[],
  current: readonly CardSection[],
  titles: readonly string[],
): CardSection[] {
  const native = new Set<string>(titles)
  const currentByTitle = new Map(current.map((section) => [section.title, section]))

  const nativeSections = titles.flatMap((title) => {
    const given = raw.filter((section) => section.title === title)
    if (given.length > 0) return given.map((section) => ({ title, items: [...section.items] }))
    const existing = currentByTitle.get(title)
    return [{ title, items: existing === undefined ? [] : [...existing.items] }]
  })

  const customGiven = raw
    .filter((section) => !native.has(section.title))
    .map((section) => ({ title: section.title, items: [...section.items] }))
  const givenTitles = new Set(customGiven.map((section) => section.title))
  const customKept = current
    .filter((section) => !native.has(section.title) && !givenTitles.has(section.title))
    .map((section) => ({ title: section.title, items: [...section.items] }))

  return [...nativeSections, ...customGiven, ...customKept]
}

/**
 * 参数里是否夹带了不该由本工具写的字段。
 *
 * 参数 schema 里没有这些字段，但工具边界**不该依赖"schema 里没写"** —— schema 日后改了，
 * 这条 guard 仍然拦得住。
 * @param args - 模型给的原始参数。
 * @returns 夹带越权字段时为 true。
 */
export function carriesSealedWrite(args: unknown): boolean {
  if (args === null || typeof args !== 'object') return false
  const keys = new Set(Object.keys(args as Record<string, unknown>))
  return keys.has('foundation') || keys.has('fields') || keys.has('sealedAt') || keys.has('initializedAt')
}

/**
 * 词条快照：模型给什么就是什么（不做"漏传 = 不动"）。
 *
 * 词条没有"节"的概念，它是整表覆盖；空数组就是清空。要保留旧词条就整表回传。
 * @param raw - 模型给的词条。
 * @returns 干净的词条列表。
 */
export function entriesOf(raw: readonly { key: string; value: string }[]): CardEntry[] {
  return raw.map((entry) => ({ key: entry.key.trim(), value: entry.value }))
}
