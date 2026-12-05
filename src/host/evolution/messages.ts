/**
 * 消息与事件上的**纯判断**：这条消息是谁说的、是不是我们的通道、这一轮要不要滤掉什么。
 *
 * 为什么单独一个文件：这些函数不碰任何装配期状态（没有 `runtime`、没有 `deps`），
 * 以前和 `installEvolution` 挤在同一个文件里，让"主循环"显得比实际更长。
 * 搬出来之后，`index.ts` 只剩装配与主循环；要验这些判据也不必把整个模块装起来。
 * @module humanity/evolution/messages
 */
import { WAKE_MARKER } from './constants.js'

/** 一条消息里模型能看到的所有文本（只取 text 块）。 */
export function textOf(message: unknown): string {
  const content = (message as { content?: unknown } | undefined)?.content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => {
      const candidate = block as { type?: unknown; text?: unknown }
      return candidate?.type === 'text' && typeof candidate.text === 'string' ? candidate.text : ''
    })
    .join('\n')
}

/**
 * 这条消息是不是"对方说的"。
 *
 * 为什么还要看 `source.kind`：同一轮里还会带上 DSH 的运行环境说明、时间注入、
 * 以及我们自己注入的人格/情绪段 —— 它们不是"对方说的"。把它们当对话收进去，
 * 日记就会开始复述系统的说明书。
 * @param message - 消息对象。
 * @returns 正文；不是用户消息时为空串。
 */
export function userSaidOf(message: unknown): string {
  const source = (message as { source?: { kind?: unknown } } | undefined)?.source
  if (source?.kind !== 'user') return ''
  return textOf(message)
}

/** 这条消息是不是"TA自己的时间"那一条（导出给测试：醒来判据写错会让你的提醒也算TA醒来）。 */
export function isWakeMessage(message: unknown): boolean {
  const source = (message as { source?: { kind?: unknown } } | undefined)?.source
  if (source?.kind !== 'schedule') return false
  return textOf(message).includes(WAKE_MARKER)
}

/**
 * 这条消息是不是调度器发来的（任何调度消息）。
 * @param message - 一条待发消息。
 * @returns 来源是 `schedule` 时为 `true`。
 */
export function isScheduleMessage(message: unknown): boolean {
  const source = (message as { source?: { kind?: unknown } } | undefined)?.source
  return source?.kind === 'schedule'
}

/**
 * 这一条调度消息是不是**我们自己发的那几种通道**（TA自己的时间 / 该写日记了 / 主动找你）。
 *
 * 为什么要认它：房间里要把"调度器的管理变更通知"滤掉（见 `withoutScheduleNoise`），
 * 但**不能连我们自己发的话一起滤**。真机 2026-11-26：日记提醒正是被这条过滤删掉的 ——
 * TA那一轮里只剩两条系统提醒，TA当然不知道自己该写日记。
 *
 * 认的是每种通道提示词的第一句（那几句是我们自己写的固定开头）。
 * @param message - 一条消息。
 * @returns 是我们的通道消息时为 `true`。
 */
export function isChannelMessage(message: unknown): boolean {
  const content = (message as { content?: unknown } | undefined)?.content
  if (!Array.isArray(content)) return false
  const text = content
    .map((block) => (block as { type?: unknown; text?: unknown }))
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => String(block.text))
    .join('\n')
  if (text === '') return false
  return [WAKE_MARKER, '[收账]', '[你主动找对方]'].some((marker) => text.includes(marker))
}

/**
 * 这一条是不是平台的"定时任务被改动过"通知。
 *
 * 它不该出现在任何人的对话里：那是机制在自言自语。真机 2026-11-27：插件改完卡片内容再投递，
 * 这条通知就被同一条路送进会话，TA那一轮读完还额外做了个小动作（以为有事发生）。
 * @param message - 一条消息。
 * @returns 是变更通知时为 `true`。
 */
export function isScheduleChangeNotice(message: unknown): boolean {
  const content = (message as { content?: unknown } | undefined)?.content
  if (!Array.isArray(content)) return false
  return content.some((block) => {
    const candidate = block as { type?: unknown; text?: unknown }
    return candidate?.type === 'text' && typeof candidate.text === 'string' && candidate.text.includes('[SCHEDULE CHANGE]')
  })
}

/**
 * 这条会话事件是不是"TA在别处忙着"。
 *
 * TA只有一个身体：正在跟你聊天时，房间的闹钟必须压着 —— 不能一边说话一边在房间里做事。
 *
 * ⚠️ **只看真实的对话事件**（`user/message` / `assistant/message`）。
 * 真机踩到：重启时 DSH 会重放一堆会话生命周期事件（`session`、`end-seed`、`inbox/spliced`…），
 * 把它们也算成"TA在忙"，闹钟一启动就被压住 —— TA当天第一次醒来直接没了。
 * @param type - 事件类型。
 * @param sessionId - 事件来自哪个会话。
 * @param roomSessionId - TA房间的会话 id。
 * @returns 会话不是房间、id 非空、且是真实对话事件时为 `true`。
 */
export function isBusySession(type: string, sessionId: string, roomSessionId: string): boolean {
  if (type !== 'user/message' && type !== 'assistant/message') return false
  return sessionId !== '' && sessionId !== roomSessionId
}

/**
 * TA的房间里只该出现"TA自己的时间"那一条调度消息。
 *
 * ### 为什么需要这道过滤（真机第一晚抓到的）
 *
 * 每次我们改任务（排下一次）时，DSH 会向相关会话推一条**管理变更通知**，并且它会被放进
 * **下一个模型步骤**。于是TA醒来后会看到一条"你的安排被人动了"的话 —— 真机里TA当场对此发表了感想
 * （"哦，是我自己那段时间的安排被人动了"）。那是机制漏进了TA的体验：TA不该知道"有人改了TA的日程"。
 *
 * 只在TA房间里滤：你自己的提醒消息也在同一个来源下，别的地方一条都不能动。
 * @param messages - 这一轮要发给模型的消息。
 * @param inRoom - 这一轮是不是发生在TA自己的房间里。
 * @returns 过滤后的消息（没东西可滤时原样返回同一个数组）。
 */
export function withoutScheduleNoise(messages: readonly unknown[], inRoom: boolean): readonly unknown[] {
  const kept = messages.filter((message) => {
    if (!isScheduleMessage(message)) return true
    // 我们自己发的通道消息（以及旧式唤醒）一直留着。
    if (isChannelMessage(message) || isWakeMessage(message)) return true
    // 平台的"任务被改动过"通知：哪儿都不要 —— 它是机制在自言自语，不是给谁看的。
    if (isScheduleChangeNotice(message)) return false
    // 其余调度消息：只在TA房间里滤（对方自己排的提醒在别的会话里要照常出现）。
    return !inRoom
  })
  return kept.length === messages.length ? messages : kept
}

/** TA上一次在自己房间里说过/做过的摘要（只留尾巴，够接上话就行）。 */
export function continuityOf(text: string, limit = 300): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean === '') return ''
  return clean.length <= limit ? clean : `…${clean.slice(-limit)}`
}

/**
 * 从一条工具结果里取出TA"看到的内容"。
 *
 * 形状不假设：`tool/result` 的载荷在不同工具下不一样，先看 `message` 的文本块，
 * 再退到常见的字符串字段，最后把结构化载荷串起来。取不到就返回空串（不猜）。
 * @param event - `session/event` 的一条事件。
 * @returns 可读文本（可能很长，调用方负责截断）。
 */
export function toolTextOf(event: unknown): string {
  const data = (event as { data?: Record<string, unknown> } | undefined)?.data
  if (data === undefined) return ''
  const fromMessage = textOf(data.message)
  if (fromMessage.trim() !== '') return fromMessage
  for (const key of ['result', 'content', 'output', 'text']) {
    const value = data[key]
    if (typeof value === 'string' && value.trim() !== '') return value
    if (value !== undefined) {
      try {
        const json = JSON.stringify(value)
        if (json !== undefined && json !== '{}') return json
      } catch {
        // 结构不可序列化：当作没有内容。
      }
    }
  }
  return ''
}
