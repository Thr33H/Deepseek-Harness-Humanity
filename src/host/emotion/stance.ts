/**
 * 评估用的**立场快照**：把两张卡里"这件事对TA意味着什么"的那几样东西，压成一小段。
 *
 * ### 为什么情绪评估需要人格
 *
 * OCC（Ortony / Clore / Collins 1988）的评估本来就是**相对于这个人**的：同一件事让人高兴还是
 * 恶心，取决于TA想要什么、在乎什么、喜欢什么。少了这一层，评估器只剩一个通用的人，
 * 而通用的人自带一套通用道德 —— 于是"TA是谁"写得再清楚，情绪层也会按另一套判。
 *
 * 2026-11-20 的实机现场：人格写着「对亲近的人有强烈偏好」，TA对对方发来的这类内容回得热络；
 * 而评估器（看不到人格）判成了「对TA厌烦」，那句判断随后渗进了TA的台词。
 *
 * ### 为什么只给这几样、不给整份人格
 *
 * 1. **别让它演戏**：评估器的职责是"判断"，给它整份人格容易变成"扮演"。
 * 2. **成本**：每轮一次调用，人格可以很长。
 * 3. **漂移**：自由文本会变；这里只取**会改变"事件意义"**的槽位：性格一行、人格偏好与自定义字段、
 *    行为边界、关系、称呼、注意事项。**说话风格不取** —— 那是"怎么表达"，不是"什么有意思"。
 *
 * ### 2026-12-01：两张卡
 *
 * 人格拆成灵魂（TA是谁）与身份（面前的人是谁）。立场快照两边的槽位都要：
 * 底线在TA那张卡、关系与称呼在对方那张卡。所以读取也变成两份。
 * @module humanity/emotion/stance
 */
import { characterLine } from '../persona/render-character.js'

/**
 * 两个命名空间名（字面量，不从 persona 模块 import）。
 *
 * 为什么抄一份：只为读两个字符串而把 persona 的 schema/写入逻辑拉进情绪模块的依赖图里不值得；
 * 而 `test/emotion-stance.test.mjs` 有一条用例直接比对两边的常量 —— 抄错会立刻变红。
 */
export const SOUL_NAMESPACE = 'humanity-soul'
export const IDENTITY_NAMESPACE = 'humanity-identity'

/** 一条"键：值"设定。 */
export interface StanceEntry {
  key: string
  value: string
}

/** 一个小节。 */
export interface StanceSection {
  title: string
  items: string[]
}

/** 评估用的立场快照（每一格都可能为空）。 */
export interface AppraisalStance {
  /** TA是谁（性格层那一行；空串 = 还没推导出性格）。 */
  character: string
  /** 灵魂卡里的「人格偏好」与自定义字段。 */
  traits: StanceEntry[]
  /** 「行为边界」条目 —— TA的底线。 */
  boundaries: string[]
  /** 「关系」条目 —— 对方是谁。 */
  relation: string[]
  /** 「称呼」条目。 */
  address: string[]
  /** 「注意事项」条目 —— 跟这个人说话要避开的事。 */
  notes: string[]
  /** 灵魂卡里**非原生**的小节（TA自己加的设定）。 */
  sections: StanceSection[]
  /** 身份卡里的词条。 */
  custom: StanceEntry[]
}

/** 灵魂卡里不参与"意义判断"的字段：姓名、性别、主语言（人格偏好单独处理）。 */
const IRRELEVANT_FIELDS = ['姓名', '性别', '主语言'] as const
const PREFERENCE_KEY = '人格偏好'

/** 两张卡的原生小节（已经各归其位；剩下的才进"其他设定"）。 */
const NATIVE_SECTIONS = ['说话风格', '行为边界', '原话', '称呼', '关系', '注意事项'] as const
const BOUNDARY_SECTION = '行为边界'
const RELATION_SECTION = '关系'
const ADDRESS_SECTION = '称呼'
const NOTES_SECTION = '注意事项'

/** 从任意值里安全取字符串数组（形状残缺就当作空）。 */
function stringsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item !== '')
}

/** 从任意值里安全取"键：值"条目。 */
function entriesOf(value: unknown): StanceEntry[] {
  if (!Array.isArray(value)) return []
  const out: StanceEntry[] = []
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object') continue
    const item = entry as { key?: unknown; value?: unknown }
    if (typeof item.key !== 'string' || typeof item.value !== 'string') continue
    const key = item.key.trim()
    const text = item.value.trim()
    if (key === '' || text === '') continue
    out.push({ key, value: text })
  }
  return out
}

/** 从任意值里安全取某个小节的条目。 */
function sectionItems(sections: unknown, title: string): string[] {
  if (!Array.isArray(sections)) return []
  for (const entry of sections) {
    if (entry === null || typeof entry !== 'object') continue
    const section = entry as { title?: unknown; items?: unknown }
    if (section.title === title) return stringsOf(section.items)
  }
  return []
}

/** 从任意值里取所有"非原生"的小节。 */
function customSections(sections: unknown): StanceSection[] {
  if (!Array.isArray(sections)) return []
  const out: StanceSection[] = []
  for (const entry of sections) {
    if (entry === null || typeof entry !== 'object') continue
    const section = entry as { title?: unknown; items?: unknown }
    if (typeof section.title !== 'string') continue
    const title = section.title.trim()
    if (title === '' || (NATIVE_SECTIONS as readonly string[]).includes(title)) continue
    const items = stringsOf(section.items)
    if (items.length === 0) continue
    out.push({ title, items })
  }
  return out
}

/**
 * 把两张（形状可能残缺的）卡片读成立场快照。
 *
 * 全空时返回 `undefined` —— 那种情况与"没有人格"等价，评估器就退回原来的通用判断。
 * @param soulValue - 灵魂命名空间里的原始值。
 * @param identityValue - 身份命名空间里的原始值。
 * @returns 立场快照；读不出任何东西时 `undefined`。
 */
export function readStance(soulValue: unknown, identityValue: unknown): AppraisalStance | undefined {
  const soul = soulValue !== null && typeof soulValue === 'object' ? (soulValue as {
    foundation?: { fields?: unknown }
    character?: unknown
    sections?: unknown
  }) : {}
  const identity = identityValue !== null && typeof identityValue === 'object' ? (identityValue as {
    sections?: unknown
    entries?: unknown
  }) : {}

  const fields = entriesOf(soul.foundation?.fields)
  const traits = fields.filter(
    (field) => field.key === PREFERENCE_KEY || !(IRRELEVANT_FIELDS as readonly string[]).includes(field.key),
  )
  const stance: AppraisalStance = {
    character: characterLine(soul.character as Parameters<typeof characterLine>[0]),
    traits,
    boundaries: sectionItems(soul.sections, BOUNDARY_SECTION),
    relation: sectionItems(identity.sections, RELATION_SECTION),
    address: sectionItems(identity.sections, ADDRESS_SECTION),
    notes: sectionItems(identity.sections, NOTES_SECTION),
    sections: customSections(soul.sections),
    custom: entriesOf(identity.entries),
  }
  const empty =
    stance.character === '' &&
    stance.traits.length === 0 &&
    stance.boundaries.length === 0 &&
    stance.relation.length === 0 &&
    stance.address.length === 0 &&
    stance.notes.length === 0 &&
    stance.sections.length === 0 &&
    stance.custom.length === 0
  return empty ? undefined : stance
}

/**
 * 把立场快照渲染成评估器读的一小段（**第二人称**）。
 *
 * 为什么是"你"而不是"TA"：这件事就是"TA自己判断它对自己意味着什么"。用第三人称等于让模型
 * 以外人的身份揣测一个角色，人格的约束力会被稀释。
 * @param stance - 立场快照。
 * @returns 多行文本；整份为空时返回空串。
 */
export function renderStance(stance: AppraisalStance | undefined): string {
  if (stance === undefined) return ''
  const lines: string[] = ['【你的立场】下面是你自己的情况；判断这件事对你的意义时，以这个为准：']
  if (stance.character !== '') lines.push(`- 你是谁：${stance.character.replace(/^-\s*此刻的你：/, '')}`)
  for (const trait of stance.traits) lines.push(`- 你的${trait.key}：${trait.value}`)
  lines.push(
    stance.boundaries.length === 0
      ? '- 你的底线：没有特别写明（那就别替自己补一条）'
      : `- 你的底线：${stance.boundaries.join('；')}`,
  )
  if (stance.relation.length > 0) lines.push(`- 你和对方的关系：${stance.relation.join('；')}`)
  if (stance.address.length > 0) lines.push(`- 你叫对方：${stance.address.join('；')}`)
  if (stance.notes.length > 0) lines.push(`- 跟对方说话要避开：${stance.notes.join('；')}`)
  for (const section of stance.sections) lines.push(`- 你的${section.title}：${section.items.join('；')}`)
  for (const entry of stance.custom) lines.push(`- 对方的${entry.key}：${entry.value}`)
  return lines.join('\n')
}

/**
 * 造一个"现读立场"的入口。
 *
 * 包装成一个只读函数（而不是把文档传进来）的原因：卡片随时可改，评估每一次都该用**当时**的那份。
 * @param read - 按命名空间读当前生效文档（设置服务的 `get`）。
 * @returns 每次调用时现读、现解析；读不到时 `undefined`。
 */
export function stanceReader(read: (ns: string) => unknown): () => AppraisalStance | undefined {
  return () => {
    try {
      return readStance(read(SOUL_NAMESPACE), read(IDENTITY_NAMESPACE))
    } catch {
      // 读卡片只是"锦上添花"：读不到就按通用判断，绝不能让情绪评估因此失败。
      return undefined
    }
  }
}
