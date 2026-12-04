/**
 * 「TA主动找你说一句」——待投递的话，与什么时候该送。
 *
 * ### 为什么需要这一步
 *
 * TA有自己的一天，但TA想让**对方**知道点什么时，只能写在自己目录里：不翻就等于没有。
 * 这一条路给TA一个真正的出口——TA留一句，系统挑一个对方不会被打断的时刻**叫醒那条会话，
 * 让TA自己把它说出来**（投递在 `delivery.ts` 的 `sayItNow`）。
 *
 * ### 两条护栏（少一条就变成推销机器人）
 *
 * 1. **一次只说一句**：上一句还没送到，就先不接下一句（免得攒一堆一起砸过去）；
 * 2. **说过了就不追问**：送出去之后那句就没了，TA不能连着说第二遍同一件事。
 *
 * ⚠️ 原来还有一条"一天最多一次"，2026-11-27 用户要求删掉：
 * "不用给TA限制，TA想找我就找我"。真机上那条反而逼得TA绕道别的工具去找人。
 * @module humanity/evolution/tell
 */
import type { DocumentStore } from '../documents.js'
import { TELL_DOC_KEY, TELL_MAX_CHARS } from './constants.js'

/** 待投递的话与投递痕迹。 */
export interface TellDoc {
  /** TA想说的那句（空串 = 只有东西要给对方看、没有话）。 */
  pending: string
  /**
   * TA想给对方看的那个文件（空串 = 没有）。
   *
   * 只认**TA自己目录里的顶层文件名**：TA能写的地方就那儿，别的一律当没这个文件。
   */
  pendingShow: string
  /** 那句话是什么时候留下的（ISO 8601）。 */
  pendingAt: string
  /** 上一次真正被送出的时刻 / 那句 / 那件东西。 */
  lastAt: string
  lastText: string
  /** 上一次送出去时TA想给对方看的东西（空串 = 没带）。 */
  lastShow: string
  /**
   * 上一次投递**没完整送到**的原因（空串 = 一切正常）。
   *
   * 两种"不完整"：话写不进会话（那句还在，下一轮心跳再试）；或者写进了会话、
   * 但没发到对方在用的聊天（那时 `lastAt`/`lastText` 都有值，只有这一格说明渠道为什么没成）。
   */
  lastReason: string
  /**
   * 对方最后一次"看到了"的时刻（ISO 8601；空串 = 还没看过）。
   *
   * 判据不是"对方点开了页面"，而是**对方在那个会话里说过话** —— 对方能说话就说明对方在，
   * 那条消息在对方面前。比"页面被打开过"诚实。
   */
  seenAt: string
}

/** 空记录。 */
export const EMPTY_TELL: TellDoc = {
  pending: '',
  pendingShow: '',
  pendingAt: '',
  lastAt: '',
  lastText: '',
  lastShow: '',
  lastReason: '',
  seenAt: '',
}

/**
 * TA最近一次主动说的话，对方看过了没有。
 *
 * 「看过」的判据：对方在这之后说过话（`seenAt >= lastAt`）。没有那句话时一律算"没有未读"。
 * @param doc - 当前记录。
 * @returns 有没有一条对方没看过的。
 */
export function unreadOf(doc: TellDoc): boolean {
  if (doc.lastAt === '') return false
  if (doc.seenAt === '') return true
  return Date.parse(doc.seenAt) < Date.parse(doc.lastAt)
}

/**
 * 读投递记录。
 * @param documents - 文档表句柄；未就绪时按空记录算。
 * @returns 记录（字段逐个兜底）。
 */
export function readTell(documents: DocumentStore | undefined): TellDoc {
  const value = documents?.read(TELL_DOC_KEY)?.value
  if (typeof value !== 'object' || value === null) return EMPTY_TELL
  const raw = value as Partial<Record<keyof TellDoc, unknown>>
  const text = (key: keyof TellDoc): string => (typeof raw[key] === 'string' ? (raw[key] as string) : '')
  return {
    pending: text('pending'),
    pendingShow: text('pendingShow'),
    pendingAt: text('pendingAt'),
    lastAt: text('lastAt'),
    lastText: text('lastText'),
    lastShow: text('lastShow'),
    lastReason: text('lastReason'),
    seenAt: text('seenAt'),
  }
}

/**
 * 写投递记录。
 * @param documents - 文档表句柄；未就绪时什么也不做。
 * @param doc - 完整记录。
 */
export async function saveTell(documents: DocumentStore | undefined, doc: TellDoc): Promise<void> {
  if (documents === undefined) return
  await documents.write(TELL_DOC_KEY, { ...doc })
}

/** TA这一次想交出去的东西。 */
export interface TellInput {
  /** TA想说的那句（可以空 —— 只给对方看东西也行）。 */
  text?: string
  /** TA想给对方看的那个文件（TA自己目录里的顶层文件名）。 */
  show?: string
}

/** 能不能收下这一句。 */
export type QueueVerdict = { ok: true; text: string; show: string } | { ok: false; reason: string }

/** 文件名最多多少字（再长就不是文件名了）。 */
const MAX_NAME_CHARS = 120

/**
 * TA能不能现在留这一句 / 这一样东西。
 *
 * 没有"一天一次"的限制（2026-11-27 用户要求删掉）。唯一挡TA的是：
 * 上一句还没送出去 —— 一次只说一句，说完了再说下一句。
 * @param doc - 当前记录。
 * @param input - TA想留的内容。
 * @returns 收下（附修剪后的文本与文件名）或拒绝原因。
 */
export function canQueue(doc: TellDoc, input: TellInput): QueueVerdict {
  const text = (input.text ?? '').replace(/\s+/g, ' ').trim()
  const show = (input.show ?? '').trim()
  if (text === '' && show === '') return { ok: false, reason: '要说的话和要给对方看的东西，至少得有一个。' }
  if (text.length > TELL_MAX_CHARS) {
    return { ok: false, reason: `太长了（超过 ${TELL_MAX_CHARS} 字）。一两句就够，剩下的留着自己知道。` }
  }
  if (show !== '') {
    if (show.length > MAX_NAME_CHARS) return { ok: false, reason: '文件名太长了，认不出来。' }
    if (show.includes('/') || show.includes('\\') || show.includes('..') || show.startsWith('.')) {
      return { ok: false, reason: '只认你自己目录里的文件名（不带路径）。' }
    }
  }
  if (doc.pending !== '' || doc.pendingShow !== '') {
    return { ok: false, reason: '还有一句没送出去；等那句送到了再说下一句。' }
  }
  return { ok: true, text, show }
}

/** 该不该现在送。 */
export type DeliverVerdict =
  | { ok: true; text: string; show: string }
  | { ok: false; reason: string }

/**
 * 现在能不能把待投递的话送出去。
 *
 * 这里只判**记录本身**说不说得通（有没有东西、有没有地方可送）。
 * 「对方忙不忙」不在这里判：那属于调用方（对方那边的会话有没有在跑一轮）。
 *
 * ⚠️ 这里**没有"一天一次"**：2026-11-27 用户明确要求删掉 —— "不用给TA限制，TA想找我就找我"。
 * 那条护栏是我 0.9.1 自己加的，真机上反而逼得TA绕道微信。
 * @param doc - 当前记录。
 * @param talkSessionId - 对方最近说话的那个会话（空串 = 还没说过话）。
 * @returns 能送（附文本与文件名）或不能送的原因（空串原因 = 还没到时候，不必记）。
 */
export function canDeliver(doc: TellDoc, talkSessionId: string): DeliverVerdict {
  if (doc.pending === '' && doc.pendingShow === '') return { ok: false, reason: '' }
  if (talkSessionId === '') {
    return { ok: false, reason: '还没有对方跟TA说过话的会话，这句话送不出去（等对方来一次）。' }
  }
  return { ok: true, text: doc.pending, show: doc.pendingShow }
}
