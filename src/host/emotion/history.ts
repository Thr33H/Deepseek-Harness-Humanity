/**
 * 情绪的时间线：TA心里**波动**的记录（用户 2026-11-29 要"看出起伏"）。
 *
 * ### 为什么需要它
 *
 * 情绪状态只存"此刻"一份。它一直在被结算（衰减）、被评估（叠加），但**过去的每一刻都不留**。
 * 于是界面最多能画一根当下的横条，画不出"这几小时是怎么上下走的"。
 *
 * ### 采样的两条规矩
 *
 * 1. **值变了就记一笔** —— 波动永远是变化造成的，只按固定间隔记会漏掉真正的尖峰；
 * 2. **没变也每 30 分钟补一笔** —— 否则安静几小时之后时间轴上会出现一段空白，
 *    画出来的线会把"一直很平静"读成"不知道这段时间发生了什么"。
 *
 * 只留最近 24 小时、最多 120 个点：这份数据每轮都要随投影下发，不能无限长。
 * @module humanity/emotion/history
 */
import {
  EMOTION_KINDS,
  EMOTION_MAX,
  EMOTION_TARGETS,
  type EmotionKind,
  type EmotionTarget,
} from './constants.js'
import type { EmotionState } from './types.js'

/** 文档表里的键。 */
export const EMOTION_HISTORY_KEY = 'humanity-emotion-history'

/**
 * 一个采样点里有多少个槽：**种类 × 对象**。
 *
 * 为什么不能只按种类记：同一种情绪冲谁是完全不同的两件事（对对方冒火 / 对自己懊恼 /
 * 被一件事气到），只按种类记会让"信任"和"对TA信任"画出**同一条线**（真机上用户
 * 2026-11-29 当场发现两条曲线一模一样）。
 */
export const HISTORY_SLOT_COUNT = EMOTION_KINDS.length * EMOTION_TARGETS.length

/**
 * 「某种情绪冲着谁」落在第几个槽。
 *
 * 下标规则：`种类下标 × 对象数 + 对象下标`，两端都按常量顺序（改顺序就会读错位）。
 * @param kind - 情绪种类。
 * @param target - 冲谁。
 * @returns 槽位下标；不认识时给 -1（调用方跳过）。
 */
export function historySlotOf(kind: string, target: string): number {
  const kindAt = EMOTION_KINDS.indexOf(kind as EmotionKind)
  const targetAt = EMOTION_TARGETS.indexOf(target as EmotionTarget)
  if (kindAt < 0 || targetAt < 0) return -1
  return kindAt * EMOTION_TARGETS.length + targetAt
}

/**
 * 定时器的**检查**间隔：1 分钟。
 *
 * 靠它保证"每个 12 分钟的格子至少被看一眼" —— 状态没变时调用方不会写盘，
 * 所以每分钟看一眼的代价只是一次内存比较。
 *
 * 为什么不直接每 12 分钟触发一次：那样重装、重启之后要等十几分钟才出现第一个点，
 * 用户打开看到的是一条空曲线，会以为坏了。
 */
export const SAMPLE_TICK_MS = 60 * 1000

/** 时间窗口：24 小时。 */
export const HISTORY_WINDOW_MS = 24 * 60 * 60 * 1000

/** 最多保留几个点 = 一天的格子数（每格 12 分钟）。 */
export const HISTORY_MAX_POINTS = 120

/**
 * 一格多宽（12 分钟）。
 *
 * 为什么要分格而不是"变一次记一个"：那样短时间内的密集变化会把 120 个点全占满，
 * 曲线上只剩最近十几分钟 —— 点数没爆，**时间跨度却缩水了**（用户 2026-11-29 问到这一点）。
 * 分格之后无论TA变化多密，这张图永远覆盖"最近 24 小时"。
 */
export const HISTORY_BUCKET_MS = Math.floor(HISTORY_WINDOW_MS / HISTORY_MAX_POINTS)

/**
 * 某一时刻落在哪一格（格子的起点，毫秒）。
 * @param timeMs - 时刻（毫秒）。
 * @returns 格子起点的毫秒数。
 */
export function bucketStartOf(timeMs: number): number {
  return Math.floor(timeMs / HISTORY_BUCKET_MS) * HISTORY_BUCKET_MS
}

/** 一个采样点。 */
export interface HistoryPoint {
  /** 采样时刻（ISO 8601）。 */
  at: string
  /**
   * 八种情绪的强度，顺序与 `EMOTION_KINDS` **严格一致**。
   *
   * 为什么用数组而不是对象：这是每轮都要下发的高频数据，`{joy:3,trust:1,…}` 的键名
   * 会把体积翻几倍；数组顺序固定，前端按下标取即可。
   */
  values: number[]
}

/** 整份记录。 */
export interface EmotionHistoryDoc {
  points: HistoryPoint[]
}

/** 空记录。 */
export function emptyHistory(): EmotionHistoryDoc {
  return { points: [] }
}

/** 时刻串 → 毫秒（解析不出来给 0）。 */
function timeOf(iso: string): number {
  const at = Date.parse(iso)
  return Number.isFinite(at) ? at : 0
}

/**
 * 从当前状态取一个采样点。
 *
 * 每个「种类 × 对象」都有自己的槽；没有出现的组合记 0（那表示"此刻没有这种情绪"，
 * 与"没记过"不同 —— 曲线要能画出"它一直是 0"）。
 * @param state - 当前情绪状态。
 * @param at - 采样时刻（ISO 8601）。
 * @returns 采样点。
 */
export function sampleOf(state: EmotionState, at: string): HistoryPoint {
  const values: number[] = new Array<number>(HISTORY_SLOT_COUNT).fill(0)
  for (const charge of state.charges) {
    const slot = historySlotOf(charge.kind, charge.target)
    if (slot < 0) continue
    const value = Math.max(0, Math.min(EMOTION_MAX, Math.round(charge.intensity)))
    // 同一个槽理论上只有一条；真出现两条时取强的（与界面"取最强"的口径一致）。
    if (value > (values[slot] ?? 0)) values[slot] = value
  }
  return { at, values }
}

/**
 * 把新采样并进记录（按格子归并）。
 *
 * 三条规则：
 * 1. **先丢出窗外的**（超过 24 小时的点）；
 * 2. **同格取最大值** —— 一格之内先冲到 80 再落回 0 时保留 80：情绪高峰是关键信息，
 *    宁可略微高估，也不要让"今天下午TA炸过一次"从图上消失；
 * 3. **格子时刻对齐到格起点**，这样横轴能按真实时间定位（见页面里的 `Sparkline`）。
 *
 * @param doc - 现有记录。
 * @param point - 这次的采样点。
 * @param now - 现在（毫秒）。
 * @returns 新记录；**什么都不用改时原样返回**（调用方据此决定要不要落盘）。
 */
export function appendHistory(doc: EmotionHistoryDoc, point: HistoryPoint, now: number): EmotionHistoryDoc {
  const kept = doc.points.filter((entry) => now - timeOf(entry.at) <= HISTORY_WINDOW_MS)
  const bucket = new Date(bucketStartOf(timeOf(point.at))).toISOString()
  const index = kept.findIndex((entry) => timeOf(entry.at) === timeOf(bucket))
  if (index >= 0) {
    const existing = kept[index]
    if (existing === undefined) return doc
    // 同格：逐槽取最大；一点没变就不写盘（定时器每分钟都会来一次，不能每次都写）。
    const merged = existing.values.map((value, slot) => Math.max(value, point.values[slot] ?? 0))
    if (merged.every((value, slot) => value === existing.values[slot])) {
      return kept.length === doc.points.length ? doc : { points: kept }
    }
    kept[index] = { at: existing.at, values: merged }
  } else {
    kept.push({ at: bucket, values: point.values })
    kept.sort((left, right) => timeOf(left.at) - timeOf(right.at))
  }
  return { points: kept.slice(-HISTORY_MAX_POINTS) }
}

/**
 * 把存储里读到的原始值收窄成记录（形状不对就当空，绝不抛）。
 * @param value - 文档表里读到的值。
 * @returns 可用的记录。
 */
export function asHistory(value: unknown): EmotionHistoryDoc {
  const raw = (value ?? {}) as Record<string, unknown>
  const points = Array.isArray(raw.points) ? raw.points : []
  return {
    points: points
      .map((entry) => {
        const item = (entry ?? {}) as Record<string, unknown>
        const at = typeof item.at === 'string' ? item.at : ''
        const values = Array.isArray(item.values) ? item.values : []
        // 槽数对不上就整条丢掉：0.10.25 之前存的是 8 槽（只按种类），混着读会让曲线错位。
        if (at === '' || values.length !== HISTORY_SLOT_COUNT) return undefined
        return {
          at,
          values: values.map((value) => {
            const number = typeof value === 'number' && Number.isFinite(value) ? value : 0
            return Math.max(0, Math.min(EMOTION_MAX, Math.round(number)))
          }),
        }
      })
      .filter((entry): entry is HistoryPoint => entry !== undefined),
  }
}
