/**
 * Humanity 自己的 agent 预设：**一套内容，从第一天起就不变**。
 *
 * ### 为什么不再有"封存前/封存后"两份内容（用户 2026-11-29 定）
 * 原来是：未封存时 `humanity` 只给只读工具，封存后换成能读能写的另一套。
 * 代价来自宿主的硬规矩：`agent-preset-registry` 只允许**首轮之前**换预设
 * （`select()` 在会话开过一轮后抛 `agent-preset/locked`）—— 换内容之后，
 * 已经跑过的会话就永远留在旧清单上，重启恢复时那条路又补挂不上（真机 2026-11-28/29：
 * TA房间有整轮只剩宿主级工具，"read / write 全报 unknown tool"）。
 *
 * 现在：`humanity` 只注册一次、内容永不变（全套工具都在）。"第一次见面"与"正式人格"
 * 的差别**只落在提示词上**（未初始化时注入 `uninitializedPrompt`，封存后注入人格段），
 * 提示词是每轮现算的，不需要动预设。
 *
 * ### 两个预设的分工
 * - **Humanity 沉浸**：陪伴。能读能写、能联网、能定时提醒、能把自己的东西递到对方面前。
 * - **Humanity 功能**：带着人设去干活 —— 命令、代码、技能、Office 等工类工具全开。
 *   它只在**封存之后**注册：没有身份之前，"带着人设去干活"这件事还不成立。
 *
 * ### 为什么用代码注册，而不是写进 `cordis.patch.yml`
 * 功能预设要随"人格是否已封存"出现/消失。YAML 补丁是静态的；注册表提供
 * `register → unregister`，于是这件事是纯内存动作，不动任何配置文件。
 *
 * ### 插件清单从哪来
 * 包名与配置**逐个核对自** DSH 0.2.2-rc.3 的实际合成配置（`dsh --profile web --dump-config`），
 * 不是照文档猜的。`compaction` 那一行是 loader 的 group（`name: cordis:group`），
 * 子项放在 `config` 数组里，与官方写法逐字一致。
 * @module humanity/presets
 */
import type { Context } from '@deepseek-ai/cordis'

import { describeError, reportBootFailure, type Log } from './log.js'

/** 沉浸式预设的 id（静态默认值也指向它）。 */
export const HUMANITY_PRESET_ID = 'humanity'

/** 功能预设的 id（封存后才注册）。 */
export const HUMANITY_FUNCTIONAL_ID = 'humanity-functional'

/** 工作台里显示的名字。 */
export const HUMANITY_PRESET_NAME = 'Humanity 沉浸'
export const HUMANITY_FUNCTIONAL_NAME = 'Humanity 功能'

/**
 * 工具闸的教训（2026-11-14，真机）：**闸不能装在预设作用域**。
 *
 * `dsh-tools` 的可见性是"自己的注册不受限、继承来的受限"；对**会话**来说，预设里的工具
 * 正是"继承来的"，于是在预设层放一个 allow 白名单会把 `web_search` / `read` 一起遮掉
 * （症状：模型看得见工具、调用时报 `unknown tool "web_search"`）。
 * 正确位置是**会话作用域**（`agent.ctx.tools.restrict`，dsh-subagent 就是这么用的），
 * 而且白名单必须把预设里的工具名也列全。这一版先不装闸：预设本身已经限定了插件清单，
 * 真正要防的是"以后装的宿主平面插件把工具塞进来"，那需要单独一版正确的实现。
 */

/** loader 的插件条目（与 `cordis.patch.yml` 的方言一一对应）。 */
interface Entry {
  id: string
  name: string
  config?: unknown
  group?: true
  isolate?: Record<string, boolean>
}

/** 上下文压缩组：没有它，长对话会在上下文窗口里硬撞（与官方 standard 同构）。 */
const COMPACTION_GROUP: Entry = {
  id: 'compaction',
  name: 'cordis:group',
  group: true,
  isolate: { compaction: true, toolResultPruner: true },
  config: [
    { id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' },
    { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' },
    {
      id: 'tool-result-pruner',
      name: '@deepseek-ai/dsh-compaction-tool-result-pruner',
      config: { thresholdChars: 8192, headChars: 4096, tailChars: 1024 },
    },
  ],
}

/** 取内容的几件工具（读写都在里面）。 */
function contentOnly(): Entry[] {
  return [
    // 前缀交给 humanity 的身份层处理；这里显式置空，避免 preset 自带那句"coding agent"。
    // 后缀也要清空：它的默认内容是"工作目录事实"（模板里用了 {{cwd}}），而这个 DSH 版本的提示词装配
    // 只注册 provider/model —— 留着它每一轮都会报 unknown prompt variable，整轮失败（真机 2026-11-26）。
    { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: '' } },
    { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs', config: {} },
    { id: 'tool-fs-search', name: '@deepseek-ai/dsh-tool-fs-search', config: { sampleOverCapGlobResults: false } },
    { id: 'tool-web', name: '@deepseek-ai/dsh-tool-web', config: { fetch: true } },
    // 不用 tool-ask-user（2026-11-15 用户裁定）：「弹出一个提问框」会把对话切成办手续，
    // 破坏沉浸感。要问就直接在话里问。
  ]
}

/** Humanity 沉浸：读、写、联网、时间、定时提醒、递东西给对方。 */
export function immersivePlugins(): Entry[] {
  return [
    ...contentOnly(),
    { id: 'time-context', name: '@deepseek-ai/dsh-time-context' },
    { id: 'tool-schedule', name: '@deepseek-ai/dsh-tool-schedule' },
    { id: 'present', name: '@deepseek-ai/dsh-tool-present' },
    COMPACTION_GROUP,
  ]
}

/**
 * 功能预设：带着人设去干活。
 *
 * 与沉浸式的差别只在"多出来的工作类工具"：命令、后台任务、目标、待办、技能、Office、
 * 插件开发（tool-cordis）。**不含**子代理/工作流/计划模式 —— 那些是多人协作与项目管理的语言，
 * 与"陪伴"相冲；需要时再单独加。
 */
export function functionalPlugins(): Entry[] {
  return [
    { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: '' } },
    { id: 'agent-instructions', name: '@deepseek-ai/dsh-agent-instructions', config: { maxBytes: 65536 } },
    { id: 'time-context', name: '@deepseek-ai/dsh-time-context' },
    { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash' },
    { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs', config: { applyPatch: false } },
    { id: 'tool-fs-search', name: '@deepseek-ai/dsh-tool-fs-search', config: { sampleOverCapGlobResults: false } },
    { id: 'tool-jobs', name: '@deepseek-ai/dsh-tool-jobs' },
    { id: 'tool-schedule', name: '@deepseek-ai/dsh-tool-schedule' },
    { id: 'command-goal', name: '@deepseek-ai/dsh-command-goal' },
    { id: 'tool-goal', name: '@deepseek-ai/dsh-tool-goal' },
    { id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' },
    { id: 'tool-todo', name: '@deepseek-ai/dsh-tool-todo', config: { allowParallelInProgress: true } },
    { id: 'tool-web', name: '@deepseek-ai/dsh-tool-web', config: { fetch: true } },
    { id: 'tool-cordis', name: '@deepseek-ai/dsh-tool-cordis' },
    { id: 'skill-filesystem', name: '@deepseek-ai/dsh-skill-filesystem' },
    { id: 'tool-skill', name: '@deepseek-ai/dsh-tool-skill' },
    { id: 'tool-office', name: '@deepseek-ai/dsh-tool-office' },
    { id: 'present', name: '@deepseek-ai/dsh-tool-present' },
    COMPACTION_GROUP,
  ]
}

/** 注册表服务的窄面（只声明我们用到的两个方法，不固化官方类型面）。 */
interface PresetRegistry {
  register(definition: {
    id: string
    name?: string
    description?: string
    order?: number
    plugins: readonly unknown[]
  }): Promise<() => Promise<void>>
}

/** 预设模块句柄。 */
export interface PresetHandle {
  /** 按当前封存状态对齐一次（幂等；同一状态重复调用不重复注册）。 */
  sync(): void
  /**
   * 首次注册**落定**（成功或失败都会 resolve）。
   *
   * 为什么需要它：TA房间建出来之后要立刻按预设装配；而注册是异步的，
   * 建房间如果抢在注册前面，`agentPresets.select` 会因为"没有这个预设"失败，
   * 而会话跑过一轮之后它就锁死了 —— 那间房从此没有文件工具（真机 2026-11-28）。
   * @returns 首次注册结束时 resolve 的 promise。
   */
  ready(): Promise<void>
  dispose(): void
}

/**
 * 装配预设注册。
 * @param ctx - 宿主上下文。
 * @param log - 日志门面。
 * @param sealed - 人格是否已封存（现读，不缓存）。
 * @returns 句柄；注册表缺席时是空实现（插件其余功能照常）。
 */
export function installPresets(ctx: Context, log: Log, sealed: () => boolean): PresetHandle {
  /**
   * ⚠️ **必须走 `ctx.inject` 等它就绪**（2026-11-14 真机实测）：
   * `agentPresets` 是 `TypertRemoteService`，它在自己的 `[Service.init]` 里才对外可用；
   * humanity 的 `apply()` 跑得更早，此时 `ctx.get('agentPresets')` 拿到的是 `undefined` ——
   * 症状就是"设置页的自定义里根本没有 humanity 预设"，而且没有任何可见报错。
   * `ctx.inject` 是**软**依赖：服务一直不来就只是这段能力不生效，不会让插件停在 waiting。
   */
  let handle: PresetHandle | undefined
  /** 首次注册落定后 resolve；注册表根本不来时它不会 resolve，由调用方自己限时。 */
  let settle: () => void = () => {}
  const ready = new Promise<void>((resolve) => {
    settle = resolve
  })

  // 注入回调的返回值是"服务消失时"的清理动作；插件整体卸载由调用方的 ctx.effect 负责。
  ctx.inject(['agentPresets'], (sctx) => {
    const registry = (sctx as unknown as { agentPresets?: PresetRegistry }).agentPresets
    if (registry === undefined || typeof registry.register !== 'function') {
      reportBootFailure(
        log,
        'humanity 预设未注册：agentPresets 已就绪但缺 register 方法（接口变了？）',
        new Error('agentPresets.register unavailable'),
      )
      // 服务在、但接口不对：这一次注定注册不成，别再让等的人空等。
      settle()
      return
    }
    handle = createSwitcher(log, registry, sealed)
    void handle.ready().finally(() => settle())
    return () => handle?.dispose()
  })

  return {
    sync: () => handle?.sync(),
    ready: () => ready,
    dispose: () => {
      handle?.dispose()
      handle = undefined
    },
  }
}

/**
 * 真正干活的那一半：拿到注册表之后才创建。
 * @param log - 日志门面。
 * @param registry - 已就绪的预设注册表。
 * @param sealed - 人格是否已封存（现读）。
 */
function createSwitcher(log: Log, registry: PresetRegistry, sealed: () => boolean): PresetHandle {
  /** `humanity` 注册过没有。它只注册一次：内容永不变，也就没有"换内容"这条路。 */
  let main = false
  let functional = false
  let unregisterMain: (() => Promise<void>) | undefined
  let unregisterFunctional: (() => Promise<void>) | undefined
  let disposed = false
  let queue: Promise<void> = Promise.resolve()

  /**
   * 注册 `humanity`（只一次）。
   *
   * 为什么不再"换内容"：宿主的预设只在**会话首轮之前**可换，换过之后已跑过的会话
   * 就固定在旧清单上，重启恢复时又补挂不上（真机 2026-11-28/29 的"整轮只剩宿主级工具"）。
   * 内容永不变，就没有这条路可走错；"第一次见面还是正式人格"改由提示词决定。
   */
  const applyMain = async (): Promise<void> => {
    if (main || disposed) return
    unregisterMain = await registry.register({
      id: HUMANITY_PRESET_ID,
      name: HUMANITY_PRESET_NAME,
      description: '沉浸式陪伴：能读能写、能联网、能定时提醒。',
      order: 0,
      plugins: immersivePlugins(),
    })
    main = true
    log.info(`预设已注册：${HUMANITY_PRESET_NAME}`)
  }

  /** 封存后才有功能预设：没有身份之前不该能干活。 */
  const applyFunctional = async (present: boolean): Promise<void> => {
    if (present === functional) return
    if (!present) {
      const stop = unregisterFunctional
      unregisterFunctional = undefined
      functional = false
      await stop?.()
      log.info(`预设已注销：${HUMANITY_FUNCTIONAL_NAME}（人格未封存）`)
      return
    }
    if (disposed) return
    unregisterFunctional = await registry.register({
      id: HUMANITY_FUNCTIONAL_ID,
      name: HUMANITY_FUNCTIONAL_NAME,
      description: '带着人设去干活：命令、代码、技能、Office、插件开发。工具全开。',
      order: 1,
      plugins: functionalPlugins(),
    })
    functional = true
    log.info(`预设已注册：${HUMANITY_FUNCTIONAL_NAME}`)
  }

  const applyState = async (wantSealed: boolean): Promise<void> => {
    await applyMain()
    await applyFunctional(wantSealed)
  }

  const sync = (): void => {
    if (disposed) return
    const wantSealed = sealed()
    // 主预设只要注册过就不再动；功能预设跟着封存状态走。
    if (main && wantSealed === functional) return
    queue = queue
      .then(() => applyState(wantSealed))
      .catch((error: unknown) =>
        reportBootFailure(log, `预设注册失败（保持现有清单）：${describeError(error)}`, error),
      )
  }

  // 注册是异步的：先排进队列，避免与首次同步竞争。
  sync()
  /** 首次注册的队尾：`ready()` 等它。之后 `sync()` 再排队也不影响这个快照。 */
  const firstSync = queue

  return {
    sync,
    ready: () => firstSync,
    dispose: () => {
      disposed = true
      const stops = [unregisterMain, unregisterFunctional]
      unregisterMain = undefined
      unregisterFunctional = undefined
      for (const stop of stops) if (stop !== undefined) void stop().catch(() => {})
    },
  }
}
