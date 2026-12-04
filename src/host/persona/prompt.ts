/**
 * 人格注入（T0）：把两张卡的内容拼进 Agent 的系统提示词。
 *
 * 这个文件只管**生命周期**：什么时候注册 section、这次装配的主体该不该注入、异常怎么收敛。
 * 渲染规则在 `render.ts`（纯函数），数据读写在 `document.ts`。
 *
 * ### 两个关键机制（都已对着 DSH 0.1.5-rc.2 的实现核实）
 *
 * 1. **热更新不需要失效机制**：`PromptSection.text` 可以是函数，DSH 每次装配都会
 *    `typeof section.text === "function" ? section.text(context) : section.text`
 *    （`dsh-system-prompt/lib/index.js:339`）。所以我们注册一个**函数**，它每轮重读数据。
 * 2. **scope 按裁决 2（只注入主 Agent）**：装配主体是 agent 本身，所以在 `text` 里判定
 *    "主体在不在 `agents.roots()`"即可。
 *
 * ### ⛔ 最重要的一条：**绝不把 `agents` 声明成依赖**
 *
 * 真机事故（2026-09-23）：早先这里写的是 `ctx.inject(['agents', 'systemPrompt'], …)`，
 * 结果**每个会话都创建失败**（`cannot get required service "agents" in inactive context`）。
 * **只声明 `systemPrompt` 是安全的**，需要看注册表时用不声明依赖的 `ctx.get('agents')`。
 * @module humanity/persona/prompt
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'

import { createMainAgentJudge, subjectOf } from '../agent-scope.js'
import { probeInjectionSurvived, type CompatState } from '../preset-compat.js'
import type { Log } from '../log.js'
import { renderSectionText } from './prompt-render.js'
import type { IdentityDocument, SoulDocument } from './types.js'

/**
 * 注入的名字。
 *
 * 主 Agent 与子 Agent 用的是**同一个名字** —— 这正是子 Agent 那条空贡献能"遮蔽"掉继承来的内容的原因。
 */
export const PERSONA_SECTION_NAME = 'humanity:persona'

/**
 * 注入段在系统提示词里的位置。`HARNESS_IDENTITY` 是 -1000，DSH 自己的
 * `DEPLOYMENT_PERSONA_PREFIX` 是 0；人格属于"比工具说明更靠前的底色"，取一个紧跟其后的正数。
 *
 * 两张卡与「保持你的独立」**在同一段里**（2026-12-03 用户定稿：TA → 独立 → 对方 → 操作）：
 * 独立那一段要夹在两张卡中间，而"怎么改这两张卡"本来就在人格段内部，所以它不再单独成段。
 */
export const PERSONA_SECTION_ORDER = 10

/**
 * 一个可注入的人格源。
 *
 * 注入只需要四件事：**读两张卡**、**知道开关是否打开**、**知道数据是不是真的读到了**、
 * **知道独立判断段开不开**。具名接口而不是直接塞两个 store：注入模块不必知道存储结构。
 */
export interface PersonaPromptSource {
  readSoul(): SoulDocument
  readIdentity(): IdentityDocument
  enabled(): boolean
  /** 独立判断底层指令是否注入（缺省视为开）。 */
  independentJudgment?(): boolean
  /** 去 AI 味纪律是否注入（缺省视为开）。 */
  deAi?(): boolean
  /** 数据是否**真的可读**（设置命名空间已注册且存储就绪）。 */
  ready?(): boolean
}

/**
 * 把人格接进系统提示词：**只对主 Agent 生效**（裁决 2）。
 * @param ctx - 本插件的上下文。
 * @param log - 日志门面。
 * @param source - 两张卡与开关。
 * @param compat - 兼容性探测结果的共享状态（极简模式会让本段被丢弃）。
 * @param onCompatProbed - 探测完成后的通知。
 * @returns 卸载动作。
 */
export function installPersonaInjection(
  ctx: Context,
  log: Log,
  source: PersonaPromptSource,
  compat?: CompatState,
  onCompatProbed?: () => void,
): () => void {
  let disposeAll: (() => void) | undefined
  const isMainAgent = createMainAgentJudge(ctx, log)

  ctx.inject(['systemPrompt'], (sctx) => {
    let probing = false
    const probe = (context: unknown): void => {
      if (compat === undefined || compat.probed || probing) return
      const scope = subjectOf(context)
      if (scope === undefined) return
      probing = true
      void probeInjectionSurvived(sctx.systemPrompt, PERSONA_SECTION_NAME, compat, scope).finally(() => {
        probing = false
        onCompatProbed?.()
      })
    }

    // 用 `section`（system role）：模型对系统提示词的遵从度高于 user role 的动态上下文。
    //
    // ⚠️ 已知平台限制：极简模式（preset 里 persona section 带 `complete: true`）下，
    // DSH 的 `assemble()` 会把其余 sections 全部丢掉。改走 `context()` 能绕开，但会降到 user role，
    // 得不偿失。因此极简模式下本插件不注入：这是 DSH 的设计取舍，不是本插件的缺陷。
    const disposeSection = sctx.systemPrompt.section({
      name: PERSONA_SECTION_NAME,
      order: PERSONA_SECTION_ORDER,
      text: (context) => renderSectionText(context, { source, isMainAgent, probe, log }),
    })

    log.info('人格注入已接入系统提示词（两张卡 + 独立判断在同一段里；主/子判定在拼装时进行）')

    disposeAll = () => {
      disposeSection()
      disposeAll = undefined
    }
    return disposeAll
  })

  return () => disposeAll?.()
}
