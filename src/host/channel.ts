/**
 * 渠道：把她的一句话交给**已接入的聊天渠道**（微信 / QQ / 飞书 …）。
 *
 * ### 这一层为什么必须单独存在
 *
 * "怎么把话交给渠道"每个插件都不一样（2026-12-04 实测了两个）：
 *
 * - `dsh-wechat`：**没有发送接口**。写进它绑定的那条会话，它自己监听到就转发 ——
 *   对我们来说这一步是**空操作**，再发一次就重复了；
 * - `dsh-im`：**不转发人为追加的消息**（它只认真实跑过的轮次，真机日志见 2026-12-04），
 *   但它公开了 `send(botId, targetId, text)`，还能用 `describeConversation(sessionId)`
 *   问出"这条会话绑在哪个聊天"。
 *
 * 所以差异必须**关在这里**：上层只问一件事 ——
 * 「这段文字，交给 `sessionId` 绑定的那个聊天」。装的是哪个插件、有没有装，上层不需要知道。
 * 哪天出现第三种插件，只加一个分支，投递主线一个字不用改。
 *
 * ### 现在只认 `dshIm`
 *
 * 探测方式是宿主上有没有 `dshIm` 这个服务（结构读取，不 import 它的包）。
 * 没有 = 没装需要额外喊一声的渠道（或装了那种"写会话就等于发了"的），
 * 两种情况上层都当作**已经送达**——那正是它们的真实行为。
 * @module humanity/channel
 */
import type { Context } from '@deepseek-ai/cordis'

import type { Log } from './log.js'

/**
 * `dsh-im` 公开服务里我们用到的那几格（结构读取，不固化它的完整类型）。
 *
 * 出处：`@xmanrui/dsh-im` 的 `ctx.provide('dshIm', …)`；HTTP 与 RPC 是同一套能力的另两个入口。
 */
interface DshImLike {
  /** 这条会话绑在哪个聊天上；没绑定时为 `undefined`。 */
  describeConversation(sessionId: string): Promise<
    { botId?: unknown; channel?: unknown; conversationKey?: unknown } | undefined
  >
  /** 某个机器人下已保存的投递目标。 */
  listTargets(botId: string): Promise<readonly { targetId?: unknown }[]>
  /** 发一段文字到一个已保存的目标。 */
  send(botId: string, targetId: string, text: string): Promise<{ sent?: unknown } | undefined>
}

/** 交出去的结果。 */
export interface ChannelOutcome {
  /** 渠道接受了没有（没有渠道可用时按"没什么可做的"算成功）。 */
  ok: boolean
  /** 没接住时的人话原因。 */
  reason?: string
}

/** 渠道句柄。 */
export interface Channel {
  /**
   * 现在有没有**需要我们额外喊一声**的渠道。
   *
   * `false` 有两种情况，上层都不必再做任何事：没装渠道插件；或者装的是
   * "写进会话它就自己转发"那种（`dsh-wechat`）。
   */
  active(): boolean
  /**
   * 把这段文字发到 `sessionId` 绑定的那个聊天。
   * @param sessionId - 她说话的会话。
   * @param text - 要发出去的文字（只支持纯文本）。
   * @returns 交出去的结果。
   */
  deliver(sessionId: string, text: string): Promise<ChannelOutcome>
}

/** 一条文字最多带多少字（防止把一整篇日记当成一句话推过去）。 */
const MAX_CHARS = 2000

/**
 * 装渠道。
 * @param ctx - 本插件的上下文。
 * @param log - 日志门面。
 * @returns 渠道句柄。
 */
export function installChannel(ctx: Context, log: Log): Channel {
  let service: DshImLike | undefined

  /**
   * 软依赖：没装 `dsh-im` 时这个回调永远不会被调用，插件其余部分照常。
   * 服务摘除时清掉句柄，避免拿着一个已经死了的服务去发消息。
   */
  ctx.inject(['dshIm'], (sctx) => {
    const found = (sctx as unknown as { dshIm?: DshImLike }).dshIm
    if (found === undefined) return
    service = found
    log.info('渠道：检测到 dsh-im，她的话会额外发到会话绑定的聊天')
    return () => {
      service = undefined
    }
  })

  return {
    active: () => service !== undefined,

    async deliver(sessionId: string, text: string): Promise<ChannelOutcome> {
      const im = service
      // 没有渠道服务：写进会话就是终点（或者本来就没有渠道可发）。不算失败。
      if (im === undefined) return { ok: true }
      const body = text.trim()
      if (body === '') return { ok: false, reason: '这一句没有文字，渠道只能发文字' }
      if (body.length > MAX_CHARS) return { ok: false, reason: `这句太长（超过 ${MAX_CHARS} 字），渠道没发` }

      try {
        const conversation = await im.describeConversation(sessionId)
        const botId = typeof conversation?.botId === 'string' ? conversation.botId : ''
        if (botId === '') {
          return { ok: false, reason: '这条会话没有绑定任何聊天，所以只留在网页里' }
        }
        const targets = (await im.listTargets(botId)).map((one) =>
          typeof one.targetId === 'string' ? one.targetId : '',
        ).filter((one) => one !== '')
        /**
         * 目标怎么选。
         *
         * `send` 只收「已保存的目标」，而不是平台原生路由 —— 所以这里**只能**在目标里挑一个。
         * 只有一个就明确用它；一个都没有、或者有多个（不知道该发给谁），就如实说没发，
         * **绝不猜**：发错人比发不出去更糟。
         */
        const [only, ...rest] = targets
        if (only === undefined) {
          return { ok: false, reason: '这个渠道还没有配置投递目标（去 IM 机器人设置里建一个）' }
        }
        if (rest.length > 0) {
          return { ok: false, reason: `这个渠道有 ${targets.length} 个投递目标，不知道该发哪个（先只留一个）` }
        }
        const result = await im.send(botId, only, body)
        if (result?.sent !== true) return { ok: false, reason: '渠道没有接受这次发送（没给原因）' }
        return { ok: true }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        return { ok: false, reason: `渠道发送失败：${detail}` }
      }
    },
  }
}
