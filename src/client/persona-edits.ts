/**
 * 两张卡草稿的**纯数据操作**：把"对方改了哪一项"翻译成对文档的修改。
 *
 * 为什么从状态机里拆出来（`persona-controller.ts` 只留下状态与远程调用）：这些函数是**纯的**
 * （改传入的草稿、返回 void，不碰状态与网络），可以被单独读懂；混在控制器里时，
 * 每个 setter 都要先理解 subscribe/update 那套生命周期才看得清在做什么。
 *
 * 两张卡各自只保留自己真的有的操作：灵魂有自定义字段 / 自定义小节 / 改名 / 性格，
 * 身份有固定三项 / 三个锁定小节 / 词条。**不给对方没有的东西写空实现** ——
 * 那会让"身份侧没有改名"这件事从类型上消失，界面与控制器都能悄悄用错。
 * @module deepseek-harness-humanity/client/persona-edits
 */
import { SOUL_CORE_KEYS, type CharacterAxisKey } from '../host/persona/constants.js'
import type { CardField, CardSection, IdentityDocument, SoulDocument } from '../host/persona/types.js'
import {
  canDeleteIdentityEntry,
  canDeleteSoulItem,
  parseCardItemId,
  soulRenameIssue,
} from './persona-document.js'
import { addFormReady, type CardAddForm } from './persona-state.js'

/* ── 两张卡共用的两处 ─────────────────────────────────────────────────────── */

/**
 * 改一个固定字段的值。
 *
 * 传数组而不是整张卡：两张卡的字段分别躺在 `foundation.fields` 与 `fields` 里，
 * "改值"这一步没有别的差异，不必为此写两份。
 * @param fields - 该卡的字段数组（原地修改）。
 * @param index - 下标（越界静默不动，不抛）。
 * @param value - 新值。
 */
export function setFieldValue(fields: CardField[], index: number, value: string): void {
  const field = fields[index]
  if (field !== undefined) field.value = value
}

/**
 * 改一个小节的整段文本（一行一条）。
 *
 * 空行不在这里滤：用户正在输入时中间的空行是对方自己的排版，规范化会丢掉纯空行。
 * @param sections - 该卡的小节数组（原地修改）。
 * @param title - 小节标题。
 * @param text - 多行文本。
 */
export function setSectionText(sections: CardSection[], title: string, text: string): void {
  const section = sections.find((entry) => entry.title === title)
  if (section !== undefined) section.items = text.split('\n')
}

/* ── 灵魂卡 ───────────────────────────────────────────────────────────────── */

/**
 * 改一根性格轴的理由（"像我这样一个人，凭什么只能到这儿"）。
 *
 * 范围（`min`/`max`）与当前值都**不在标准模式**的编辑面里：范围是初始化时TA读自己的底色
 * 推导一次就定住的，位置由经历推动。实验模式才放开（见 `setCharacterNumber`）。
 */
export function setCharacterReason(draft: SoulDocument, key: CharacterAxisKey, value: string): void {
  const axis = draft.character.axes.find((item) => item.key === key)
  if (axis !== undefined) axis.reason = value
}

/**
 * 改一根性格轴的数值（**实验模式专用**）。
 *
 * 越界仍由宿主校验拒绝，界面这里只负责把改动写进草稿。
 * @param draft - 灵魂卡草稿。
 * @param key - 哪一根轴。
 * @param field - 改哪一格。
 * @param value - 新数值（0–1）。
 */
export function setCharacterNumber(
  draft: SoulDocument,
  key: CharacterAxisKey,
  field: 'min' | 'max' | 'value',
  value: number,
): void {
  const axis = draft.character.axes.find((item) => item.key === key)
  if (axis !== undefined) axis[field] = value
}

/**
 * 删掉灵魂卡的一整项（自定义字段或自定义小节）。
 *
 * 原生项在这里静默不动：界面上本来就没有这个入口（`canDeleteSoulItem` 说不行），
 * 这条路径在点击回调里，抛出去就是一次未捕获异常。
 * @param draft - 灵魂卡草稿。
 * @param itemId - 项 id（`field:<下标>` / `section:<标题>`）。
 */
export function removeSoulItem(draft: SoulDocument, itemId: string): void {
  if (!canDeleteSoulItem(draft, itemId)) return
  const ref = parseCardItemId(itemId)
  if (ref === undefined) return
  if (ref.kind === 'field') {
    draft.foundation.fields.splice(Number(ref.key), 1)
    return
  }
  const at = draft.sections.findIndex((section) => section.title === ref.key)
  if (at >= 0) draft.sections.splice(at, 1)
}

/**
 * 给**自定义项**改名。
 *
 * 先复查 `soulRenameIssue`（空名 / 重名 / 撞原生名一律不落）：宁可"点了没反应 + 界面写明原因"，
 * 也不提交一份宿主必然拒绝的文档。改的是这一项自己的键 / 标题，绝不碰同层的其它项。
 * @param draft - 灵魂卡草稿。
 * @param itemId - 项 id。
 * @param nextName - 新名字（内部去空白）。
 */
export function renameSoulItem(draft: SoulDocument, itemId: string, nextName: string): void {
  if (soulRenameIssue(draft, itemId, nextName) !== undefined) return
  const ref = parseCardItemId(itemId)
  if (ref === undefined) return
  const name = nextName.trim()
  if (ref.kind === 'field') {
    const field = draft.foundation.fields[Number(ref.key)]
    if (field !== undefined) field.key = name
    return
  }
  const section = draft.sections.find((entry) => entry.title === ref.key)
  if (section !== undefined) section.title = name
}

/**
 * 把灵魂卡的添加表单落进草稿（`field` 加底色字段，`section` 加小节的一条）。
 *
 * 名字已经存在就**改那一项**，而不是再追加一个同名的：
 * - 字段：与宿主 `humanity_soul_profile` 的 `set` 语义一致（键存在即更新）；
 * - 小节：撞上已有小节（包括三个原生小节）就往那一节追加一条。重复标题是宿主会拒绝的写入，
 *   与其让"添加"造出一份存不进去的草稿，不如直接并进去。
 * @param draft - 灵魂卡草稿。
 * @param form - 表单内容（名称与内容都非空才落得下去）。
 */
export function applySoulAdd(draft: SoulDocument, form: CardAddForm): void {
  if (!addFormReady(form)) return
  const name = form.name.trim()
  const value = form.value.trim()
  if (form.kind === 'field') {
    const existing = draft.foundation.fields.find((field) => field.key === name)
    if (existing !== undefined) {
      existing.value = value
      return
    }
    draft.foundation.fields.push({ key: name, value, custom: !(SOUL_CORE_KEYS as readonly string[]).includes(name) })
    return
  }
  if (form.kind !== 'section') return
  const existing = draft.sections.find((section) => section.title === name)
  if (existing !== undefined) {
    existing.items.push(value)
    return
  }
  draft.sections.push({ title: name, items: [value] })
}

/**
 * /* ── 身份卡 ───────────────────────────────────────────────────────────────── */

/** 改一条词条的值。 */
export function setEntryValue(draft: IdentityDocument, index: number, value: string): void {
  const entry = draft.entries[index]
  if (entry !== undefined) entry.value = value
}

/** 删掉一条词条（下标越界静默不动）。 */
export function removeIdentityEntry(draft: IdentityDocument, itemId: string): void {
  if (!canDeleteIdentityEntry(draft, itemId)) return
  const ref = parseCardItemId(itemId)
  if (ref === undefined) return
  draft.entries.splice(Number(ref.key), 1)
}

/** 把身份卡的添加表单落进草稿（只有词条一种）。 */
export function applyIdentityAdd(draft: IdentityDocument, form: CardAddForm): void {
  if (form.kind !== 'entry' || !addFormReady(form)) return
  draft.entries.push({ key: form.name.trim(), value: form.value.trim() })
}
