/**
 * 校验问题的**展示**：一条问题怎么取文案、一组问题怎么画，以及每张卡底部的状态条。
 *
 * 为什么单独一个文件：字段组件关心"一行怎么编辑"，这里关心"问题怎么读"，
 * 两者的改动原因不同（字段形状变了 / 问题代码变了）。规则真源在宿主，这里只做本地化。
 * @module deepseek-harness-humanity/client/CardIssues
 */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { CSSProperties } from 'react'

import type { CardIssue } from '../host/persona/types.js'
import { actions, footer, issueList, issuePath, issueRejected, issueWarning, statusText } from './editor-styles.js'
import { hint } from './styles.js'
import { NS, zh } from './locales.js'
import type { CardStatus } from './persona-state.js'

/** `t` 的类型：与工作台同一个字典座位。 */
export type Translate = PropsLocale<typeof NS>['t']

/**
 * 一条校验问题的本地化文案。
 *
 * 校验结论给的是**稳定代码**（P-011），工作台按代码取文案；万一代码比字典新（宿主升级、
 * bundle 未更新），退回显示宿主给的原句 —— 宁可显示一句宿主中文，也不要显示一个裸代码。
 * 两张卡共用一套 `card.*` 代码（路径里带着是哪一张卡），所以这里不需要按卡分支。
 * @param t - 字典座位。
 * @param issue - 一条结构化问题。
 * @returns 展示用的一句话。
 */
function issueText(t: Translate, issue: CardIssue): string {
  const key = `persona.issue.${issue.code}`
  if (!(key in zh)) return issue.message
  return t(key as keyof typeof zh)
}

/**
 * 一组校验问题（阻断级 / 警告级）。
 *
 * 两级只有色调与标题不同，合成一个组件是为了避免"改了一处忘了另一处"；没有问题时整块不渲染。
 * @param props - 字典、标题、问题列表、色调与是否按 alert 朗读。
 * @returns 问题列表元素；没有问题时为 null。
 */
function IssueGroup({
  t,
  label,
  issues,
  tone,
  alert,
}: {
  t: Translate
  label: string
  issues: readonly CardIssue[]
  tone: CSSProperties
  alert?: boolean
}) {
  if (issues.length === 0) return null
  return (
    <>
      <p style={{ ...statusText, marginTop: 16 }} {...(alert === true ? { role: 'alert' } : {})}>
        {label}
      </p>
      <ul style={issueList}>
        {issues.map((issue, index) => (
          <li key={`issue-${index}`} style={tone}>
            {issueText(t, issue)} <span style={issuePath}>{issue.path}</span>
          </li>
        ))}
      </ul>
    </>
  )
}

/**
 * 一张卡的校验问题与远端错误。
 * @param props - 字典、这一轮的问题清单与读取/写入失败的原始原因。
 * @returns 问题块；都没有时为空。
 */
export function IssueNotices({
  t,
  issues,
  error,
}: {
  t: Translate
  issues: readonly CardIssue[]
  error: string | undefined
}) {
  const rejected = issues.filter((issue) => issue.severity === 'rejected')
  const warnings = issues.filter((issue) => issue.severity === 'warning')
  return (
    <>
      <IssueGroup
        t={t}
        label={t('persona.blocked', { count: String(rejected.length) })}
        issues={rejected}
        tone={issueRejected}
        alert
      />
      <IssueGroup
        t={t}
        label={t('persona.warnings', { count: String(warnings.length) })}
        issues={warnings}
        tone={issueWarning}
      />
      {error === undefined ? null : (
        <p style={{ ...statusText, marginTop: 12 }} role="alert">
          {t('persona.rejected', { message: error })}
        </p>
      )}
    </>
  )
}

/**
 * 底部状态条：左状态、右动作（保存 + 重新加载）。
 *
 * 保存按钮**每张卡只有一个**（一张卡一份数据、一个修订号）：放进卡片标题行会让"保存的到底是
 * 哪张卡"变得含糊，而两页各自只有一个保存目标。`dirty` 由该卡自己的控制器算（两张卡的草稿
 * 互不相干，灵魂卡有改动不该点亮身份卡的保存）。
 * @param props - 字典、忙碌/可写/脏标记、最近保存时间与两个动作。
 * @returns 底栏元素。
 */
export function EditorFooter({
  t,
  saving,
  writable,
  dirty,
  savedAt,
  onSave,
  onReload,
}: {
  t: Translate
  saving: boolean
  writable: boolean
  dirty: boolean
  savedAt: string
  onSave(): void
  onReload(): void
}) {
  const status = !writable
    ? t('persona.readonly')
    : dirty
      ? t('persona.dirty')
      : savedAt === ''
        ? ''
        : t('persona.saved')
  return (
    <div style={footer}>
      <p style={statusText}>{status}</p>
      <div style={actions}>
        <span data-persona-action="save">
          {/* 没有改动就没有可提交的东西；只读时连按钮都不该亮起来。 */}
          <Button
            size="sm"
            variant="primary"
            disabled={saving || !writable || !dirty}
            onClick={() => onSave()}
          >
            {saving ? t('persona.saving') : t('persona.save')}
          </Button>
        </span>
        <Button variant="ghost" size="sm" disabled={saving} onClick={() => onReload()}>
          {t('persona.reload')}
        </Button>
      </div>
    </div>
  )
}

/**
 * 未就绪的三种状态（加载中 / 通道不可用 / 读取失败）各自一句话。
 *
 * 只读 `status` 与 `error`：两张卡的快照都满足这个形状，所以它不必知道是哪一张卡。
 * @param props - 字典座位与当前状态。
 * @returns 提示元素；状态为就绪时返回 null。
 */
export function StatusNotice({ t, state }: { t: Translate; state: { status: CardStatus; error?: string } }) {
  if (state.status === 'loading' || state.status === 'idle') return <p style={hint}>{t('persona.loading')}</p>
  if (state.status === 'unavailable') return <p style={hint}>{t('persona.unavailable')}</p>
  if (state.status === 'failed') {
    return (
      <p style={hint} role="alert">
        {t('persona.failed', { message: state.error ?? '' })}
      </p>
    )
  }
  return null
}
