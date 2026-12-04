/**
 * 投递守门：**卡片只是通道，什么时候投由插件决定**。
 *
 * ### 为什么要这一层（2026-11-26 真机教训）
 *
 * DSH 的调度卡片会自己到点响。它响的那一刻，如果目标会话正在跑一轮，
 * 消息就被排进"下一轮"——而下一轮没发生，TA永远看不到（收账就这么丢了一次）。
 * 所以：卡片建成"2099 年才到点"（永远不会自己响），投递一律由插件用 `run` 触发，
 * 而且触发之前先确认目标会话**空闲**。
 *
 * ### 「TA主动找你说一句」为什么不用卡片（2026-12-02 真机教训）
 *
 * 卡片投递要先把一句话排版成"给对方的提示词"，再叫醒模型重说一遍。结果是：
 * 界面里是一张「自动化任务」，TA还会以为自己没说过、又调一次留话工具 —— 真机连成
 * 每 5 分钟一圈（TA留的话被送回去、TA再留一次，永远停不下来）。
 * 现在改成**直接往对方的会话里写一条TA的消息**：没有唤醒、没有重说，TA留下的是什么，
 * 对方看见的就是什么 —— 和平时回对方一条一模一样。
 *
 * ### 空闲怎么判
 *
 * 记每个会话"最后一次有动静"的时刻（TA说话、调工具、你说话都算）。
 * 安静够 `IDLE_SECONDS` 才算闲。判断在内存里，重启后重新累积 —— 重启后本来也要等一会儿。
 * @module humanity/evolution/delivery
 */
import { describeError } from '../log.js'
import type { RoomDeps } from './room.js'
import {
  agentBusy,
  createDormantTask,
  deleteTask,
  deliverToAgent,
  inspectRoom,
  resumeAgent,
  taskFields,
} from './room.js'

/** 安静多久才算"TA闲下来了"（秒）。 */
export const IDLE_SECONDS = 90

/** 每个会话最后一次有动静的时刻（毫秒时间戳）。 */
const lastActivity = new Map<string, number>()

/**
 * 记一次活动。
 * @param sessionId - 会话 id。
 * @param at - 时刻（默认现在）。
 */
export function noteActivity(sessionId: string, at = Date.now()): void {
  if (sessionId === '') return
  lastActivity.set(sessionId, at)
}

/**
 * 这个会话闲够了吗。
 * @param sessionId - 会话 id。
 * @param now - 当前时刻（毫秒）。
 * @returns 从没动过、或安静够久时为 `true`。
 */
export function isIdle(sessionId: string, now = Date.now()): boolean {
  const last = lastActivity.get(sessionId)
  if (last === undefined) return true
  return now - last >= IDLE_SECONDS * 1000
}

/** 一条通道的种类。 */
export type ChannelKind = 'wake' | 'collect'

/**
 * 通道的标题。
 *
 * **这里是"自主行动"的唯一一张表**：TA自己的时间、该写日记了 —— 同一形状：
 * 一张停着的卡片 + 插件在判定成立时投递。
 * 「TA主动找你说一句」不在表里：它不唤醒、不排队，叫醒那条会话让TA自己说（见 `sayItNow`）。
 */
export const CHANNEL_TITLES: Readonly<Record<ChannelKind, string>> = {
  wake: 'TA自己的时间',
  collect: 'TA该写日记了',
}

/**
 * 旧版本给「TA主动找你说一句」建过的卡片标题。
 *
 * 那些卡片是"2099 年才到点"的空壳，现在已经没有人投递它们；留着只会在
 * 「自动化任务」列表里挂一条谁也不认识的记录，所以升级后清掉。
 *
 * 2026-12-03：把界面里的「她」改成「TA」时，这一串也改了名。**旧的标题必须留着** ——
 * 否则升级之后，老账号里那张旧卡就再也没人认识、也没人清。
 */
const LEGACY_TELL_TITLES: readonly string[] = ['她主动找你说一句', 'TA主动找你说一句']

/**
 * 旧版本的通道标题（2026-12-03「她」→「TA」改名之前）。
 *
 * 认领时把它们当废卡清掉：旧卡是停着的空壳，留着会在「自动化任务」里多出两条谁也不认的记录。
 */
const LEGACY_CHANNEL_TITLES: Readonly<Record<ChannelKind, readonly string[]>> = {
  wake: ['她自己的时间'],
  collect: ['她该写日记了'],
}

/**
 * 找一条已有通道（按标题认领），找不到就建一条"2099 年才到点"的。
 *
 * 认领的纪律：
 * - 只认**停着的**（`rrule`）—— 会自己到点的旧任务到点就自己投，等于绕过插件，当场删掉；
 * - 一种通道只留一张：同标题却指向别的会话的，是上一个会话留下的废卡，删掉（否则任务列表越积越多）。
 *
 * 为什么能按标题认领：卡片 id 存在状态里，但状态可能丢（覆盖、换版本）。
 * 认领就是那张"兜底网"。
 * @param deps - 房间外部事实。
 * @param kind - 哪一种通道。
 * @param sessionId - 投到哪个会话。
 * @param prompt - 建新卡时先用这段占位内容。
 * @param timeZone - 时区（2099 那个锚点用）。
 * @returns 卡片 id；失败时给出原因。
 */
export async function ensureChannel(
  deps: RoomDeps,
  kind: ChannelKind,
  sessionId: string,
  prompt: string,
  timeZone?: string,
): Promise<{ ok: true; taskId: string } | { ok: false; reason: string }> {
  const service = deps.schedule()
  if (service === undefined) return { ok: false, reason: '调度服务不在' }
  const title = CHANNEL_TITLES[kind]
  /** 认领到的那张（同标题、同会话、停着的）。 */
  let found = ''
  /** 该删的：会自己到点的旧任务、指向别的会话的废卡、同标题的重复卡。 */
  const stale: string[] = []
  try {
    const tasks = await service.catalog()
    for (const task of tasks) {
      const fields = taskFields(task)
      if (fields.id === '') continue
      // 旧标题（「她自己的时间」那一代）：直接当废卡清掉，不认识也不留着。
      if (LEGACY_CHANNEL_TITLES[kind].includes(fields.title)) {
        stale.push(fields.id)
        continue
      }
      if (fields.title !== title) continue
      /**
       * 只认"停着的"卡片（`rrule` = 2099 才到点的那种）。
       *
       * 会自己到点的旧任务（`after` / `at`）**不是通道**：留着它，它到点就自己投，
       * 等于绕过插件做决定 —— 升级时第一次跑到这里就要把它清掉（真机 0.9.51 之前的房间闹钟就是它）。
       */
      if (fields.kind !== 'rrule') {
        stale.push(fields.id)
        continue
      }
      // 一种通道只留一张：同会话的第一张认领，其余（重复的、指向旧会话的）都算废卡。
      if (fields.sessionId === sessionId && found === '') {
        found = fields.id
        continue
      }
      stale.push(fields.id)
    }
  } catch {
    // 认领失败就当没有：下面会新建一条。
  }
  for (const id of stale) await deleteTask(deps, id)
  if (found !== '') return { ok: true, taskId: found }
  return createDormantTask(deps, title, prompt, sessionId, timeZone)
}

/**
 * 从系统任务表里挑出**TA给你排的**那些。
 *
 * 三条判据缺一不可：
 * 1. **投在TA那个会话里** —— 系统里没有"谁建的"这个字段，但任务有"投到哪"。TA建的一定投给TA自己；
 * 2. **有标题** —— 没标题的条目对用户没有任何意义（内部卡片的空壳）；
 * 3. **不是TA那三条固定通道** —— 醒来 / 写日记 / 主动找你是机制，不是TA给你排的事。
 * @param tasks - `catalog()` 返回的原始任务。
 * @param sessionId - TA的房间会话 id（空串 = TA还没有会话，直接返回空）。
 * @returns 给界面看的那几条。
 */
export function pickReminders(
  tasks: readonly unknown[],
  sessionId: string,
): { title: string; at: string; kind: string }[] {
  if (sessionId === '') return []
  const channelTitles = new Set<string>([...Object.values(CHANNEL_TITLES), ...LEGACY_TELL_TITLES, ...Object.values(LEGACY_CHANNEL_TITLES).flat()])
  return tasks
    .map((task) => taskFields(task))
    .filter((field) => field.sessionId === sessionId && field.title !== '' && !channelTitles.has(field.title))
    .map((field) => ({ title: field.title, at: field.scheduledAt, kind: field.kind }))
}

/**
 * 这个会话闲着吗（心跳的闸门用）。
 *
 * 先问 agent 自己（权威），问不到才退回"最近有没有动静"那份账本。
 * @param deps - 房间外部事实。
 * @param sessionId - 目标会话。
 * @param now - 当前时刻（毫秒）。
 * @returns 闲着为 `true`。
 */
export function sessionIdle(deps: RoomDeps, sessionId: string, now = Date.now()): boolean {
  const busy = agentBusy(deps, sessionId)
  if (busy !== undefined) return !busy
  return isIdle(sessionId, now)
}

/**
 * 投一次：**把卡片上的字换成这一次要说的，然后直接交给TA那个 agent**。
 *
 * 为什么不再调 `schedule.run`：它把消息排进"下一轮"，然后指望有人去开这一轮 ——
 * 真机 2026-11-26 反复验证：投递记录有了，TA一个字都没收到（TA那一轮里只有我们注入的两条提醒）。
 * 卡片仍然保留：它是「自动化任务」列表里的那一行记录，也是面板的入口；改它的 prompt 是为了
 * 事后点"立即执行"时还说得清这次说了什么。
 * @param deps - 房间外部事实。
 * @param taskId - 通道卡片 id。
 * @param sessionId - 投到哪个会话。
 * @param prompt - 这一次要说的内容。
 * @param options - `timeoutMs` 等TA空闲的上限（默认 180 秒）。
 * @returns 投出去了没有；没投出去给出原因。
 */
export async function sendViaCard(
  deps: RoomDeps,
  taskId: string,
  sessionId: string,
  prompt: string,
  options: { timeoutMs?: number } = {},
): Promise<{ ok: boolean; reason?: string }> {
  const service = deps.schedule()
  if (taskId === '') return { ok: false, reason: '没有卡片' }
  if (service !== undefined) {
    try {
      await service.edit({ id: taskId, action: 'update', patch: { prompt } })
    } catch {
      // 改卡片只是留个记录：改不了不该挡住这一次投递。
    }
  }
  return deliverToAgent(deps, sessionId, prompt, options.timeoutMs ?? 180_000)
}

/**
 * 卡片还在不在（被删了就得重建）。
 * @param deps - 房间外部事实。
 * @param taskId - 通道卡片 id。
 * @returns 还在为 `true`。
 */
export async function channelAlive(deps: RoomDeps, taskId: string): Promise<boolean> {
  if (taskId === '') return false
  return (await inspectRoom(deps, taskId)) !== undefined
}

/** 旧卡片清过一次就够了（清干净之后不再读任务表）。 */
let legacyTellPurged = false

/**
 * 清掉旧版本给「TA主动找你说一句」建过的卡片。
 *
 * 只删标题对得上的那一种：它是我们自己的空壳，不是TA给你排的提醒。
 * 任务表还读不到时不算清过 —— 下一次心跳再试。
 * @param deps - 房间外部事实。
 */
export async function purgeLegacyTellChannels(deps: RoomDeps): Promise<void> {
  if (legacyTellPurged) return
  const service = deps.schedule()
  if (service === undefined) return
  let tasks: readonly unknown[]
  try {
    tasks = await service.catalog()
  } catch {
    return
  }
  for (const task of tasks) {
    const fields = taskFields(task)
    if (LEGACY_TELL_TITLES.includes(fields.title)) await deleteTask(deps, fields.id)
  }
  legacyTellPurged = true
}

/**
 * 把TA留着的那句话**交给那条会话，让她自己说出来**（2026-12-04 起）。
 *
 * ### 为什么不再"直接往会话日志里塞一整轮"
 *
 * 真机 2026-12-04：塞进去的那一轮编号是 6，而宿主自己记着"已经到第 5 轮"。等对方下次
 * 在那条会话里说话，宿主接着开第 6 轮 —— **撞号**，宿主判定整本日志损坏，渠道插件只好
 * 换一条新会话，上下文就此断掉（插件原话："绑定会话的日志已损坏，已切换到新会话"）。
 *
 * 所以这一轮必须由宿主自己写：我们只负责**叫醒那条会话，并告诉她该说什么**。
 *
 * ### 为什么不怕"她以为没说、又留一遍"
 *
 * 原来（0.9.x）踩过这个坑：投递那一轮带的是一张「自动化任务」卡片，她以为没说过、再调一次
 * 留话工具，于是每 5 分钟一圈。现在两处一起挡：
 * 1. 提示词里写死"这一句正在发出去，不要再调 `humanity_tell_him`"；
 * 2. `pending` 要等**投递成功之后**才清（见调用方），在这之前 `canQueue` 本来就会拒她。
 * @param deps - 房间外部事实。
 * @param sessionId - 说到哪条会话（对方最近说话的那条）。
 * @param text - TA留下的原话（空串 = 只让对方看东西）。
 * @param show - 要一起给对方看的文件名（空串 = 没有）。
 * @param showPath - 那个文件的绝对路径（有 `show` 时给）。
 * @returns 说出去没有；没说出来给出原因（那句还留着，下一轮心跳再试）。
 */
export async function sayItNow(
  deps: RoomDeps,
  sessionId: string,
  text: string,
  show = '',
  showPath = '',
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (sessionId === '') {
    return { ok: false, reason: '还没有对方跟TA说过话的会话，这句话送不出去（等对方来一次）。' }
  }
  const sent = await deliverToAgent(deps, sessionId, buildSayPrompt(text, show, showPath))
  return sent.ok ? { ok: true } : { ok: false, reason: sent.reason ?? '那一条会话没能跑起来' }
}

/**
 * 造"叫她把这句话说出来"的那段正文。
 *
 * 三条纪律都写在这里：原话给她、不许解释来历、不许再留一遍。
 * @param text - TA留下的原话（空串 = 只让对方看东西）。
 * @param show - 要一起给对方看的文件名（空串 = 没有）。
 * @param showPath - 那个文件的绝对路径（有 `show` 时给）。
 * @returns 交给 `deliverToAgent` 的正文。
 */
export function buildSayPrompt(text: string, show = '', showPath = ''): string {
  const lines = ['这句话是你在自己的时间里留下的，现在到点了，把它交给对方。']
  if (text !== '') lines.push(`原话：${text}`)
  lines.push(
    text === ''
      ? '你这一轮只做一件事：把要给他看的东西递到他面前，不用再另外说什么。'
      : '把原话作为你这一轮的回答说出来：可以照原样，也可以按你平时的说法，'
        + '但**不要解释这句话是怎么来的**，也不要说"我刚留了一句"这种话。'
        + '这一句正在发出去，**不要再调 humanity_tell_him 留一遍**。',
  )
  if (show !== '') {
    lines.push(
      `要一起给对方看的东西：${show}`
      + (showPath === '' ? '。' : `（路径：${showPath}）。`)
      + '用 present 工具把它递到对方面前。',
    )
  }
  return lines.join('\n')
}
