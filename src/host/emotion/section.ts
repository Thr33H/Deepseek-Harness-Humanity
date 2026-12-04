/**
 * 情绪工作台的**设置命名空间**：宿主把当前状态投影进去，客户端只读。
 *
 * ### 为什么是独立命名空间 `humanity-emotion`
 *
 * 与人格/记忆同一条约定：`humanity` 是**开关**（配置），这一份是**数据**（会变的量）。
 * 混在一起会让"改开关"与"看状态"共用同一份写入校验。
 *
 * ### 为什么只有宿主写
 *
 * 工作台在这里是**观察窗**，不是控制器：情绪由事件与时间推动，不由人手动拨。
 * 所以文档里没有命令槽（记忆那边的 `request`），也没有客户端写入路径 ——
 * 少一个双向通道，就少一类"两个对方"的缺陷。
 *
 * ⚠️ `validate` 钩子**注册时也会跑一次**（真机事故见 `persona/section.ts` 的说明），
 * 所以这里只做最小形状检查，绝不做业务判定。
 * @module humanity/emotion/section
 */
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'

import type { Log } from '../log.js'
import { fallbackSettings, type SectionSettings } from '../plane-settings.js'
import { EMOTION_NAMESPACE, ENERGY_MAX, WARMTH_BASELINE } from './constants.js'
import type { EmotionView } from './view.js'

/**
 * 命名空间里的文档（= 宿主投影出来的视图 + 一条状态提示 + 一格命令槽）。
 *
 * ### 0.10 为什么加了命令槽
 *
 * 原来这里明确写着"工作台是观察窗，不设命令槽"。实验模式（lab）改了这个前提：
 * 它存在的意义就是**直接调参**，而情绪强度是存在状态里的真值，不是算出来的展示值
 * （`viewOf` 只是把存储值过一次对冲）。所以必须有**一条**受限的写入口。
 *
 * 形状与记忆那边同一条约定：客户端只往 `request` 里放一条指令，宿主读到就执行、
 * 清空、再重投影。客户端**不能**整份覆盖 —— 那会与投影互相覆盖成循环。
 */
export interface EmotionDocument extends EmotionView {
  /** 投影失败或尚未接上时给工作台的一句说明；正常为空串。 */
  notice: string
  /** 命令槽：`{ op: '' }` 表示没有命令。目前只认 `set`（改一条情绪的强度）。 */
  request: { op: string; value: string }
  /**
   * 情绪的时间线（最近 24 小时，见 `history.ts`）。
   *
   * 每一步的值顺序与 `EMOTION_KINDS` 一致 —— 界面按下标取，不靠键名。
   */
  history: { points: { at: string; values: number[] }[] }
}

/**
 * 命名空间 schema：只声明形状。
 *
 * 每个字段都有默认值，理由与 `memory/section-doc.ts` 一致：注册钩子会拿旧值跑一次校验，
 * 缺字段不该让整个命名空间注册失败（那会让工作台永远连不上）。
 */
export const EmotionDocSchema = Schema.object({
  charges: Schema.array(
    Schema.object({
      kind: Schema.string().default(''),
      label: Schema.string().default(''),
      target: Schema.string().default('world'),
      targetLabel: Schema.string().default(''),
      intensity: Schema.number().default(0),
      tier: Schema.string().default('calm'),
      cause: Schema.string().default(''),
      since: Schema.string().default(''),
      delta: Schema.number().default(0),
      before: Schema.number().default(0),
    }),
  ).default([]),
  // 被磨出来的敏感：没有时是空数组（工作台据此显示"还没有哪一处被磨到"）。
  sensitivities: Schema.array(
    Schema.object({
      kind: Schema.string().default(''),
      label: Schema.string().default(''),
      target: Schema.string().default('world'),
      targetLabel: Schema.string().default(''),
      level: Schema.number().default(0),
      cause: Schema.string().default(''),
      delta: Schema.number().default(0),
      levelBefore: Schema.number().default(0),
      at: Schema.string().default(''),
    }),
  ).default([]),
  warmth: Schema.number().default(WARMTH_BASELINE),
  warmthCause: Schema.string().default(''),
  compositeLabel: Schema.string().default(''),
  compositeParts: Schema.array(Schema.string()).default([]),
  perceived: Schema.string().default(''),
  perceivedAt: Schema.string().default(''),
  energy: Schema.number().default(ENERGY_MAX),
  energyLevel: Schema.string().default('fresh'),
  settledAt: Schema.string().default(''),
  updatedAt: Schema.string().default(''),
  notice: Schema.string().default(''),
  // 命令槽：客户端只写这里，宿主消费完清空（见文件头"为什么加了命令槽"）。
  request: Schema.object({
    op: Schema.string().default(''),
    value: Schema.string().default(''),
  }),
  // 时间线：与 `EmotionDocument.history` 同形；缺字段就补空（旧数据不该让命名空间注册失败）。
  history: Schema.object({
    points: Schema.array(
      Schema.object({
        at: Schema.string().default(''),
        values: Schema.array(Schema.number()).default([]),
      }),
    ).default([]),
  }),
})

/** 情绪工作台入口。 */
export interface EmotionSection {
  /** 把当前状态投影进命名空间（宿主在状态变化后调用）。 */
  refresh(): Promise<void>
  /** 是否已接上设置服务；false 表示工作台此刻读不到。 */
  readonly attached: boolean
  /**
   * 读**另一个**命名空间的当前值（只读）。
   *
   * 用途是取人格的「立场快照」（见 `stance.ts`）：判断对方的这句话对TA意味着什么，
   * 需要知道TA是谁。为什么从这里读、而不是让上层把人格传进来 —— 读人格要用**已经接上的**
   * 设置句柄，而那个句柄本来就住在这里（`state.settings`）；再加一条装配参数只是多一个会漏传的入口。
   * @param ns - 命名空间名。
   * @returns 当前值；没接上、没写过或读取抛错时 `undefined`。
   */
  read(ns: string): unknown
}

/** 命名空间接线状态：数据面句柄与就绪标记（注册与投影共享同一个对象）。 */
interface SectionState {
  bridge?: SectionSettings
  attached: boolean
  /** 正在投影：投影自己写盘会触发 `onChange`，不打这个闸就是"投影触发投影"的无限循环。 */
  projecting?: boolean
}

/** 读命名空间需要的两个外部事实（都现读，不把装配瞬间的快照闭进来）。 */
interface SectionDeps {
  state: SectionState
  view: () => EmotionView | undefined
  log: Log
  /**
   * 执行一条命令（实验模式改一条情绪的强度）。
   *
   * 由装配方注入：投影层只管"命令到了"，真正怎么改状态是情绪模块自己的事
   * （这条边界与记忆那边的 `consume` 一致）。
   */
  apply?: (request: { op: string; value: string }) => Promise<boolean>
  /** 现读时间线（没有就给空记录，界面画一条平线，不编历史）。 */
  history?(): { points: { at: string; values: number[] }[] }
}

/**
 * 投影一次：把当前视图覆盖进命名空间。
 *
 * ### 两道闸，缺一不可（0.10.2 真机修复）
 *
 * 投影本身是一次**写入**，而写入会触发 `onChange`，`onChange` 又调投影 ——
 * 这就是"投影触发投影"。原来只靠"同值写入去重"挡着，但视图里的强度**每次调用都按时间衰减**，
 * 两次结果永远不相等，于是去重永远不生效：文档被反复重写，修订号涨到几十万，
 * 之后**任何**客户端写入都会因为"修订号对不上"被拒（真机症状：填了值、接口 200、界面不动）。
 *
 * 所以：
 * 1. `projecting` 标志：投影期间再进来的 `onChange` 一律忽略；
 * 2. **值没变就不写**：把命令槽排除后逐字节比较，相同直接返回（这是不依赖标志的兜底）。
 *
 * 状态尚未装载 / 设置服务未接上时**什么都不写**（G-002 降级，而不是用一份空投影盖掉真数据）。
 * @param deps - 设置句柄与现读视图。
 */
async function project(deps: SectionDeps): Promise<void> {
  const { state, view, log } = deps
  const bridge = state.bridge
  const snapshot = view()
  if (bridge === undefined || snapshot === undefined || state.projecting === true) return
  const patch: Record<string, unknown> = {
    ...snapshot,
    notice: '',
    history: deps.history?.() ?? { points: [] },
  }
  try {
    const current = bridge.get(EMOTION_NAMESPACE)
    if (current !== undefined && projectionKey(current) === projectionKey(patch)) return
  } catch {
    // 读不到当前值就当"需要写"：投影一次比什么都不做安全。
  }
  state.projecting = true
  try {
    // 用 `update` 而不是 `replace`：缺的字段由 schema 默认值补，语义上是"覆盖这次投影的字段"。
    await bridge.update(EMOTION_NAMESPACE, patch)
  } catch (error) {
    log.warn('情绪投影写入失败（工作台可能看到旧数据）', error)
  } finally {
    state.projecting = false
  }
}

/**
 * 投影内容的比较键：**排除命令槽**。
 *
 * 命令槽是客户端的地盘，它变不等于投影变了；把它算进来，客户端每写一次命令就会
 * 被判定成"投影需要重写"，又点燃那个循环。
 * @param value - 文档或投影补丁。
 * @returns 可比较的字符串。
 */
function projectionKey(value: unknown): string {
  const raw = (value ?? {}) as Record<string, unknown>
  const { request: _ignored, ...rest } = raw
  return JSON.stringify(rest)
}

/**
 * 消费命令槽：执行、清空、再投影。
 *
 * 三步都不能省：不清空则下一次投影回来又被当成新命令（自触发循环）；
 * 不投影则界面上填的值要等下一轮才看得到。
 * @param deps - 接线状态与执行器。
 * @param request - 客户端放进命令槽的那一条。
 */
async function consume(deps: SectionDeps, request: { op: string; value: string }): Promise<void> {
  const { state, log } = deps
  const bridge = state.bridge
  if (bridge === undefined) return
  try {
    await deps.apply?.(request)
  } catch (error) {
    log.warn('情绪命令执行失败（这一条没有生效）', error)
  }
  try {
    await bridge.update(EMOTION_NAMESPACE, { request: { op: '', value: '' } })
  } catch (error) {
    log.warn('情绪命令槽清空失败（可能重复执行一次）', error)
  }
  await project(deps)
}

/**
 * 把命名空间挂到自有数据面；摘除时回到"工作台不可用"。
 * @param ctx - 本插件的上下文。
 * @param deps - 接线状态与现读视图。
 */
function attachSection(ctx: Context, deps: SectionDeps): void {
  const { state, log } = deps
  ctx.effect(() => {
    const hooks = {
      // 读取只走 `state.bridge` 现取，这个钩子如实签收但不使用（与人格/记忆同一条约定）。
      setSource: () => {},
      // 这里**没有**语义规则要拦：形状不对由 schema 管，命令的含义由 `apply` 把关。
      validate: () => {},
      /**
       * 客户端写了这份文档：要么是**命令**（实验模式调强度），要么是别的写入（重投影盖回去）。
       *
       * 一律现读一次命令槽再决定，不用闭包里的旧值 —— 客户端这一次写的可能就是命令。
       */
      onChange: () => {
        const bridge = state.bridge
        let pending: { op: string; value: string } | undefined
        try {
          const live = bridge?.get(EMOTION_NAMESPACE) as EmotionDocument | undefined
          if (live?.request !== undefined && live.request.op !== '') pending = live.request
        } catch {
          // 读不到就当"没有命令"：重投影一次是最安全的一侧。
        }
        if (pending !== undefined) {
          void consume(deps, pending)
          return
        }
        void project(deps)
      },
    }

    const plane = fallbackSettings()
    if (plane === undefined) {
      log.error('自有数据面缺席：情绪工作台本次不可用；对话与注入不受影响。')
      return () => {}
    }
    plane.installSection(ctx, EMOTION_NAMESPACE, EmotionDocSchema, EmotionDocSchema({}), hooks)
    state.bridge = plane
    state.attached = true
    log.info('情绪工作台已挂到自有数据面')
    void project(deps)

    return () => {
      state.bridge = undefined
      state.attached = false
    }
  }, 'humanity: 情绪命名空间')
}
/**
 * 把情绪挂到自有数据面（工作台的窗口 + 一格命令槽）。
 * @param ctx - 本插件的上下文。
 * @param log - 日志门面。
 * @param view - 现读视图。
 * @param apply - 执行命令（实验模式改强度）；不传则命令被忽略（只读部署）。
 * @returns 工作台入口。
 */
export function installEmotionSection(
  ctx: Context,
  log: Log,
  view: () => EmotionView | undefined,
  apply?: (request: { op: string; value: string }) => Promise<boolean>,
  history?: () => { points: { at: string; values: number[] }[] },
): EmotionSection {
  const state: SectionState = { attached: false }
  const deps: SectionDeps = { state, view, log, apply, ...(history === undefined ? {} : { history }) }
  attachSection(ctx, deps)
  return {
    refresh: () => project(deps),
    get attached() {
      return state.attached
    },
    read: (ns) => {
      const bridge = state.bridge
      if (bridge === undefined) return undefined
      try {
        return bridge.get(ns)
      } catch (error) {
        // 读不到人格只影响"判断得更准一点"，不该让情绪评估整条挂掉（G-002 同一条纪律）。
        log.warn(`读命名空间 ${ns} 失败：这次按通用判断（不影响对话）`, error)
        return undefined
      }
    },
  }
}
