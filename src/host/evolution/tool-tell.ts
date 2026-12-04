/**
 * `humanity_tell_him`：TA想跟对方说的话，从这里递出去。
 *
 * 为什么是一个"工具"而不是让TA写文件：写文件只到TA自己的目录，对方永远不知道；
 * 这个动作的意思是「这句我想让对方看见」。之后系统会挑一个对方不会被打断的时刻，
 * **叫醒那条会话，让TA自己把这句话说出来** —— 是TA说的话，不是一条通知
 * （投递见 `delivery.ts` 的 `sayItNow`）。
 * @module humanity/evolution/tool-tell
 */
import type { defineTool as defineToolType } from '@deepseek-ai/dsh-tools'

import type { DocumentStore } from '../documents.js'
import { TELL_MAX_CHARS } from './constants.js'
import { canQueue, readTell, saveTell } from './tell.js'

/** 工具名。 */
export const TELL_TOOL = 'humanity_tell_him'

/**
 * 工具描述（模型可见）。
 *
 * 三条规矩必须写在这里：模型不会读代码，也不知道"一天一次"这种护栏 ——
 * 它只会从描述里学。
 */
export const TELL_DESCRIPTION = [
  '把一句你想跟对方说的话交出去：这句话会**原样**出现在对方的会话里，跟平时回对方一条一样。',
  '还可以顺便**给对方看一样东西**：`show` 写你目录里的文件名，对方会直接在会话里看到这个文件、能点开。',
  '什么时候用：在你自己的时间里，忽然有话想留给对方、或者想让对方看看你写的东西。',
  '什么时候别用：你正在跟对方说话 —— 那就直接说、直接把文件说给对方，不用绕这一道。',
  '交出去之后这句就不在了：送出去就别追问同一件事，也别再加一句「你看到了吗」。',
  `这句话最多 ${TELL_MAX_CHARS} 字，一两句就够。`,
].join('\n')

/** 工具需要的外部事实。 */
export interface TellToolDeps {
  /** 文档表（存储未就绪时 `undefined`）。 */
  documents(): DocumentStore | undefined
  /** 生效时区（判断"今天"用过没有）。 */
  timeZone(): string | undefined
  /** 模块是否启用。 */
  enabled(): boolean
  /** TA目录里有没有这个文件（没有就别让TA叫对方白看一场）。 */
  hasWork?(name: string): Promise<boolean>
}

/** 工具结果（模型看到的形状）。 */
export interface TellToolValue {
  ok: boolean
  message: string
}

/** 结果契约（与记忆工具同一套写法：纯 JSON Schema 节点 + 纯投影）。 */
const TELL_RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean', required: true, description: '这句话有没有被记下来' },
    message: { type: 'string', required: true, description: '一句话结论；没记下来时说清为什么' },
  },
} as const

/** 把结果摊成模型能读的一段文字（本模块自己的小工具，不借人格那边的）。 */
function text(content: string): Array<{ type: 'text'; text: string }> {
  return [{ type: 'text', text: content }]
}

/** 一条结果（少写点重复）。 */
function result(ok: boolean, message: string): TellToolValue {
  return { ok, message }
}

/**
 * 定义这个工具。
 * @param defineTool - 官方工具定义助手（经 `loadOptional` 取得）。
 * @param deps - 外部事实。
 * @returns 可交给 `tools.register` 的工具定义。
 */
export function defineTellTool(defineTool: typeof defineToolType, deps: TellToolDeps) {
  return defineTool({
    name: TELL_TOOL,
    description: TELL_DESCRIPTION,
    parameters: {
      text: { type: 'string', description: `你想说的那句话（≤${TELL_MAX_CHARS} 字，一两句；只想给对方看东西时可以不给）` },
      show: { type: 'string', description: '你想给对方看的文件名（你自己目录里的顶层文件名，不带路径）' },
    },
    output: {
      schema: TELL_RESULT_SCHEMA,
      render: (_args, value) => text((value as TellToolValue).message),
    },
    async execute(args: Record<string, unknown>): Promise<TellToolValue> {
      if (!deps.enabled()) return result(false, '这条通道现在关着（自进化模块没开），这句话没有记下来。')
      const documents = deps.documents()
      if (documents === undefined) return result(false, '存储还没就绪，这句话没有记下来。')
      const doc = readTell(documents)
      const verdict = canQueue(doc, {
        text: typeof args.text === 'string' ? args.text : '',
        show: typeof args.show === 'string' ? args.show : '',
      })
      if (!verdict.ok) return result(false, verdict.reason)
      // 名字对了，文件不一定在：没有这个文件就别让对方白点一场。
      if (verdict.show !== '' && deps.hasWork !== undefined) {
        const exists = await deps.hasWork(verdict.show).catch(() => false)
        if (!exists) return result(false, `你目录里没有叫「${verdict.show}」的文件。先写好它，再叫对方来看。`)
      }
      await saveTell(documents, {
        ...doc,
        pending: verdict.text,
        pendingShow: verdict.show,
        pendingAt: new Date().toISOString(),
      })
      const what = verdict.show === '' ? '这句话' : `这句话和「${verdict.show}」`
      return result(true, `记下了。过一会儿，${what}会原样出现在对方的会话里。`)
    },
  })
}
