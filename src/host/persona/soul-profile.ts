/**
 * `humanity_soul_profile`：**封存之后**修正TA自己固定字段的唯一通道。
 *
 * ### 它解决什么
 * 固定字段封存后 Agent 改不了，原来的唯一出口是"对方自己去工作台改"，一句话把陪伴打断成运维。
 * 现在：先**在当前对话里问一句**，对方点头才写。封存的语义没有松动 —— 仍然是"只有对方能改"，
 * 只是确认入口从工作台挪到了对话里。
 *
 * ### 只改点名的那几个键
 * 不重传整张卡，避免"漏传 = 删除"这类事故；核心四项删不掉，`remove` 只接受自定义字段。
 * @module humanity/persona/soul-profile
 */
import type { defineTool as defineToolType } from '@deepseek-ai/dsh-tools'

import { SOUL_CORE_KEYS } from './constants.js'
import { CardWriteRejected, type CardStore } from './document.js'
import { NAME_LIMIT } from './name.js'
import { NOT_INITIALIZED_REASON } from './tool-helpers.js'
import { OUTCOME_REASON, type ApprovalOutcome } from './tool-approval.js'
import { RESULT_SCHEMA, refusal, renderValue, success, text, type CardToolValue } from './tool-result.js'
import { viewOfSoul } from './init.js'
import { describeChanges } from './write-confirm.js'
import type { CardField, SoulDocument } from './types.js'

/** 固定字段修正工具名。 */
export const SOUL_PROFILE_TOOL = 'humanity_soul_profile'

/** 唯一被允许在"对方点头"之后放行的拒绝代码。 */
const SEALED_ISSUE = 'card.sealed'

/** 工具描述（模型可见）。 */
export const SOUL_PROFILE_DESCRIPTION =
  '修正你自己已封存的固定字段（姓名 / 性别 / 人格偏好 / 主语言，以及你自己加的自定义字段）。' +
  '**只在对方明确说出或纠正了这些事实时**使用；不要自己推断、不要为了"更符合设定"而改。' +
  '调用后会在**当前对话**里弹一次确认框：对方点确认才写入，拒绝或没有确认入口时一律不写。' +
  '参数只给要改的那几个键（不是整张卡）：set 逐项改/加，remove 只删**自定义**字段（核心四项删不掉）。' +
  `「姓名」只写名字本身（不超过 ${NAME_LIMIT} 字，否则标题用不上它）；来龙去脉写进记忆或自定义字段。` +
  '改对方的名字/性别/生日不在本工具里 —— 那是身份卡，只有对方能改。' +
  '若当前会话的系统提示词里没有任何 Humanity 人格段落（例如极简模式），不要调用本工具。'

/** 一次调用用到的外部能力。 */
export interface SoulProfileContext {
  soul: CardStore<SoulDocument>
  ask(exec: { agent?: unknown; callId?: string }, reason: string): Promise<ApprovalOutcome>
}

/** 工具参数。 */
interface ProfileArgs {
  set: Array<{ key: string; value: string }>
  remove?: string[]
}

/**
 * 定义固定字段修正工具。
 * @param defineTool - 官方工具定义助手。
 * @param context - 读写入口与确认回调。
 * @returns 可交给 `tools.register` 的工具定义。
 */
export function defineSoulProfileTool(defineTool: typeof defineToolType, context: SoulProfileContext) {
  return defineTool({
    name: SOUL_PROFILE_TOOL,
    description: SOUL_PROFILE_DESCRIPTION,
    parameters: {
      set: {
        type: 'array',
        required: true,
        description: '要改或要加的字段（**只给这几个**）。键已存在则更新，不存在则新增为自定义字段。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            key: { type: 'string', required: true, description: `字段名，例如 ${SOUL_CORE_KEYS.join(' / ')}` },
            value: { type: 'string', required: true, description: '新的值（短文本）' },
          },
        },
      },
      remove: {
        type: 'array',
        description: `要删掉的**自定义**字段名（核心四项删不掉）。没有就传空数组。`,
        items: { type: 'string' },
      },
    },
    output: {
      schema: RESULT_SCHEMA,
      render: (_args, value) => text(renderValue(value as CardToolValue)),
    },
    execute(args: ProfileArgs, exec): Promise<CardToolValue> {
      return apply(context, args, exec)
    },
  })
}

/**
 * 一次调用：算出新字段 → 先用 agent 身份试写（被封存拒是**预期路径**）→ 只对封存这一条问一次。
 * @param context - 读写入口与确认回调。
 * @param args - `set` 与 `remove`。
 * @param exec - 工具执行上下文。
 * @returns 工具结果。
 */
async function apply(
  context: SoulProfileContext,
  args: ProfileArgs,
  exec: { agent?: unknown; callId?: string },
): Promise<CardToolValue> {
  const current = context.soul.read()
  if ((current.foundation.initializedAt ?? '') === '') {
    return refusal('soul', 'profile', viewOfSoul(current), NOT_INITIALIZED_REASON)
  }

  const built = buildNext(current, args)
  if (built.changed === 0) {
    return success('soul', 'profile', viewOfSoul(current), '固定字段没有任何变化，没有写入。')
  }

  try {
    await context.soul.write(built.next, 'agent')
  } catch (error) {
    if (!(error instanceof CardWriteRejected)) throw error
    const rejected = error.issues.filter((issue) => issue.severity === 'rejected')
    if (rejected.length === 0 || !rejected.every((issue) => issue.code === SEALED_ISSUE)) {
      return refusal('soul', 'profile', viewOfSoul(current), '校验未通过，没有写入。', error.issues)
    }
    const outcome = await context.ask(exec, describeChanges('你的固定字段', error.issues))
    if (outcome !== 'allowed-once') {
      return refusal('soul', 'profile', viewOfSoul(current), OUTCOME_REASON[outcome], error.issues)
    }
    await context.soul.write(built.next, 'agent', { confirmed: [SEALED_ISSUE] })
  }

  return success('soul', 'profile', viewOfSoul(context.soul.read()), '你的固定字段已更新。')
}

/**
 * 构造下一份文档：只动点名的那几处。
 * @param current - 当前生效文档。
 * @param args - `set` / `remove`。
 * @returns 新文档与改动处数。
 */
function buildNext(current: SoulDocument, args: ProfileArgs): { next: SoulDocument; changed: number } {
  const next: SoulDocument = structuredClone(current)
  const fields: CardField[] = next.foundation.fields
  const coreKeys = new Set<string>(SOUL_CORE_KEYS)
  let changed = 0

  for (const entry of args.set ?? []) {
    const key = entry.key.trim()
    if (key === '') continue
    const existing = fields.find((field) => field.key === key)
    if (existing === undefined) {
      fields.push({ key, value: entry.value, custom: !coreKeys.has(key) })
      changed += 1
      continue
    }
    if (existing.value === entry.value) continue
    existing.value = entry.value
    changed += 1
  }

  for (const raw of args.remove ?? []) {
    const key = raw.trim()
    const existing = fields.find((field) => field.key === key)
    // 核心四项不是"字段"而是"身份"，删掉它会让工作台与注入都缺一角 —— 直接跳过。
    if (existing === undefined || !existing.custom) continue
    fields.splice(fields.indexOf(existing), 1)
    changed += 1
  }

  return { next, changed }
}
