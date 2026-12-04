/**
 * 人格的 Agent 工具：注册、封存 guard、以及生命周期的收敛。
 *
 * 为什么单独一个文件：这里管**生命周期**（何时注册/卸载），与工具业务
 * （`init.ts` / `soul-update.ts` / `soul-profile.ts` / `identity.ts`）是两件事。
 *
 * 三条设计约束（改动前先读）：
 * 1. **零硬依赖**（G-002）：`defineTool` 走 `loadOptional`，官方包缺失时只关掉"Agent 工具"；
 * 2. **封存在工具体之前拦**：`tools.guard()` 判掉"已经出生还想初始化""夹带封存字段"这类越权 ——
 *    不依赖参数 schema 是否写了这些字段；
 * 3. **审批可用性 fail-closed**：没有审批入口时"会丢内容的改动"一律拒绝、不写。
 * @module humanity/persona/tools
 */
// 只借类型：`ctx.approval` 的类型合并由这个包提供（不导入它，`ctx.inject(['approval'], …)` 编译期就不存在）。
import type {} from '@deepseek-ai/dsh-user-approval'
import type { Context } from '@deepseek-ai/cordis'
// 只借类型：`ctx.tools` 的类型合并由这个包提供；运行期的 `defineTool` 走 `loadOptional`（G-002）。
import type { defineTool as defineToolType } from '@deepseek-ai/dsh-tools'

import type { Log } from '../log.js'
import { installToolsSeam, type ToolsApi } from '../tools-seam.js'
import type { CardStore } from './document.js'
import { defineIdentityUpdateTool, IDENTITY_UPDATE_TOOL } from './identity.js'
import { defineInitTool, INIT_TOOL } from './init.js'
import type { PersonaSealer } from './seal.js'
import { defineSoulProfileTool, SOUL_PROFILE_TOOL } from './soul-profile.js'
import { defineSoulUpdateTool, SOUL_UPDATE_TOOL } from './soul-update.js'
import { requestApproval, watchApproval, type ApprovalSeam } from './tool-approval.js'
import { carriesSealedWrite, NOT_INITIALIZED_REASON, SEALED_REASON } from './tool-helpers.js'
import type { IdentityDocument, SoulDocument } from './types.js'

/** 卸载动作。与 cordis `ctx.effect` 的返回值同形。 */
export type Disposer = () => void

/**
 * 人格工具句柄。
 *
 * `setEnabled` 与 `dispose` 都是幂等的：配置每次变化都会调用一次，不需要调用方自己去重。
 */
export interface PersonaToolsHandle {
  setEnabled(enabled: boolean): void
  dispose(): void
}

/** 注册需要的两张卡，以及"TA的生日"这个顶层配置的写入口。 */
export interface CardStores {
  soul: CardStore<SoulDocument>
  identity: CardStore<IdentityDocument>
  /** 写顶层配置里的 `birthday`（只影响"TA多大"的显示）。 */
  setBirthday?(value: string): Promise<void>
  /** 封存流程（一辈子一次的唯一通道）。 */
  sealer: PersonaSealer
}

/**
 * 注册工具 + 一条封存 guard。
 * @param tools - 已就位的工具服务。
 * @param defineTool - 官方工具定义助手（经 `loadOptional` 取得）。
 * @param log - 日志门面。
 * @param stores - 两张卡的读写入口。
 * @param approvalOf - 取当前审批服务（可选 seam）；每次调用时现取，避免把死句柄闭进工具里。
 * @param includeInit - 是否注册 init；出生后必须为 false。
 * @returns 一次性卸载全部注册的动作。
 */
function registerAll(
  tools: ToolsApi,
  defineTool: typeof defineToolType,
  log: Log,
  stores: CardStores,
  approvalOf: () => ApprovalSeam | undefined,
  includeInit: boolean,
): Disposer {
  const askFor = (tool: string) => (exec: { agent?: unknown; callId?: string }, reason: string) =>
    requestApproval(approvalOf(), exec, tool, log, reason)

  const disposers: Disposer[] = [
    // 出生前只给 init：封存后 init **整个工具下线** —— 它的描述里"先在对话里引导对方…"
    // 是引导泄漏的根因，看不见才模仿不了，比描述里写禁令硬。
    ...(includeInit
      ? [tools.register(defineInitTool(defineTool, stores.sealer, stores.setBirthday))]
      : []),
    ...(includeInit
      ? []
      : [
          tools.register(defineSoulUpdateTool(defineTool, { soul: stores.soul, ask: askFor(SOUL_UPDATE_TOOL) })),
          tools.register(defineSoulProfileTool(defineTool, { soul: stores.soul, ask: askFor(SOUL_PROFILE_TOOL) })),
          tools.register(
            defineIdentityUpdateTool(defineTool, {
              identity: stores.identity,
              ask: askFor(IDENTITY_UPDATE_TOOL),
            }),
          ),
        ]),
    tools.guard((execution) => guardExecution(execution, stores)),
  ]

  log.info(
    includeInit
      ? `人格工具已注册（${INIT_TOOL}）`
      : `人格工具已注册（${SOUL_UPDATE_TOOL} / ${SOUL_PROFILE_TOOL} / ${IDENTITY_UPDATE_TOOL}）`,
  )
  return () => {
    for (const dispose of disposers.splice(0)) dispose()
  }
}

/**
 * 封存 guard：在工具体之前拦掉两类**结构上就能看出**的越权。
 * @param execution - 工具调用（名字 + 原始参数）。
 * @param stores - 两张卡的读写入口。
 * @returns 拒绝理由；放行时返回 undefined。
 */
function guardExecution(execution: { name: string; arguments: unknown }, stores: CardStores): string | undefined {
  const known = [INIT_TOOL, SOUL_UPDATE_TOOL, SOUL_PROFILE_TOOL, IDENTITY_UPDATE_TOOL]
  if (!known.includes(execution.name)) return undefined

  const born = (stores.soul.read().foundation.initializedAt ?? '') !== ''
  if (execution.name === INIT_TOOL && born) return SEALED_REASON
  if (execution.name !== INIT_TOOL && !born) return NOT_INITIALIZED_REASON
  // 参数 schema 里没有封存字段，但工具边界不该依赖"schema 里没写"。
  if (execution.name !== INIT_TOOL && carriesSealedWrite(execution.arguments)) return SEALED_REASON
  return undefined
}

/** 工具注册状态：开关、已加载的入口、当前那次注册的卸载动作与注册时的封存快照。 */
interface PersonaToolsState {
  enabled: boolean
  api?: { tools: ToolsApi; defineTool: typeof defineToolType }
  registered?: Disposer
  /** 当前注册对应的「已出生」判定；翻转时需要重注册。 */
  born?: boolean
}

/**
 * 让"开关状态"与"已注册状态"收敛到同一个目标上（幂等，可反复调用）。
 * @param state - 注册状态。
 * @param log - 日志门面。
 * @param stores - 两张卡的读写入口。
 * @param approvalOf - 取当前审批服务（可选 seam）。
 */
function syncTools(
  state: PersonaToolsState,
  log: Log,
  stores: CardStores,
  approvalOf: () => ApprovalSeam | undefined,
): void {
  // **数据还没真正可读时，什么决定都不做**：`attached` 只表示"命名空间注册上了"，
  // 而存储没就绪时读到的是默认文档（未出生）—— 据此注册就会把已出生的实例注册成 init 那一套。
  // 判定写成 `=== false` 而不是 `!`：测试里的结构化假 store 没有这个字段，`undefined` 应当照旧放行。
  if (stores.soul.ready === false) return

  const want = state.enabled && state.api !== undefined
  const born = (stores.soul.read().foundation.initializedAt ?? '') !== ''
  if (want && state.api !== undefined && (state.registered === undefined || state.born !== born)) {
    state.registered?.()
    state.born = born
    state.registered = registerAll(state.api.tools, state.api.defineTool, log, stores, approvalOf, !born)
    return
  }
  if (!want && state.registered !== undefined) {
    state.registered()
    state.registered = undefined
    state.born = undefined
    log.info('人格 Agent 工具已卸载')
  }
}

/**
 * 安装人格的 Agent 工具。
 *
 * `defineTool` 走 `loadOptional`：官方包缺失时这里只记一条日志并跳过注册，人格的其余部分
 * （命名空间读写、工作台编辑）照常工作（G-002 零硬依赖）。
 * @param ctx - 本插件的上下文（同时是注册的 owner fiber）。
 * @param log - 日志门面。
 * @param stores - 两张卡的读写入口。
 * @returns 带开关把手的句柄。
 */
export function installPersonaTools(ctx: Context, log: Log, stores: CardStores): PersonaToolsHandle {
  const state: PersonaToolsState = { enabled: true }
  let approval: ApprovalSeam | undefined
  const sync = (): void => syncTools(state, log, stores, () => approval)

  watchApproval(ctx, log, (seam) => {
    approval = seam
  })

  // 写入成功后重判注册（出生翻转把 init 下线 / 上线）；退订随本模块 fiber 卸载。
  ctx.effect(() => stores.soul.onDocumentChanged(sync), 'humanity: 灵魂卡变化后重判工具注册')
  ctx.effect(() => stores.soul.onAttached(sync), 'humanity: 灵魂卡接上后重判工具注册')

  installToolsSeam(
    ctx,
    log,
    (tools, defineTool) => {
      state.api = { tools, defineTool }
      sync()
    },
    () => {
      state.api = undefined
      state.registered?.()
      state.registered = undefined
    },
  )

  return {
    setEnabled(next) {
      state.enabled = next
      sync()
    },
    dispose() {
      state.enabled = false
      sync()
    },
  }
}
