/**
 * 两张卡在浏览器侧的**形状**与纯判断。
 *
 * 规则真源在宿主（`../host/persona/*`），这里只做三件事：
 * 1. 把宿主返回的一段值收窄成文档（缺数组兜空 —— 渲染期读到 `undefined.map` 会把整帧带崩）；
 * 2. 给控制器一份"这张卡叫什么、怎么规范化、怎么校验、内容在哪"的描述（`CardShape`）；
 * 3. 回答界面上的纯问题：某一项能不能删、能不能改名、改名会不会撞名、草稿脏没脏。
 *
 * 两张卡的差异**全部**收在 `SOUL_CARD` / `IDENTITY_CARD` 两个常量里：控制器与页面只认
 * `CardShape`，所以同一套状态机可以按命名空间实例化两次，不必在灵魂侧与身份侧各写一遍。
 * @module deepseek-harness-humanity/client/persona-document
 */
import {
  IDENTITY_CORE_KEYS,
  IDENTITY_SECTION_TITLES,
  SOUL_CORE_KEYS,
  SOUL_SECTION_TITLES,
} from '../host/persona/constants.js'
import { effectiveIdentity, effectiveSoul, normalizeIdentity, normalizeSoul } from '../host/persona/normalize.js'
import { validateIdentity, validateSoul } from '../host/persona/validate.js'
import type {
  CardEntry,
  CardField,
  CardSection,
  CardValidation,
  CharacterAxisEntry,
  CharacterLayer,
  IdentityDocument,
  SoulDocument,
  WriteSource,
} from '../host/persona/types.js'
import { IDENTITY_NAMESPACE, SOUL_NAMESPACE } from './persona-channel.js'

/* ── 一张卡的自我介绍 ─────────────────────────────────────────────────────── */

/**
 * 控制器需要知道的、关于一张卡的全部差异。
 *
 * 用接口而不是三个可选回调：两张卡的差异就这么几处，摊开写比藏进默认参数更不容易漏。
 */
export interface CardShape<T> {
  /** 设置命名空间（两张卡各自一个，读写互不影响）。 */
  readonly namespace: string
  /** 空文档：读不到命名空间时用于渲染，**从不用于写回**（读不到就是不可编辑）。 */
  empty(): T
  /** 把宿主返回的一段值收窄成文档；形状不对就抛，由控制器降级成"读不到"。 */
  parse(value: unknown): T
  /** 无损伤整理（不删任何有内容的节）。 */
  normalize(doc: T): T
  /** 落盘与比较用的口径（整理 + 丢掉空的自定义壳）。 */
  effective(doc: T): T
  validate(next: T, prev: T | undefined, source: WriteSource): CardValidation
  /** 固定字段（灵魂在 `foundation.fields`，身份就在 `fields`）。 */
  fields(doc: T): readonly CardField[]
  sections(doc: T): readonly CardSection[]
  entries(doc: T): readonly CardEntry[]
}

/* ── 收窄宿主返回的值 ─────────────────────────────────────────────────────── */

/** 当对象读；不是对象就给空对象（逐层兜底）。 */
const recordOf = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}

/** 当数组读；不是数组就兜成空数组。 */
const arrayOf = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])

/** 当字符串读；读不出来用兜底值。 */
const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback)

/**
 * 收窄灵魂卡。
 *
 * `driftPending` 原样带过去：工作台保存的是**整份快照**，读的时候丢掉它，下一次保存就会把
 * TA攒着的性格漂移一起抹掉（那是要攒够一天才落地的数据，丢了就得从头再攒）。
 * 这里不解析它的内部形状 —— 客户端从不编辑它，原样搬运最不容易出错。
 */
function parseSoul(value: unknown): SoulDocument {
  if (value === null || typeof value !== 'object') throw new Error('宿主返回的灵魂卡不是对象')
  const doc = value as Record<string, unknown>
  const foundation = recordOf(doc.foundation)
  const character = recordOf(doc.character)
  const drift = character.driftPending
  return effectiveSoul({
    // 版本号只是渲染用的占位：真正落盘时宿主按自己的 schema 收。这里不许 import model.ts
    // （它牵连 schemastery），所以不引用 `SOUL_SCHEMA_VERSION`。
    schemaVersion: typeof doc.schemaVersion === 'number' ? doc.schemaVersion : 1,
    foundation: {
      fields: arrayOf<CardField>(foundation.fields),
      initializedAt: str(foundation.initializedAt),
      sealedAt: str(foundation.sealedAt),
    },
    sections: arrayOf<CardSection>(doc.sections),
    character: {
      derivedAt: str(character.derivedAt),
      axes: arrayOf<CharacterAxisEntry>(character.axes),
      ...(drift === null || typeof drift !== 'object' ? {} : { driftPending: drift as CharacterLayer['driftPending'] }),
    },
  })
}

/** 收窄身份卡（字段全在顶层，没有底色层）。 */
/**
 * 生日的一处**显示归一**：`2001.11.11` / `2001/11/11` ⇒ `2001-11-11`。
 *
 * 为什么在这里做：身份卡的生日换成了与灵魂页同一个日历选择器，它只认 ISO 写法；
 * 而以前手写进来的点号、斜杠写法不该因此变成"看不见的空值"。
 * 只做能一一对应的转换，判不出来的（比如"5 月 20"）原样留着，界面上仍然显示原文。
 */
function isoBirthday(value: string): string {
  const match = /^(\d{4})[./](\d{1,2})[./](\d{1,2})$/.exec(value.trim())
  if (match === null) return value
  const [, year, month, day] = match
  return `${year}-${(month as string).padStart(2, '0')}-${(day as string).padStart(2, '0')}`
}

function parseIdentity(value: unknown): IdentityDocument {
  if (value === null || typeof value !== 'object') throw new Error('宿主返回的身份卡不是对象')
  const doc = value as Record<string, unknown>
  return effectiveIdentity({
    schemaVersion: typeof doc.schemaVersion === 'number' ? doc.schemaVersion : 1,
    fields: arrayOf<CardField>(doc.fields).map((field) =>
      field.key === '生日' ? { ...field, value: isoBirthday(field.value) } : field,
    ),
    sections: arrayOf<CardSection>(doc.sections),
    entries: arrayOf<CardEntry>(doc.entries),
  })
}

/** 一张还没出生的灵魂卡（与宿主 schema 默认值同形；只用于"读不到"时渲染）。 */
function emptySoul(): SoulDocument {
  return {
    schemaVersion: 1,
    foundation: {
      fields: SOUL_CORE_KEYS.map((key) => ({ key, value: '', custom: false })),
      initializedAt: '',
      sealedAt: '',
    },
    sections: SOUL_SECTION_TITLES.map((title) => ({ title, items: [] })),
    // 未初始化时还没有性格：空壳与宿主 schema 的默认值同形。
    character: { derivedAt: '', axes: [] },
  }
}

/** 一张空的身份卡（对方的信息还没填）。 */
function emptyIdentity(): IdentityDocument {
  return {
    schemaVersion: 1,
    fields: IDENTITY_CORE_KEYS.map((key) => ({ key, value: '', custom: false })),
    sections: IDENTITY_SECTION_TITLES.map((title) => ({ title, items: [] })),
    entries: [],
  }
}

/** 灵魂卡。 */
export const SOUL_CARD: CardShape<SoulDocument> = {
  namespace: SOUL_NAMESPACE,
  empty: emptySoul,
  parse: parseSoul,
  normalize: normalizeSoul,
  effective: effectiveSoul,
  validate: (next, prev, source) => validateSoul(next, prev, source),
  fields: (doc) => doc.foundation.fields,
  sections: (doc) => doc.sections,
  entries: () => [],
}

/** 身份卡。 */
export const IDENTITY_CARD: CardShape<IdentityDocument> = {
  namespace: IDENTITY_NAMESPACE,
  empty: emptyIdentity,
  parse: parseIdentity,
  normalize: normalizeIdentity,
  effective: effectiveIdentity,
  validate: (next, prev, source) => validateIdentity(next, prev, source),
  fields: (doc) => doc.fields,
  sections: (doc) => doc.sections,
  entries: (doc) => doc.entries,
}

/* ── 项 id：界面上"某一项"的引用 ──────────────────────────────────────────── */

/**
 * 项的三类。
 *
 * - `field`：固定字段（灵魂是底色四项 + 自定义字段，身份是名字 / 性别 / 生日）；
 * - `section`：小节（灵魂两个原生 + 可加自定义，身份三个原生）；
 * - `entry`：词条（只有身份卡有）。
 */
type CardItemKind = 'field' | 'section' | 'entry'

/** 解析出来的项引用。`key` 的写法按卡片而定（见下面三个 id 构造器）。 */
interface CardItemRef {
  readonly kind: CardItemKind
  readonly key: string
}

/** 项 id：`<kind>:<key>`（标题里可能有冒号，解析时按**首个**冒号切）。 */
export const cardItemId = (kind: CardItemKind, key: string): string => `${kind}:${key}`

/**
 * 把项 id 解析回引用；形状不对返回 `undefined`（渲染期调用，绝不抛）。
 * @param itemId - 组件里用的项 id。
 * @returns 项引用，或者 undefined。
 */
export function parseCardItemId(itemId: string): CardItemRef | undefined {
  const at = itemId.indexOf(':')
  if (at <= 0) return undefined
  const kind = itemId.slice(0, at)
  const key = itemId.slice(at + 1)
  if (key === '') return undefined
  if (kind === 'field' || kind === 'section' || kind === 'entry') return { kind, key }
  return undefined
}

/** 灵魂底色字段的项 id：用**下标**（键名只有自定义字段能改，用名字做引用会在改名时错位）。 */
export const soulFieldItemId = (index: number): string => cardItemId('field', String(index))

/** 灵魂小节的项 id：用标题。 */
export const soulSectionItemId = (title: string): string => cardItemId('section', title)

/** 身份词条的项 id：用**下标**（词条的键是内容、不是标识，随时会被改）。 */
export const identityEntryItemId = (index: number): string => cardItemId('entry', String(index))

/* ── 灵魂侧的项能力 ───────────────────────────────────────────────────────── */

const SOUL_CORE = new Set<string>(SOUL_CORE_KEYS)
const SOUL_NATIVE_SECTIONS = new Set<string>(SOUL_SECTION_TITLES)

/** 灵魂：这一项**能不能整项删掉**。原生字段与原生小节锁定 —— 删了 schema 就缺一角。 */
export function canDeleteSoulItem(doc: SoulDocument, itemId: string): boolean {
  const ref = parseCardItemId(itemId)
  if (ref === undefined) return false
  if (ref.kind === 'field') {
    const field = doc.foundation.fields[Number(ref.key)]
    // 键名再查一次原生集合：挡住"键是原生名、却被标成自定义"的畸形数据 ——
    // 那种数据删一次，规范化会把它补回来，界面看起来就是"点了删除没反应"。
    return field !== undefined && field.custom === true && !SOUL_CORE.has(field.key)
  }
  if (ref.kind === 'section') {
    return !SOUL_NATIVE_SECTIONS.has(ref.key) && doc.sections.some((section) => section.title === ref.key)
  }
  return false
}

/**
 * 灵魂：这一项**能不能改名**。
 *
 * 只给自定义项。原生名不是"名字"而是**插件认的标识**：`SOUL_CORE_KEYS` / `SOUL_SECTION_TITLES`
 * 决定了规范化怎么补齐、提示词怎么排序，把自定义项改成原生名等于让它变成锁定项 —— 那是语义变更。
 */
export function canRenameSoulItem(doc: SoulDocument, itemId: string): boolean {
  const ref = parseCardItemId(itemId)
  if (ref === undefined) return false
  if (ref.kind === 'field') {
    const field = doc.foundation.fields[Number(ref.key)]
    return field !== undefined && field.custom === true && !SOUL_CORE.has(field.key)
  }
  if (ref.kind === 'section') {
    return !SOUL_NATIVE_SECTIONS.has(ref.key) && doc.sections.some((section) => section.title === ref.key)
  }
  return false
}

/** 某一项当前的名称（项不存在时返回 `undefined`）。 */
export function soulItemName(doc: SoulDocument, itemId: string): string | undefined {
  const ref = parseCardItemId(itemId)
  if (ref === undefined) return undefined
  if (ref.kind === 'field') return doc.foundation.fields[Number(ref.key)]?.key
  if (ref.kind === 'section') return doc.sections.find((section) => section.title === ref.key)?.title
  return undefined
}

/** 改名被拦下的原因（界面据此给出明确文案；`undefined` = 可以改）。 */
export type RenameIssue = 'empty' | 'unchanged' | 'reserved' | 'duplicate'

/**
 * 灵魂：改名到 `nextName` 会遇到的问题（判据与宿主校验逐条对齐，免得"界面点得下去、保存被拒"）。
 *
 * - `empty`：空名 —— 宿主对无名项一律拒绝（`card.field-key-empty` / `card.section-title-empty`）；
 * - `unchanged`：和现在一样，没有可提交的改动（确认键禁用）；
 * - `reserved`：撞上**原生名**（四项底色 / 两个原生小节），那是插件认的标识；
 * - `duplicate`：**同类**里已经有别的项在用这个名字（宿主按 `card.field-duplicate` /
 *   `card.section-duplicate` 拒绝）。
 *
 * 只**读**文档、只回一个原因码；真正落草稿的 `renameSoulItem` 会先复查，绝不静默覆盖别人。
 */
export function soulRenameIssue(doc: SoulDocument, itemId: string, nextName: string): RenameIssue | undefined {
  if (!canRenameSoulItem(doc, itemId)) return 'reserved'
  const ref = parseCardItemId(itemId)
  if (ref === undefined) return 'reserved'
  const name = nextName.trim()
  if (name === '') return 'empty'
  const current = soulItemName(doc, itemId)
  if (current === undefined) return 'reserved'
  if (name === current) return 'unchanged'
  if (SOUL_CORE.has(name) || SOUL_NATIVE_SECTIONS.has(name)) return 'reserved'
  const siblings =
    ref.kind === 'field'
      ? doc.foundation.fields.map((field) => field.key)
      : doc.sections.map((section) => section.title)
  if (siblings.some((key) => key === name && key !== current)) return 'duplicate'
  return undefined
}

/* ── 身份侧的项能力 ───────────────────────────────────────────────────────── */

/** 身份：这一条词条能不能删（下标越界、或 id 不是词条，就不能）。 */
export function canDeleteIdentityEntry(doc: IdentityDocument, itemId: string): boolean {
  const ref = parseCardItemId(itemId)
  if (ref === undefined || ref.kind !== 'entry') return false
  const index = Number(ref.key)
  return Number.isInteger(index) && index >= 0 && index < doc.entries.length
}

/** 身份：这一条词条能不能改名（指向一条存在的词条就能）。 */
export function canRenameIdentityEntry(doc: IdentityDocument, itemId: string): boolean {
  return canDeleteIdentityEntry(doc, itemId)
}

/** 词条当前的名字（项不存在时返回 `undefined`）。 */
export function identityEntryName(doc: IdentityDocument, itemId: string): string | undefined {
  const ref = parseCardItemId(itemId)
  if (ref === undefined || ref.kind !== 'entry') return undefined
  return doc.entries[Number(ref.key)]?.key
}

/** 词条名不能撞的键：固定字段名（宿主按 `card.entry-shadow` 拒绝）。 */
const ENTRY_RESERVED = new Set<string>([...SOUL_CORE_KEYS, ...IDENTITY_CORE_KEYS])

/**
 * 身份：词条改名到 `nextName` 会遇到的问题（判据与宿主校验逐条对齐）。
 *
 * - `empty`：空名（宿主拒绝 `card.entry-key-empty`）；
 * - `unchanged`：和现在一样；
 * - `reserved`：撞上固定字段名（宿主拒绝 `card.entry-shadow`）；
 * - `duplicate`：已经有别的词条在用这个名字（宿主拒绝 `card.entry-duplicate`）。
 * @param doc - 身份卡。
 * @param itemId - 词条项 id。
 * @param nextName - 想改成什么。
 * @returns 问题码；`undefined` = 可以改。
 */
export function identityEntryRenameIssue(
  doc: IdentityDocument,
  itemId: string,
  nextName: string,
): RenameIssue | undefined {
  if (!canRenameIdentityEntry(doc, itemId)) return 'reserved'
  const name = nextName.trim()
  if (name === '') return 'empty'
  const current = identityEntryName(doc, itemId)
  if (current === undefined) return 'reserved'
  if (name === current) return 'unchanged'
  if (ENTRY_RESERVED.has(name)) return 'reserved'
  if (doc.entries.some((entry, index) => index !== Number(parseCardItemId(itemId)?.key) && entry.key === name)) {
    return 'duplicate'
  }
  return undefined
}

/** 落草稿的改名：**先复查**，被判不行就一个字都不动。 */
export function renameIdentityEntry(draft: IdentityDocument, itemId: string, nextName: string): void {
  if (identityEntryRenameIssue(draft, itemId, nextName) !== undefined) return
  const ref = parseCardItemId(itemId)
  if (ref === undefined || ref.kind !== 'entry') return
  const entry = draft.entries[Number(ref.key)]
  if (entry === undefined) return
  entry.key = nextName.trim()
}

/* ── 草稿比较 ─────────────────────────────────────────────────────────────── */

/**
 * 草稿是否与已保存内容不同（界面据此启用保存按钮）。
 *
 * 比的是 `normalize` 而不是 `effective`：后者会丢掉"被清空的自定义小节"这个空壳，
 * 于是"刚把一节里的条目全删光"会被判成没改动 —— 而用户确实动过手，保存按钮不该是灰的。
 * @param card - 这张卡的形状。
 * @param state - 当前快照（含草稿与已保存文档）。
 * @returns 有改动时为 true。
 */
export function isDirty<T>(card: CardShape<T>, state: { readonly draft: T; readonly stored: T }): boolean {
  try {
    return JSON.stringify(card.normalize(state.draft)) !== JSON.stringify(card.normalize(state.stored))
  } catch {
    // 渲染期调用：算不出来就当作"没有改动"，绝不让一次比较失败变成白屏。
    return false
  }
}

/**
 * 深拷贝纯 JSON 文档。
 *
 * 用 JSON 往返而不是 `structuredClone`：文档里不可能有非 JSON 值（时间一律 ISO 字符串），
 * 且不依赖全局。
 * @param value - 待拷贝的文档。
 * @returns 新文档。
 */
export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** 改名被拦下时的文案键（两张卡共用同一套 `RenameIssue` 码）。
 *
 * 写成显式分支而不是拼字符串：字典座位是编译期带类型的，拼出来的键不在字面量集合里。
 * @param issue - 问题码。
 * @returns 文案键。
 */
export function renameIssueKey(
  issue: RenameIssue,
): 'persona.rename.empty' | 'persona.rename.unchanged' | 'persona.rename.reserved' | 'persona.rename.duplicate' {
  if (issue === 'empty') return 'persona.rename.empty'
  if (issue === 'unchanged') return 'persona.rename.unchanged'
  if (issue === 'reserved') return 'persona.rename.reserved'
  return 'persona.rename.duplicate'
}
