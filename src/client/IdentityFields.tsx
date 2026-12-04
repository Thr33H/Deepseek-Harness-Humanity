/**
 * 身份卡的**字段区**：三个固定字段、三个锁定小节、以及词条列表。
 *
 * 与灵魂卡不同，这里**没有**自定义与改名：
 * - 三个固定字段（名字 / 性别 / 生日）的键是插件认的标识，只能改值；
 * - 三个小节（称呼 / 关系 / 注意事项）不增、不减、不改名；
 * - 多出来的信息一律进词条 —— 词条才是这一页的"可增长"部分。
 *
 * 两种排布：固定字段是两列短格；小节与词条都是"名称一行（右边挂动作）+ 内容一整行"，
 * 与灵魂卡同一个手感（词条平时显示纯文字，点「改名」才出输入框；值是多行框，可往下拖大）。
 * @module deepseek-harness-humanity/client/IdentityFields
 */
import type { CSSProperties } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'

import { IDENTITY_CORE_KEYS, IDENTITY_SECTION_TITLES } from '../host/persona/constants.js'
import {
  canDeleteIdentityEntry,
  canRenameIdentityEntry,
  cardItemId,
  identityEntryItemId,
  identityEntryRenameIssue,
  type RenameIssue,
} from './persona-document.js'
import type { IdentityWorkbenchController } from './persona-controller.js'
import type { IdentityWorkbenchState } from './persona-state.js'
import { AddEntry, ContentCell, DeleteConfirmBand, Marked, readOnlyInline } from './CardFields.js'
import { DateField } from './DateField.js'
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
import { type as typography } from './styles.js'

/** 固定字段的两列网格（标签在上、控件在下）。 */
const coreGrid: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px 16px' }

/** 网格里的一格。 */
const coreCell: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4 }

/** 一格的小标签。 */
const coreLabel: CSSProperties = { ...typography.note }

/**
 * 身份的**三个固定字段**（名字 / 性别 / 生日）。
 *
 * 直接编辑值：名字不提供改名（那是插件认的标识），也没有删除 —— 三项删了，卡就缺一角。
 * 生日是自由文本（只记月和日的人很多），所以这里是普通输入框，不做日期校验。
 *
 * 不接字典：这三项的标签就是宿主认的键名（`IDENTITY_CORE_KEYS`），翻一层只会让界面和文档对不上。
 * @param props - 控制器、当前快照与可编辑性。
 * @returns 固定字段编辑区。
 */
export function IdentityCoreFields({
  controller,
  state,
  disabled,
  locked,
}: {
  controller: IdentityWorkbenchController
  state: IdentityWorkbenchState
  disabled: boolean
  locked: boolean
}) {
  return (
    <div style={coreGrid} data-persona-list="identity-fields">
      {IDENTITY_CORE_KEYS.map((key) => {
        const index = state.draft.fields.findIndex((field) => field.key === key)
        if (index < 0) return null
        const value = state.draft.fields[index]?.value ?? ''
        return (
          <div key={key} style={coreCell} data-persona-item={cardItemId('field', key)}>
            <span style={coreLabel}>{key}</span>
            {locked ? (
              <span style={readOnlyInline}>{value === '' ? '—' : value}</span>
            ) : key === '生日' ? (
              // 生日与灵魂页同一个日历选择器（2026-12-02 用户："身份页的生日不是选择器"）。
              // 只认 年-月-日；旧版本手写的点号/斜杠写法在读取时已经归一（见 persona-document）。
              <DateField value={value} label={key} onChange={(next) => controller.setFieldValue(index, next)} />
            ) : (
              <Input
                value={value}
                aria-label={key}
                disabled={disabled}
                onChange={(event) => controller.setFieldValue(index, event.target.value)}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

/**
 * 身份的**三个小节**（称呼 / 关系 / 注意事项）。
 *
 * 标题是锁定的：不能增、不能删、不能改名 —— 对方多出来的信息走词条。一条一行，
 * 与灵魂卡的小节保持同一套编辑手感。
 * @param props - 字典、控制器、当前快照与可编辑性。
 * @returns 小节编辑区。
 */
export function IdentitySectionList({
  t,
  controller,
  state,
  disabled,
  locked,
}: {
  t: Translate
  controller: IdentityWorkbenchController
  state: IdentityWorkbenchState
  disabled: boolean
  locked: boolean
}) {
  return (
    <div style={verticalList} data-persona-list="identity-sections">
      {IDENTITY_SECTION_TITLES.map((title) => {
        const section = state.draft.sections.find((item) => item.title === title)
        if (section === undefined) return null
        const text = section.items.join('\n')
        const itemId = cardItemId('section', title)
        return (
          <div key={title} data-persona-item={itemId} style={verticalRow}>
            <div style={verticalHead}>
              <span data-persona-cell="name" data-locked="true" style={fieldLabel}>
                {title}
              </span>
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
                  aria-label={title}
                  onChange={(event) => controller.setSectionText(title, event.target.value)}
                />
              )}
            </ContentCell>
          </div>
        )
      })}
    </div>
  )
}

/** 改名被拦下时的文案键（与灵魂卡共用同一套 `RenameIssue` 码）。 */
function renameIssueKey(
  issue: RenameIssue,
): 'persona.rename.empty' | 'persona.rename.unchanged' | 'persona.rename.reserved' | 'persona.rename.duplicate' {
  if (issue === 'empty') return 'persona.rename.empty'
  if (issue === 'unchanged') return 'persona.rename.unchanged'
  if (issue === 'reserved') return 'persona.rename.reserved'
  return 'persona.rename.duplicate'
}

/** 词条值那一格：多行框（可往下拖），与灵魂卡的字段值同一套手感。 */
const entryValueBox: CSSProperties = { ...textarea, minHeight: 38, padding: '6px 10px' }

/**
 * 身份的一条词条：**名称一行 + 内容一整行**，与灵魂卡的字段/小节完全同一套排布
 * （2026-12-02 用户："名称框不需要，增加改名按钮，输入框可调整大小"）。
 *
 * 平时名称是纯文字，点「改名」才换成输入框 + 确定/取消；词条的值是多行框，可往下拖大。
 * 删除仍然要二次确认（不可逆）。
 * @param props - 字典、控制器、当前快照、下标与可编辑性。
 * @returns 一整块。
 */
function IdentityEntryRow({
  t,
  controller,
  state,
  index,
  disabled,
  locked,
}: {
  t: Translate
  controller: IdentityWorkbenchController
  state: IdentityWorkbenchState
  index: number
  disabled: boolean
  locked: boolean
}) {
  const entry = state.draft.entries[index]
  if (entry === undefined) return null
  const itemId = identityEntryItemId(index)
  const pending = state.pendingDelete === itemId
  const deletable = canDeleteIdentityEntry(state.draft, itemId)
  const renameable = canRenameIdentityEntry(state.draft, itemId)
  const form = state.renaming
  const renaming = renameable && form !== undefined && form.itemId === itemId
  const openIssue = form !== undefined && form.itemId === itemId
    ? identityEntryRenameIssue(state.draft, itemId, form.name)
    : undefined

  return (
    <div data-persona-item={itemId} style={verticalRow}>
      <div style={verticalHead}>
        {renaming && form !== undefined ? (
          <span
            data-persona-cell="name"
            data-persona-editor="rename"
            data-persona-rename={itemId}
            style={editorCell}
          >
            <Input
              value={form.name}
              placeholder={t('identity.entryKey')}
              aria-label={t('persona.rename')}
              disabled={disabled}
              onChange={(event) => controller.setRenameName(event.target.value)}
            />
          </span>
        ) : (
          <span data-persona-cell="name" data-locked={renameable ? 'false' : 'true'} style={fieldLabel}>
            {entry.key === '' ? '—' : entry.key}
          </span>
        )}
        <div data-persona-cell="actions" data-persona-actions={itemId} style={itemActions}>
          {locked ? null : renaming ? (
            <>
              <Marked marker="rename-confirm" itemId={itemId}>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={disabled || openIssue !== undefined}
                  onClick={() => controller.confirmRename()}
                >
                  {t('persona.renameConfirm')}
                </Button>
              </Marked>
              <Marked marker="rename-cancel" itemId={itemId}>
                <Button size="sm" variant="ghost" disabled={disabled} onClick={() => controller.cancelRename()}>
                  {t('persona.cancel')}
                </Button>
              </Marked>
            </>
          ) : (
            <>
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
            </>
          )}
        </div>
      </div>
      <ContentCell name="value" itemId={itemId}>
        {locked ? (
          <span style={readOnlyValue}>{entry.value === '' ? '—' : entry.value}</span>
        ) : (
          <textarea
            style={entryValueBox}
            value={entry.value}
            rows={1}
            placeholder={t('identity.entryValue')}
            aria-label={t('identity.entryValue')}
            disabled={disabled}
            onChange={(event) => controller.setEntryValue(index, event.target.value)}
          />
        )}
      </ContentCell>
      {openIssue === undefined ? null : (
        <span style={renameIssueText} data-persona-rename-issue={openIssue} data-persona-item={itemId}>
          {t(renameIssueKey(openIssue))}
        </span>
      )}
      {pending ? (
        <DeleteConfirmBand
          t={t}
          itemId={itemId}
          name={entry.key === '' ? t('identity.entryKey') : entry.key}
          disabled={disabled}
          onConfirm={() => controller.confirmDelete()}
          onCancel={() => controller.cancelDelete()}
        />
      ) : null}
    </div>
  )
}

/**
 * 身份的**词条列表** + 底部「添加词条」入口。
 *
 * 词条是身份的"其它一切"：三个固定字段与三个小节放不下的内容都走这里（职业、家人、习惯…），
 * 可加可删可改。内容为空的行不在这里滤 —— 保存前的规范化会丢掉它们。
 * @param props - 字典、控制器、当前快照与可编辑性。
 * @returns 词条编辑区。
 */
export function IdentityEntryList({
  t,
  controller,
  state,
  disabled,
  locked,
}: {
  t: Translate
  controller: IdentityWorkbenchController
  state: IdentityWorkbenchState
  disabled: boolean
  locked: boolean
}) {
  return (
    <div style={verticalList} data-persona-list="identity-entries">
      {state.draft.entries.map((_, index) => (
        <IdentityEntryRow
          key={`entry-${index}`}
          t={t}
          controller={controller}
          state={state}
          index={index}
          disabled={disabled}
          locked={locked}
        />
      ))}
      {locked ? null : (
        <AddEntry
          t={t}
          controller={controller}
          form={state.addForm}
          kind="entry"
          disabled={disabled}
          openLabel={t('identity.addEntry')}
          nameLabel={t('identity.entryKey')}
          valueLabel={t('identity.entryValue')}
        />
      )}
    </div>
  )
}
