/**
 * 两张卡共用的**状态容器**：持有当前快照与订阅者，负责"换快照并通知"与"改草稿"。
 *
 * 为什么单独一层：状态容器与远程同步是两件独立的事 —— 前者决定"界面看到什么、什么时候重渲染"，
 * 后者决定"怎么和宿主说话"。分成基类之后，控制器里只剩远程调用与用户操作。
 *
 * 泛型是这一层能被两张卡共用的关键：`TDoc` 是卡的文档形状（灵魂 / 身份），`TState` 是该卡的
 * 快照类型。身份卡没有改名这回事，所以它的快照就是基础快照本身；灵魂卡多一个 `renaming`。
 * @module deepseek-harness-humanity/client/persona-state
 */
import type { IdentityDocument, SoulDocument } from '../host/persona/types.js'
import type { CardIssue } from '../host/persona/types.js'
import { clone } from './persona-document.js'

/** 状态机的阶段：idle/loading 是还没读到，ready 可编辑，unavailable 是通道缺席，failed 是读失败。 */
export type CardStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'failed'

/**
 * 底部「添加」表单的草稿。
 *
 * 与卡片文档分开：这是**界面状态**，不进草稿、不参与保存，取消即丢弃。`kind` 是这一张卡
 * 自己的添加类别（灵魂是 `field` / `section`，身份是 `entry`），由各自的控制器解释。
 */
export interface CardAddForm {
  readonly kind: string
  /** 项名：字段名 / 小节名 / 词条键。 */
  readonly name: string
  /** 内容：字段值 / 小节首条 / 词条值。 */
  readonly value: string
}

/**
 * 「改名」的界面状态（两张卡都有：灵魂的自定义字段/小节、身份的词条）。
 *
 * 平时名称是纯文字；点「改名」才把**名称那一格**换成输入框 + 确定/取消。与添加表单、删除确认
 * 三者互斥，所以都放在控制器状态里而不是组件里：静态渲染就能断言"输入框出现了"，
 * 保存/重载之后也会一起清掉，不留指向已消失项的幽灵态。
 */
export interface CardRenameForm {
  /** 正在改名的项 id。 */
  readonly itemId: string
  /** 名字草稿（确认前的输入）。 */
  readonly name: string
}

/** 工作台快照。每次变更换一个新对象 —— `useSyncExternalStore` 靠引用比较发现变化。 */
export interface CardWorkbenchState<TDoc> {
  readonly status: CardStatus
  /** `failed` 时的原始原因（远端消息），用于诊断。 */
  readonly error?: string
  /** 宿主是否接受写入；false 时界面只读（设置服务缺席或 provider 只读）。 */
  readonly writable: boolean
  /** 读取时的用户层修订号；写回时必须带上它，避免静默覆盖并发修改。 */
  readonly revision?: number
  /** 宿主里当前生效的文档（写回时的"旧值"，也是校验的 prev）。 */
  readonly stored: TDoc
  /** 正在编辑的副本。 */
  readonly draft: TDoc
  readonly saving: boolean
  /** 最近一次保存的 ISO 时间；空串表示本次会话还没保存过。 */
  readonly savedAt: string
  /** 保存前校验的问题清单（P-011：由插件渲染，中性可操作）。 */
  readonly issues: readonly CardIssue[]
  /** 等待二次确认删除的项 id（删除不可逆，必须先确认）。 */
  readonly pendingDelete?: string
  /** 底部添加表单；`undefined` = 入口收起，只显示那个按钮。 */
  readonly addForm?: CardAddForm
  /** 正在改名的项；`undefined` = 名称显示为纯文字。 */
  readonly renaming?: CardRenameForm
}

/** 灵魂卡快照。 */
export type SoulWorkbenchState = CardWorkbenchState<SoulDocument>

/**
 * 身份卡快照。
 *
 * 与灵魂卡同形：三个固定字段的名字是插件认的标识（没有改名），**词条**的名字是内容，
 * 但也要走同一个"改名"表单 —— 否则名称那一格只能永远是一个输入框。
 */
export type IdentityWorkbenchState = CardWorkbenchState<IdentityDocument>

/** 底部添加表单是否填齐了（空输入 ⇒ 保存按钮禁用、提交是空操作）。 */
export function addFormReady(form: CardAddForm | undefined): boolean {
  if (form === undefined) return false
  return form.name.trim() !== '' && form.value.trim() !== ''
}

/** 一张卡刚建出来时的快照（还没读到宿主数据）。 */
export function emptyCardState<TDoc>(empty: TDoc): CardWorkbenchState<TDoc> {
  return {
    status: 'idle',
    writable: false,
    stored: empty,
    draft: clone(empty),
    saving: false,
    savedAt: '',
    issues: [],
  }
}

/** 供两张卡共用的状态容器基类。 */
export abstract class CardStateBase<TDoc, TState extends CardWorkbenchState<TDoc>> {
  private readonly listeners = new Set<() => void>()

  protected constructor(protected state: TState) {}

  /** 订阅状态变化；返回退订函数（直接交给 `useSyncExternalStore`）。 */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** 当前快照。引用稳定：只有 `update()` 会换对象。 */
  readonly getSnapshot = (): TState => this.state

  /** 改草稿：先深拷贝再改，保证旧快照对新快照是只读历史。 */
  protected edit(mutate: (draft: TDoc) => void): void {
    const draft = clone(this.state.draft)
    mutate(draft)
    this.update({ draft })
  }

  /**
   * 换快照里**两张卡共有的字段**（状态、草稿、问题、修订号…）。
   *
   * 参数按基础快照校验：子类可能把某些字段收窄成更窄的字面量类型，泛型 `Partial<TState>`
   * 没法从字面量证明赋值安全，所以内部做一次收窄断言。子类独有的字段（灵魂卡的 `renaming`）
   * 走 {@link updateState}。
   */
  protected update(patch: Partial<CardWorkbenchState<TDoc>>): void {
    this.state = { ...this.state, ...patch } as TState
    for (const listener of this.listeners) listener()
  }

  /**
   * 换**这张卡自己的**快照字段。
   *
   * 与 `update` 的分工：这里参数按 `Partial<TState>` 校验，所以子类能写 `renaming` 这类
   * 只有它才有的字段；泛型基类里没有它们的名字，也就无从误用。
   */
  protected updateState(patch: Partial<TState>): void {
    this.state = { ...this.state, ...patch } as TState
    for (const listener of this.listeners) listener()
  }
}
