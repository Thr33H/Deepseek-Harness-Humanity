/**
 * `humanity_soul_update`：TA整理**自己这一侧**（说话风格、行为边界）。
 *
 * 参数是快照而不是增量（P-017）：模型拿到的是整节的完整条目列表，交回的也必须是改完之后的
 * 完整列表 —— 否则跑几个月，同一件事会以七八种说法躺在同一节里。
 * @module humanity/persona/soul-update
 */
import type { defineTool as defineToolType } from '@deepseek-ai/dsh-tools'

import { SOUL_SECTION_TITLES } from './constants.js'
import type { CardStore } from './document.js'
import { NOT_INITIALIZED_REASON, completeSections } from './tool-helpers.js'
import type { ApprovalOutcome } from './tool-approval.js'
import { RESULT_SCHEMA, refusal, renderValue, text, type CardToolValue } from './tool-result.js'
import { writeWithConfirm } from './write-confirm.js'
import { viewOfSoul } from './init.js'
import type { CardSection, SoulDocument } from './types.js'

/** 灵魂整理工具名。 */
export const SOUL_UPDATE_TOOL = 'humanity_soul_update'

/** 工具描述（模型可见）。 */
export const SOUL_UPDATE_DESCRIPTION =
  '更新你自己这一侧（说话风格、行为边界、原话）。参数是快照，语义如下（**漏传与传空是两件不同的事**）：' +
  '① 某个小标题**完全不传** = **不动它**（保留当前内容）；' +
  '② 传 `items: []` = **显式清空这一节** —— 这会删掉对方能看到的内容，工具会在当前对话里弹确认框；' +
  '③ 传了条目 = 用这份条目替换该节。' +
  `原生小标题只有两个：${SOUL_SECTION_TITLES.join('、')}；其余小标题会被当成你自己加的自定义小节。` +
  '固定字段（姓名、性别、人格偏好、主语言）不在本工具的入口里 —— 那些只有对方能改。' +
  '不属于你的东西不要写进来：怎么称呼对方、你们的关系、跟对方相处的注意事项在身份卡（humanity_identity_update）。' +
  '若当前会话的系统提示词里没有任何 Humanity 人格段落（例如极简模式），不要调用本工具。'

/** 一次调用用到的外部能力。 */
export interface SoulUpdateContext {
  soul: CardStore<SoulDocument>
  ask(exec: { agent?: unknown; callId?: string }, reason: string): Promise<ApprovalOutcome>
}

/** 参数契约（模型看得到的说明）。 */
const SOUL_UPDATE_PARAMETERS = {
  sections: {
    type: 'array',
    required: true,
    description: '这次要改的小标题（**不是**完整快照）。只写需要改的小标题；没传的 = 不动它。',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string', required: true, description: `小标题：${SOUL_SECTION_TITLES.join(' / ')}，或你自己加的` },
        items: {
          type: 'array',
          required: true,
          description: '该项的短文本条目（完整快照，不是追加）',
          items: { type: 'string' },
        },
      },
    },
  },
} as const

/**
 * 定义灵魂整理工具。
 * @param defineTool - 官方工具定义助手（经 `loadOptional` 取得）。
 * @param context - 读写入口与确认回调。
 * @returns 可交给 `tools.register` 的工具定义。
 */
export function defineSoulUpdateTool(defineTool: typeof defineToolType, context: SoulUpdateContext) {
  return defineTool({
    name: SOUL_UPDATE_TOOL,
    description: SOUL_UPDATE_DESCRIPTION,
    parameters: SOUL_UPDATE_PARAMETERS,
    output: {
      schema: RESULT_SCHEMA,
      render: (_args, value) => text(renderValue(value as CardToolValue)),
    },
    execute(args: { sections: CardSection[] }, exec): Promise<CardToolValue> {
      return update(context, args.sections ?? [], exec)
    },
  })
}

/**
 * 一次调用。
 * @param context - 读写入口与确认回调。
 * @param rawSections - 模型给的要改的小标题。
 * @param exec - 工具执行上下文。
 * @returns 工具结果。
 */
async function update(
  context: SoulUpdateContext,
  rawSections: readonly CardSection[],
  exec: { agent?: unknown; callId?: string },
): Promise<CardToolValue> {
  const current = context.soul.read()
  if ((current.foundation.initializedAt ?? '') === '') {
    return refusal('soul', 'update', viewOfSoul(current), NOT_INITIALIZED_REASON)
  }

  const next: SoulDocument = {
    ...current,
    sections: completeSections(rawSections, current.sections, SOUL_SECTION_TITLES),
  }

  return writeWithConfirm({
    card: 'soul',
    action: 'update',
    store: context.soul,
    next,
    current,
    view: viewOfSoul,
    ask: () => context.ask(exec, '这次整理会删掉「说话风格 / 行为边界 / 原话」里已有的内容。确认吗？'),
    okMessage: '你自己的那一侧已经更新。',
  })
}
