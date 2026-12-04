/**
 * 反重复：读 TA 最近几条消息里的**重复片段**，在 `agent/pre-step` 追一句"换个说法"。
 *
 * ### 为什么需要它
 *
 * 去 AI 味那九条是**静态规则**：它管得住"所有模型都会犯的毛病"，管不住**这个模型在这个人身上
 * 长出来的口头禅**（"我接住你"、"我认"、"这条我记住了"）。词表禁掉一个，它换一个词照样犯
 * （社区原话："禁完换一个词，照样刺耳"）。这一层不看词表，只看**TA 自己最近说了什么** ——
 * 重复是数得出来的，跟模型、人格、语言都无关。
 *
 * ### 三条纪律
 *
 * 1. **只读对话事实**：只取 `assistant/message` 的正文，不取注入、工具结果、系统提醒。
 * 2. **不唠叨**：同一组片段在 {@link REFRESH_MS} 内只提醒一次；片段变了才再说。
 * 3. **失败绝不影响对话**：这一层比对话次要，任何异常都收敛成"这一轮不加"。
 *
 * @module humanity/persona/repeat
 */
import type { Context } from '@deepseek-ai/cordis'

import { createMainAgentJudge } from '../agent-scope.js'
import type { Log } from '../log.js'
import { loadOptional } from '../optional.js'

/** pre-step 的决策形状（只声明我们改得动的那部分）。 */
interface PreStepDecisionLike {
  kind: 'reject' | 'enter'
  messages?: unknown[]
}

/** 会话历史里我们认得的那个窄面（结构读，不假设具体类）。 */
interface SessionLike {
  seq?: number
  eventAt?(seq: number): { type?: string; data?: unknown } | undefined
}

/** 看最近多少条 TA 的消息。 */
const WINDOW = 12
/** 少于这么多条先不看：样本太小，数出来的是巧合。 */
const MIN_MESSAGES = 3
/** 一个片段至少重复几次才提醒。 */
const MIN_COUNT = 3
/** 一次最多提醒几个片段。 */
const MAX_REPORT = 3
/** 片段长度范围（2–5 字：'我认' 到 '我稳稳接住你' 的一半）。 */
const MIN_PHRASE = 2
const MAX_PHRASE = 5
/** 同一组片段最多隔多久再提醒一次。 */
const REFRESH_MS = 10 * 60_000

/**
 * 常见虚词/代词：它们反复出现是语法，不是口头禅。
 *
 * 只挡 2–3 字的固定搭配；真正属于她自己的短语（"我接住你"这类）不在里面。
 */
const STOPWORDS = new Set([
  '我们', '你们', '他们', '她们', '它们', '这个', '那个', '什么', '自己', '一个',
  '不是', '就是', '可以', '没有', '已经', '还是', '因为', '所以', '但是', '如果',
  '真的', '其实', '这样', '那样', '知道', '觉得', '现在', '时候', '东西', '事情',
  '一样', '有点', '一下', '出来', '起来', '过来', '下来', '这里', '那里', '怎么',
  '为什么', '是不是', '能不能', '会不会', '要不要', '我的', '你的', '他的', '她的',
  '我会', '你会', '我会在', '你别', '我不', '你不', '他不', '她说', '我说', '他说',
  '然后', '而且', '不过', '只是', '还有', '这次', '那次', '每次', '今天', '昨天',
])

/** 从一条消息里取正文（结构读）。 */
function textOfMessage(message: unknown): string {
  const content = (message as { content?: unknown } | undefined)?.content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) =>
      block !== null && typeof block === 'object' && (block as { type?: string }).type === 'text'
        ? String((block as { text?: unknown }).text ?? '')
        : '',
    )
    .join('\n')
    .trim()
}

/**
 * 取最近几条 `assistant/message` 的正文（从新到旧读，最后按时间正序返回）。
 * @param session - 会话（结构读；读不到就是空数组）。
 * @param limit - 最多几条。
 * @returns 正文列表。
 */
export function recentAssistantTexts(session: unknown, limit = WINDOW): string[] {
  const candidate = session as SessionLike | undefined
  if (candidate === undefined || typeof candidate.eventAt !== 'function') return []
  const seq = typeof candidate.seq === 'number' ? candidate.seq : 0
  if (seq <= 0) return []
  const texts: string[] = []
  for (let index = seq - 1; index >= 0 && texts.length < limit; index -= 1) {
    let event: { type?: string; data?: unknown } | undefined
    try {
      event = candidate.eventAt(index)
    } catch {
      break
    }
    if (event === undefined || event.type !== 'assistant/message') continue
    const text = textOfMessage((event.data as { message?: unknown } | undefined)?.message)
    if (text !== '') texts.push(text)
  }
  return texts.reverse()
}

/**
 * 数 TA 最近这些消息里重复出现的片段。
 *
 * 不依赖任何词表：只数 2–5 字片段在**她自己的话里**出现的次数。
 * @param texts - 她的消息（每条独立计数，避免跨消息拼出假片段）。
 * @param limit - 最多几个。
 * @returns 片段与次数（按"次数 × 长度"降序）。
 */
export function frequentPhrases(
  texts: readonly string[],
  limit = MAX_REPORT,
): { phrase: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const text of texts) {
    const clean = text.replace(/[\s，。！？、；：“”"'‘’（）()《》…—\-·]/g, '')
    if (clean.length < MIN_PHRASE) continue
    for (let size = MIN_PHRASE; size <= MAX_PHRASE; size += 1) {
      for (let index = 0; index + size <= clean.length; index += 1) {
        const gram = clean.slice(index, index + size)
        if (STOPWORDS.has(gram)) continue
        counts.set(gram, (counts.get(gram) ?? 0) + 1)
      }
    }
  }
  const items = [...counts.entries()].filter(([, count]) => count >= MIN_COUNT)
  items.sort((left, right) => right[1] * right[0].length - left[1] * left[0].length)
  const picked: [string, number][] = []
  for (const [phrase, count] of items) {
    // 已经被更长的同频片段盖住的（"我接住" 之于 "我接住你"）不再重复报。
    if (picked.some(([other, otherCount]) => other.includes(phrase) && otherCount >= count)) continue
    picked.push([phrase, count])
    if (picked.length >= limit) break
  }
  return picked.map(([phrase, count]) => ({ phrase, count }))
}

/**
 * 把片段渲染成一句提醒（不点名"你在重复"，只说换个说法）。
 * @param phrases - `frequentPhrases` 的结果。
 * @returns 一行提醒。
 */
export function renderRepeatReminder(phrases: readonly { phrase: string; count: number }[]): string {
  const quoted = phrases.map((entry) => `「${entry.phrase}」`).join('、')
  return `你最近这几句里老出现同一个说法：${quoted}。换个说法，或者换个开头。`
}

/** 反重复需要的外部事实。 */
export interface RepeatWatchDeps {
  /** 开关（人格模块 × 去 AI 味）；关掉就整条路径不介入。 */
  enabled(): boolean
  log: Log
  /** 造一条注入消息（测试用；缺省从 @deepseek-ai/dsh-llm 惰性取 createUserMessage）。 */
  makeMessage?(text: string): unknown | undefined
}

/**
 * 装上反重复提醒（`agent/pre-step`）。
 * @param ctx - 本插件的上下文。
 * @param deps - 开关与日志。
 * @returns 卸载动作。
 */
export function installRepeatWatch(ctx: Context, deps: RepeatWatchDeps): () => void {
  const { log } = deps
  const isMainAgent = createMainAgentJudge(ctx, log)
  let lastKey = ''
  let lastAt = 0
  let factory: ((input: unknown) => unknown) | undefined
  let loading = false

  const ensureFactory = (): void => {
    if (factory !== undefined || loading) return
    loading = true
    void loadOptional<{ createUserMessage(input: unknown): unknown }>('@deepseek-ai/dsh-llm', log)
      .then((module) => {
        factory = module?.createUserMessage
      })
      .finally(() => {
        loading = false
      })
  }
  ensureFactory()

  const makeMessage = (text: string): unknown | undefined => {
    if (factory === undefined) return undefined
    const body = `<system-reminder>\n${text}\n</system-reminder>`
    return factory({
      content: [{ type: 'text', text: body }],
      source: { kind: 'humanity-style', form: 'snapshot', sections: [{ name: 'humanity-style', text: body }] },
    })
  }

  const on = ctx.on as unknown as (
    name: string,
    listener: (payload: unknown, next: () => Promise<unknown>) => Promise<unknown>,
  ) => () => void

  const off = on('agent/pre-step', async (payload, next) => {
    const decision = (await next()) as PreStepDecisionLike
    if (decision === null || typeof decision !== 'object' || decision.kind !== 'enter') return decision
    try {
      const { agent, step } = (payload ?? {}) as { agent?: unknown; step?: number }
      // 只在第一步看一眼：一轮里每一步都加会变成唠叨。
      if (step !== undefined && step !== 1) return decision
      if (agent === null || typeof agent !== 'object' || !isMainAgent(agent)) return decision
      if (!deps.enabled()) return decision

      const texts = recentAssistantTexts((agent as { session?: unknown }).session)
      if (texts.length < MIN_MESSAGES) return decision
      const phrases = frequentPhrases(texts)
      if (phrases.length === 0) return decision

      const now = Date.now()
      const key = phrases.map((entry) => entry.phrase).join('|')
      if (key === lastKey && now - lastAt < REFRESH_MS) return decision
      const message = (deps.makeMessage ?? makeMessage)(renderRepeatReminder(phrases))
      if (message === undefined) return decision

      lastKey = key
      lastAt = now
      const messages = Array.isArray(decision.messages) ? [...decision.messages] : []
      messages.push(message)
      return { ...decision, messages }
    } catch (error) {
      // 注入路径上任何异常都收敛成"这一轮不加"。
      log.warn('反重复提醒失败：这一轮不加（不影响对话）', error)
      return decision
    }
  })

  log.info('反重复提醒已接入（读最近几条消息里的重复片段）')
  return off
}
