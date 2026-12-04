/**
 * 两张卡的**提示词渲染**（纯函数，不碰 cordis）。
 *
 * 版式（2026-12-03 用户定稿）：
 * ```
 * ## 你是小安                   ← 灵魂：TA是谁
 * - 姓名：…
 * - 此刻的你：…
 * ## 你怎么做
 * - 说话风格：<用户写的>；<去 AI 味纪律>；你会这么说：“…”   ← 三个来源拼成一条
 * - 行为边界：…
 *
 * ## 保持你的独立               ← 分界：TA持什么立场
 *
 * ## 面前的人是谁                ← 身份：对方是谁
 * - 名字：…
 * - 称呼 / 关系 / 注意事项 / 词条
 *
 * ## 怎么改这两张卡              ← 机械操作，压到最后
 * ```
 *
 * 为什么「说话风格」是拼出来的：用户 2026-12-03 的原话是"说话风格这部分其实是拼接，
 * 是拿我定义的加去 AI 味"。分开成「说话风格 / 你说话是这样的 / 说话的样子」三个标题，
 * 模型会当成三层设定去"演"；并成一条，读起来就是"TA怎么说话"。
 *
 * 为什么把「保持你的独立」放在两张卡中间：前半段全是"TA"，后半段全是"对方/事" ——
 * 这一条正好当分界，既不改"你是谁"的先手，也不会像放在最后时那样读成操作说明的附注。
 *
 * 为什么不合成一段：模型读"你是谁"和"面前的人是谁"是两件事。混在一起，它迟早会把对方的
 * 属性安到自己头上（真机上出现过"把对TA的称呼写进底色自定义字段"）。
 *
 * ### 没有字数上限（2026-11-16 用户裁定）
 * 写多少就注入多少，一条不丢、一字不截。代价是每轮都要付这份 token —— 这是对方明确选择的取舍。
 * @module humanity/persona/render
 */
import { neutralizePromptVars } from '../text.js'
import { SOUL_VOICE_SECTION } from './constants.js'
import { CARD_OPS_GUIDE, DE_AI_RULES, INDEPENDENT_JUDGMENT_PROMPT, firstMeetingPrompt } from './prompt-texts.js'
import { characterLine } from './render-character.js'
import { nameOfValue } from './name.js'
import type { CardEntry, CardField, CardSection, IdentityDocument, SoulDocument } from './types.js'

/** 灵魂固定字段里姓名的键（标题要用它）。 */
const NAME_KEY = '姓名'

/** 身份固定字段里名字的键。 */
const HIS_NAME_KEY = '名字'

/**
 * 取一个字段的值（字段可能缺席）。
 * @param fields - 字段列表。
 * @param key - 键名。
 * @returns 值（缺席时为空串）。
 */
function fieldValue(fields: readonly CardField[], key: string): string {
  return fields.find((field) => field.key === key)?.value ?? ''
}

/**
 * 渲染灵魂卡（TA是谁）。
 *
 * 「说话风格」这一条是**拼出来的**（2026-12-03 对方定）：先放用户定义的条目，再接去 AI 味纪律，
 * 最后接三句原话（`你会这么说：`）。它们并成同一条，不再各自起标题 —— 分开起标题会让模型当成
 * 另一层设定在"演"。
 * @param soul - 灵魂文档。
 * @param options - `deAi`：要不要把去 AI 味纪律拼进去（缺省视为开）。
 * @returns 若干行；没有内容时返回空数组。
 */
export function renderSoulPrompt(soul: SoulDocument, options: { deAi?: boolean } = {}): string[] {
  const fields = soul.foundation?.fields ?? []
  const filled = fields.filter((field) => (field.value ?? '').trim() !== '')
  if (filled.length === 0) return []

  const name = nameOfValue(fieldValue(fields, NAME_KEY))
  const lines: string[] = [name === undefined ? '## 你是谁' : `## 你是${name}`]
  for (const field of filled) {
    const mark = field.custom ? '（自定义）' : ''
    lines.push(`- ${field.key}${mark}：${field.value}`)
  }
  const character = characterLine(soul.character)
  if (character !== '') lines.push(character)

  const sections = (soul.sections ?? []).filter(
    (section) => section.items.length > 0 && section.title !== SOUL_VOICE_SECTION,
  )
  const style = sections.find((section) => section.title === '说话风格')
  const rest = sections.filter((section) => section.title !== '说话风格')
  const samples = (soul.sections ?? []).find((section) => section.title === SOUL_VOICE_SECTION)?.items ?? []
  const voice = samples.map((sample) => sample.trim()).filter((sample) => sample !== '')

  // 拼接顺序：用户定义的风格 → 去 AI 味纪律 → TA的原话。
  const parts: string[] = []
  if (style !== undefined) parts.push(...style.items.map(trimTrailingPunctuation))
  if (options.deAi !== false) parts.push(...DE_AI_RULES.map(trimTrailingPunctuation))
  if (voice.length > 0) {
    const quoted = voice.map((sample) => `“${trimTrailingPunctuation(sample)}”`).join('；')
    parts.push(parts.length > 0 ? `你会这么说：${quoted}` : quoted)
  }

  const howLines: string[] = []
  if (parts.length > 0) howLines.push(`- 说话风格：${parts.join('；')}。`)
  for (const section of rest) howLines.push(`- ${section.title}：${section.items.join('；')}`)
  if (howLines.length > 0) lines.push('## 你怎么做', ...howLines)
  return lines
}

/** 去掉条目末尾的句号/分号：拼接时统一用「；」，避免出现「。；」。 */
function trimTrailingPunctuation(item: string): string {
  return item.trim().replace(/[。；;]+$/, '')
}

/**
 * 把词条渲染成一行。
 * @param entries - 词条列表。
 * @returns 一行文本；没有词条时返回空串。
 */
function entriesLine(entries: readonly CardEntry[]): string {
  const filled = entries.filter((entry) => entry.key !== '' && entry.value !== '')
  if (filled.length === 0) return ''
  return `- 词条：${filled.map((entry) => `${entry.key}：${entry.value}`).join('；')}`
}

/**
 * 渲染身份卡（面前的人是谁）。
 *
 * 整张卡都空着时返回空数组：那时候TA还不认识对方，硬写一段"名字：—"只会让TA演一个有设定的人。
 * @param identity - 身份文档。
 * @returns 若干行。
 */
export function renderIdentityPrompt(identity: IdentityDocument): string[] {
  const fields = (identity.fields ?? []).filter((field) => (field.value ?? '').trim() !== '')
  const sections = (identity.sections ?? []).filter((section) => section.items.length > 0) as CardSection[]
  const entries = entriesLine(identity.entries ?? [])
  if (fields.length === 0 && sections.length === 0 && entries === '') return []

  const name = nameOfValue(fieldValue(identity.fields ?? [], HIS_NAME_KEY))
  const lines: string[] = [name === undefined ? '## 面前的人是谁' : `## 面前的人是谁：${name}`]
  for (const field of fields) lines.push(`- ${field.key}：${field.value}`)
  for (const section of sections) lines.push(`- ${section.title}：${section.items.join('；')}`)
  if (entries !== '') lines.push(entries)
  return lines
}

/**
 * 把两张卡拼成一段可注入的文本（含"怎么改"的操作约定与未出生时的引导语）。
 *
 * **绝不抛**：本函数在提示词拼装路径上被调用，那一层没有 try/catch；形状不对的文档
 * 只该导致"这轮没有人格"，不该把宿主带崩。
 * @param soul - 灵魂文档。
 * @param identity - 身份文档。
 * @param options - `enabled`：模块开关；`now`：日期；`independentJudgment`：要不要「保持你的独立」那一段。
 *   `independentJudgment` 只在封存之后生效（未出生时走引导语分支，根本到不了这里）。
 * @returns 提示词片段；不该注入时返回空串。
 */
export function renderPersonaPrompt(
  soul: SoulDocument,
  identity: IdentityDocument,
  options: { enabled: boolean; now?: Date; independentJudgment?: boolean; deAi?: boolean },
): string {
  try {
    if (!options.enabled) return ''
    // 未出生 ⇒ 只给引导语。判定**先于**其他一切：未初始化的文档必然是空的，
    // "低于阈值不注入"会把唯一能启动整个流程的话也一起吞掉（鸡生蛋）。
    if ((soul?.foundation?.initializedAt ?? '') === '') {
      return neutralizePromptVars(firstMeetingPrompt(dayText(options.now)))
    }

    // 去 AI 味是「说话风格」的一部分（2026-12-03 对方定）：拼在那一条里，不单独成段。
    const soulLines = renderSoulPrompt(soul, { deAi: options.deAi })
    const identityLines = renderIdentityPrompt(identity)
    // 两张卡都渲染不出内容（形状残缺）⇒ 这一轮什么都不注入，连独立段也不给。
    if (soulLines.length === 0 && identityLines.length === 0) return ''

    /**
     * 「保持你的独立」夹在两张卡中间：上面是"TA是谁"，下面是"对方是谁"。
     *
     * 默认开（只有显式传 `false` 才不注入）：设置里那个开关是唯一的关闭入口。
     * 只在**封存之后**注入：封存前给这一条，模型会拿"独立判断"去拒绝对方刚设定的人格。
     */
    const sealed = (soul?.foundation?.sealedAt ?? '') !== ''
    const blocks = [...soulLines]
    if (options.independentJudgment !== false && sealed) blocks.push('', INDEPENDENT_JUDGMENT_PROMPT)
    blocks.push('', ...identityLines)
    const body = blocks.join('\n').trim()
    if (body === '') return ''
    return `${neutralizePromptVars(body)}\n\n${CARD_OPS_GUIDE}`
  } catch {
    return ''
  }
}

/** 本地日期 `YYYY-MM-DD`。 */
function dayText(now: Date | undefined): string {
  const at = now ?? new Date()
  const month = String(at.getMonth() + 1).padStart(2, '0')
  const day = String(at.getDate()).padStart(2, '0')
  return `${at.getFullYear()}-${month}-${day}`
}
