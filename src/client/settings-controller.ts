/**
 * 设置页的**状态机**：读 / 写顶层配置命名空间（`humanity`）。
 *
 * ### 为什么单独一个控制器
 *
 * 顶层配置与四份模块数据是两种东西：前者是"TA怎么运行"，后者是"TA是什么状态"。
 * 设置页要改的是前者，而且改法只有一种（打补丁），与四个模块各自的命令槽、整份写回都不同。
 * 混进任一个模块控制器，都会让那个控制器背上一个不属于它的命名空间。
 *
 * ### 为什么用补丁不用整份替换
 *
 * `Config()` 解析出来的是一份**完整**配置（含所有默认值）。整份 `replace` 回去，
 * 等于把用户没碰过的项也按当前值钉死进覆盖层 —— 以后我们改默认值，对方就再也收不到。
 * 补丁只写真的动过的那几条。
 * @module deepseek-harness-humanity/client/settings-controller
 */
import type { HumanityConfig, WorkbenchMode } from '../host/config.js'
import { HUMANITY_NAMESPACE } from './persona-channel.js'
import type { PlaneChannel } from './plane-channel.js'

/** 设置页的四种状态。`idle` 与 `loading` 在界面上同一句话。 */
export type SettingsStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'failed'

/** 设置页看到的快照。 */
export interface SettingsSnapshot {
  status: SettingsStatus
  /** 宿主是否接受写入。 */
  writable: boolean
  /** 宿主解析出来的完整配置；没读到之前是 `undefined`（不编默认值）。 */
  config: HumanityConfig | undefined
  /** 乐观并发用的修订号。 */
  revision: number
  saving: boolean
  error: string | undefined
  /** 最近一次保存成功的时刻（ISO 8601；空串 = 这次打开还没存过）。 */
  savedAt: string
}

/** 初始快照。 */
const INITIAL: SettingsSnapshot = {
  status: 'idle',
  writable: false,
  config: undefined,
  revision: 0,
  saving: false,
  error: undefined,
  savedAt: '',
}

/**
 * 设置页控制器。
 *
 * 与其它四个控制器同形（`attach` / `detach` / `load`），所以能直接交给 `attachRemoteController`
 * 接线，不必为它单写一套注入逻辑。
 */
export class SettingsWorkbenchController {
  private state: SettingsSnapshot = INITIAL
  private channel: PlaneChannel | undefined
  private readonly listeners = new Set<() => void>()

  /** 订阅状态变化；返回退订函数（直接交给 `useSyncExternalStore`）。 */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** 当前快照。引用稳定：只有 `update()` 会换对象。 */
  readonly getSnapshot = (): SettingsSnapshot => this.state

  /**
   * 接上数据面通道。
   * @param channel - 与本插件其余四个控制器同一条通道。
   */
  attach(channel: PlaneChannel): void {
    this.channel = channel
    void this.load({ quiet: true })
  }

  /** 摘掉通道：之后所有写入都是空操作，界面显示未就绪。 */
  detach(): void {
    this.channel = undefined
    this.update({ status: 'unavailable', writable: false })
  }

  /**
   * 读一次配置。
   *
   * `quiet` 表示"后台重读"：失败时不把界面打成错误态（否则轮询一次网络抖动就让整页变红）。
   * @param options - `quiet`：静默重读。
   */
  async load(options: { quiet?: boolean } = {}): Promise<void> {
    const channel = this.channel
    if (channel === undefined) {
      this.update({ status: 'unavailable', writable: false })
      return
    }
    if (options.quiet !== true) this.update({ status: 'loading', error: undefined })
    let result: Awaited<ReturnType<PlaneChannel['describe']>>
    try {
      result = await channel.describe()
    } catch (error) {
      this.update({
        status: options.quiet === true ? this.state.status : 'failed',
        error: error instanceof Error ? error.message : String(error),
      })
      return
    }
    if (!result.ok) {
      this.update({
        status: options.quiet === true ? this.state.status : 'failed',
        error: result.error.message,
      })
      return
    }
    const view = result.value.namespaces.find((entry) => entry.ns === HUMANITY_NAMESPACE)
    if (view === undefined) {
      // 命名空间不在 = 这个版本还没接上（不是"配置读不到"）。界面要如实说未就绪。
      this.update({ status: 'unavailable', writable: false })
      return
    }
    this.update({
      status: 'ready',
      writable: result.value.writable,
      config: view.value as HumanityConfig,
      revision: view.revision,
      error: undefined,
    })
  }

  /**
   * 打一个补丁。
   *
   * 修订号冲突（别人同时在改）时不自动重试：这一页的写入都是用户点的，
   * 悄悄重试等于把对方没看到的那个改动盖掉。让 `load()` 把新值拉回来，对方自己再点一次。
   * @param patch - 要深合并进覆盖层的字段。
   * @returns 成功为 `true`。
   */
  async patch(patch: Record<string, unknown>): Promise<boolean> {
    const channel = this.channel
    if (channel === undefined) {
      this.update({ error: '通道未就绪' })
      return false
    }
    if (this.state.writable !== true) return false
    this.update({ saving: true, error: undefined })
    let result: Awaited<ReturnType<PlaneChannel['update']>>
    try {
      result = await channel.update(HUMANITY_NAMESPACE, patch, this.state.revision)
    } catch (error) {
      this.update({ saving: false, error: error instanceof Error ? error.message : String(error) })
      return false
    }
    if (!result.ok) {
      this.update({ saving: false, error: result.error.message })
      return false
    }
    // 宿主的 `update` 返回的就是**写完之后的完整一份**（不是补丁），直接采用，不再回读。
    this.update({
      saving: false,
      config: result.value.value as HumanityConfig,
      revision: result.value.revision,
      savedAt: new Date().toISOString(),
    })
    return true
  }

  /**
   * 切换工作台模式。
   * @param mode - 目标模式。
   */
  async setMode(mode: WorkbenchMode): Promise<boolean> {
    return this.patch({ workbenchMode: mode })
  }

  /** 换一个新状态对象并通知订阅者。 */
  private update(patch: Partial<SettingsSnapshot>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }
}
