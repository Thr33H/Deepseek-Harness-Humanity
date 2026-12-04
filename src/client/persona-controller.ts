/**
 * 两张卡的**控制器**：读 / 存 / 保存前校验 / 草稿编辑。
 *
 * ### 一份实现，两个实例
 *
 * `CardWorkbenchController` 拿掉"这张卡长什么样、对方能改哪几项"之后，剩下的部分是两张卡
 * **完全一样**的：读命名空间、带修订号写回、本机先校验、失败原样显示、保存后重建基线。
 * 两份各抄一遍，是这种拆分里最早长歪的地方（一边修了并发冲突，另一边没修）。所以：
 *
 * - `SoulWorkbenchController`（`humanity-soul`）：底色字段 / 两个原生 + 自定义小节 / 性格 / 封存；
 * - `IdentityWorkbenchController`（`humanity-identity`）：三个固定字段 / 三个锁定小节 / 词条。
 *
 * 身份侧**没有**改名与增删小节这回事，因此那些方法只长在灵魂类上 —— 不是靠一句
 * "身份卡不能改名"的运行时判断把入口藏起来。
 * @module deepseek-harness-humanity/client/persona-controller
 */
import { describeError } from '../host/log.js'
import type { CharacterAxisKey } from '../host/persona/constants.js'
import type { CardIssue, IdentityDocument, SoulDocument } from '../host/persona/types.js'
import {
  canDeleteIdentityEntry,
  canDeleteSoulItem,
  canRenameIdentityEntry,
  canRenameSoulItem,
  clone,
  identityEntryName,
  identityEntryRenameIssue,
  isDirty,
  renameIdentityEntry,
  soulItemName,
  soulRenameIssue,
  IDENTITY_CARD,
  SOUL_CARD,
  type CardShape,
} from './persona-document.js'
import type { CardChannel, CardNamespaceView } from './persona-channel.js'
import {
  applyIdentityAdd,
  applySoulAdd,
  removeIdentityEntry,
  removeSoulItem,
  renameSoulItem,
  setCharacterNumber,
  setCharacterReason,
  setEntryValue,
  setFieldValue,
  setSectionText,
} from './persona-edits.js'
import {
  addFormReady,
  CardStateBase,
  emptyCardState,
  type CardAddForm,
  type CardWorkbenchState,
  type IdentityWorkbenchState,
  type SoulWorkbenchState,
} from './persona-state.js'

/**
 * 一张卡的控制器基类。
 *
 * 生命周期：`attach(channel)` 在客户端 remote 服务出现时调用，`detach()` 在它消失时调用
 * （`ctx.inject` 的两个方向）。服务不在时界面显示"通道未就绪"而不是假装可编辑。
 */
export abstract class CardWorkbenchController<TDoc, TState extends CardWorkbenchState<TDoc>> extends CardStateBase<
  TDoc,
  TState
> {
  /** 这张卡的形状（子类给出）。 */
  protected abstract readonly card: CardShape<TDoc>

  protected channel: CardChannel | undefined

  /**
   * 接上设置 RPC，并把当前文档读进来。**形状不对就不接**（调用点在 `ctx.inject` 回调里，
   * 抛出去会变成客户端 cordis 运行时的异常）：只校验与降级，不抛。
   * @param channel - 期望是实现 `describe`/`replace`/`update` 的通道；其它值一律按"没有通道"处理。
   */
  attach(channel: CardChannel): void {
    this.channel =
      channel !== undefined &&
      channel !== null &&
      typeof channel.describe === 'function' &&
      typeof channel.replace === 'function' &&
      // `update` 是顶层配置（模式、开关）的写通道。缺了它就把整条通道判为不可用：
      // 形态不对的通道只该导致"工作台只读"，不该等到用户点开关时才在点击回调里抛错。
      typeof channel.update === 'function'
        ? channel
        : undefined
    void this.load()
  }

  /** 断开（服务被摘除）：回到"通道未就绪"，但保留草稿内容，避免正在编辑的东西凭空消失。 */
  detach(): void {
    this.channel = undefined
    this.update({ status: 'unavailable', writable: false, saving: false })
  }

  /**
   * 从宿主重新读取（也是"丢弃本地草稿"的唯一入口）。
   *
   * **永不抛**：调用点是 `useEffect` 里的 `void controller.load()`，抛出去就是未处理的
   * rejection；返回形状不对也只是降级成"读不到"。
   * @param options - `quiet`：后台重读，失败时不把界面打成错误态（轮询抖动不该让整页变红）。
   */
  async load(options: { quiet?: boolean } = {}): Promise<void> {
    const channel = this.channel
    if (channel === undefined) {
      this.update({ status: 'unavailable', writable: false })
      return
    }
    const quiet = options.quiet === true
    if (!quiet) this.update({ status: 'loading', error: undefined })

    let result: Awaited<ReturnType<CardChannel['describe']>>
    try {
      result = await channel.describe()
    } catch (error) {
      this.update({ status: quiet ? this.state.status : 'failed', writable: false, error: describeError(error) })
      return
    }
    if (result === undefined || result === null || result.ok !== true) {
      const message = result?.error?.message ?? '宿主没有返回可用的设置描述'
      this.update({ status: quiet ? this.state.status : 'failed', writable: false, error: message })
      return
    }

    const namespaces = Array.isArray(result.value?.namespaces) ? result.value.namespaces : []
    const view = namespaces.find((entry) => entry?.ns === this.card.namespace)
    if (view === undefined) {
      // 命名空间不在 = 宿主那一半没挂上（或设置服务缺席）。此时没有任何可写目标，
      // 界面据 `unavailable` 显示只读说明；不编造一份可编辑的默认值。
      this.update({ status: 'unavailable', writable: false, issues: [] })
      return
    }
    this.adopt(view, result.value.writable)
  }

  /** 保存草稿：**先本机校验，再发请求**；成功后用宿主返回的值重建基线。 */
  async save(): Promise<boolean> {
    const channel = this.channel
    if (channel === undefined || !this.state.writable || this.state.saving) return false

    const candidate = this.card.effective(this.prepareSave(this.state.draft, this.state.stored))
    const validation = this.card.validate(candidate, this.state.stored, 'user')
    const warnings = validation.issues.filter((issue) => issue.severity === 'warning')

    if (!validation.ok) {
      // 保存前校验：本机就能判定的问题不必打一次网络往返，也避免对方以为"已经存进去了"。
      this.update({ issues: validation.issues })
      return false
    }

    this.update({ saving: true, issues: warnings, error: undefined })
    let result: Awaited<ReturnType<CardChannel['replace']>>
    try {
      result = await channel.replace(
        this.card.namespace,
        candidate as unknown as Record<string, unknown>,
        this.state.revision,
      )
    } catch (error) {
      // 同上：抛出去会让 saving 永远为真（保存按钮卡在"保存中…"），而且 rejection 从
      // `void controller.save()` 逃逸成未处理拒绝（客户端审计的阻塞项）。
      this.update({ saving: false, error: describeError(error), issues: warnings })
      return false
    }
    if (result === undefined || result === null || result.ok !== true) {
      // 宿主仍可能拒绝（并发冲突、provider 只读、规则版本比客户端新）。原样显示它的说法。
      this.update({ saving: false, error: result?.error?.message ?? '宿主没有返回可用的写入结果', issues: warnings })
      return false
    }
    this.adopt(result.value, true, { warnings, savedAt: new Date().toISOString() })
    return true
  }

  /** 草稿有没有改动（界面据此启用保存按钮）。 */
  dirty(): boolean {
    return isDirty(this.card, this.state)
  }

  /* ── 项级交互：删除要二次确认 / 添加在底部 ─────────────────────────────── */

  /**
   * 请求删除某一项：先进入**二次确认**态，不直接删。
   *
   * 锁定项在这里就没有这个动作 —— `canDelete` 说不行就静默返回，连确认态都不进
   * （界面上本来也没有删除入口）。
   * @param itemId - 项 id。
   */
  requestDelete(itemId: string): void {
    if (!this.writableNow()) return
    if (!this.canDelete(this.state.draft, itemId)) return
    this.updateWithForms({ pendingDelete: itemId, addForm: undefined })
  }

  /** 放弃删除（对方点了"取消"）。 */
  cancelDelete(): void {
    this.update({ pendingDelete: undefined })
  }

  /**
   * 确认删除：**整项**从草稿里摘掉（不可逆 —— 没有撤销栈，"重新加载"只能丢弃草稿）。
   *
   * 只改草稿，不直接写宿主：删除与其它编辑走同一条落盘路径（页面底部的「保存」），
   * 于是"进历史"由宿主既有的写入逻辑负责（被取代/删除的旧内容进 `persona_history`）。
   */
  confirmDelete(): void {
    const itemId = this.state.pendingDelete
    if (itemId === undefined) return
    if (!this.canDelete(this.state.draft, itemId)) {
      this.update({ pendingDelete: undefined })
      return
    }
    this.edit((draft) => this.removeItem(draft, itemId))
    this.update({ pendingDelete: undefined })
  }

  /** 打开底部的「添加」入口（点了才出现输入区 + 保存按钮）。 */
  openAdd(kind: string): void {
    if (!this.writableNow()) return
    this.updateWithForms({ addForm: { kind, name: '', value: '' }, pendingDelete: undefined })
  }

  /** 收起添加表单（取消：表单内容丢弃，草稿一个字不动）。 */
  cancelAdd(): void {
    this.update({ addForm: undefined })
  }

  /** 改添加表单里的一个字段。 */
  setAddField(field: 'name' | 'value', value: string): void {
    const form = this.state.addForm
    if (form === undefined) return
    this.update({ addForm: field === 'name' ? { ...form, name: value } : { ...form, value } })
  }

  /**
   * 提交添加表单：落进草稿，随即走**同一条保存路径**写回宿主。
   *
   * 为什么顺带保存：这一项是对方当场填出来的，停在草稿里等于"点了保存却没生效"。
   * 名字或内容为空时是**空操作**（按钮此时也是禁用的，两处说的是同一件事）；
   * 保存被宿主拒绝时草稿保留、原因照常显示，与其它编辑一致。
   */
  async commitAdd(): Promise<void> {
    const form = this.state.addForm
    if (form === undefined || !this.state.writable || this.state.saving) return
    if (!addFormReady(form)) return
    this.edit((draft) => this.applyAdd(draft, form))
    this.update({ addForm: undefined })
    await this.save()
  }

  /* ── 子类要补的部分 ───────────────────────────────────────────────────── */

  /** 这一项能不能删（按卡片形状判定）。 */
  protected abstract canDelete(draft: TDoc, itemId: string): boolean

  /** 真正从草稿里摘掉一项（调用前已由 {@link confirmDelete} 复查过）。 */
  protected abstract removeItem(draft: TDoc, itemId: string): void

  /** 把添加表单落进草稿（按卡片形状解释 `form.kind`）。 */
  protected abstract applyAdd(draft: TDoc, form: CardAddForm): void

  /**
   * 保存前对草稿的最后一道加工。
   *
   * 只有灵魂卡需要它：首次保存要替对方落下出生/封存标记（P-002/P-003）；身份卡没有任何标记。
   * @param draft - 当前草稿。
   * @param _stored - 当前生效文档（判断"是不是还没人写过"）；基础实现不用，灵魂卡重写它。
   * @returns 要写入的文档。
   */
  protected prepareSave(draft: TDoc, _stored: TDoc): TDoc {
    return draft
  }

  /** 重建快照时要一起清掉的界面表单（灵魂卡多一个改名表单）。 */
  protected formReset(): Partial<TState> {
    return {}
  }

  /**
   * 换快照，并把"只属于这张卡的界面表单"一起清掉。
   *
   * 基础补丁按 `CardWorkbenchState` 校验，表单清理由子类的 `formReset` 给出；两者合成一份
   * `Partial<TState>` 需要一次收窄断言 —— `TState` 恒为「基础快照 + 可选表单字段」，
   * 这个合成是安全的（子类不会收窄已有字段的类型）。
   */
  private updateWithForms(patch: Partial<CardWorkbenchState<TDoc>>): void {
    this.updateState({ ...patch, ...this.formReset() } as Partial<TState>)
  }

  /** 现在能不能写：通道在、宿主可写、且没有正在保存。 */
  protected writableNow(): boolean {
    return this.channel !== undefined && this.state.writable && !this.state.saving
  }

  /** 用宿主返回的一段值重建基线（stored = draft = 生效文档），并记录修订号。 */
  protected adopt(
    view: CardNamespaceView,
    writable: boolean,
    options: { warnings?: readonly CardIssue[]; savedAt?: string } = {},
  ): void {
    let document: TDoc
    try {
      document = this.card.parse(view.value)
    } catch (error) {
      this.update({
        status: 'failed',
        writable: false,
        error: describeError(error),
      })
      return
    }

    this.updateWithForms({
      status: 'ready',
      writable,
      error: undefined,
      revision: view.revision,
      stored: document,
      draft: clone(document),
      saving: false,
      savedAt: options.savedAt ?? '',
      issues: options.warnings ?? [],
      // 项级交互状态（待确认删除 / 添加表单 / 改名表单）跟着这次重建一起清掉：新草稿里那些项
      // 可能已经不存在（删除后保存、重新加载），留着就是指向已消失项的幽灵态。
      pendingDelete: undefined,
      addForm: undefined,
    })
  }
}

/**
 * 灵魂卡控制器：**TA是谁**。
 *
 * 除了基类那套读写，这里只多三件事：底色字段（含自定义）、小节（两个原生 + 自定义）、性格。
 * 封存是灵魂卡独有的动作 —— 身份卡没有"对 Agent 封存"这个概念（它只有对方能改）。
 */
export class SoulWorkbenchController extends CardWorkbenchController<SoulDocument, SoulWorkbenchState> {
  protected override readonly card = SOUL_CARD

  constructor() {
    super(emptyCardState(SOUL_CARD.empty()))
  }

  /** 改一个底色字段的值（下标寻址：键名只有自定义字段能改）。 */
  setFieldValue(index: number, value: string): void {
    this.edit((draft) => setFieldValue(draft.foundation.fields, index, value))
  }

  /** 改一个小节的整段文本（一行一条）。 */
  setSectionText(title: string, text: string): void {
    this.edit((draft) => setSectionText(draft.sections, title, text))
  }

  /** 改一根性格轴的理由。 */
  setCharacterReason(key: CharacterAxisKey, value: string): void {
    this.edit((draft) => setCharacterReason(draft, key, value))
  }

  /** 实验模式：改一根性格轴的上下限或当前值。 */
  setCharacterNumber(key: CharacterAxisKey, field: 'min' | 'max' | 'value', value: number): void {
    this.edit((draft) => setCharacterNumber(draft, key, field, value))
  }

  /**
   * 请求宿主的封存流程（一辈子一次）。
   *
   * 客户端不再自己盖封存标记：封存是宿主的一个动作 —— 调一次模型补全TA那一侧、
   * 推导性格、写两张卡、最后落封存标记（见 `src/host/persona/seal.ts`）。
   * 这里只负责"提交 + 把宿主返回的投影重建基线"。
   * @returns 封存成功为 `true`；失败时错误已经写进 state，界面照常显示。
   */
  protected async requestSeal(): Promise<boolean> {
    const channel = this.channel
    if (channel === undefined || !this.state.writable || this.state.saving) return false
    this.update({ saving: true, error: undefined })
    let result: Awaited<ReturnType<CardChannel['seal']>>
    try {
      result = await channel.seal()
    } catch (error) {
      this.update({ saving: false, error: describeError(error) })
      return false
    }
    if (result === undefined || result === null || result.ok !== true) {
      this.update({ saving: false, error: result?.error?.message ?? '宿主没有返回封存结果' })
      return false
    }
    const view = result.value.namespaces.find((entry) => entry?.ns === this.card.namespace)
    if (view === undefined) {
      this.update({ saving: false, error: '封存完成了，但宿主没有把这张卡带回来；请重新加载。' })
      return false
    }
    this.adopt(view, result.value.writable, { savedAt: new Date().toISOString() })
    return true
  }

  /* ── 改名：只给自定义项 ─────────────────────────────────────────────────── */

  /**
   * 打开某一项的改名入口：名称那一格换成输入框 + 确定/取消。
   *
   * 原生项在这里就没有这个动作（`canRenameSoulItem` 说不行就静默返回，连输入框都不出现）——
   * 它们的名字是插件认的标识，改名会变语义。
   * @param itemId - 项 id。
   */
  beginRename(itemId: string): void {
    if (!this.writableNow()) return
    if (!canRenameSoulItem(this.state.draft, itemId)) return
    const name = soulItemName(this.state.draft, itemId) ?? ''
    this.updateState({ renaming: { itemId, name }, pendingDelete: undefined, addForm: undefined })
  }

  /** 改名字草稿（还没落进文档）。 */
  setRenameName(value: string): void {
    const form = this.state.renaming
    if (form === undefined) return
    this.updateState({ renaming: { itemId: form.itemId, name: value } })
  }

  /** 取消改名：表单收起，草稿一个字不动。 */
  cancelRename(): void {
    this.updateState({ renaming: undefined })
  }

  /**
   * 确认改名：**先复查再落草稿**。
   *
   * 复查用的是与宿主校验逐条对齐的 `soulRenameIssue`（空名 / 重名 / 撞原生名一律拒绝），
   * 所以这里不会提交一份宿主必然拒绝的文档；拒绝时**不关表单**，对方看得见自己填的名字，
   * 界面同时把原因写在旁边（不给"点了没反应"）。落盘仍走页面底部的「保存」。
   */
  confirmRename(): void {
    const form = this.state.renaming
    if (form === undefined) return
    if (soulRenameIssue(this.state.draft, form.itemId, form.name) !== undefined) return
    this.edit((draft) => renameSoulItem(draft, form.itemId, form.name))
    this.updateState({ renaming: undefined })
  }

  protected override canDelete(draft: SoulDocument, itemId: string): boolean {
    return canDeleteSoulItem(draft, itemId)
  }

  protected override removeItem(draft: SoulDocument, itemId: string): void {
    removeSoulItem(draft, itemId)
  }

  protected override applyAdd(draft: SoulDocument, form: CardAddForm): void {
    applySoulAdd(draft, form)
  }

  /**
   * 封存（一辈子一次）：先把草稿存下去，再请求宿主跑封存流程。
   *
   * 为什么需要显式动作：封存不再是"保存"的副作用 —— 它要调一次模型补全TA那一侧，
   * 再一次性写完整。入口只有一个（这个按钮 / 对话里的初始化工具），才不会又漏东西。
   */
  async seal(): Promise<void> {
    if (!this.writableNow()) return
    if (this.dirty()) {
      const saved = await this.save()
      if (!saved) return
    }
    await this.requestSeal()
  }

  protected override formReset(): Partial<SoulWorkbenchState> {
    return { renaming: undefined }
  }
}

/**
 * 身份卡控制器：**面前的人是谁**。
 *
 * 这里没有改名、没有增删小节、没有封存：三个固定字段与三个小节都是锁定的，
 * 对方的其它信息走词条（可加可删可改）。
 */
export class IdentityWorkbenchController extends CardWorkbenchController<IdentityDocument, IdentityWorkbenchState> {
  protected override readonly card = IDENTITY_CARD

  constructor() {
    super(emptyCardState(IDENTITY_CARD.empty()))
  }

  /** 改一个固定字段的值（名字 / 性别 / 生日，键固定，按名字找）。 */
  setFieldValue(index: number, value: string): void {
    this.edit((draft) => setFieldValue(draft.fields, index, value))
  }

  /** 改一个小节的整段文本（一行一条）。 */
  setSectionText(title: string, text: string): void {
    this.edit((draft) => setSectionText(draft.sections, title, text))
  }

  /** 改一条词条的值。 */
  setEntryValue(index: number, value: string): void {
    this.edit((draft) => setEntryValue(draft, index, value))
  }

  /* ── 改名：词条走与灵魂卡同一个「改名」表单 ─────────────────────────────── */

  /**
   * 打开某条词条的改名入口：名称那一格换成输入框 + 确定/取消。
   *
   * 为什么不再让名称一直是输入框（2026-12-02 用户："名称框不需要，增加改名按钮"）：
   * 一列输入框看下来像表格；灵魂卡那边平时是纯文字，要改才点「改名」——
   * 两张卡同一个手感，读起来才是"一条一条的记录"。
   * @param itemId - 词条项 id。
   */
  beginRename(itemId: string): void {
    if (!this.writableNow()) return
    if (!canRenameIdentityEntry(this.state.draft, itemId)) return
    const name = identityEntryName(this.state.draft, itemId) ?? ''
    this.updateState({ renaming: { itemId, name }, pendingDelete: undefined, addForm: undefined })
  }

  /** 改名字草稿（还没落进文档）。 */
  setRenameName(value: string): void {
    const form = this.state.renaming
    if (form === undefined) return
    this.updateState({ renaming: { itemId: form.itemId, name: value } })
  }

  /** 取消改名：表单收起，草稿一个字不动。 */
  cancelRename(): void {
    this.updateState({ renaming: undefined })
  }

  /** 确认改名：先复查（空名 / 重名 / 撞固定字段名一律拒绝），再落草稿。 */
  confirmRename(): void {
    const form = this.state.renaming
    if (form === undefined) return
    if (identityEntryRenameIssue(this.state.draft, form.itemId, form.name) !== undefined) return
    this.edit((draft) => renameIdentityEntry(draft, form.itemId, form.name))
    this.updateState({ renaming: undefined })
  }

  protected override canDelete(draft: IdentityDocument, itemId: string): boolean {
    return canDeleteIdentityEntry(draft, itemId)
  }

  protected override removeItem(draft: IdentityDocument, itemId: string): void {
    removeIdentityEntry(draft, itemId)
  }

  protected override applyAdd(draft: IdentityDocument, form: CardAddForm): void {
    applyIdentityAdd(draft, form)
  }

  protected override formReset(): Partial<IdentityWorkbenchState> {
    return { renaming: undefined }
  }
}
