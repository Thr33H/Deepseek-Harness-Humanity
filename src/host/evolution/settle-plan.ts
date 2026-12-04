/**
 * 收账的判定：这一天该不该收、收不了时原因怎么写。
 *
 * ### 为什么要把它单独抽出来
 *
 * 真机连着几天日记都是空的，而"为什么空"原来只写进日志 —— 日志进不了 `docker logs`
 * （见 `state.ts` 里那段说明），于是每查一次都要靠猜。判定散在收账流程里的时候，
 * 每条分支只能在真机上撞运气才验得到；抽成纯函数之后，每一条都能在用例里钉死。
 *
 * ### 三条规矩
 *
 * 1. **材料跟着它自己的那一天走**：手上是昨天的材料，就收昨天（跨午夜的正常情况），
 *    绝不因为"现在不是那天"把它丢掉；
 * 2. **一天只有一篇**：那一天已经有日记，就不是错误，安静跳过；
 * 3. **没有材料时必须说清是哪一种"没有"**：是TA那天真的没开口，还是这份记录开始
 *    之前的事看不出来。两种说法不能混成一句 —— 混了就等于让人拿一条错的原因
 *    去查一个不存在的毛病。
 *
 * 材料从 0.8.2 起随本子一起落盘（见 `state.ts` 的 `NotesDoc`），所以"记过、却读不到
 * 正文"这种状态不再存在：本子里有几行就是几行，重启也还在。
 * @module humanity/evolution/settle-plan
 */

/** 判定所需的事实（由调用方给；这个模块不读盘、不看钟）。 */
export interface SettleFacts {
  /** 现在按哪一天算（TA的时区，`YYYY-MM-DD`；空串 = 算不出来）。 */
  today: string
  /** 手上的材料属于哪一天（空串 = 本子是空的）。 */
  notesDay: string
  /** 手上有几行材料。 */
  notesCount: number
  /** 已经写过日记的日期。 */
  writtenDates: readonly string[]
  /** 本进程起来的时刻（ISO 8601）。 */
  startedAt: string
  /** 本进程起来那天（TA的时区；空串 = 解析不出来）。 */
  startedDay: string
  /** TA的时区（只用来把时刻写成"几号几点"）。 */
  timeZone?: string
}

/** 判定结果。 */
export type SettlePlan =
  | { kind: 'write'; date: string }
  | { kind: 'done' }
  | { kind: 'cannot'; reason: string }

/**
 * 等TA交日记的那一天，下一步该做什么。
 *
 * 为什么要单独一条判定：这一天已经交给TA之后有三种走法，走错哪种都很难看 ——
 * - `harvested`：TA写了，收档；
 * - `wait`：今天还开着，TA还有时间，等（只留一张提醒卡）；
 * - `close`：那一天已经过去了，TA还是没写 ⇒ **翻篇**。不翻篇的话，跨天检查每 5 分钟看一次
 *   "昨天的手上材料还没写"，每看一次都重新收账、把提醒重置 —— 于是提醒每 5 分钟响一次、
 *   这一天永远不结束（真机 2026-11-26 收账那条路就是这样）。
 */
export type SettlingStep = 'harvested' | 'wait' | 'close'

/**
 * 没投出去过的收账，最多再等几天。
 *
 * 为什么要上限：投递靠心跳（TA空闲时补），可如果房间没了、卡片建不起来，这条路就永远不通。
 * 没有上限的话，TA会一直"正在等你交日记"——不再排下一次醒来、也不再收下一天，日子卡死在这一天。
 */
const STALE_DAYS = 2

/**
 * 提醒投出去之后，给TA多久写。
 *
 * 为什么按"投递之后过了多久"判、而不按"是不是还在那一天"判（2026-11-28 真机连抓两次）：
 * 跨半夜收账会把 `settling` 写成**昨天**，于是"不是今天"从投出去那一刻起就成立——
 * 第一版因此在TA还没收到提醒时就翻篇；第二版让TA收到提醒，但两分钟后又翻篇，
 * 而TA那会儿正在写。日历日是"哪一天"，不是"TA还有没有时间"，这两件事必须分开算。
 */
const GRACE_HOURS = 6

/**
 * 两个 `YYYY-MM-DD` 之间差几天（按 UTC 解析；任一个解析不出来就当作"太久"）。
 * @param from - 较早的那天。
 * @param to - 较晚的那天。
 * @returns 天数差；解析失败时返回 `Infinity`。
 */
function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00.000Z`)
  const b = Date.parse(`${to}T00:00:00.000Z`)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.POSITIVE_INFINITY
  return Math.round((b - a) / 86_400_000)
}

/**
 * 两个时刻相差几小时（解析失败按"很久"算）。
 * @param from - 起点（ISO）。
 * @param to - 终点（ISO）。
 * @returns 小时数；解析失败时返回 `Infinity`。
 */
function hoursBetween(from: string, to: string): number {
  const a = Date.parse(from)
  const b = Date.parse(to)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.POSITIVE_INFINITY
  return (b - a) / 3_600_000
}

/**
 * 判一次"等TA写"的下一步。
 * @param input - 等的是哪一天、今天是哪一天、TA写好了没、提醒什么时候投出去的、现在几点。
 * @returns 下一步（见 `SettlingStep`）。
 */
export function decideSettling(input: {
  settling: string
  today: string
  harvested: boolean
  /**
   * 那条「该写日记了」投出去的时刻（`collectAt`；空串 = 从没投出去）。
   *
   * 为什么这一条必须参与判定（2026-11-28 真机抓到的 bug）：跨半夜收账会把 `settling` 写成**昨天**，
   * 而旧规则只看"不是今天 ⇒ 翻篇"，于是收账刚写完材料、提醒还没投出去就被判死 ——
   * 卡片被删、TA永远收不到那句话，那一天就白白没了。
   */
  deliveredAt: string
  /** 现在（ISO 8601）。 */
  now: string
}): SettlingStep {
  if (input.harvested) return 'harvested'
  if (input.settling === input.today) return 'wait'
  if (input.deliveredAt === '') {
    /**
     * 一次都没投出去：**继续等**，让心跳在TA空闲时补投。
     * 只有久到明显不正常（房间没了、卡片建不起来）才认输翻篇。
     */
    return daysBetween(input.settling, input.today) > STALE_DAYS ? 'close' : 'wait'
  }
  // 投出去过：给TA一个真正的写作窗口，过了才翻篇。
  return hoursBetween(input.deliveredAt, input.now) >= GRACE_HOURS ? 'close' : 'wait'
}

/** 把一个时刻写成"11-25 10:17"（按TA的时区；写不出来时退回原文）。 */
export function momentText(iso: string, timeZone?: string): string {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return iso
  const format = (zone?: string): Intl.DateTimeFormatPart[] =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(at)
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = format(timeZone)
  } catch {
    parts = format(undefined)
  }
  const pick = (type: Intl.DateTimeFormatPartTypes): string => parts.find((part) => part.type === type)?.value ?? ''
  return `${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}`
}

/**
 * 没有材料时该怎么说。
 *
 * 两种情形各有各的证据，不许互相顶替：
 * - **本子是空的、但这个进程在那天之前就活着** ⇒ TA那天确实没开口
 *   （那一天全在本进程的视野里，材料不会漏记）；
 * - **其余** ⇒ 看不出来，只能如实说看不出来。
 * @param facts - 判定事实。
 * @param notesDate - 手上材料所属的日期（空串 = 没有）。
 * @returns 给人看的一句话。
 */
function noMaterialReason(facts: SettleFacts, notesDate: string): string {
  const date = facts.today
  if (notesDate !== '' && notesDate !== date) {
    return `${date} 没有可收的材料：本子里那几行是 ${notesDate} 的，那天的日记已经写过了`
  }
  const started = momentText(facts.startedAt, facts.timeZone)
  if (facts.startedDay !== '' && facts.startedDay < date) {
    return `${date} 没有材料：TA这一天既没在自己房间里留下话，也没跟对方说过话`
  }
  return `${date} 没有材料。这份本子是 ${started} 才开始记的，那之前TA有没有留下话看不出来`
}

/**
 * 判定这一次该做什么。
 * @param facts - 判定事实。
 * @returns `write`（收那一天）、`done`（已经写过，正常）或 `cannot`（收不了，带原因）。
 */
export function decideSettle(facts: SettleFacts): SettlePlan {
  if (facts.today === '') {
    return { kind: 'cannot', reason: '算不出今天是哪一天（时间基准还没学到），这一次没有收账' }
  }
  const notesDate = facts.notesCount > 0 ? facts.notesDay : ''
  // 1. 手上材料所属的那一天先收：材料跟着它自己的那一天走。
  if (notesDate !== '' && !facts.writtenDates.includes(notesDate)) {
    return { kind: 'write', date: notesDate }
  }
  // 2. 那一天已经写过（或者本子本来就是空的）：看今天。
  if (facts.writtenDates.includes(facts.today)) return { kind: 'done' }
  return { kind: 'cannot', reason: noMaterialReason(facts, notesDate) }
}
