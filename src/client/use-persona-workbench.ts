/**
 * 两张卡的**订阅与挂载**。
 *
 * 灵魂页与身份卡页各自订阅自己的控制器，但"订阅状态 + 挂载时读一次"这段必须只有一份：
 * 两页各写一遍，迟早会出现"一页读了、另一页没读"的时序差。
 *
 * 第三个参数（服务端快照）不能省：漏了它，任何 SSR / 预渲染路径都会直接抛
 * `Missing getServerSnapshot`。这里两端用同一个 getter —— 控制器的状态本来就是"当前这一份"。
 * @module deepseek-harness-humanity/client/use-persona-workbench
 */
import { useEffect, useSyncExternalStore } from 'react'

/**
 * 一个可订阅的卡片控制器（两张卡的控制器的共同形状）。
 *
 * 不写成 `CardWorkbenchController<TDoc, TState>`：那个类带一整套编辑入口，而本 hook 只需要
 * "订阅 + 读一次快照 + 重读"，收窄成结构类型后，页面组件拿到的快照类型也能正确推导出来。
 */
export interface CardWorkbenchSource<TState> {
  readonly subscribe: (listener: () => void) => () => void
  readonly getSnapshot: () => TState
  load(options?: { quiet?: boolean }): Promise<void>
}

/**
 * 订阅一张卡的状态，并在挂载时读一次。
 * @param controller - 该卡的控制器。
 * @returns 当前快照。
 */
export function usePersonaWorkbench<TState>(controller: CardWorkbenchSource<TState>): TState {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)

  // 挂载即读一次。控制器在通道 attach 时也会读一次；两次都是幂等的 GET，
  // 但先挂载后 attach 的时序（或反过来）都会因此收敛到"最终读到"。
  useEffect(() => {
    void controller.load()
  }, [controller])

  return state
}
