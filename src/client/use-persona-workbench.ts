/**
 * 人格工作台的**订阅与挂载**。
 *
 * 灵魂页与身份卡页读的是同一份人格文档、同一个控制器，所以"订阅状态 + 挂载时读一次"这段
 * 必须只有一份：两个页面各写一遍，迟早会出现"一个页面读了、另一个没读"的时序差。
 *
 * 第三个参数（服务端快照）不能省：漏了它，任何 SSR / 预渲染路径都会直接抛
 * `Missing getServerSnapshot`。这里两端用同一个 getter —— 控制器的状态本来就是"当前这一份"。
 * @module deepseek-harness-humanity/client/use-persona-workbench
 */
import { useEffect, useSyncExternalStore } from 'react'

import type { PersonaWorkbenchController } from './persona-controller.js'
import type { PersonaWorkbenchState } from './persona-document.js'

/**
 * 订阅人格工作台的状态，并在挂载时读一次。
 * @param controller - 人格工作台控制器。
 * @returns 当前快照。
 */
export function usePersonaWorkbench(controller: PersonaWorkbenchController): PersonaWorkbenchState {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)

  // 挂载即读一次。控制器在 remote 服务 attach 时也会读一次；两次都是幂等的 GET，
  // 但先挂载后 attach 的时序（或反过来）都会因此收敛到"最终读到"。
  useEffect(() => {
    void controller.load()
  }, [controller])

  return state
}
