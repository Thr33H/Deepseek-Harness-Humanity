/**
 * Humanity 套件 · 客户端半边。
 *
 * 职责：把工作台接入 DSH 的 Web 界面——一个侧栏入口，一个中央面板（DEVELOPMENT 4.1/4.5）。
 * 数据经 `connection.rpc` 走宿主自己的数据面（`/api/humanity/describe|replace|update`）。
 *
 * 下面几行 `import type {} from ...` 不是空操作：它们把 DSH 的槽位、服务与 Remote 面声明拉进
 * 类型程序。`ctx.slots` / `ctx.locale` / `ctx.connection` 以及 `sidebar.panellist`、`main` 两个槽位
 * 契约都由这些包通过 `declare module` 声明；不引入就既没有类型，也发现不了契约变更。
 * `import type` 在打包时会被完全擦除，不会产生任何运行时依赖。
 *
 * ⚠️ 值导入的红线：只有 `build-client.mjs` 的 `PLATFORM_EXTERNALS`（shell 静态模块表）里列出的
 * 包才能出现在这份图里，其余 `@deepseek-ai/*` 一律只能 `import type`。
 * 违反这条不是"这个插件少个功能"，而是**整个 Web UI 的插件加载失败**。
 * @module deepseek-harness-humanity/client
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { createElement } from 'react'

import { EmotionWorkbenchController } from './emotion-controller.js'
import { EvolutionWorkbenchController } from './evolution-controller.js'
import { HumanityPanelIcon } from './HumanityPanelIcon.js'
import { PANEL_LABEL, PANEL_ORDER, WORKBENCH_ID } from './ids.js'
import { en, NS, zh } from './locales.js'
import { EMOTION_NAMESPACE } from './emotion-channel.js'
import { EVOLUTION_NAMESPACE } from './evolution-channel.js'
import { MEMORY_NAMESPACE } from './memory-channel.js'
import { IdentityWorkbenchController, SoulWorkbenchController } from './persona-controller.js'
import { IDENTITY_NAMESPACE, SOUL_NAMESPACE } from './persona-channel.js'
import { MemoryWorkbenchController } from './memory-controller.js'
import { attachRemoteController } from './remote-attach.js'
import { SettingsWorkbenchController } from './settings-controller.js'
import { createWorkbenchSeat } from './WorkbenchSeat.js'

/** Cordis 插件名，浏览器侧诊断用。 */
export const name = 'humanity-client'

/**
 * 需要的服务。这两个是真正的前置条件：没有 slots 就无处注册，没有 locale 面板文案无法解析。
 * 它们都由 Web 组合固定提供，因此声明成硬依赖不会带来加载风险。
 *
 * `connection` **故意不在这里**：它是可选 seam。没有它时工作台照常打开，只是各页显示
 * "通道未就绪"，而不是让整个入口消失。attach/detach 交给 `remote-attach.ts` 的 `ctx.inject`。
 */
export const inject = ['slots', 'locale']

/** 字典注册的动作：注册失败（如同名命名空间被占用）**不许抛**，否则整块 UI 消失。 */
function registerLocale(ctx: Context): void {
  ctx.effect(() => {
    try {
      return ctx.locale.register(NS, { zh, en })
    } catch (error) {
      console.error('[humanity] 文案字典注册失败，将使用键名兜底', error)
      return () => {}
    }
  }, 'humanity: 文案字典')
}

/**
 * 注册一个槽位：**任何失败都只记日志**。
 *
 * `ctx.slots.register` 会因为各种契约原因抛（重复 key、槽位未声明、选项不合法…）。
 * 让它冒泡出去 = 客户端组合失败 = 整块 UI 消失；而少一个入口最多是"功能暂时看不到"。
 * @param what - 日志里用的名字。
 * @param register - 真正的注册动作。
 */
function safeRegister(what: string, register: () => unknown): void {
  try {
    register()
  } catch (error) {
    console.error(`[humanity] ${what} 注册失败，已跳过（不影响外壳与其它的槽位）`, error)
  }
}

/** 侧栏入口。list 槽位：新增一个 id 是"并排多一个"，而不是顶掉别人。 */
function registerSidebarEntry(ctx: Context): void {
  const icon = (props: { size?: number; active?: boolean }): ReturnType<typeof createElement> =>
    createElement(HumanityPanelIcon, props)
  safeRegister('侧栏入口', () =>
    ctx.slots.inject('sidebar.panellist', () =>
      ctx.slots.register({ name: 'sidebar.panellist', id: WORKBENCH_ID, order: PANEL_ORDER, label: PANEL_LABEL }, icon),
    ),
  )
}

/** 主工作台。keyed 槽位，key 与侧栏入口 id 相同 —— 侧栏点击后正是按这个 key 分发。 */
function registerWorkbench(ctx: Context, seat: ReturnType<typeof createWorkbenchSeat>): void {
  // 挂 `main` 而不是 `root`：`root` 是整帧唯一占用者，注册它等于顶掉整个应用外壳。
  safeRegister('主面板', () =>
    ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: WORKBENCH_ID, locale: NS }, seat)),
  )
}

/**
 * 挂载工作台。
 * @param ctx - DSH 浏览器侧根上下文。
 */
export function apply(ctx: Context): void {
  registerLocale(ctx)

  // 六个状态机都不含 React，只持有"草稿/投影 + 远程通道"：
  // 两张卡各一个（数据在两个命名空间里，互不影响），加上四个只读观察窗。
  const soul = new SoulWorkbenchController()
  const identity = new IdentityWorkbenchController()
  const emotion = new EmotionWorkbenchController()
  const memory = new MemoryWorkbenchController()
  const evolution = new EvolutionWorkbenchController()
  const settings = new SettingsWorkbenchController()
  attachRemoteController(ctx, soul, SOUL_NAMESPACE, '灵魂卡')
  attachRemoteController(ctx, identity, IDENTITY_NAMESPACE, '身份卡')
  attachRemoteController(ctx, emotion, EMOTION_NAMESPACE, '情绪')
  attachRemoteController(ctx, memory, MEMORY_NAMESPACE, '记忆', { pollMs: 120_000 })
  attachRemoteController(ctx, evolution, EVOLUTION_NAMESPACE, '自主', { pollMs: 60_000 })
  // 设置页也要轮询：模式可能被另一个窗口改掉（沉浸模式必须立刻生效，不能等刷新）。
  attachRemoteController(ctx, settings, 'humanity', '设置', { pollMs: 60_000 })

  registerSidebarEntry(ctx)
  registerWorkbench(ctx, createWorkbenchSeat(soul, identity, emotion, memory, evolution, settings))
}

// 这几个符号导出是**给测试用的**（与第一方客户端插件导出自己的控制器同一做法）：
// 崩溃防线（属性兜底 / 错误边界）必须能被独立渲染验证，否则只能靠真机去撞。
export { SOUL_NAMESPACE, IDENTITY_NAMESPACE, HUMANITY_NAMESPACE } from './persona-channel.js'
export { SoulWorkbenchController, IdentityWorkbenchController } from './persona-controller.js'
export { MEMORY_NAMESPACE } from './memory-channel.js'
export { EMOTION_NAMESPACE, asEmotionDocument } from './emotion-channel.js'
export { EmotionWorkbenchController } from './emotion-controller.js'
export { asMemoryDocument } from './memory-document.js'
export { MemoryWorkbenchController } from './memory-controller.js'
export { HumanityPanelIcon } from './HumanityPanelIcon.js'
export { PersonaBoundary } from './PersonaBoundary.js'

export { EVOLUTION_NAMESPACE } from './evolution-channel.js'
export { EvolutionWorkbenchController } from './evolution-controller.js'
export { createWorkbenchSeat } from './WorkbenchSeat.js'
export { subscribeToProjection } from './remote-attach.js'

// 七个页面与外壳：测试要能独立渲染每一个页面（不经过槽位），所以从入口导出。
export { Workbench } from './shell/Workbench.js'
export { PAGES, DEFAULT_PAGE, type PageId } from './ids.js'
export { policyOf, MODES, type ModePolicy } from './mode.js'
export { SettingsWorkbenchController } from './settings-controller.js'
export { OverviewPage } from './pages/Overview.js'
export { SoulPage, ageOf, birthDateOf } from './pages/Soul.js'
export { IdentityCardPage } from './pages/IdentityCard.js'
export { EmotionPage } from './pages/Emotion.js'
export { MemoryPage } from './pages/Memory.js'
export { AutonomyPage, filterWorks } from './pages/Autonomy.js'
export { DiaryBook, filterDiaries, sortDiaries } from './DiaryBook.js'
export { SettingsPage } from './pages/Settings.js'
