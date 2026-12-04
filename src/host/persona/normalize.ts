/**
 * 两张卡的**无损伤整理**（规范化）与"生效口径"。
 *
 * 两条边界（改动前先读）：
 * 1. `normalize*` 只做**不改变含义**的事（去空白、剥不可见字符、去重列表条目、丢空行，
 *    补齐缺失的原生字段/小节 —— 缺席的东西没有内容可丢）。它绝不删除"有内容的节"。
 * 2. `effective*` 才是"落盘 / 读取 / 前后比对"用的口径（规范化 + 删掉空的自定义节）。
 *    它**不能**当作校验的输入：校验必须看到调用方到底传了什么，否则分不出"显式清空"与"漏传"。
 * @module humanity/persona/normalize
 */
import { IDENTITY_CORE_KEYS, IDENTITY_SECTION_TITLES, SOUL_CORE_KEYS, SOUL_SECTION_TITLES } from './constants.js'
import { stripControlChars } from '../text.js'
import type { CardEntry, CardField, CardSection, IdentityDocument, SoulDocument } from './types.js'

/** 整行都是空的（键值皆空）⇒ 只是没填，丢掉不算丢数据。 */
const isBlankRow = (key: string, value: string): boolean => key === '' && value === ''

/** 去空白 + 剥控制字符（两者都是无损的）。 */
const clean = (value: string): string => stripControlChars(value).trim()

/**
 * 按主键去重，保留首次出现的项。
 *
 * 只用于**列表内容**（条目）：重复条目是噪音。固定字段与词条的键是**身份性**的 ——
 * 两条同名键意味着调用方给了矛盾输入，静默留第一条就是静默丢数据，那两处交给校验器报错。
 */
function dedupe<T>(items: readonly T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>()
  const kept: T[] = []
  for (const item of items) {
    const key = keyOf(item)
    if (seen.has(key)) continue
    seen.add(key)
    kept.push(item)
  }
  return kept
}

/**
 * 整理固定字段：清洗、丢空行、补齐缺失的原生字段。
 *
 * **补齐是安全的**：字段缺席意味着它从没被写过，补一个空值不丢任何内容；而不补会让校验
 * 永远报"缺核心字段"、把对方锁在"一个字都存不进去"的死结里。
 *
 * **不按键合并重复行**：两条同名键意味着调用方给了矛盾输入，静默留第一条就是丢数据 ——
 * 那正是 `card.field-duplicate` / `card.field-key-empty` 存在的原因。早期实现用
 * `find` 取第一条，于是校验器永远看不到重复，用户保存一份自相矛盾的文档却"成功"了。
 * @param fields - 原始字段。
 * @param core - 该卡的原生字段（顺序即补齐顺序）。
 * @param keepCustom - 保留不属于原生的字段。
 * @returns 整理后的字段（原生在前、自定义在后，与声明顺序一致）。
 */
function normalizeFields(
  fields: readonly CardField[],
  core: readonly string[],
  keepCustom: boolean,
): CardField[] {
  const coreSet = new Set<string>(core)
  const kept: CardField[] = []
  for (const field of fields) {
    const key = clean(field.key)
    const value = clean(field.value)
    if (isBlankRow(key, value)) continue
    if (!keepCustom && !coreSet.has(key)) continue
    kept.push({ key, value, custom: field.custom || !coreSet.has(key) })
  }
  // 原生字段按声明顺序排在前面（同名重复**原样保留**：交给校验器拒绝）；
  // 缺席的原生字段补一个空值；自定义字段按原顺序跟在后面。
  const coreFields = core.flatMap((key) => {
    const matches = kept.filter((field) => field.key === key)
    return matches.length === 0 ? [{ key, value: '', custom: false }] : matches
  })
  const customFields = kept.filter((field) => !coreSet.has(field.key))
  return [...coreFields, ...customFields]
}

/**
 * 整理小节：清洗标题与条目、去重条目、补齐原生小节。
 *
 * 与固定字段同一条纪律：**同名小节不去重**（`card.section-duplicate` 必须能看到它们），
 * 只有**节内条目**去重 —— 列表内容里的重复是噪音，那是一处无损整理。
 * @param sections - 原始小节。
 * @param titles - 该卡的原生小节（顺序即补齐顺序）。
 * @param keepCustom - 保留不属于原生的自定义小节。
 * @returns 整理后的小节（原生在前，自定义按原顺序在后）。
 */
function normalizeSections(
  sections: readonly CardSection[],
  titles: readonly string[],
  keepCustom: boolean,
): CardSection[] {
  const native = new Set<string>(titles)
  const cleanSections = sections
    .map((section) => ({
      title: clean(section.title),
      items: dedupe(
        section.items.map((item) => clean(item)).filter((item) => item !== ''),
        (item) => item,
      ),
    }))
    .filter((section) => keepCustom || native.has(section.title))
  const coreSections = titles.flatMap((title) => {
    const matches = cleanSections.filter((section) => section.title === title)
    return matches.length === 0 ? [{ title, items: [] }] : matches
  })
  const customSections = cleanSections.filter((section) => !native.has(section.title))
  return [...coreSections, ...customSections]
}

/**
 * 整理词条：清洗、丢空行、按顺序保留。
 *
 * 键重复**不在这里去重**：两条同名键意味着矛盾输入，静默留第一条就是丢数据。
 */
function normalizeEntries(entries: readonly CardEntry[]): CardEntry[] {
  return entries
    .map((entry) => ({ key: clean(entry.key), value: clean(entry.value) }))
    .filter((entry) => !isBlankRow(entry.key, entry.value))
}

/**
 * 整理灵魂卡。
 * @param doc - 待整理的文档（不会被修改）。
 * @returns 整理后的新文档。
 */
export function normalizeSoul(doc: SoulDocument): SoulDocument {
  return {
    ...doc,
    foundation: {
      ...doc.foundation,
      fields: normalizeFields(doc.foundation.fields, SOUL_CORE_KEYS, true),
    },
    sections: normalizeSections(doc.sections, SOUL_SECTION_TITLES, true),
  }
}

/**
 * 整理身份卡。
 *
 * 与灵魂卡最大的不同：**多余的东西一律折进词条**。身份卡的固定字段只有三项、小节只有三个，
 * 对方自己加的"职业""家人"这类信息都属于词条。折进去而不是丢掉 —— 那是对方写过的内容。
 * @param doc - 待整理的文档（不会被修改）。
 * @returns 整理后的新文档。
 */
export function normalizeIdentity(doc: IdentityDocument): IdentityDocument {
  const core = new Set<string>(IDENTITY_CORE_KEYS)
  const titles = new Set<string>(IDENTITY_SECTION_TITLES)
  // 折进词条的两种多余内容：未知固定字段、未知小节。
  const strayFields = doc.fields
    .map((field) => ({ key: clean(field.key), value: clean(field.value) }))
    .filter((field) => field.key !== '' && !core.has(field.key) && !isBlankRow(field.key, field.value))
  const straySections = doc.sections
    .filter((section) => !titles.has(clean(section.title)))
    .map((section) => ({
      key: clean(section.title),
      value: section.items.map((item) => clean(item)).filter((item) => item !== '').join('；'),
    }))
    .filter((entry) => entry.key !== '' && entry.value !== '')

  return {
    ...doc,
    fields: normalizeFields(doc.fields, IDENTITY_CORE_KEYS, false),
    sections: normalizeSections(doc.sections, IDENTITY_SECTION_TITLES, false),
    entries: normalizeEntries([...doc.entries, ...strayFields, ...straySections]),
  }
}

/**
 * 把"空的自定义小节"整条删掉（灵魂卡专用）。
 *
 * 规则：**自定义小节 + 空条目 = 删除这一节**（清空就没有内容可丢，剩下的只是一个名字）；
 * **原生小节即使空着也保留** —— 它们是 schema 的一部分，工作台按它展示、Agent 按它归位。
 *
 * 私有：调用方一律用 `effectiveSoul`（"规范化 + 删空壳"永远成对出现）。
 * @param doc - 已规范化的文档（不会被修改）。
 * @returns 删掉空壳节之后的新文档。
 */
function dropEmptyCustomSections(doc: SoulDocument): SoulDocument {
  const native = new Set<string>(SOUL_SECTION_TITLES)
  return {
    ...doc,
    sections: doc.sections.filter((section) => section.items.length > 0 || native.has(section.title)),
  }
}

/**
 * **生效口径**：读取、落盘、以及"改之前 / 改之后"的比较都用它。
 *
 * 为什么合成一个具名函数：这两步永远成对出现（`normalizeSoul` 只做无损伤整理，
 * 删节留到校验之后），散成多处会让"这里用的是哪个口径"变成记忆题，也迟早漏掉一处。
 * @param doc - 原始或已规范化的文档（不会被修改）。
 * @returns 生效形态的文档。
 */
export function effectiveSoul(doc: SoulDocument): SoulDocument {
  return dropEmptyCustomSections(normalizeSoul(doc))
}

/** 身份卡没有自定义小节，生效口径就是规范化。 */
export function effectiveIdentity(doc: IdentityDocument): IdentityDocument {
  return normalizeIdentity(doc)
}
