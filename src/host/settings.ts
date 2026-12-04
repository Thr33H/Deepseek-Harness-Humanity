import type { Context } from '@deepseek-ai/cordis'
// 这个 type-only 导入不是装饰：`Context.settings` 的类型合并（declare module '@deepseek-ai/cordis'）
// 由 `@deepseek-ai/dsh-settings` 提供；不导入它，下面 `sctx.settings` 在编译期就不存在。
import type { SettingsProvider } from '@deepseek-ai/dsh-settings'

import { Config, type HumanityConfig } from './config.js'
import type { DataPlane } from './data-plane.js'
import type { DocumentStore } from './documents.js'
import { mergeDocument } from './documents.js'
import type { Log } from './log.js'

/**
 * 设置命名空间名。
 *
 * 它同时是对方在工作台配置面里看到的分组名，因此与包名解耦：包名可以改，
 * 已经写在对方设置文件里的分节名不能改（改了就等于让老对方丢掉自己的覆盖值，违反 G-004）。
 */
export const SETTINGS_NAMESPACE = 'humanity'

/** 开关的读取入口。 */
export interface SettingsBridge {
  /** 当前生效配置：schema 默认 → 组合配置 → 对方覆盖。 */
  read(): HumanityConfig
  /**
   * 改配置（只写**覆盖层**，不冻结组合配置里的值）。
   *
   * 写入走自有数据面（`POST /api/humanity/replace|update`）：工作台上的开关与「TA的房间」
   * 都从这里落地。数据面缺席时**明确报错**，不静默吞掉。
   * @param patch - 深合并进覆盖层的补丁。
   */
  write(patch: Record<string, unknown>): Promise<void>
  /**
   * 开关此刻能不能改：数据面已挂上为 `true`。
   * `false` 表示开关只来自组合配置，对方在工作台里改不动——工作台据此显示只读提示。
   */
  readonly attached: boolean
}

/**
 * 把开关挂到自有数据面上。
 *
 * **挂载时机为什么仍挂在 `ctx.inject(['settings'], …)` 上**（现在并不读它的值）：
 * 装配期调用本函数时，各模块还没装好（`index.ts` 里模块在之后才装），而挂载会立刻回调一次
 * `onChange` —— 那一次同步必须发生在模块齐全之后。`ctx.inject` 的回调正是"服务就绪之后"这个时机，
 * 比装配期晚一步。这层依赖只用于对齐时机，不代表还要读官方的设置服务。
 *
 * 数据面缺席（旧宿主、或数据面挂载失败）时开关只能读组合配置：**明确报错**，工作台转只读，
 * 对话与 Agent 工具照常。
 *
 * @param ctx - 本插件的上下文。
 * @param entry - 组合配置里的入口值，作为 `base` 层，也是数据面缺席时的回退值。
 * @param onChange - 已提交变更的回调；**挂载时也会立刻触发一次**，调用方不必再手动同步一次。
 * @param log - 日志门面。
 * @param plane - 数据面（缺席 = 开关不可改）。
 * @param documents - 文档表句柄（存储异步打开，这里传读取闭包）。
 */
export function installSettings(
  ctx: Context,
  entry: HumanityConfig,
  onChange: (next: HumanityConfig) => void,
  log: Log,
  plane?: DataPlane,
  documents?: () => DocumentStore | undefined,
): SettingsBridge {
  /** 当前权威配置的来源。数据面挂上之后由它换掉。 */
  let source: () => HumanityConfig = () => entry
  let attached = false
  /** 写入入口：数据面挂上才有；没有就**明确报错**（静默失败正是真机踩过的坑）。 */
  let write: ((patch: Record<string, unknown>) => Promise<void>) | undefined

  ctx.inject(['settings'], () => {
    if (plane === undefined || documents === undefined) {
      log.error(
        '自有数据面缺席：模块开关本次只能读组合配置、无法在工作台修改；其余功能不受影响。',
      )
      return
    }
    const mounted = mountPlaneSwitches(plane, documents, entry, (read) => {
      // **每次现算，不缓存快照。**
      //
      // 缓存踩过（2026-11-22）：初始同步发生在存储就绪之前，那时覆盖层是空的，
      // 算出来是默认配置（`independentJudgment: true`）。缓存下来之后，等存储就绪、
      // 用户那条 `false` 真的读得到时，**已经没人重算了** —— 于是"关了独立判断"
      // 重启后照样注入那一段提示词。
      source = read
      attached = true
      onChange(read())
    }, log)
    write = mounted.write
    log.info('模块开关由自有数据面承载（POST /api/humanity/replace|update）')

    return () => {
      source = () => entry
      attached = false
      write = undefined
      mounted.off()
      log.info('数据面摘除：开关回退到组合配置，工作台转为只读')
    }
  })

  return {
    read: () => source(),
    write: async (patch) => {
      if (write === undefined) throw new Error('数据面还没挂上：这次改动没有落地（稍后再试）')
      return write(patch)
    },
    get attached() {
      return attached
    },
  }
}

/**
 * 把开关命名空间挂到自有数据面上（0.1.7 路径）。
 *
 * 语义必须与官方 settings 逐条对齐：
 * - 客户端读到的 `value` 是**已解析**的配置（schema 默认 → 组合入口 → 对方覆盖），
 *   而不是"只有对方改过的那几个字段" —— 否则工作台会把没改过的开关显示成未设置；
 * - 对方层（落盘的那份）只存**覆盖**：`update` 合并的是覆盖层，不是解析后的全量，
 *   不然一次拨动就会把组合配置里的值冻成对方值；
 * - 每次提交后回调 `onChanged`，让模块开关即时生效（P-030）。
 * @param plane - 数据面。
 * @param documents - 文档表句柄。
 * @param entry - 组合入口（base 层）。
 * @param onChanged - 每次提交后回调（拿到的是已解析配置）。
 * @param log - 日志门面。
 * @returns 摘除动作与"改开关"的写入入口。
 */
function mountPlaneSwitches(
  plane: DataPlane,
  documents: () => DocumentStore | undefined,
  entry: HumanityConfig,
  /** 收到的是**读取函数**而不是快照：每次要值的时候现算，别缓存（见调用方的说明）。 */
  onChanged: (read: () => HumanityConfig) => void,
  log: Log,
): { off: () => void; write: (patch: Record<string, unknown>) => Promise<void> } {
  const overrides = (): Record<string, unknown> => {
    const stored = documents()?.read(SETTINGS_NAMESPACE)?.value
    return typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}
  }
  const resolved = (): HumanityConfig => Config(mergeDocument(entry, overrides()) as unknown as HumanityConfig)

  const write = async (next: unknown, expectedRevision: number | undefined): Promise<void> => {
    const store = documents()
    if (store === undefined) throw new Error('存储未就绪，模块开关本次无法写入（请稍后重试）')
    const current = store.read(SETTINGS_NAMESPACE)?.revision ?? 0
    if (expectedRevision !== undefined && expectedRevision !== current) {
      throw new Error(`${SETTINGS_NAMESPACE} 的修订号对不上（读到 ${String(expectedRevision)}，当前 ${String(current)}），请重读后再写`)
    }
    await store.write(SETTINGS_NAMESPACE, next)
    onChanged(resolved)
  }

  const off = plane.register({
    ns: SETTINGS_NAMESPACE,
    view: () => ({ value: resolved(), revision: documents()?.read(SETTINGS_NAMESPACE)?.revision ?? 0 }),
    replace: (value, expectedRevision) => write(value, expectedRevision),
    update: (patch, expectedRevision) => write(mergeDocument(overrides(), patch), expectedRevision),
  })
  // 初始同步：官方 attach 时也会立刻触发一次（调用方不必自己再同步一遍）。
  // 传的是函数不是值 —— 调用方会一直用它现算，存储就绪后才拿得到真实覆盖层。
  onChanged(resolved)
  log.info(`开关命名空间 ${SETTINGS_NAMESPACE} 已挂到自有数据面`)
  return {
    off,
    // 面板改开关/房间走这里：合并的是**覆盖层**，不是解析后的全量值。
    write: (patch) => write(mergeDocument(overrides(), patch), undefined),
  }
}
