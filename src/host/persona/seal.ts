/**
 * **封存**：一辈子只有一次的动作，所有入口都走这一条。
 *
 * ### 为什么要有这一层（2026-12-03 用户要求）
 *
 * 封存原来不是动作，是**浏览器随手盖的一个字段**：工作台首次保存时自己把 `sealedAt` 写上，
 * 而写性格四根轴的只有对话里的初始化工具。于是有几种"封存"就有几种不完整的人 ——
 * 工作台封出来的人没有性格，而且再也补不上（性格卡没轴时连输入框都不给）。
 *
 * 现在只有一个封存入口，流程固定：
 * 1. 谁都可以"交草稿"（对话里的初始化工具、工作台保存后的封存按钮）；
 * 2. 宿主把草稿合进两张卡，检查四项固定字段填齐；
 * 3. **调一次模型**（独立的提示词、不带会话上下文），让它读草稿、补全TA那一侧的内容并推导性格；
 * 4. 模型回来之后才写：先身份卡、再灵魂卡（封存标记是最后一步 = 提交点）；
 * 5. 封存只能成功一次，之后一律拒绝。
 *
 * 边界：模型只写**TA**这一侧；关于对方的固定字段原样保留，绝不生成。
 * @module humanity/persona/seal
 */
import type { LlmAccess, ModelRoute } from '../llm.js'
import type { Log } from '../log.js'
import {
  CHARACTER_AXES,
  CHARACTER_AXIS_TEXT,
  IDENTITY_CORE_KEYS,
  IDENTITY_SECTION_TITLES,
  SOUL_CORE_KEYS,
  SOUL_SECTION_TITLES,
} from './constants.js'
import type { CardStore } from './document.js'
import { createCharacter, IDENTITY_SCHEMA_VERSION, SOUL_SCHEMA_VERSION, type CharacterAxisInput } from './model.js'
import type {
  CardEntry,
  CardField,
  CardSection,
  IdentityDocument,
  SoulDocument,
} from './types.js'

/** 一次封存能带进来的草稿（没带的字段沿用当前文档）。 */
export interface SealInput {
  /** TA那四项固定字段（键值对；值可以是空串 = 还没填）。 */
  fields?: ReadonlyArray<{ key: string; value: string }>
  /** TA的小节（说话风格 / 行为边界）。 */
  sections?: ReadonlyArray<{ title: string; items: readonly string[] }>
  /** 对方那三项固定字段。 */
  identityFields?: ReadonlyArray<{ key: string; value: string }>
  /** 对方的小节（称呼 / 关系 / 注意事项）。 */
  identitySections?: ReadonlyArray<{ title: string; items: readonly string[] }>
  /** 对方的词条。 */
  identityEntries?: ReadonlyArray<{ key: string; value: string }>
}

/** 封存结果。 */
export type SealOutcome =
  | { ok: true; soul: SoulDocument; identity: IdentityDocument; note: string }
  | { ok: false; reason: string }

/** 封存器的外部事实。 */
export interface SealerDeps {
  soul: CardStore<SoulDocument>
  identity: CardStore<IdentityDocument>
  /** 后台模型口（不可用时 `route()` 返回 undefined）。 */
  llm: LlmAccess
  log: Log
}

/** 封存器。 */
export interface PersonaSealer {
  /**
   * 封存一次。
   * @param input - 草稿（可以空 = 用宿主里已经存下的两张卡）。
   * @returns 结果；失败时给一句能直接给人看的原因。
   */
  seal(input?: SealInput): Promise<SealOutcome>
}

/** 模型返回的 JSON 形状（只声明我们要读的字段，其它一律忽略）。 */
interface SealPayload {
  fields?: unknown
  sections?: unknown
  character?: unknown
}

/** 夹住一个值到 0–1，保留两位。 */
const clamp01 = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 100) / 100

/** 字符串数组清洗：去空、去重、去首尾空白、截断条数。 */
function cleanItems(items: unknown, limit: number): string[] {
  if (!Array.isArray(items)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of items) {
    if (typeof item !== 'string') continue
    const text = item.replace(/\s+/g, ' ').trim()
    if (text === '' || seen.has(text)) continue
    seen.add(text)
    out.push(text)
    if (out.length >= limit) break
  }
  return out
}

/** 从模型回复里掏出 JSON（允许外面包一层 ```json 围栏或解释文字）。 */
export function extractJson(text: string): unknown {
  const trimmed = text.trim()
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  try {
    return JSON.parse(trimmed.slice(start, end + 1))
  } catch {
    return undefined
  }
}

/** 把模型返回的字段表读成 `键 → 值`（只认字符串值）。 */
function readFieldTable(value: unknown): Map<string, string> {
  const out = new Map<string, string>()
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'string') out.set(key, item.trim())
  }
  return out
}

/** 把模型返回的小节表读成 `标题 → 条目`。 */
function readSectionTable(value: unknown): Map<string, string[]> {
  const out = new Map<string, string[]>()
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out
  for (const [title, items] of Object.entries(value as Record<string, unknown>)) {
    out.set(title, cleanItems(items, 8))
  }
  return out
}

/** 草稿里的固定字段 → 键值表（只认字符串）。 */
function readProvided(fields: SealInput['fields']): Map<string, string> {
  const out = new Map<string, string>()
  for (const field of fields ?? []) {
    if (typeof field?.key !== 'string') continue
    out.set(field.key, typeof field.value === 'string' ? field.value.trim() : '')
  }
  return out
}

/** 按固定顺序把两边的字段合成一份完整列表。`取此优先`在前，空值回落。 */
function mergeFieldList<T extends string>(
  keys: readonly T[],
  first: Map<string, string>,
  second: Map<string, string>,
): CardField[] {
  return keys.map((key) => {
    const a = (first.get(key) ?? '').trim()
    const b = (second.get(key) ?? '').trim()
    return { key, value: a !== '' ? a : b, custom: false }
  })
}

/** 按固定顺序把两边的小节合成一份完整列表。`first` 里非空的那一节优先。 */
function mergeSectionList(
  titles: readonly string[],
  first: Map<string, string[]>,
  second: Map<string, string[]>,
): CardSection[] {
  return titles.map((title) => {
    const a = cleanItems(first.get(title) ?? [], 8)
    const b = cleanItems(second.get(title) ?? [], 8)
    return { title, items: a.length > 0 ? a : b }
  })
}

/**
 * 造封存提示词（纯函数，好测）。
 * @param input - 这一轮实际用的草稿（TA的、对方的）。
 * @returns system + user 两段。
 */
export function buildSealPrompt(input: {
  soulFields: ReadonlyArray<{ key: string; value: string }>
  soulSections: ReadonlyArray<{ title: string; items: readonly string[] }>
  identityFields: ReadonlyArray<{ key: string; value: string }>
}): { system: string; text: string } {
  const system = [
    '你在替一个人完成"出生"的最后一步：TA的资料已经被对方（或和TA对话的模型）写下来了，但还不完整。',
    '你只补**TA这一侧**的内容；绝不编造对方的任何事实。',
    '只输出一个 JSON 对象，不要解释、不要 Markdown 代码围栏：',
    '{"fields":{"姓名":"","性别":"","人格偏好":"","主语言":""},',
    '"sections":{"说话风格":[],"行为边界":[],"原话":[]},',
    '"character":[{"key":"stability","min":0.0,"max":1.0,"reason":""}]}',
    '规则：',
    `- fields 只能出现这四个键：${SOUL_CORE_KEYS.join(' / ')}；给定的非空值**原样保留**，不要改写；空着的才补。`,
    `- sections 只能出现这三个标题：${SOUL_SECTION_TITLES.join(' / ')}。`,
    '  **说话风格 / 行为边界** 每节 0–4 条，写成"什么情况下怎么做"（例：被夸时会先怼一句再收下），',
    '  不许只写形容词标签（温柔、深沉、冷静、外冷内热这一类不算内容）。',
    '  **原话** 给 3 条，分别是日常回应、顶撞或拒绝、承认不懂或认软；每条不超过 40 字，',
    '  必须是**TA会说出口的话**（不要旁白、不要"TA会……"），三条遮住名字也该认得出是同一个人。',
    `- character 必须给齐四根：${CHARACTER_AXES.map((key) => `${key}（${CHARACTER_AXIS_TEXT[key].name}）`).join('、')}；`,
    '  每根给 min、max（0–1，两位小数）和一句理由（为什么是这个范围）；不要给"此刻的值"。',
    '  四根范围要有宽有窄，不要都挤在 0.5 附近；范围是"TA这辈子能被经历推动到哪儿"，不是此刻的分数。',
    '- 补不出来的宁可留空，不要编。',
  ].join('\n')
  const text = JSON.stringify(
    {
      TA: {
        固定字段: Object.fromEntries(input.soulFields.map((field) => [field.key, field.value])),
        小节: Object.fromEntries(input.soulSections.map((section) => [section.title, section.items])),
      },
      对方: { 固定字段: Object.fromEntries(input.identityFields.map((field) => [field.key, field.value])) },
    },
    null,
    2,
  )
  return { system, text }
}

/**
 * 把模型给的 `fields` / `sections` / `character` 合进一份灵魂文档。
 *
 * 两条纪律：**给定的非空固定字段不许被模型改写**（草稿优先）；性格没给全就整次失败，
 * 不写"半个性格"（范围缺一根，那一根就永远管不住）。
 * @param input - 草稿（它已经包含"当前文档 + 本次提供的值"）。
 * @param payload - 模型返回的 JSON。
 * @param now - 封存时刻。
 * @returns 合成后的灵魂文档，或失败原因。
 */
export function composeSealedSoul(
  input: { fields: CardField[]; sections: CardSection[] },
  payload: SealPayload,
  now: string,
): { ok: true; soul: SoulDocument } | { ok: false; reason: string } {
  const fromFields = readFieldTable(payload.fields)
  const fromSections = readSectionTable(payload.sections)
  const providedFields = new Map(input.fields.map((field) => [field.key, field.value]))
  const providedSections = new Map(input.sections.map((section) => [section.title, section.items]))

  const fields = mergeFieldList(SOUL_CORE_KEYS, providedFields, fromFields)
  if (fields.some((field) => field.value.trim() === '')) {
    const missing = fields.filter((field) => field.value.trim() === '').map((field) => field.key)
    return { ok: false, reason: `这几项还是空的：${missing.join('、')}。封存至少要填齐这四项。` }
  }
  /**
   * 小节：两个原生小节按"草稿 > 模型"合；**自定义小节原样保留** ——
   * 那是对方自己加的（比如"雷区"），封存不是清理现场，一个都不许丢。
   */
  const native = mergeSectionList(SOUL_SECTION_TITLES, providedSections, fromSections)
  const customs = input.sections
    .filter((section) => !(SOUL_SECTION_TITLES as readonly string[]).includes(section.title))
    .map((section) => ({ title: section.title, items: [...section.items] }))
  const sections = [...native, ...customs]

  const rawAxes = Array.isArray(payload.character) ? payload.character : []
  const axes: CharacterAxisInput[] = rawAxes
    .filter((axis): axis is Record<string, unknown> => typeof axis === 'object' && axis !== null)
    .map((axis) => ({
      key: typeof axis.key === 'string' ? axis.key : '',
      min: typeof axis.min === 'number' ? clamp01(axis.min) : Number.NaN,
      max: typeof axis.max === 'number' ? clamp01(axis.max) : Number.NaN,
      reason: typeof axis.reason === 'string' ? axis.reason : '',
    }))
  const built = createCharacter(axes, now)
  if (!built.ok) return { ok: false, reason: `性格没长出来：${built.reason}` }

  return {
    ok: true,
    soul: {
      schemaVersion: SOUL_SCHEMA_VERSION,
      foundation: { fields, initializedAt: now, sealedAt: now },
      sections,
      character: built.layer,
    },
  }
}

/** 把草稿合进当前身份卡（对方的信息只**原样**写，不生成）。 */
export function mergeIdentity(
  current: IdentityDocument,
  input: SealInput,
): IdentityDocument {
  const providedFields = readProvided(input.identityFields)
  const fields = mergeFieldList(
    IDENTITY_CORE_KEYS,
    providedFields,
    new Map(current.fields.map((field) => [field.key, field.value])),
  )
  const providedSections = new Map(
    (input.identitySections ?? []).map((section) => [section.title, [...section.items]]),
  )
  const sections = mergeSectionList(
    IDENTITY_SECTION_TITLES,
    providedSections,
    new Map(current.sections.map((section) => [section.title, section.items])),
  )
  const providedEntries: CardEntry[] = (input.identityEntries ?? [])
    .filter((entry) => typeof entry?.key === 'string')
    .map((entry) => ({ key: entry.key.trim(), value: String(entry.value ?? '').trim() }))
    .filter((entry) => entry.key !== '')
  const entries = providedEntries.length > 0 ? providedEntries : current.entries
  return { ...current, schemaVersion: IDENTITY_SCHEMA_VERSION, fields, sections, entries }
}

/**
 * 造封存器。
 *
 * 并发保护：同一时刻只跑一次封存；第二次请求进来时先排队，等第一次写完再看"已经封存过了"。
 * @param deps - 两张卡、后台模型口、日志。
 * @returns 封存器。
 */
export function createPersonaSealer(deps: SealerDeps): PersonaSealer {
  /** 串行队列：封存一辈子一次，绝不允许两条请求各写一次。 */
  let queue: Promise<unknown> = Promise.resolve()

  const run = async (input: SealInput): Promise<SealOutcome> => {
    const currentSoul = deps.soul.read()
    if ((currentSoul.foundation.sealedAt ?? '') !== '') {
      return { ok: false, reason: '已经封存过了：封存一辈子只有一次。' }
    }
    const providedFields = readProvided(input.fields)
    const providedSections = new Map(
      (input.sections ?? []).map((section) => [section.title, [...section.items]]),
    )
    const draftFields = mergeFieldList(
      SOUL_CORE_KEYS,
      providedFields,
      new Map(currentSoul.foundation.fields.map((field) => [field.key, field.value])),
    )
    if (draftFields.some((field) => field.value.trim() === '')) {
      const missing = draftFields.filter((field) => field.value.trim() === '').map((field) => field.key)
      return { ok: false, reason: `这几项还没填：${missing.join('、')}。填齐了才能封存。` }
    }
    /**
     * 草稿小节 = 两个原生小节（草稿 > 当前）+ 当前文档里的自定义小节。
     * 自定义小节不参与"模型补全"，但必须原样带到合成那一步（封存不许丢对方加的东西）。
     */
    const draftSections = [
      ...mergeSectionList(
        SOUL_SECTION_TITLES,
        providedSections,
        new Map(currentSoul.sections.map((section) => [section.title, section.items])),
      ),
      ...currentSoul.sections
        .filter((section) => !(SOUL_SECTION_TITLES as readonly string[]).includes(section.title))
        .map((section) => ({ title: section.title, items: [...section.items] })),
    ]
    const identity = mergeIdentity(deps.identity.read(), input)
    const route: ModelRoute | undefined = deps.llm.route()
    if (route === undefined) {
      return { ok: false, reason: '没有可用的默认模型：先给这个部署配一个模型，再封存。' }
    }
    const prompt = buildSealPrompt({
      soulFields: draftFields,
      soulSections: draftSections,
      identityFields: identity.fields,
    })

    let reply
    try {
      reply = await deps.llm.streamText({
        route,
        system: prompt.system,
        text: prompt.text,
        maxTokens: 1600,
        timeoutMs: 90_000,
      })
    } catch (error) {
      return { ok: false, reason: `封存要用一次模型，这次没调通：${String((error as Error)?.message ?? error)}` }
    }
    const payload = extractJson(reply.text)
    if (typeof payload !== 'object' || payload === null) {
      return { ok: false, reason: `模型没有返回可用的设定（原文前 120 字：${reply.text.slice(0, 120)}）` }
    }
    const now = new Date().toISOString()
    const composed = composeSealedSoul({ fields: draftFields, sections: draftSections }, payload as SealPayload, now)
    if (!composed.ok) return { ok: false, reason: composed.reason }

    try {
      // 先写身份、再写灵魂：封存标记在灵魂上，**最后一步是提交点** ——
      // 身份写失败时这一轮什么都没有封存，可以重来。
      await deps.identity.write(identity, 'agent')
      await deps.soul.write(composed.soul, 'agent')
    } catch (error) {
      return { ok: false, reason: `写入失败：${String((error as Error)?.message ?? error)}` }
    }
    deps.log.info('封存完成：两张卡与性格四轴已写入（一次性）')
    return {
      ok: true,
      soul: composed.soul,
      identity,
      note: '已封存：两张卡与性格四轴一起写入，这一次之后不能再封存。',
    }
  }

  return {
    seal: (input = {}) => {
      const next = queue.then(() => run(input), () => run(input))
      queue = next.catch(() => {})
      return next
    },
  }
}
