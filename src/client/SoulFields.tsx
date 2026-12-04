/**
 * 灵魂卡的**字段区**：底色字段（人格偏好 + 自定义）与三个原生小节（说话风格、行为边界、原话）。
 *
 * ### 为什么底色与小节都是纵向
 *
 * 名称在第一行（右侧挂动作），内容输入框在下面 —— 与「性格」那一块对齐：那里一直是
 * "轴名在上、内容在下"。同一页两种排布，读起来像两组不相干的东西。
 *
 * ### 锁定与可改名
 *
 * 原生四项与三个原生小节的名字是**插件认的标识**（规范化按它补齐、提示词按它排序），
 * 所以没有删除、也没有改名；自定义项两样都有。这条判断只写在 `persona-document.ts` 里，
 * 这里只负责在渲染期问一句。
 * @module deepseek-harness-humanity/client/SoulFields
 */
import type { CSSProperties } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'

import {
  canDeleteSoulItem,
  canRenameSoulItem,
  soulFieldItemId,
  soulRenameIssue,
  soulSectionItemId,
  type RenameIssue,
} from './persona-document.js'
import type { SoulWorkbenchController } from './persona-controller.js'
import type { SoulWorkbenchState } from './persona-state.js'
import { AddEntry, ContentCell, DeleteConfirmBand, Marked } from './CardFields.js'
import type { Translate } from './CardIssues.js'
import {
  editorCell,
  fieldLabel,
  itemActions,
  readOnlyValue,
  renameIssueText,
  textarea,
  verticalHead,
  verticalList,
  verticalRow,
} from './editor-styles.js'

/** 底色"值"那一格的多行框：接近单行的高度起，右下角可以往下拖。 */
const valueBox: CSSProperties = { ...textarea, minHeight: 38, padding: '6px 10px' }

/**
 * 改名被拦下时的文案键（`RenameIssue` 的四个码各有一句）。
 *
 * 写成显式分支而不是拼字符串：字典座位是**编译期带类型**的，拼出来的键不在字面量集合里，
 * 编译期就过不去。
 * @param issue - 问题码。
 * @returns 文案键。
 */
function renameIssueKey(
  issue: RenameIssue,
): 'persona.rename.empty' | 'persona.rename.unchanged' | 'persona.rename.reserved' | 'persona.rename.duplicate' {
  if (issue === 'empty') return 'persona.rename.empty'
  if (issue === 'unchanged') return 'persona.rename.unchanged'
  if (issue === 'reserved') return 'persona.rename.reserved'
  return 'persona.rename.duplicate'
}

/**
 * 名称格（纯文字；改名态下换成输入框，但仍在第一栏里 —— 位置不动，行不会跳）。
 * @param props - 字典、控制器、当前快照、项 id 与该不该有改名入口。
 */
function SoulNameCell({
  t,
  controller,
  state,
  itemId,
  name,
  renameable,
  disabled,
}: {
  t: Translate
  controller: SoulWorkbenchController
  state: SoulWorkbenchState
  itemId: string
  name: string
  renameable: boolean
  disabled: boolean
}) {
  const form = state.renaming
  const renaming = renameable && form !== undefined && form.itemId === itemId

  if (renaming && form !== undefined) {
    return (
      <span
        data-persona-cell="name"
        data-persona-item={itemId}
        data-persona-editor="rename"
        data-persona-rename={itemId}
        style={editorCell}
      >
        <Input
          value={form.name}
          placeholder={t('persona.fieldKey')}
          aria-label={t('persona.rename')}
          disabled={disabled}
          onChange={(event) => controller.setRenameName(event.target.value)}
        />
      </span>
    )
  }

  return (
    <span
      data-persona-cell="name"
      data-persona-item={itemId}
      data-locked={renameable ? 'false' : 'true'}
      style={fieldLabel}
    >
      {name}
    </span>
  )
}

/**
 * 动作格（「改名」「删除」并排；改名态下换成「确定」「取消」）。
 *
 * 锁定项两个动作都没有 ⇒ 这一格仍然渲染，但是**空的**：让每一行的结构一致，
 * 也方便测试断言"这一项没有动作"。
 */
function SoulActionsCell({
  t,
  controller,
  state,
  itemId,
  renameable,
  deletable,
  disabled,
  locked,
}: {
  t: Translate
  controller: SoulWorkbenchController
  state: SoulWorkbenchState
  itemId: string
  renameable: boolean
  deletable: boolean
  disabled: boolean
  locked: boolean
}) {
  // 模式锁定：这一格仍然渲染，但里面一个动作都没有 —— 「改名」「删除」在这个模式下是**不存在**。
  if (locked) return <div data-persona-cell="actions" data-persona-actions={itemId} style={itemActions} />

  const form = state.renaming
  const renaming = renameable && form !== undefined && form.itemId === itemId
  if (renaming && form !== undefined) {
    const issue = soulRenameIssue(state.draft, itemId, form.name)
    return (
      <div data-persona-cell="actions" data-persona-actions={itemId} style={itemActions}>
        <Marked marker="rename-confirm" itemId={itemId}>
          {/* 有问题（空名 / 重名 / 撞原生名 / 没改动）⇒ 确定键禁用：与 `confirmRename` 的空操作同一件事。 */}
          <Button size="sm" variant="primary" disabled={disabled || issue !== undefined} onClick={() => controller.confirmRename()}>
            {t('persona.renameConfirm')}
          </Button>
        </Marked>
        <Marked marker="rename-cancel" itemId={itemId}>
          <Button size="sm" variant="ghost" disabled={disabled} onClick={() => controller.cancelRename()}>
            {t('persona.cancel')}
          </Button>
        </Marked>
      </div>
    )
  }

  return (
    <div data-persona-cell="actions" data-persona-actions={itemId} style={itemActions}>
      {renameable ? (
        <Marked marker="rename" itemId={itemId}>
          <Button variant="ghost" size="sm" disabled={disabled} onClick={() => controller.beginRename(itemId)}>
            {t('persona.rename')}
          </Button>
        </Marked>
      ) : null}
      {deletable ? (
        <Marked marker="delete" itemId={itemId}>
          <Button variant="ghost" size="sm" disabled={disabled} onClick={() => controller.requestDelete(itemId)}>
            {t('persona.remove')}
          </Button>
        </Marked>
      ) : null}
    </div>
  )
}

/** 改名态下的原因提示带（跟在该项下面）：让灰着的确定键永远有解释。 */
function RenameIssueBandIfAny({ t, state, itemId }: { t: Translate; state: SoulWorkbenchState; itemId: string }) {
  const form = state.renaming
  if (form === undefined || form.itemId !== itemId) return null
  const issue = soulRenameIssue(state.draft, itemId, form.name)
  if (issue === undefined) return null
  return (
    <span
      style={{ ...renameIssueText, gridColumn: '1 / -1' }}
      data-persona-rename-issue={issue}
      data-persona-item={itemId}
    >
      {t(renameIssueKey(issue))}
    </span>
  )
}

/**
 * 底色里的一行：名称行（右侧动作）+ 值输入框 + 可能有的确认带。
 * @param props - 字典、控制器、当前快照、下标与可编辑性。
 * @returns 一整块。
 */
function SoulFieldRow({
  t,
  controller,
  state,
  index,
  disabled,
  locked,
}: {
  t: Translate
  controller: SoulWorkbenchController
  state: SoulWorkbenchState
  index: number
  disabled: boolean
  locked: boolean
}) {
  const field = state.draft.foundation.fields[index]
  if (field === undefined) return null
  const itemId = soulFieldItemId(index)
  const pending = state.pendingDelete === itemId
  const deletable = canDeleteSoulItem(state.draft, itemId)
  const renameable = canRenameSoulItem(state.draft, itemId)

  return (
    <div data-persona-item={itemId} style={verticalRow}>
      <div style={verticalHead}>
        <SoulNameCell
          t={t}
          controller={controller}
          state={state}
          itemId={itemId}
          name={field.key}
          renameable={renameable && !locked}
          disabled={disabled}
        />
        <SoulActionsCell
          t={t}
          controller={controller}
          state={state}
          itemId={itemId}
          renameable={renameable}
          deletable={deletable}
          disabled={disabled}
          locked={locked}
        />
      </div>
      <ContentCell name="value" itemId={itemId}>
        {locked ? (
          <span style={readOnlyValue}>{field.value === '' ? '—' : field.value}</span>
        ) : (
          <textarea
            style={valueBox}
            value={field.value}
            rows={1}
            placeholder={t('persona.fieldValue')}
            aria-label={field.key === '' ? t('persona.fieldValue') : field.key}
            disabled={disabled}
            onChange={(event) => controller.setFieldValue(index, event.target.value)}
          />
        )}
      </ContentCell>
      {pending ? (
        <DeleteConfirmBand
          t={t}
          itemId={itemId}
          name={field.key === '' ? t('persona.fieldValue') : field.key}
          disabled={disabled}
          onConfirm={() => controller.confirmDelete()}
          onCancel={() => controller.cancelDelete()}
        />
      ) : null}
      <RenameIssueBandIfAny t={t} state={state} itemId={itemId} />
    </div>
  )
}

/**
 * 灵魂卡的底色字段列表 + 底部「添加字段」入口。
 *
 * `skip` 排除掉被「基本信息」面板单独渲染的固定项（姓名 / 性别 / 主语言）——
 * 它们仍是同一张卡的数据，只是「基本信息」那块的版式更适合它们。
 * @param props - 字典、控制器、当前快照、可编辑性与要跳过的键。
 * @returns 底色字段编辑区。
 */
export function SoulFieldList({
  t,
  controller,
  state,
  disabled,
  locked,
  skip,
}: {
  t: Translate
  controller: SoulWorkbenchController
  state: SoulWorkbenchState
  disabled: boolean
  locked: boolean
  skip?: readonly string[]
}) {
  const skipped = new Set(skip ?? [])
  return (
    <div style={verticalList} data-persona-list="soul-fields">
      {state.draft.foundation.fields.map((field, index) =>
        skipped.has(field.key) ? null : (
          <SoulFieldRow
            key={`field-${index}`}
            t={t}
            controller={controller}
            state={state}
            index={index}
            disabled={disabled}
            locked={locked}
          />
        ),
      )}
      {locked ? null : (
        <AddEntry
          t={t}
          controller={controller}
          form={state.addForm}
          kind="field"
          disabled={disabled}
          openLabel={t('persona.addField')}
          nameLabel={t('persona.fieldKey')}
          valueLabel={t('persona.fieldValue')}
        />
      )}
    </div>
  )
}

/**
 * 灵魂卡的一个小节（一行一条）。原生小节锁定：不能删、不能改名；自定义小节都可以。
 * @param props - 字典、控制器、当前快照、小节内容与可编辑性。
 * @returns 一整块。
 */
function SoulSectionRow({
  t,
  controller,
  state,
  section,
  disabled,
  locked,
}: {
  t: Translate
  controller: SoulWorkbenchController
  state: SoulWorkbenchState
  section: { title: string; items: string[] }
  disabled: boolean
  locked: boolean
}) {
  const itemId = soulSectionItemId(section.title)
  const pending = state.pendingDelete === itemId
  const deletable = canDeleteSoulItem(state.draft, itemId)
  const renameable = canRenameSoulItem(state.draft, itemId)
  const text = section.items.join('\n')

  return (
    <div data-persona-item={itemId} style={verticalRow}>
      <div style={verticalHead}>
        <SoulNameCell
          t={t}
          controller={controller}
          state={state}
          itemId={itemId}
          name={section.title}
          renameable={renameable && !locked}
          disabled={disabled}
        />
        <SoulActionsCell
          t={t}
          controller={controller}
          state={state}
          itemId={itemId}
          renameable={renameable}
          deletable={deletable}
          disabled={disabled}
          locked={locked}
        />
      </div>
      <ContentCell name="section" itemId={itemId}>
        {locked ? (
          <span style={readOnlyValue}>{text === '' ? '—' : text}</span>
        ) : (
          <textarea
            style={textarea}
            value={text}
            placeholder={t('persona.emptyValue')}
            disabled={disabled}
            aria-label={section.title}
            onChange={(event) => controller.setSectionText(section.title, event.target.value)}
          />
        )}
      </ContentCell>
      {pending ? (
        <DeleteConfirmBand
          t={t}
          itemId={itemId}
          name={section.title}
          disabled={disabled}
          onConfirm={() => controller.confirmDelete()}
          onCancel={() => controller.cancelDelete()}
        />
      ) : null}
      <RenameIssueBandIfAny t={t} state={state} itemId={itemId} />
    </div>
  )
}

/**
 * 灵魂卡的小节列表 + 底部「添加小节」入口。
 * @param props - 字典、控制器、当前快照与可编辑性。
 * @returns 小节编辑区。
 */
export function SoulSectionList({
  t,
  controller,
  state,
  disabled,
  locked,
}: {
  t: Translate
  controller: SoulWorkbenchController
  state: SoulWorkbenchState
  disabled: boolean
  locked: boolean
}) {
  return (
    <div style={verticalList} data-persona-list="soul-sections">
      {state.draft.sections.map((section) => (
        <SoulSectionRow
          key={section.title}
          t={t}
          controller={controller}
          state={state}
          section={section}
          disabled={disabled}
          locked={locked}
        />
      ))}
      {locked ? null : (
        <AddEntry
          t={t}
          controller={controller}
          form={state.addForm}
          kind="section"
          disabled={disabled}
          openLabel={t('persona.addSection')}
          nameLabel={t('persona.sectionName')}
          valueLabel={t('persona.sectionContent')}
        />
      )}
    </div>
  )
}
