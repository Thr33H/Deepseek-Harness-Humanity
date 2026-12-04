/**
 * 两张卡**共用的字段原语**：名称/内容格、删除二次确认带、底部添加入口。
 *
 * 为什么单独一层：这些东西与"哪一张卡"无关 —— 灵魂的自定义字段和身份的词条用的是同一套
 * 网格、同一个确认带、同一个添加入口。放进各自的卡片文件里，就是两份会慢慢长歪的版式。
 *
 * ### 布局的两块公共约定
 *
 * - 内容控件外面必须包一层 {@link ContentCell}：原语 `Input` 的外层是 `inline-flex`，
 *   block 包装不会把它横向拉伸，长值会被截住（真机缺陷的根因）。
 * - 锁定项在只读模式下**整个不渲染控件**，而不是渲染成禁用的输入框：禁用的输入框仍然长得像
 *   "可以改，只是现在不让"，而沉浸模式的语义是"这里没有编辑这件事"。
 * @module deepseek-harness-humanity/client/CardFields
 */
import type { CSSProperties, ReactNode } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'

import { addFormReady, type CardAddForm } from './persona-state.js'
import { addBand, deleteBand, editorCell, textarea } from './editor-styles.js'
import type { Translate } from './CardIssues.js'

/** 只读时的值（普通文本，不是禁用控件）。 */
export const readOnlyInline: CSSProperties = { fontSize: 13, color: 'var(--dsw-alias-label-primary)' }

/**
 * 动作按钮的**标记包装**。
 *
 * 为什么不把 `data-*` 直接挂在 `Button` 上：原语的属性类型是 `ButtonHTMLAttributes`，
 * `data-*` 只对原生标签免检；包一层 `span` 既能被测试稳定取到，也不依赖原语的属性透传行为。
 */
export function Marked({ marker, itemId, children }: { marker: string; itemId?: string; children: ReactNode }) {
  return (
    <span data-persona-action={marker} data-persona-item={itemId}>
      {children}
    </span>
  )
}

/**
 * **内容格**：包住多行框并把它拉满整列。
 *
 * 包装层用纵向 flex（`editorCell`）：`align-items` 默认的 stretch 会把子控件在横向上拉满，
 * 一处修好所有走这个包装的控件。`<textarea>` 自带 `width: 100%`，两种控件都安全。
 */
export function ContentCell({ name, itemId, children }: { name: string; itemId: string; children: ReactNode }) {
  return (
    <span data-persona-content={itemId} data-persona-editor={name} style={editorCell}>
      {children}
    </span>
  )
}

/**
 * 删除的**二次确认带**（不可逆操作，防误点）。
 *
 * 文案里带上项名：对方在点确认那一刻还看得见自己删的是哪一项。
 * @param props - 字典、项 id 与名字、可编辑性、是否作为网格的一整行，以及两个动作。
 * @returns 确认带。
 */
export function DeleteConfirmBand({
  t,
  itemId,
  name,
  disabled,
  grid = false,
  onConfirm,
  onCancel,
}: {
  t: Translate
  itemId: string
  name: string
  disabled: boolean
  /** `true` = 这个确认带要横跨三栏网格（词条用），否则贴在纵向块下面。 */
  grid?: boolean
  onConfirm(): void
  onCancel(): void
}) {
  return (
    <div
      style={grid ? { ...deleteBand, gridColumn: '1 / -1' } : deleteBand}
      data-persona-action="delete-confirm-band"
      data-persona-item={itemId}
    >
      <span>{t('persona.deleteConfirm', { name })}</span>
      <Marked marker="delete-confirm" itemId={itemId}>
        <Button size="sm" variant="primary" disabled={disabled} onClick={() => onConfirm()}>
          {t('persona.deleteConfirmYes')}
        </Button>
      </Marked>
      <Marked marker="delete-cancel" itemId={itemId}>
        <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onCancel()}>
          {t('persona.cancel')}
        </Button>
      </Marked>
    </div>
  )
}

/** 添加表单要的四个动作（两张卡的控制器都满足）。 */
interface AddEntryHandle {
  openAdd(kind: string): void
  setAddField(field: 'name' | 'value', value: string): void
  commitAdd(): Promise<void>
  cancelAdd(): void
}

/**
 * 底部的**统一添加入口**：默认只有一个按钮，点开才出现输入区 + 保存/取消。
 *
 * 这里是**唯一**会出现"名称输入框"的地方（新项还没有名字，得先取一个）：已存在项的名称是
 * 纯文字（要靠「改名」才临时换成输入框）。展开后的排布与列表里的行一致：名称一行、内容一行、
 * 动作在下面右对齐。
 * @param props - 字典、控制器、表单状态、类别与三段文案。
 * @returns 入口按钮或展开后的表单。
 */
export function AddEntry({
  t,
  controller,
  form,
  kind,
  openLabel,
  nameLabel,
  valueLabel,
  disabled,
}: {
  t: Translate
  controller: AddEntryHandle
  form: CardAddForm | undefined
  kind: string
  openLabel: string
  nameLabel: string
  valueLabel: string
  disabled: boolean
}) {
  if (form === undefined || form.kind !== kind) {
    return (
      <div style={{ gridColumn: '1 / -1', marginTop: 8 }} data-persona-add-open={kind}>
        <Marked marker="add-open">
          <Button variant="outline" size="sm" disabled={disabled} onClick={() => controller.openAdd(kind)}>
            {openLabel}
          </Button>
        </Marked>
      </div>
    )
  }

  const ready = addFormReady(form)
  // 与已有的行同一个排布：名称一行、内容一行、动作在下面右对齐（2026-12-02 用户："添加表单还是并排的"）。
  return (
    <div style={addBand} data-persona-add={kind}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span data-persona-editor="add-name" style={editorCell}>
          <Input
            value={form.name}
            placeholder={nameLabel}
            aria-label={nameLabel}
            disabled={disabled}
            onChange={(event) => controller.setAddField('name', event.target.value)}
          />
        </span>
        <textarea
          data-persona-editor="add-value"
          style={textarea}
          rows={2}
          value={form.value}
          placeholder={valueLabel}
          aria-label={valueLabel}
          disabled={disabled}
          onChange={(event) => controller.setAddField('value', event.target.value)}
        />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Marked marker="add-save">
            {/* 名字或内容为空 ⇒ 按钮禁用：与 `commitAdd` 的空操作是同一件事，不给"点了没反应"的按钮。 */}
            <Button size="sm" variant="primary" disabled={disabled || !ready} onClick={() => void controller.commitAdd()}>
              {t('persona.save')}
            </Button>
          </Marked>
          <Marked marker="add-cancel">
            <Button size="sm" variant="ghost" disabled={disabled} onClick={() => controller.cancelAdd()}>
              {t('persona.cancel')}
            </Button>
          </Marked>
        </div>
      </div>
    </div>
  )
}
