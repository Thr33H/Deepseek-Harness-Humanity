/**
 * 设置 RPC 的**客户端通道类型**，以及两张卡各自的命名空间名。
 *
 * 为什么自己声明而不 import 官方类型：生成出来的 Remote 类型面要一串本仓库没有安装的 DSH 包
 * （typert-protocol / api-settings-controller / credentials…）才能解析；缺一个，
 * 相关类型就整体退化成 `any` —— 那时类型检查表面通过、实际什么都没查。
 * 与其依赖一条随时会断的链，不如把**我们真正调用的三个方法**按官方契约声明成结构类型
 * （与宿主 `store.ts` 声明 `DefineDomainModule` 同一取舍）。
 *
 * 契约出处（DSH 0.1.5-rc.2，`dsh-api-settings-controller/lib/typert.remote-client.d.ts`）：
 * `settings.describe()` / `settings.replace(ns, section, expectedRevision)` / `settings.update(ns, patch, expectedRevision)`。
 * @module deepseek-harness-humanity/client/persona-channel
 */
// ⚠️ 这行 type-only 导入不是摆设：它把 `@deepseek-ai/cordis` 的模块图**完整载入**排在最前面。
// 本仓库其它文件对 Context 的增补（槽位、locale、connection…）生效与否取决于根文件处理顺序 ——
// cordis 的 context.d.ts 与 fiber.d.ts 互为循环增补，对首次载入路径敏感。显式导入让载入顺序
// 不再靠文件名巧合（M5 新增客户端文件改过字母序，实测 Context 的成员会整批消失）。
import type {} from '@deepseek-ai/cordis'

/**
 * 灵魂卡的命名空间。
 *
 * **必须**与宿主 `src/host/persona/document.ts` 的 `SOUL_NAMESPACE` 相同。这里重复一个字面量
 * 而不是 import 那个模块：`document.ts` 会牵连 schemastery 与 cordis 的服务面，
 * 整棵宿主树都不该进浏览器 bundle。两边一致性由 `test/client-bundle.test.mjs` 断言。
 */
export const SOUL_NAMESPACE = 'humanity-soul'

/** 身份卡的命名空间（同上，对应宿主的 `IDENTITY_NAMESPACE`）。 */
export const IDENTITY_NAMESPACE = 'humanity-identity'

/**
 * Remote 调用的返回信封（与 `@deepseek-ai/dsh-typert-protocol` 的 `RemoteResult` 同形）。
 */
export type RemoteOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly message: string } }

/**
 * 设置命名空间的视图（只声明我们读的字段）。
 *
 * `revision` 是**必须**带回去的：它是"我读到的是第几版"，写回时带上，宿主的乐观并发控制
 * 才能在有人并发改动时拒绝这次写入，而不是静默覆盖。两张卡各自一个修订号 —— 改灵魂卡
 * 不会让身份卡的保存变成冲突。
 */
export interface CardNamespaceView {
  readonly ns: string
  /** 已解析（schema 默认 → 组合层 → 用户层）的命名空间值。 */
  readonly value: unknown
  /** 读取时的用户层修订号；写回时必须带回去。 */
  readonly revision: number
}

/**
 * 独立判断开关与模式所在的命名空间（= 宿主 `settings.ts` 的 `SETTINGS_NAMESPACE`）。
 *
 * 与两个卡片命名空间同一约定：字面量在这里重复一份（不 import 宿主模块），
 * 一致性由 `test/client-bundle.test.mjs` 断言。
 */
export const HUMANITY_NAMESPACE = 'humanity'

/** 设置 RPC 的客户端面：两张卡共用同一套通道（裁决 3：复用设置 RPC，不新建 gateway）。 */
export interface CardChannel {
  describe(): Promise<RemoteOutcome<{ readonly writable: boolean; readonly namespaces: readonly CardNamespaceView[] }>>
  replace(
    ns: string,
    section: Record<string, unknown>,
    expectedRevision: number | undefined,
  ): Promise<RemoteOutcome<CardNamespaceView>>
  /**
   * 把一个补丁**合并**进命名空间的用户层（官方语义：`update` 是深合并，不动没提到的字段）。
   *
   * 为什么开关用它而不是 `replace`：`replace` 是整体替换，只写一个字段会把用户对同一个命名空间的
   * 其它覆盖（模块开关、记忆模式…）全部退回默认值 —— 那是数据丢失。
   */
  update(
    ns: string,
    patch: Record<string, unknown>,
    expectedRevision: number | undefined,
  ): Promise<RemoteOutcome<CardNamespaceView>>
  /**
   * 请求封存（一辈子一次）。
   *
   * 工作台只负责"提交"：先把两张卡的草稿存下去，再调这个；宿主跑完封存流程，
   * 把两张卡的最新投影一起带回来（第三方没有推送 seam，见 `plane-channel.ts` 文件头）。
   */
  seal(): Promise<RemoteOutcome<{ readonly writable: boolean; readonly namespaces: readonly CardNamespaceView[] }>>
}
