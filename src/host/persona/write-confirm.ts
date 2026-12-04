/**
 * "先写一次，被拒就问一句，确认了再写" —— 几个更新工具共用的那一段。
 *
 * 为什么单独一个文件：这段流程（哪些拒绝可以问、问了之后怎么写、问不了怎么办）是
 * **安全语义**，散在三个工具里迟早出现"某一边忘了 fail-closed"。
 * @module humanity/persona/write-confirm
 */
import { CONFIRMABLE_ISSUES } from './constants.js'
import { CardWriteRejected, type CardStore } from './document.js'
import { OUTCOME_REASON, type ApprovalOutcome } from './tool-approval.js'
import { refusal, success, type CardSnapshot, type CardToolValue } from './tool-result.js'
import type { CardIssue } from './types.js'

/** 一次带确认的写入。 */
export interface ConfirmWrite<T> {
  card: 'soul' | 'identity'
  action: string
  store: CardStore<T>
  /** 算好的下一份文档。 */
  next: T
  /** 当前生效文档（被拒时用它渲染"没写"的结果）。 */
  current: T
  /** 文档 → 结果快照。 */
  view(doc: T): CardSnapshot
  /** 问对方一次（没有审批入口时返回 `unavailable`）。 */
  ask(): Promise<ApprovalOutcome>
  /** 写成之后的一句话。 */
  okMessage: string
}

/**
 * 写一次；如果唯一的阻力是"会删内容 / 会改封存字段"，就问一句再写。
 *
 * 只有**全部** rejected 都是可确认项时才问：混着结构错误时先让 Agent 把文档改对，
 * 否则对方点完确认仍然写不进去 —— 那是一次无意义的打扰。
 * @param input - 写入所需的全部材料。
 * @returns 工具结果。
 */
export async function writeWithConfirm<T>(input: ConfirmWrite<T>): Promise<CardToolValue> {
  try {
    await input.store.write(input.next, 'agent')
  } catch (error) {
    if (!(error instanceof CardWriteRejected)) throw error
    const rejected = error.issues.filter((issue) => issue.severity === 'rejected')
    const confirmable = new Set<string>(CONFIRMABLE_ISSUES)
    const askable = rejected.filter((issue) => confirmable.has(issue.code))
    if (askable.length === 0 || askable.length !== rejected.length) {
      return refusal(input.card, input.action, input.view(input.current), '校验未通过，没有写入。', error.issues)
    }
    const outcome = await input.ask()
    if (outcome !== 'allowed-once') {
      return refusal(input.card, input.action, input.view(input.current), OUTCOME_REASON[outcome], error.issues)
    }
    try {
      await input.store.write(input.next, 'agent', { confirmed: askable.map((issue) => issue.code) })
    } catch (retry) {
      if (retry instanceof CardWriteRejected) {
        return refusal(input.card, input.action, input.view(input.current), '校验未通过，没有写入。', retry.issues)
      }
      throw retry
    }
  }
  return success(input.card, input.action, input.view(input.store.read()), input.okMessage)
}

/**
 * 把问题清单压成一句"它在删什么"（确认框里的正文）。
 * @param card - 卡片名。
 * @param issues - 校验问题。
 * @returns 一句话。
 */
export function describeChanges(card: string, issues: readonly CardIssue[]): string {
  const paths = issues.filter((issue) => issue.severity === 'rejected').map((issue) => issue.path)
  return `这次会改动${card}（改的是你的数据）：${paths.join('、')}。确认这次改动吗？`
}
