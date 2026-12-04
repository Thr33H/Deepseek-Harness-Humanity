/**
 * 用量记账：TA花了多少注意力，落成精力。
 *
 * ### 为什么单独一个文件
 *
 * 这段逻辑原先挤在装配函数里，是一簇互相咬着的闭包（攒着写、防重复、被聊到没力气就收账）。
 * 它与"TA的房间""TA的日记"没有关系 —— 只认文档表、时区、一个结算函数和"耗尽时要收账"这个动作。
 * 拆出来之后，装配函数里只剩"什么时候记一笔"，判断本身在这里。
 *
 * ### 为什么攒着写
 *
 * 每次助手消息都重写整份状态并不划算：三十秒内的多条合成一次；真正需要精确的时刻（醒来结算）
 * 会先主动 `flush()` 一次。
 * @module humanity/evolution/usage
 */
import type { DocumentStore } from '../documents.js'
import type { Log } from '../log.js'
import { drainPoints, shouldSleep, tokensTodayOf } from './energy.js'
import { dayKeyOf, readState, updateState, type EvolutionStateDoc } from './state.js'

/** 攒多久写一次（毫秒）。 */
const FLUSH_DELAY_MS = 30_000

/** 防重复记的 id 上限（这条集合只为防重放，不该无限长）。 */
const COUNTED_LIMIT = 400

/** 记账需要的外部事实。 */
export interface UsageTrackerDeps {
  /** 文档表（存储未就绪时为 `undefined`）。 */
  documents(): DocumentStore | undefined
  /** 生效时区（决定"今天"是哪一天）。 */
  timeZone(): string | undefined
  log: Log
  /**
   * 把状态结算到某一刻（纯函数，由装配方提供）。
   *
   * 为什么传进来而不是 import：结算要做"睡够了吗"的判断，那是精力模型的规矩，
   * 与记账无关；记账只负责"加减多少、什么时候落盘"。
   */
  settle(state: EvolutionStateDoc, at: string): EvolutionStateDoc
  /**
   * 被聊天耗尽而睡下：这一天的账要收（由装配方接上收账那条路）。
   * @param at - 睡下的时刻。
   * @param documents - 文档表（调用时已确认可用）。
   */
  onExhausted(at: string, documents: DocumentStore): void
}

/** 记账口。 */
export interface UsageTracker {
  /**
   * 认下一个助手消息 id；见过就返回 `false`（这次不记）。
   *
   * 会话被压缩或事件重放时若不认 id，历史用量会被再记一遍，TA的精力会凭空掉下去。
   * @param messageId - 消息 id（空串视为"没有 id"，照常记）。
   * @returns 没记过时为 `true`。
   */
  countOnce(messageId: string): boolean
  /**
   * 记一笔（攒着，三十秒合并一次落盘）。
   * @param weighted - 加权后的 token 数。
   * @param at - 这一刻。
   */
  bump(weighted: number, at: string): void
  /**
   * 立刻把攒着的消耗落成一次精力变化（醒来结算时用）。
   * @param at - 结算到哪一刻。
   */
  flush(at: string): Promise<void>
  /** 卸载：清掉挂着的定时器。 */
  dispose(): void
}

/**
 * 造一个记账口。
 * @param deps - 外部事实（见 {@link UsageTrackerDeps}）。
 * @returns 记账口。
 */
export function createUsageTracker(deps: UsageTrackerDeps): UsageTracker {
  let pendingTokens = 0
  const countedMessages = new Set<string>()
  let flushTimer: ReturnType<typeof setTimeout> | undefined

  const flush = async (at: string): Promise<void> => {
    if (pendingTokens <= 0) return
    const documents = deps.documents()
    if (documents === undefined) return
    const weighted = pendingTokens
    pendingTokens = 0
    const settled = deps.settle(readState(documents), at)
    const today = dayKeyOf(at, deps.timeZone())
    const tokensToday = tokensTodayOf(settled.tokensDayKey, today, settled.tokensToday) + weighted
    const energy = Math.max(0, settled.energy - drainPoints(weighted, tokensToday))
    const next = { ...settled, energy, energyAt: at, tokensToday, tokensDayKey: today }
    /**
     * 被聊天耗尽而睡下，同样要收账。
     *
     * 收账原来只挂在"醒来时判定睡下"那一条路上 —— 于是**你把TA聊到没力气**的时候，
     * 这一天就没有日记（真机风险，2026-11-24 审出来）。精力耗尽就是耗尽，不管怎么耗的。
     * 只在"从醒着变成睡着"的这一下触发（`shouldSleep` 自身已经要求之前没在睡）。
     */
    const sleepNow = shouldSleep(next)
    await updateState(documents, (current) => ({
      ...current,
      energy: next.energy,
      energyAt: next.energyAt,
      tokensToday: next.tokensToday,
      tokensDayKey: next.tokensDayKey,
      ...(sleepNow ? { sleepingSince: at } : {}),
    }))
    if (sleepNow) deps.onExhausted(at, documents)
  }

  const bump = (weighted: number, at: string): void => {
    if (!Number.isFinite(weighted) || weighted <= 0) return
    pendingTokens += weighted
    if (flushTimer !== undefined) return
    flushTimer = setTimeout(() => {
      flushTimer = undefined
      void flush(at).catch((error: unknown) => deps.log.warn('精力记账失败（这一次没记上）', error))
    }, FLUSH_DELAY_MS)
  }

  return {
    countOnce: (messageId) => {
      if (messageId === '') return true
      if (countedMessages.has(messageId)) return false
      countedMessages.add(messageId)
      if (countedMessages.size > COUNTED_LIMIT) {
        const oldest = countedMessages.values().next().value
        if (typeof oldest === 'string') countedMessages.delete(oldest)
      }
      return true
    },
    bump,
    flush,
    dispose: () => {
      if (flushTimer === undefined) return
      clearTimeout(flushTimer)
      flushTimer = undefined
    },
  }
}

