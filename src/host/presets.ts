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
 * ### 只有一个预设（用户 2026-12-05 定）
 * 以前分「Humanity 沉浸」和「Humanity 功能」两个：一个只陪伴，一个带着人设去干活。
 * 实际用起来是**两套工具、两个身份**：她在"陪伴"那套里连做张表格、装个插件都做不到，
 * 用户的原话是"她现在啥也干不了"。所以合并成一个 `humanity` —— 能力全给，性格不由工具多少决定。
 *
 * 合并之后也就没有"按封存状态换清单"这件事了：注册一次，内容永不变。
 * 未初始化与正式人格的差别**只落在提示词上**（每轮现算，不需要动预设）。
 *
 * ### 插件清单从哪来
 * 包名与配置**逐个核对自** DSH 0.2.2-rc.3 的实际合成配置（`dsh --profile web --dump-config`），
 * 不是照文档猜的。`compaction` 那一行是 loader 的 group（`name: cordis:group`），
 * 子项放在 `config` 数组里，与官方写法逐字一致。
 * @module humanity/presets
 */
import type { Context } from '@deepseek-ai/cordis'

import { describeError, reportBootFailure, type Log } from './log.js'

/** Humanity 预设的 id（静态默认值也指向它）。 */
export const HUMANITY_PRESET_ID = 'humanity'

/** 工作台里显示的名字。 */
export const HUMANITY_PRESET_NAME = 'Humanity'

/*
 * 【教训，2026-11-14 真机】工具闸**不能装在预设作用域**。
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

/**
 * Office 工具包在 3.x 改了名：`@deepseek-ai/dsh-tool-office` → `@deepseek-ai/dsh-tool-document`
 * （行 id 也从 `tool-office` 变成 `tool-document`；升级指南 office-tools-renamed-document）。
 * 预设清单是 JS 对象、没经过 loader 的 YAML 迁就，所以按**当前 run 的 DSH 安装里哪个包真的解析得到**
 * 来选：从正在运行的 dsh 入口（`process.argv[1]`，即 `.../@deepseek-ai/dsh/lib/bin.js`）出发 resolve。
 */
function officeEntry(): Entry {
  return resolvesFromDshEntry('@deepseek-ai/dsh-tool-document/package.json')
    ? { id: 'tool-document', name: '@deepseek-ai/dsh-tool-document' }
    : { id: 'tool-office', name: '@deepseek-ai/dsh-tool-office' }
}

/**
 * 从 dsh 的入口脚本出发解析一个包（解析得到 ⇒ true）。
 *
 * 拿不到入口/内置模块（非 Node 启动器）时按**当前版本（3.x 的 document）**算：这是现役部署的形状；
 * 入口在、但解析失败（0.2.x 没有 document 包）⇒ 老名字。
 */
function resolvesFromDshEntry(specifier: string): boolean {
  const proc = (globalThis as {
    process?: { argv?: string[]; getBuiltinModule?: (id: string) => unknown }
  }).process
  const entry = proc?.argv?.[1]
  const nodeModule = proc?.getBuiltinModule?.('node:module') as
    | { createRequire?: (filename: string) => { resolve: (id: string) => string } }
    | undefined
  if (typeof entry !== 'string' || entry === '' || typeof nodeModule?.createRequire !== 'function') return true
  try {
    nodeModule.createRequire(entry).resolve(specifier)
    return true
  } catch {
    return false
  }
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

/**
 * Humanity 唯一的一套能力（2026-12-05 用户："别搞两种模式了，就一个 Humanity，权限给到底"）。
 *
 * 合并前的教训：分成「沉浸/功能」两套之后，她在日常那套里连做张表格、装个插件都做不到，
 * 用户的原话是"她现在啥也干不了"。工具多少不该由"她此刻在不在上班"决定。
 *
 * 这一份 = 官方 standard 预设的能力面 + humanity 自己的两件（`present` 递东西、`plugin_manager`）。
 * **没放**的只有三类，都是"多人协作/项目管理"的语言，与陪伴相冲，要加随时说：
 * 子代理（`tool-subagent`）、工作流（`tool-workflow`）、计划模式（`plan-mode`）。
 * 也仍然没有 `tool-ask-user`（2026-11-15 用户裁定：弹框会把对话切成办手续）。
 *
 * 包名与配置逐个核对自 DSH 0.2.2-rc.5 的实际合成配置，不是照文档猜的。
 * @returns 预设的插件清单。
 */
export function humanityPlugins(): Entry[] {
  return [
    // 前缀置空：预设自带那句 "coding agent" 会把人格卡降格成"角色扮演"
    // （2026-09-25 真机取证）。"她是谁"由 humanity 自己注入（见 `persona/prompt.ts`）。
    // 后缀不动：它默认是工作目录那句事实，由 `cordis.patch.yml` 的 system-prompt 那行统一给。
    { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: '' } },
    { id: 'agent-instructions', name: '@deepseek-ai/dsh-agent-instructions', config: { maxBytes: 65536 } },
    { id: 'time-context', name: '@deepseek-ai/dsh-time-context' },
    { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash' },
    { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs', config: { applyPatch: false } },
    { id: 'tool-fs-search', name: '@deepseek-ai/dsh-tool-fs-search', config: { sampleOverCapGlobResults: false } },
    { id: 'tool-jobs', name: '@deepseek-ai/dsh-tool-jobs' },
    { id: 'tool-schedule', name: '@deepseek-ai/dsh-tool-schedule' },
    { id: 'skill-filesystem', name: '@deepseek-ai/dsh-skill-filesystem' },
    { id: 'tool-skill', name: '@deepseek-ai/dsh-tool-skill' },
    { id: 'command-goal', name: '@deepseek-ai/dsh-command-goal' },
    { id: 'tool-goal', name: '@deepseek-ai/dsh-tool-goal' },
    { id: 'tool-todo', name: '@deepseek-ai/dsh-tool-todo', config: { allowParallelInProgress: true } },
    { id: 'tool-web', name: '@deepseek-ai/dsh-tool-web', config: { fetch: true } },
    { id: 'tool-cordis', name: '@deepseek-ai/dsh-tool-cordis' },
    /**
     * Office（2026-12-05）：技能包 `@deepseek-ai/dsh-skill-office` 在宿主层已经挂好，
     * 这里要的是"读技能"的手。`office_render/convert/recalculate`（3.x 起叫 `document_*`）
     * 是**读了技能之后**才出现在工具清单里的（DSH 的设计）—— 所以工具清单里暂时没有它们不算故障。
     * 包名按版本选：`officeEntry()`（3.x 是 `@deepseek-ai/dsh-tool-document`）。
     */
    officeEntry(),
    /**
     * 插件管理：挂的是**工具模块**（`/tools`），不是 `dsh-plugin-manager` 本身 ——
     * 服务在宿主里已经跑着一份，预设里再挂一遍会开第二个实例。官方 standard 预设就是这么挂的。
     */
    { id: 'tool-plugin-manager', name: '@deepseek-ai/dsh-plugin-manager/tools' },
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
export function installPresets(ctx: Context, log: Log): PresetHandle {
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
    handle = createRegistration(log, registry)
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
 *
 * 只做一件事 —— 注册 `humanity`，一次性、内容永不变。合并成一个预设之后，
 * "按封存状态换清单"那条路就不存在了（封存与否只影响提示词，每轮现算）。
 * @param log - 日志门面。
 * @param registry - 已就绪的预设注册表。
 */
function createRegistration(log: Log, registry: PresetRegistry): PresetHandle {
  let unregister: (() => Promise<void>) | undefined
  let disposed = false

  const first = (async () => {
    if (disposed) return
    unregister = await registry.register({
      id: HUMANITY_PRESET_ID,
      name: HUMANITY_PRESET_NAME,
      description: '她就是她：全部能力都在，性格不由工具多少决定。',
      order: 0,
      plugins: humanityPlugins(),
    })
    log.info(`预设已注册：${HUMANITY_PRESET_NAME}`)
  })().catch((error: unknown) => {
    reportBootFailure(log, `预设注册失败（她将只有宿主级工具）：${describeError(error)}`, error)
  })

  return {
    /**
     * 空实现：合并成一个预设之后没有"换清单"这回事。
     *
     * 保留这个入口是因为调用方在人格封存/变化时会 `sync()` 一次 —— 那时清单已无需变动，
     * 让它什么都不做比删掉调用点更安全（调用点分布在封存、恢复、设置改写几处）。
     */
    sync: () => {},
    ready: () => first,
    dispose: () => {
      disposed = true
      const stop = unregister
      unregister = undefined
      if (stop !== undefined) void stop().catch(() => {})
    },
  }
}
