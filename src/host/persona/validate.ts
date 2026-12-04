/**
 * 两张卡的**校验**：把"这次写入是否合法"收敛成一份结构化结论。
 *
 * 只做**确定性**判定（结构、封存、"是否删掉了原有内容"、同一节里两条互相打架）。
 * 任何需要理解语义的判定都不在这里 —— 那是 Agent 整理时的职责（P-017），这一层只提供
 * 它必须遵守的机械约束。
 * @module humanity/persona/validate
 */
import { CHARACTER_AXES, CONFIRMABLE_ISSUES, IDENTITY_CORE_KEYS, SOUL_CORE_KEYS } from './constants.js'
import { findConflicts } from './conflicts.js'
import type {
  CardEntry,
  CardField,
  CardIssue,
  CardSection,
  CardValidation,
  IdentityDocument,
  SoulDocument,
  ValidateOptions,
  WriteSource,
} from './types.js'

/** 一张卡的"内容视图"：两张卡的文档形状不同，校验只看这三样。 */
interface CardView {
  fields: readonly CardField[]
  sections: readonly CardSection[]
  entries: readonly CardEntry[]
}

/** 校验的上下文。 */
interface CheckInput {
  /** 卡片的中文名（进文案，让对方知道是哪一张）。 */
  label: string
  /** 路径前缀（`soul` / `identity`）。 */
  prefix: string
  /** 固定字段在文档里的路径（灵魂在 `foundation.fields`，身份就在 `fields`）。 */
  fieldPath: string
  /** 该卡的原生固定字段（顺序即补齐顺序）。 */
  coreKeys: readonly string[]
  /** 这次写入是不是**要封存**（灵魂专用；身份卡没有封存）。 */
  sealedNow: boolean
  next: CardView
  prev: CardView | undefined
  /** 原来封存了没有（只有灵魂卡会用到）。 */
  sealedBefore: boolean
  source: WriteSource
  options: ValidateOptions
}

/**
 * 校验一次灵魂卡写入。
 * @param next - 规范化之后的候选文档。
 * @param prev - 当前生效文档（首次初始化时为 undefined）。
 * @param source - 写入来源。
 * @param options - 额外上下文（确认白名单、是否允许内容变少）。
 * @returns 校验结论；`ok === false` 时必须拒绝写入。
 */
export function validateSoul(
  next: SoulDocument,
  prev: SoulDocument | undefined,
  source: WriteSource,
  options: ValidateOptions = {},
): CardValidation {
  const result = check({
    label: '灵魂',
    prefix: 'soul',
    fieldPath: 'foundation.fields',
    coreKeys: SOUL_CORE_KEYS,
    // 封存态是**不变量**：一张封存的卡，四项必须一直有内容。
    // 不只管"封存那一下" —— 否则封完之后把姓名清掉再保存，就得到一张没有名字的封存卡。
    sealedNow: (next.foundation.sealedAt ?? '') !== '',
    next: { fields: next.foundation.fields, sections: next.sections, entries: [] },
    prev: prev === undefined ? undefined : { fields: prev.foundation.fields, sections: prev.sections, entries: [] },
    sealedBefore: (prev?.foundation.sealedAt ?? '') !== '',
    source,
    options,
  })
  // 性格四轴自己有一小组机械检查（范围、值、理由、封存的笼子），与"字段/小节"无关，
  // 所以单独算完再并进来 —— 混进 `check` 会让那张函数同时服务两张卡。
  const issues = [...result.issues, ...checkCharacter(next, prev, source)]
  return { ok: !issues.some((entry) => entry.severity === 'rejected'), issues }
}

/** 浮点容差：与 `model.ts` 的 `createCharacter` 用同一个口径。 */
const EPSILON = 1e-9

/** 值是否落在 [0, 1]（含端点）。 */
const inUnitRange = (value: number): boolean => Number.isFinite(value) && value >= -EPSILON && value <= 1 + EPSILON

/**
 * 性格四轴的机械检查。
 *
 * 为什么必须在写入路径上判而不是只靠工作台：范围是"TA的笼子"，工作台一次误操作
 * （把值拖到范围外、下限高于上限）会把笼子写变形，而提示词渲染会把它夹回去 —— 界面上看起来正常，
 * 数据却已经不自洽。**没推导过（`derivedAt` 为空）时整组跳过**：那时本来就没有轴。
 * @param next - 候选灵魂文档。
 * @param prev - 当前生效文档；首次初始化时为 `undefined`。
 * @param source - 写入来源。
 * @returns 性格上的问题（可能为空）。
 */
function checkCharacter(next: SoulDocument, prev: SoulDocument | undefined, source: WriteSource): CardIssue[] {
  const issues: CardIssue[] = []
  const layer = next?.character
  if (layer === undefined || layer === null || layer.derivedAt === '') return issues
  const axes = Array.isArray(layer.axes) ? layer.axes : []
  const push = (
    code: CardIssue['code'],
    path: string,
    severity: 'rejected' | 'warning',
    message: string,
  ): void => {
    issues.push({ code, path: `soul.${path}`, severity, message })
  }

  const seen = new Set(axes.map((axis) => axis.key))
  const missing = CHARACTER_AXES.filter((key) => !seen.has(key))
  if (missing.length > 0) {
    push('card.character-axis-missing', 'character.axes', 'rejected', `性格缺了这几根：${missing.join('、')}`)
  }

  axes.forEach((axis, index) => {
    const base = `character.axes[${index}]`
    for (const [field, value] of [
      ['min', axis.min],
      ['max', axis.max],
      ['value', axis.value],
    ] as const) {
      if (!inUnitRange(value)) {
        push('card.character-range-invalid', `${base}.${field}`, 'rejected', `${axis.key} 的 ${field} 必须是 0–1 之间的数`)
      }
    }
    if (axis.min > axis.max + EPSILON) {
      push(
        'card.character-range-invalid',
        `${base}.min`,
        'rejected',
        `${axis.key} 的下限不能高于上限（${axis.min} > ${axis.max}）`,
      )
    }
    // 范围已经变形时不再判"值是否在范围内"：那只会多一条由同一起因派生的噪声。
    if (axis.min <= axis.max + EPSILON && (axis.value < axis.min - EPSILON || axis.value > axis.max + EPSILON)) {
      push(
        'card.character-value-out-of-range',
        `${base}.value`,
        'rejected',
        `${axis.key} 此刻的值 ${axis.value} 掉出了它的范围 ${axis.min}–${axis.max}`,
      )
    }
    if ((axis.reason ?? '').trim() === '') {
      // 只警告不拒绝：理由是"这个范围为什么成立"的来路，缺了不影响功能，但会让以后所有的解释都断线。
      push('card.character-reason-missing', `${base}.reason`, 'warning', `${axis.key} 没有写下理由`)
    }
  })

  // 封存：笼子（范围与理由）定下之后，Agent 不能改它 —— 只有对方能在工作台里动。
  // **不比 `value`**：那是"此刻"的量，会被经历推动；把它算进来，任何一次内部演化都会被当成改笼子。
  const shapeOf = (entries: readonly { key: string; min: number; max: number; reason: string }[]): string =>
    JSON.stringify(
      [...entries]
        .sort((left, right) => left.key.localeCompare(right.key))
        .map((axis) => [axis.key, axis.min, axis.max, (axis.reason ?? '').trim()]),
    )
  const sealedBefore = prev?.character?.derivedAt ?? ''
  if (sealedBefore !== '' && source === 'agent' && shapeOf(axes) !== shapeOf(prev?.character?.axes ?? [])) {
    push('card.character-sealed', 'character.axes', 'rejected', '性格的范围已经封存：Agent 不能改，要改请对方在工作台里动')
  }
  return issues
}

/**
 * 校验一次身份卡写入。
 * @param next - 规范化之后的候选文档。
 * @param prev - 当前生效文档（第一次写入时为 undefined）。
 * @param source - 写入来源。
 * @param options - 额外上下文。
 * @returns 校验结论。
 */
export function validateIdentity(
  next: IdentityDocument,
  prev: IdentityDocument | undefined,
  source: WriteSource,
  options: ValidateOptions = {},
): CardValidation {
  return check({
    label: '身份',
    prefix: 'identity',
    fieldPath: 'fields',
    coreKeys: IDENTITY_CORE_KEYS,
    sealedNow: false,
    next: { fields: next.fields, sections: next.sections, entries: next.entries },
    prev: prev === undefined ? undefined : { fields: prev.fields, sections: prev.sections, entries: prev.entries },
    sealedBefore: false,
    source,
    options,
  })
}

/** 一条问题的构造（路径自动带卡片前缀）。 */
const issue = (
  input: CheckInput,
  code: CardIssue['code'],
  path: string,
  message: string,
  severity: 'rejected' | 'warning' = 'rejected',
): CardIssue => ({ code, path: `${input.prefix}.${path}`, severity, message })

/**
 * 全部确定性判定。
 * @param input - 卡片内容与上下文。
 * @returns 校验结论。
 */
function check(input: CheckInput): CardValidation {
  const issues: CardIssue[] = []
  checkFields(input, issues)
  checkSections(input, issues)
  checkEntries(input, issues)
  // 封存：只拦 Agent，工作台（user）本来就是"只有对方能改"的那一方。
  if (input.source === 'agent' && input.sealedBefore && fieldsChanged(input)) {
    issues.push(
      issue(
        input,
        'card.sealed',
        input.fieldPath,
        `${input.label}的固定字段已经封存，Agent 不能再改；要改请先用 humanity_soul_profile 在对话里问对方。`,
      ),
    )
  }
  // 下面几组只对 Agent 生效：对方自己在工作台里删自己写的东西不该被拦。
  if (input.source === 'agent') {
    checkContentLoss(input, issues)
    checkConflicts(input, issues)
  }

  const confirmable = new Set<string>(CONFIRMABLE_ISSUES)
  const confirmed = new Set<string>((input.options.confirmed ?? []).filter((code) => confirmable.has(code)))
  const effective = issues.map((entry) =>
    entry.severity === 'rejected' && confirmed.has(entry.code) ? { ...entry, severity: 'warning' as const } : entry,
  )
  return { ok: !effective.some((entry) => entry.severity === 'rejected'), issues: effective }
}

/** 固定字段的值有没有变（按键比对；顺序与 `custom` 不算变化）。 */
function fieldsChanged(input: CheckInput): boolean {
  const before = new Map((input.prev?.fields ?? []).map((field) => [field.key, field.value]))
  const after = new Map(input.next.fields.map((field) => [field.key, field.value]))
  if (before.size !== after.size) return true
  for (const [key, value] of before) {
    if (after.get(key) !== value) return true
  }
  return false
}

/** 固定字段：空键、重复键、封存时是否填齐。 */
function checkFields(input: CheckInput, issues: CardIssue[]): void {
  const seen = new Set<string>()
  for (const field of input.next.fields) {
    if (field.key === '' && field.value !== '') {
      issues.push(
        issue(input, 'card.field-key-empty', input.fieldPath, `「${field.value}」没有名字：请补上字段名再保存。`),
      )
      continue
    }
    if (seen.has(field.key)) {
      issues.push(
        issue(input, 'card.field-duplicate', `${input.fieldPath}.${field.key}`, `固定字段「${field.key}」出现了两次。`),
      )
    }
    seen.add(field.key)
  }

  // 封存 = 盖棺定论：这几项从此只有对方能改，所以**必须填齐**才能封。
  // 填了一半就封存，等于把TA一生中最重要的几格永久留成空白，而界面上再也回不到"未封存"。
  if (input.sealedNow) {
    for (const key of input.coreKeys) {
      const value = input.next.fields.find((field) => field.key === key)?.value ?? ''
      if (value.trim() !== '') continue
      issues.push(
        issue(
          input,
          'card.sealed-field-empty',
          `${input.fieldPath}.${key}`,
          `「${key}」还空着：四项都填好才能封存（封存之后这几项只有对方能改）。`,
        ),
      )
    }
  }
}

/** 小节：空标题、重复标题。 */
function checkSections(input: CheckInput, issues: CardIssue[]): void {
  const seen = new Set<string>()
  for (const section of input.next.sections) {
    if (section.title === '' && section.items.length > 0) {
      issues.push(
        issue(input, 'card.section-title-empty', 'sections', `有一节没有小标题（里面还有 ${section.items.length} 条内容），它不会进提示词。`),
      )
      continue
    }
    if (seen.has(section.title)) {
      issues.push(
        issue(input, 'card.section-duplicate', `sections.${section.title}`, `小节「${section.title}」出现了两次。`),
      )
    }
    seen.add(section.title)
  }
}

/** 词条：空键、重复键、冒充固定字段名。 */
function checkEntries(input: CheckInput, issues: CardIssue[]): void {
  const core = new Set<string>([...SOUL_CORE_KEYS, ...IDENTITY_CORE_KEYS])
  const seen = new Set<string>()
  for (const entry of input.next.entries) {
    if (entry.key === '' && entry.value !== '') {
      issues.push(
        issue(input, 'card.entry-key-empty', 'entries', `词条「${entry.value}」只填了内容、没有名字：请补上键名再保存。`),
      )
      continue
    }
    if (seen.has(entry.key)) {
      issues.push(issue(input, 'card.entry-duplicate', `entries.${entry.key}`, `词条「${entry.key}」出现了两次。`))
    }
    if (core.has(entry.key)) {
      issues.push(
        issue(
          input,
          'card.entry-shadow',
          `entries.${entry.key}`,
          `「${entry.key}」是固定字段名，不能当词条的键（固定字段只有对方能改）。`,
        ),
      )
    }
    seen.add(entry.key)
  }
}

/**
 * "这次写入把原来有内容的一节清空了"。
 *
 * 只有**整节清空**算高风险：删单条不算（历史里留得住，30 天内翻得回来）。
 * `allowLoss` 只给后台整理用（那里没有人在对话框里等它）。
 */
function checkContentLoss(input: CheckInput, issues: CardIssue[]): void {
  if (input.prev === undefined || input.options.allowLoss === true) return
  for (const previous of input.prev.sections) {
    if (previous.items.length === 0) continue
    const next = input.next.sections.find((section) => section.title === previous.title)
    if (next === undefined || next.items.length === 0) {
      issues.push(
        issue(
          input,
          'card.section-cleared',
          `sections.${previous.title}`,
          `「${previous.title}」原有 ${previous.items.length} 条，这次被清空；删除对方内容需要对方在对话里确认。`,
        ),
      )
    }
  }
}

/**
 * 同一小节里"做 / 不做"互相打架的两条。
 *
 * 祖父化：两条**原样**存在于上一版的同一节 ⇒ 这是旧账，不是这次写进去的，跳过 ——
 * 否则对方任何一个无关的保存都会被这对旧矛盾挡住，变成"一个字都存不进去"的死结。
 */
function checkConflicts(input: CheckInput, issues: CardIssue[]): void {
  for (const section of input.next.sections) {
    if (section.items.length < 2) continue
    const previous = input.prev?.sections.find((item) => item.title === section.title)?.items ?? []
    for (const pair of findConflicts(section.items)) {
      const left = section.items[pair.left] ?? ''
      const right = section.items[pair.right] ?? ''
      if (previous.includes(left) && previous.includes(right)) continue
      issues.push(
        issue(
          input,
          'card.item-conflict',
          `sections.${section.title}.items`,
          `「${section.title}」里有两条互相矛盾：「${left}」／「${right}」。留哪一条？`,
        ),
      )
    }
  }
}
