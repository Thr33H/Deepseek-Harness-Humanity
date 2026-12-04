/**
 * `humanity_identity_update`：TA整理**对方那一侧**（称呼、关系、注意事项、词条）。
 *
 * 与灵魂工具的分工：那边写"TA是谁"，这边写"面前的人是谁"。分开的理由不是洁癖 ——
 * 混在一个工具里，模型整理自己时会顺手改对方的关系，而那是两个人都有话语权的数据。
 * @module humanity/persona/identity
 */
import type { defineTool as defineToolType } from '@deepseek-ai/dsh-tools'

import { IDENTITY_SECTION_TITLES } from './constants.js'
import type { CardStore } from './document.js'
import { completeSections, entriesOf } from './tool-helpers.js'
import type { ApprovalOutcome } from './tool-approval.js'
import { RESULT_SCHEMA, refusal, renderValue, text, type CardToolValue } from './tool-result.js'
import { viewOfIdentity } from './init.js'
import { writeWithConfirm } from './write-confirm.js'
import type { CardEntry, CardSection, IdentityDocument } from './types.js'

/** 身份整理工具名。 */
export const IDENTITY_UPDATE_TOOL = 'humanity_identity_update'

/** 工具描述（模型可见）。 */
export const IDENTITY_UPDATE_DESCRIPTION =
  '更新对方那一侧：称呼、关系、注意事项，以及你想到什么就加一条的词条。' +
  '两部分都是快照：小节的 `items` 是**那一节改完之后的完整列表**；`entries` 是**整张词条表**（不传 = 不动，传空数组 = 清空）。' +
  `原生小标题只有三个：${IDENTITY_SECTION_TITLES.join('、')}，不能新增小节 —— ` +
  '想记对方的事，加一条词条（键值对，例如「职业」：「程序员」）。' +
  '对方的名字、性别、生日**不在本工具里**：那三项只有对方能改，你要改只能提醒对方去工作台。' +
  '不属于对方的东西不要写进来：你的说话风格、行为边界、原话在你自己的卡（humanity_soul_update）。' +
  '一条规矩只有一个家：关于对方这个人的事实写在这里；发生过的事、你当时怎么想，交给记忆。' +
  '若当前会话的系统提示词里没有任何 Humanity 人格段落（例如极简模式），不要调用本工具。'

/** 一次调用用到的外部能力。 */
export interface IdentityUpdateContext {
  identity: CardStore<IdentityDocument>
  ask(exec: { agent?: unknown; callId?: string }, reason: string): Promise<ApprovalOutcome>
}

/** 参数契约（模型看得到的说明）。 */
const IDENTITY_UPDATE_PARAMETERS = {
  sections: {
    type: 'array',
    required: true,
    description: '这次要改的小标题（**不是**完整快照）。只写需要改的；没传的 = 不动它。',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string', required: true, description: `小标题：${IDENTITY_SECTION_TITLES.join(' / ')}` },
        items: {
          type: 'array',
          required: true,
          description: '该项的短文本条目（完整快照，不是追加）',
          items: { type: 'string' },
        },
      },
    },
  },
  entries: {
    type: 'array',
    description: '整张词条表（键值对）。不传 = 不动；传空数组 = 清空。',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        key: { type: 'string', required: true, description: '词条名，例如 职业、家人、忌口' },
        value: { type: 'string', required: true, description: '词条内容，一句话' },
      },
    },
  },
} as const

/**
 * 定义身份整理工具。
 * @param defineTool - 官方工具定义助手。
 * @param context - 读写入口与确认回调。
 * @returns 可交给 `tools.register` 的工具定义。
 */
export function defineIdentityUpdateTool(defineTool: typeof defineToolType, context: IdentityUpdateContext) {
  return defineTool({
    name: IDENTITY_UPDATE_TOOL,
    description: IDENTITY_UPDATE_DESCRIPTION,
    parameters: IDENTITY_UPDATE_PARAMETERS,
    output: {
      schema: RESULT_SCHEMA,
      render: (_args, value) => text(renderValue(value as CardToolValue)),
    },
    execute(
      args: { sections: CardSection[]; entries?: CardEntry[] },
      exec,
    ): Promise<CardToolValue> {
      return update(context, args, exec)
    },
  })
}

/**
 * 一次调用。
 * @param context - 读写入口与确认回调。
 * @param args - 小节快照与（可选的）词条整表。
 * @param exec - 工具执行上下文。
 * @returns 工具结果。
 */
async function update(
  context: IdentityUpdateContext,
  args: { sections: CardSection[]; entries?: CardEntry[] },
  exec: { agent?: unknown; callId?: string },
): Promise<CardToolValue> {
  const current = context.identity.read()

  const next: IdentityDocument = {
    ...current,
    sections: completeSections(args.sections ?? [], current.sections, IDENTITY_SECTION_TITLES),
    // 词条没有"漏传 = 不动"之外的语义：不传就保留整表，传了就整表替换。
    entries: args.entries === undefined ? current.entries : entriesOf(args.entries),
  }

  return writeWithConfirm({
    card: 'identity',
    action: 'update',
    store: context.identity,
    next,
    current,
    view: viewOfIdentity,
    ask: () => context.ask(exec, '这次整理会删掉身份卡里已有的内容。确认吗？'),
    okMessage: '对方那一侧已经更新。',
  })
}
