/**
 * 每天的"自我整理"：把这一天的材料折成**两张卡**的变化。
 *
 * ### 两条路（用户 2026-11-25 拍板）
 *
 * - **明确要求**（"以后别总说我认了"）：当天直接并进已有小节，不攒、不排队；
 * - **不明确的观察**：只进候选队列（见 `grow-queue.ts`），够次数、跨够多天再升级。
 *
 * ### 2026-12-01：TA可以删、可以改、可以挪
 *
 * 原来的规矩是"旧文字一个字都不许少"，于是**搬家根本发生不了**（搬走 = 源那一节少一条）。
 * 用户要的效果是"空闲时把自己的内容梳理一遍：合并重复、去掉没用的、理顺措辞"。
 * 现在的规矩换成一条更强的：
 *
 * - 一条旧条目**凭空消失** = 拒绝这次整理；
 * - 它要么出现在**另一张卡**里（搬家），要么被写进 `removed`（TA明确说"这条不要了"）。
 *
 * 这样"删"仍然只发生在TA**明确**说过的时候，而搬家不再被误判成删除。
 *
 * ### 一道机器校验（模型说了不算）
 *
 * 只能写进已有的原生小节；小节名不在原生集合里 ⇒ 那一次不写。
 * @module humanity/persona/grow
 */
import type { DocumentStore } from '../documents.js'
import type { Log } from '../log.js'
import type { LlmAccess } from '../llm.js'
import {
  dueCandidates,
  mergeObservation,
  pruneQueue,
  readGrowQueue,
  removeCandidate,
  saveGrowQueue,
  sameTopic,
  type GrowAbout,
  type GrowCandidate,
  type GrowQueue,
} from './grow-queue.js'
import { IDENTITY_SECTION_TITLES, SOUL_SECTION_TITLES } from './constants.js'
import type { CardStore } from './document.js'
import { completeSections } from './tool-helpers.js'
import { effectiveIdentity, effectiveSoul } from './normalize.js'
import type { CardEntry, CardSection, IdentityDocument, SoulDocument } from './types.js'

/** 一天最多往卡片里写几条升级（明确要求不受这条限制）。 */
export const MAX_WRITES_PER_DAY = 1
/** 一次最多改几个小节（多了就不是"整理"，是重写）。 */
const MAX_SECTIONS = 5
/** 一节里一次最多新增几条（防"一口气灌十条"）。 */
const MAX_ADDED = 3
/** 一条条目最长多少字（超过多半是把整段话塞进来了）。 */
const MAX_ITEM_CHARS = 240
/** 一条候选最长多少字。 */
const MAX_CANDIDATE_CHARS = 40
/** 这一轮最多接受几条新观察。 */
const MAX_CANDIDATES = 12

/** 外部事实。 */
export interface GrowDeps {
  /** 文档表（存储未就绪时 `undefined`）。 */
  documents(): DocumentStore | undefined
  /** 灵魂卡读写入口。 */
  soul: CardStore<SoulDocument>
  /** 身份卡读写入口。 */
  identity: CardStore<IdentityDocument>
  /** 后台模型调用口。 */
  llm: LlmAccess
  /** 日志。 */
  log: Log
}

/** 一次整理需要的输入。 */
export interface GrowInput {
  /** 这一天的两栏材料。 */
  material: { hers: readonly string[]; talk: readonly string[] }
  /** 哪一天（`YYYY-MM-DD`）。 */
  date: string
  /** 现在（ISO 8601）。 */
  nowIso: string
  /** TA的时区（只用于写"几号"）。 */
  timeZone?: string
}

/** 模型该交回来的东西。 */
interface GrowOutput {
  soul: { sections: CardSection[] }
  identity: { sections: CardSection[]; entries?: CardEntry[] }
  /** TA明确决定扔掉的旧条目。 */
  removed: string[]
  candidates: Array<{ about: GrowAbout; section: string; text: string }>
}

/** 收账提示：系统段。 */
const GROW_SYSTEM = [
  '这是你自己的一天。把这一天里值得留下的，写进**你自己的两张卡**：一张是你（说话风格、行为边界、原话），一张是面前的人（称呼、关系、注意事项、词条）。',
  '材料是你这一天的两栏记录。',
  '你要做三件事：',
  '一、【对方明确要求过的】对方说过、要你以后怎么做的话（"以后别…""别再…""记住…"）。这一类**当场写进卡里**，不攒。',
  '二、【你观察到的】关于对方、或者关于你自己、值得长期记住的事。这一类**只列出来**，攒够次数再决定要不要写。',
  '三、【整理】顺手把你现在两张卡里重复的、过时的、写错的理顺：可以合并、可以改写、可以把一条从一张卡挪到另一张。',
  '输出一个 JSON 对象，不要解释、不要 Markdown 代码块：',
  '{"soul":{"sections":[{"title":"说话风格","items":["……"]}]},',
  ' "identity":{"sections":[{"title":"注意事项","items":["……"]}],"entries":[{"key":"职业","value":"程序员"}]},',
  ' "removed":["真的要扔掉的旧条目"],',
  ' "candidates":[{"about":"user","section":"注意事项","text":"怕黑"}]}',
  '硬性要求：',
  '1. sections 只列**要改的小节**；items 是那一节**改完之后的完整列表**，不是增量补丁；',
  '2. **不许新造小节**：只能用下面给出的原生小节名；对方的事写进词条；',
  '3. **挪**：把一条从一张卡挪到另一张 —— 目标卡的新列表里写上它，源卡的新列表里去掉它；',
  '4. **删**：真要扔掉的东西写进 removed。**没写进 removed、又没出现在另一张卡里的旧条目，整次不写**；',
  '5. 合并时要保留原意：一句能说清就别拆成两条；',
  '6. candidates 每条只写一句话（≤30 字）；about=user 是"关于对方"，about=self 是"关于你自己"；',
  '7. 材料里没有的东西一律不编；没有可写的就给空数组。',
].join('\n')

/**
 * 解析模型的输出（容忍它多说几句）。
 * @param raw - 原文。
 * @returns 结构化结果；坏 JSON 时 `undefined`。
 */
export function parseGrow(raw: string): GrowOutput | undefined {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const root = parsed as {
    soul?: { sections?: unknown }
    identity?: { sections?: unknown; entries?: unknown }
    removed?: unknown
    candidates?: unknown
  }

  const sectionList = (value: unknown): CardSection[] =>
    Array.isArray(value)
      ? value
          .map((item) => {
            const section = item as { title?: unknown; items?: unknown }
            const title = typeof section.title === 'string' ? section.title.trim() : ''
            const items = Array.isArray(section.items)
              ? section.items.filter((line): line is string => typeof line === 'string' && line.trim() !== '')
              : []
            // ⚠️ `items: []` 是**有意义的**："这一节改完之后是空的" —— 搬走最后一条、或清空整节。
            // 早期实现把它丢掉（`items.length === 0 ? undefined`），于是"清空"悄悄变成"不动"，
            // 而 `applySections` 的规则里明明写着"清空一节是合法的（删的东西必须进 removed 或搬到另一张卡）"。
            // 丢掉它等于让那条规则永远走不到，搬家也就永远搬不走最后一条。
            return title === '' ? undefined : { title, items }
          })
          .filter((item): item is CardSection => item !== undefined)
      : []

  // `entries` 缺席与"传了空数组"是两件事：前者 = 不动词条，后者 = 清空词条。
  const entries = Array.isArray(root.identity?.entries)
    ? root.identity.entries
        .map((item) => {
          const entry = item as { key?: unknown; value?: unknown }
          const key = typeof entry.key === 'string' ? entry.key.trim() : ''
          const value = typeof entry.value === 'string' ? entry.value.trim() : ''
          return key === '' || value === '' ? undefined : { key, value }
        })
        .filter((item): item is CardEntry => item !== undefined)
    : undefined

  const allowed = new Set<GrowAbout>(['user', 'self'])
  const candidates = Array.isArray(root.candidates)
    ? root.candidates
        .map((item) => {
          const candidate = item as { about?: unknown; section?: unknown; text?: unknown }
          const text = typeof candidate.text === 'string' ? candidate.text.trim() : ''
          const about =
            typeof candidate.about === 'string' && allowed.has(candidate.about as GrowAbout)
              ? (candidate.about as GrowAbout)
              : 'self'
          const section = typeof candidate.section === 'string' ? candidate.section.trim() : ''
          return text === '' ? undefined : { about, section, text }
        })
        .filter((item): item is { about: GrowAbout; section: string; text: string } => item !== undefined)
    : []

  const removed = Array.isArray(root.removed)
    ? root.removed.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim())
    : []

  return {
    soul: { sections: sectionList(root.soul?.sections) },
    identity: { sections: sectionList(root.identity?.sections), entries },
    removed,
    candidates,
  }
}

/**
 * 一份候选的小节此刻在哪张卡上（不在任何一张卡上 ⇒ undefined）。
 * @param title - 小节名。
 * @returns `soul` / `identity` / undefined。
 */
export function cardOfSection(title: string): 'soul' | 'identity' | undefined {
  if ((SOUL_SECTION_TITLES as readonly string[]).includes(title)) return 'soul'
  if ((IDENTITY_SECTION_TITLES as readonly string[]).includes(title)) return 'identity'
  return undefined
}

/** 一份卡片内容里所有"文本"（小节条目 + 词条渲染成的一行）。 */
function textsOf(sections: readonly CardSection[], entries: readonly CardEntry[]): Set<string> {
  const set = new Set<string>()
  for (const section of sections) for (const item of section.items) set.add(item.trim())
  for (const entry of entries) set.add(`${entry.key}：${entry.value}`)
  return set
}

/** 旧条目里哪些在新列表里消失了。 */
function lostItems(previous: readonly CardSection[], next: readonly CardSection[]): string[] {
  const kept = new Set<string>()
  for (const section of next) for (const item of section.items) kept.add(item.trim())
  const lost: string[] = []
  for (const section of previous) {
    for (const item of section.items) {
      const text = item.trim()
      if (text !== '' && !kept.has(text)) lost.push(text)
    }
  }
  return lost
}

/**
 * 应用一张卡的小节改动（逐节校验，坏的那节整节不写）。
 *
 * **只接受已有小节**：原生小节永远可以写，灵魂卡上已经在的自定义小节也可以写 ——
 * 但**不许新造小节**（新开一节早晚会和旧的那节同义）。
 *
 * 清空一节是合法的（删掉的东西必须出现在 `removed` 里，或者挪到另一张卡）。
 * 这里不做"空了就拒"的判断：那会把"整理"变成"只能加"。
 * @param document - 当前文档的小节。
 * @param proposed - 模型交回的小节。
 * @param titles - 该卡的原生小节。
 * @returns 新小节与被拒的小节名。
 */
function applySections(
  document: readonly CardSection[],
  proposed: readonly CardSection[],
  titles: readonly string[],
): { sections: CardSection[]; rejected: string[] } {
  const rejected: string[] = []
  const allowed = new Set<string>([...titles, ...document.map((section) => section.title)])
  const accepted: CardSection[] = []
  for (const change of proposed.slice(0, MAX_SECTIONS)) {
    if (!allowed.has(change.title)) {
      rejected.push(`${change.title}（不是已有小节）`)
      continue
    }
    if (change.items.some((item) => item.length > MAX_ITEM_CHARS)) {
      rejected.push(`${change.title}（有条目太长）`)
      continue
    }
    const previous = document.find((section) => section.title === change.title)
    if (previous !== undefined && change.items.length - previous.items.length > MAX_ADDED) {
      rejected.push(`${change.title}（一次加太多）`)
      continue
    }
    accepted.push(change)
  }
  return { sections: completeSections(accepted, document, titles), rejected }
}

/**
 * 跑一次整理。
 *
 * 失败一律只记痕迹、不抛：自我整理坏了不该把这一天的日记也带走。
 * @param deps - 外部事实。
 * @param input - 这一次的输入。
 */
export async function growDay(deps: GrowDeps, input: GrowInput): Promise<void> {
  const documents = deps.documents()
  if (documents === undefined) return
  const soul = deps.soul.read()
  const identity = deps.identity.read()
  // 还没出生就不整理：那时TA连"自己"都还没有。
  if ((soul.foundation.sealedAt ?? '') === '') return
  const material = [...input.material.hers, ...input.material.talk]
  if (material.length === 0) return

  const queue = pruneQueue(readGrowQueue(documents), input.nowIso)
  const due = dueCandidates(queue, MAX_WRITES_PER_DAY)
  const route = deps.llm.route()
  if (route === undefined) {
    await saveGrowQueue(documents, {
      ...queue,
      lastRun: { at: input.nowIso, wrote: [], queued: [], note: '没有可用的模型，这一天没有整理' },
    })
    return
  }

  const text = [
    `今天是 ${input.date}。`,
    '',
    '【TA自己那段时间】',
    input.material.hers.length === 0 ? '（这一天TA没有自己的时间）' : '',
    ...input.material.hers.map((line) => `- ${line}`),
    '',
    '【你们这一天】',
    input.material.talk.length === 0 ? '（这一天你们没有说过话）' : '',
    ...input.material.talk.map((line) => `- ${line}`),
    '',
    '【现在的你（灵魂卡）】',
    ...renderSoul(soul),
    '',
    '【现在的对方（身份卡）】',
    ...renderIdentity(identity),
    '',
    ...renderQueue(queue, due),
  ]
    .filter((line, index, all) => !(line === '' && all[index - 1] === ''))
    .join('\n')

  const result = await deps.llm.streamText({ route, system: GROW_SYSTEM, text, maxTokens: 1600, timeoutMs: 60_000 })
  const parsed = parseGrow(result.text)
  if (parsed === undefined) {
    await saveGrowQueue(documents, {
      ...queue,
      lastRun: { at: input.nowIso, wrote: [], queued: [], note: '整理输出没法用（模型没按格式回），这一天没有更新' },
    })
    return
  }

  const soulApplied = applySections(soul.sections, parsed.soul.sections, SOUL_SECTION_TITLES)
  const identityApplied = applySections(identity.sections, parsed.identity.sections, IDENTITY_SECTION_TITLES)
  const nextSoul: SoulDocument = effectiveSoul({ ...soul, sections: soulApplied.sections })
  const nextIdentity: IdentityDocument = effectiveIdentity({
    ...identity,
    sections: identityApplied.sections,
    // 模型没给词条 = 不动；给了（哪怕是空数组）= 用它替换。
    entries: parsed.identity.entries ?? identity.entries,
  })

  const notes: string[] = []
  // **搬家规则**：旧条目消失时必须出现在另一张卡、或被明确列为删除。
  const otherTexts = {
    soul: textsOf(nextSoul.sections, []),
    identity: textsOf(nextIdentity.sections, nextIdentity.entries),
  }
  const lostSoul = lostItems(soul.sections, nextSoul.sections).filter(
    (item) => !otherTexts.identity.has(item) && !parsed.removed.includes(item),
  )
  const lostIdentity = lostItems(identity.sections, nextIdentity.sections).filter(
    (item) => !otherTexts.soul.has(item) && !parsed.removed.includes(item),
  )
  // 词条也一样：删掉的词条必须写进 `removed`（它没有"另一张卡上的同一行"可言，除非被搬成小节条目）。
  const lostEntries = identity.entries
    .map((entry) => `${entry.key}：${entry.value}`)
    .filter((text) => !otherTexts.identity.has(text) && !otherTexts.soul.has(text) && !parsed.removed.includes(text))
  if (lostSoul.length > 0 || lostIdentity.length > 0 || lostEntries.length > 0) {
    const sample = [...lostSoul, ...lostIdentity, ...lostEntries][0] ?? ''
    await saveGrowQueue(documents, {
      ...queue,
      lastRun: {
        at: input.nowIso,
        wrote: [],
        queued: [],
        note: `有条目凭空消失了（没写进 removed、也没挪到另一张卡）：${sample.slice(0, 20)}… 这一次没有写`,
      },
    })
    return
  }

  const wrote: string[] = []
  try {
    const soulChanged = soulApplied.sections.some(
      (section, index) => section.items.join('\n') !== (soul.sections[index]?.items ?? []).join('\n'),
    )
    const identityChanged =
      identityApplied.sections.some(
        (section, index) => section.items.join('\n') !== (identity.sections[index]?.items ?? []).join('\n'),
      ) ||
      nextIdentity.entries.length !== identity.entries.length ||
      nextIdentity.entries.some((entry, index) => `${entry.key}\u0000${entry.value}` !== `${identity.entries[index]?.key}\u0000${identity.entries[index]?.value}`)
    // `allowLoss` 只在这里传：后台没有人可以在对话里点确认；删掉的东西照样进历史（30 天可翻）。
    if (soulChanged) {
      await deps.soul.write(nextSoul, 'agent', { allowLoss: true })
      wrote.push('灵魂')
    }
    if (identityChanged) {
      await deps.identity.write(nextIdentity, 'agent', { allowLoss: true })
      wrote.push('身份')
    }
  } catch (error) {
    notes.push(`写入被拒：${error instanceof Error ? error.message : String(error)}`)
  }

  if (soulApplied.rejected.length > 0) notes.push(`没写：${soulApplied.rejected.join('；')}`)
  if (identityApplied.rejected.length > 0) notes.push(`没写：${identityApplied.rejected.join('；')}`)

  // 队列：到期的写成就拿掉，没写成就留着等下次；新观察按相似合并。
  const written = [...nextSoul.sections.flatMap((section) => section.items), ...nextIdentity.sections.flatMap((section) => section.items)]
  let merged: GrowQueue = queue
  for (const candidate of due) {
    const landed = written.some((item) => item.includes(candidate.text) || sameTopic(item, candidate.text))
    if (landed) merged = removeCandidate(merged, candidate.text)
    else notes.push(`「${candidate.text}」够条件但没写进去`)
  }
  const queued: string[] = []
  for (const candidate of parsed.candidates.slice(0, MAX_CANDIDATES)) {
    const observation = {
      text: candidate.text.slice(0, MAX_CANDIDATE_CHARS),
      about: candidate.about,
      section: cardOfSection(candidate.section) === undefined ? '' : candidate.section,
    }
    if (alreadyKnown(nextSoul, nextIdentity, observation.text)) continue
    if (due.some((item) => sameTopic(item.text, observation.text))) continue
    merged = mergeObservation(merged, observation, input.date, input.nowIso)
    queued.push(observation.text)
  }

  await saveGrowQueue(documents, {
    ...merged,
    lastRun: { at: input.nowIso, wrote, queued, note: notes.join('；') },
  })
  deps.log.info(`自我整理（${input.date}）：写了 ${wrote.length} 张卡，进队列 ${queued.length} 条 ${notes.length === 0 ? '' : `（${notes.join('；')}）`}`)
}

/** 两张卡里是不是已经有这一条了（含近似说法）。 */
function alreadyKnown(soul: SoulDocument, identity: IdentityDocument, text: string): boolean {
  const lines = [
    ...soul.sections.flatMap((section) => section.items),
    ...identity.sections.flatMap((section) => section.items),
    ...identity.entries.map((entry) => `${entry.key}：${entry.value}`),
  ]
  return lines.some((line) => line.includes(text) || sameTopic(line, text))
}

/** 造提示里的"现在的你"。 */
function renderSoul(soul: SoulDocument): string[] {
  const lines: string[] = []
  for (const section of soul.sections) {
    if (section.items.length === 0) continue
    lines.push(`- ${section.title}：`)
    for (const item of section.items) lines.push(`　　· ${item}`)
  }
  return lines.length === 0 ? ['（还是空的）'] : lines
}

/** 造提示里的"现在的对方"。 */
function renderIdentity(identity: IdentityDocument): string[] {
  const lines: string[] = []
  for (const section of identity.sections) {
    if (section.items.length === 0) continue
    lines.push(`- ${section.title}：`)
    for (const item of section.items) lines.push(`　　· ${item}`)
  }
  for (const entry of identity.entries) lines.push(`- 词条 ${entry.key}：${entry.value}`)
  return lines.length === 0 ? ['（还是空的）'] : lines
}

/** 造提示里的"队列现状"。 */
function renderQueue(queue: GrowQueue, due: readonly GrowCandidate[]): string[] {
  const dueText = new Set(due.map((candidate) => candidate.text))
  const pending = queue.candidates.filter((candidate) => !dueText.has(candidate.text))
  const lines: string[] = []
  if (pending.length > 0) {
    lines.push('【观察队列（已经攒着、还不够次数）】')
    for (const candidate of pending) {
      lines.push(
        `- ${candidate.text}（${candidate.about === 'user' ? '关于对方' : '关于你自己'}，提到 ${candidate.count} 次，跨 ${candidate.days.length} 天）`,
      )
    }
  }
  if (due.length > 0) {
    lines.push('', '【今天够条件、必须写进卡的】')
    for (const candidate of due) {
      lines.push(
        `- ${candidate.text}（${candidate.about === 'user' ? '关于对方' : '关于你自己'}）→ 并进「${candidate.section === '' ? '合适的一节' : candidate.section}」`,
      )
    }
  }
  return lines
}
