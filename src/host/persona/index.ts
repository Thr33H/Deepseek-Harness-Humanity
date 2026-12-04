/**
 * 人格模块的**唯一入口**。
 *
 * 宿主 `index.ts` 只调 `installPersona(...)` 一行；人格内部的接线（两个设置命名空间、
 * Agent 工具、系统提示词注入）全在这里。
 *
 * 2026-12-01 起人格分成两张独立的卡：**灵魂**（TA是谁）与**身份**（面前的人是谁）。
 * 两份数据住在两个命名空间里，各自读写、各自校验；任何一方读不到都不影响另一方。
 * @module humanity/persona
 */
import type { Context } from '@deepseek-ai/cordis'

import type { Log } from '../log.js'
import type { LlmAccess } from '../llm.js'
import type { CompatState } from '../preset-compat.js'
import type { HumanityStore } from '../store.js'
import { createWriteSweeper, pruneHistoryByRetention } from './history-retention.js'
import { installIdentityStore, installSoulStore, type CardStore } from './document.js'
import { installPersonaInjection } from './prompt.js'
import { installRepeatWatch } from './repeat.js'
import { createPersonaSealer, type PersonaSealer, type SealInput, type SealOutcome } from './seal.js'
import { installPersonaTools, type PersonaToolsHandle } from './tools.js'
import type { IdentityDocument, SoulDocument } from './types.js'

/** 宿主交给它的外部事实（依赖由宿主注入，模块内部不去猜）。 */
export interface PersonaDeps {
  /** 已就绪的存储句柄（供历史使用）；未就绪时返回 undefined。 */
  store(): HumanityStore | undefined
  /** 后台模型口：封存要用它推性格（工作台和对话两条路都走它）。 */
  llm: LlmAccess
  /** 模块开关：配置真源在宿主，注入与工具都读它。 */
  enabled(): boolean
  /** 独立判断底层指令开关（配置真源在宿主；默认开）。 */
  independentJudgment(): boolean
  /** 去 AI 味开关（配置真源在宿主；默认开）。 */
  deAi(): boolean
  /** 历史保留天数（配置真源在宿主：`modules.persona.historyRetentionDays`，默认 30）。 */
  historyRetentionDays(): number
  /**
   * 写TA的出生日期（顶层配置 `birthday`，只用来算年龄；空串 = 按封存时刻算）。
   *
   * 为什么由宿主代写：它在**顶层配置**里，不在人格文档里；出生流程要能把它一起记下来，
   * 否则"TA生日没说"这件事只能由对方去工作台补。
   */
  setBirthday(value: string): Promise<void>
}

/** 人格模块的句柄。 */
export interface PersonaModule {
  /** 灵魂卡读写入口。 */
  soul: CardStore<SoulDocument>
  /** 身份卡读写入口。 */
  identity: CardStore<IdentityDocument>
  /** 封存流程（工作台与对话工具共用的唯一通道）。 */
  sealer: PersonaSealer
  /** 请求一次封存（带动一层草稿）。 */
  seal(input?: SealInput): Promise<SealOutcome>
  /** 按配置开关驱动 Agent 工具的注册与卸载。 */
  setEnabled(enabled: boolean): void
  /** 存储刚就绪：让两张卡的"数据可读了"重判一次。 */
  notifyStoreReady(): void
  /** 立刻按保留期清理一次人格历史（启动就绪后 / 配置变更后由宿主调用）。 */
  pruneHistory(): Promise<number>
  dispose(): void
}

/**
 * 装配人格模块。
 * @param ctx - 本插件的上下文。
 * @param log - 日志门面。
 * @param deps - 宿主提供的存储句柄与开关。
 * @param compat - preset 兼容性探测状态（极简模式会让注入被丢弃）。
 * @param onCompatProbed - 探测完成后的通知（工作台据此刷新兼容性警告条）。
 * @returns 人格模块句柄。
 */
export function installPersona(
  ctx: Context,
  log: Log,
  deps: PersonaDeps,
  compat?: CompatState,
  onCompatProbed?: () => void,
): PersonaModule {
  /**
   * 写入路径的清理调度器：一次落盘会产生多条历史记录，而 sink 是同步逐条调用的 ——
   * 这个调度器让**同一批只清理一次**。
   */
  const sweepAfterWrite = createWriteSweeper(() => {
    const opened = deps.store()
    if (opened === undefined) return Promise.resolve(0)
    return pruneHistoryByRetention(opened, deps.historyRetentionDays(), new Date(), log)
  })
  const pruneNow = (): Promise<number> => {
    const opened = deps.store()
    if (opened === undefined) return Promise.resolve(0)
    return pruneHistoryByRetention(opened, deps.historyRetentionDays(), new Date(), log)
  }

  // 两张卡写同一张历史表：审计只关心"什么时候、谁、把哪一条换成了什么"。
  const history = () => {
    const opened = deps.store()
    if (opened === undefined) return undefined
    return (entry: { at: string; source: 'user' | 'agent'; path: string; previous: string; reason: string }) => {
      void opened
        .recordHistory(entry)
        .catch((error: unknown) => log.warn('人格历史写入失败（不影响本次保存）', error))
        .then(sweepAfterWrite, sweepAfterWrite)
    }
  }

  const soul = installSoulStore(ctx, log, history)
  const identity = installIdentityStore(ctx, log, history)
  /**
   * 封存：一辈子一次的唯一通道。
   *
   * 工作台（`POST /api/humanity/seal`）与对话里的 `humanity_init` 都走它；
   * 两条路都不再自己写封存标记，也不再各自给性格。
   */
  const sealer = createPersonaSealer({ soul, identity, llm: deps.llm, log })
  const tools: PersonaToolsHandle = installPersonaTools(ctx, log, {
    soul,
    identity,
    sealer,
    setBirthday: deps.setBirthday,
  })

  // T0：把两张卡注入系统提示词（只主 Agent）。`text` 是函数 ⇒ 每轮重读；
  // `ready` 让"还没读到真文档"的那一轮连引导语都不注入。
  const ready = (): boolean => soul.attached && deps.store() !== undefined
  ctx.effect(
    () =>
      installPersonaInjection(
        ctx,
        log,
        {
          readSoul: () => soul.read(),
          readIdentity: () => identity.read(),
          ready,
          enabled: deps.enabled,
          independentJudgment: deps.independentJudgment,
          deAi: deps.deAi,
        },
        compat,
        onCompatProbed,
      ),
    'humanity: 人格注入卸载',
  )

  // 反重复：读 TA 最近几条消息里的重复片段，在 pre-step 里追一句提醒。
  // 它是去 AI 味的一部分（开关跟着 `deAi` 走）：静态规则管不住长出来的口头禅，这一层数得出来。
  ctx.effect(
    () => installRepeatWatch(ctx, { enabled: () => deps.enabled() && deps.deAi(), log }),
    'humanity: 反重复提醒卸载',
  )
  ctx.effect(() => () => tools.dispose(), 'humanity: 人格工具卸载')

  return {
    soul,
    identity,
    sealer,
    seal: (input) => sealer.seal(input),
    setEnabled: (next) => tools.setEnabled(next),
    notifyStoreReady: () => {
      soul.notifyStoreReady()
      identity.notifyStoreReady()
    },
    pruneHistory: pruneNow,
    dispose: () => tools.dispose(),
  }
}
