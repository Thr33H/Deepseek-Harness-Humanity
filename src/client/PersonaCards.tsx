/**
 * 两张卡的**卡片外壳**：面板、标题、封存标记，以及"哪一段内容属于哪张卡"。
 *
 * ### 为什么卡片与页面分两层
 *
 * 页面负责"这一页放哪几张卡、按什么顺序读"，卡片负责"这一张卡是什么、哪些项能改"。
 * 两张卡被拆到两个页面之后，卡片仍然只接收"当前模式允许做什么"（`policy`）：
 * 页面搬家不用改卡片，卡片改版也不用动页面。
 *
 * ### 保存按钮不在这里
 *
 * 一张卡 = 一份数据 = 一个修订号，所以每页只有一个保存目标，放在页面底部的状态条里
 * （见 `CardIssues.EditorFooter`）。标题行再放一个，会让人以为"只保存这一段"。
 * @module deepseek-harness-humanity/client/PersonaCards
 */
import { Button, Input, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { CSSProperties, ReactNode } from 'react'

import { DateField } from './DateField.js'
import { InfoHint } from './InfoHint.js'
import type { ModePolicy } from './mode.js'
import type { IdentityWorkbenchController, SoulWorkbenchController } from './persona-controller.js'
import type { IdentityWorkbenchState, SoulWorkbenchState } from './persona-state.js'
import { IdentityCoreFields, IdentityEntryList, IdentitySectionList } from './IdentityFields.js'
import { SoulFieldList, SoulSectionList } from './SoulFields.js'
import { soulFieldItemId } from './persona-document.js'
import type { Translate } from './CardIssues.js'
import { headingWithHint, panel, panelTitle, type as typography } from './styles.js'

/**
 * 被「基本信息」面板单独渲染的固定项。
 *
 * 它们仍然是灵魂卡的数据（同一份 `foundation.fields`），只是"姓名 / 性别 / 语言"这种
 * 一行一格的版式更适合放在基本信息里；底色卡据此把它们排除，免得同一项出现两遍。
 */
export const FIXED_INFO_KEYS = ['姓名', '性别', '主语言'] as const

/**
 * 一张卡的外壳：面板 + 标题（可带说明气泡与标题行右侧的附加内容）。
 * @param props - 标题、说明、标题行附加内容与卡片正文。
 * @returns 一张卡。
 */
export function CardPanel({
  title,
  hint,
  headExtra,
  children,
}: {
  title: ReactNode
  hint?: string
  headExtra?: ReactNode
  children: ReactNode
}) {
  return (
    <section style={panel}>
      <h2 style={{ ...panelTitle, ...headingWithHint }}>
        {title}
        {hint === undefined ? null : <InfoHint label={hint} />}
        {headExtra}
      </h2>
      {children}
    </section>
  )
}

/** 灵魂卡两张面板共用的属性。 */
export interface SoulCardProps {
  t: Translate
  controller: SoulWorkbenchController
  state: SoulWorkbenchState
  policy: ModePolicy
  /** 独立判断底层指令此刻开着没有（顶层配置，不是这张卡的数据；读不到时传 undefined）。 */
  independentJudgment?: boolean
  /** 手工校准的出生日期（`YYYY-MM-DD`；空串 = 按封存时刻算）。生日属于顶层配置，不是卡里的字段。 */
  birthday?: string
  /** 改出生日期。不传 = 不能改，只显示。 */
  onBirthday?(next: string): void
  /**
   * 封存入口。不传 = 用灵魂控制器自己的 `seal()`（单卡直接封存）。
   * 工作台会传一个"先把身份卡也存好、再封存"的版本 —— 封存读的是宿主里的两张卡。
   */
  onSeal?(): void
}

/** 基本信息里的一格（标签在上、控件在下）。 */
const cell: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4 }

/** 一格的标签。 */
const cellLabel: CSSProperties = { ...typography.note }

/** 固定三项在界面上的名字（键就是字段名，另配一个更好读的标签）。 */
const FIXED_INFO_LABELS = {
  姓名: 'overview.name',
  性别: 'overview.gender',
  主语言: 'soul.language',
} as const satisfies Record<(typeof FIXED_INFO_KEYS)[number], string>

/**
 * 基本信息那几格：姓名 / 性别 / 语言（同一份 `foundation.fields`）+ 生日。
 *
 * 为什么并进底色卡（2026-12-01 用户："基础信息跟底色合并吧，占一个卡片就行，这些都是封存项"）：
 * 它们本来就是同一份数据、同一个封存标记，分成两张卡只会让人以为"姓名和人格偏好不是一层东西"，
 * 而封存按钮偏偏长在另一半上。
 * @param props - 字典、控制器、当前快照、是否可编辑与生日读写入口。
 * @returns 两列网格。
 */
function FixedInfoGrid({
  t,
  controller,
  state,
  editable,
  birthday,
  onBirthday,
}: {
  t: Translate
  controller: SoulWorkbenchController
  state: SoulWorkbenchState
  editable: boolean
  birthday: string
  onBirthday?(next: string): void
}) {
  const fields = state.draft.foundation.fields
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px 16px' }}>
      {FIXED_INFO_KEYS.map((key) => {
        const index = fields.findIndex((field) => field.key === key)
        if (index < 0) return null
        const value = fields[index]?.value ?? ''
        const label = t(FIXED_INFO_LABELS[key])
        return (
          <div key={key} style={cell} data-persona-item={soulFieldItemId(index)}>
            <span style={cellLabel}>{label}</span>
            {editable ? (
              <Input
                value={value}
                aria-label={label}
                onChange={(event) => controller.setFieldValue(index, event.target.value)}
              />
            ) : (
              <span style={{ fontSize: 13 }}>{value === '' ? '—' : value}</span>
            )}
          </div>
        )
      })}
      {/* 生日：只显示日期本身；改期用自绘月历（浏览器原生的面板改不了样式，
          在暗色页面上会蹦出一块白底蓝选的日历）。它改的是顶层配置（年龄校准），不是卡里的字段。 */}
      <div style={cell}>
        <span style={cellLabel}>{t('soul.birthday')}</span>
        {onBirthday === undefined ? (
          <span style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
            {birthday === '' ? t('soul.birthdayUnset') : birthday}
          </span>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <DateField value={birthday} label={t('soul.birthday')} onChange={onBirthday} />
            {/* 空着不是"漏填"：她的年龄默认从封存那一刻算。写出来，免得看起来像插件没存上。 */}
            <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>
              {birthday === '' ? t('soul.birthdayUnset') : ''}
            </span>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * **基本信息卡**：她的固定字段（姓名 / 性别 / 语言 / 生日 / 人格偏好 + 自定义字段）。
 *
 * 一张卡 = 一份数据 = 一个封存标记：封存标记与动作必须长在这些项的旁边，
 * 否则"对 Agent 封存、只有你能改"这句话就贴在错误的地方。
 * @param props - 字典、控制器、当前快照、模式权限、生日读写入口与独立判断状态。
 * @returns 基本信息卡。
 */
export function SoulFoundationCard({
  t,
  controller,
  state,
  policy,
  independentJudgment,
  birthday = '',
  onBirthday,
  onSeal,
}: SoulCardProps) {
  const sealed = state.stored.foundation.sealedAt !== ''
  // 只读有三种来源，合成一个"能不能改"：正在保存、部署本身只读、当前模式下不允许。
  const editable = !state.saving && state.writable && policy.soulEdit
  return (
    <CardPanel
      title={
        <>
          {t('soul.fixedInfo.title')}{' '}
          <Tag tone={sealed ? 'neutral' : 'outline'}>{sealed ? t('persona.sealed') : t('persona.unsealed')}</Tag>
          {/* 未封存时给一个**显式**入口：封存原本只发生在"首次保存"，预填 / 旧数据那种
              "已初始化但未封存"的卡在界面上永远封不上。 */}
          {sealed || !policy.seal ? null : (
            <Button
              size="sm"
              variant="outline"
              disabled={state.saving || !state.writable}
              onClick={() => void (onSeal ?? (() => controller.seal()))()}
            >
              {t('persona.sealAction')}
            </Button>
          )}
        </>
      }
      hint={t('soul.foundationHint')}
      headExtra={
        // 独立判断的开关在设置页（前面的页面只查、设置页才改），这里只报一句开/关。
        <span data-persona-independent={independentJudgment ? 'on' : 'off'} style={{ marginLeft: 'auto' }}>
          <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' }}>
            {t('persona.independentJudgment')}
            {'：'}
            <strong style={{ color: 'var(--dsw-alias-label-primary)' }}>
              {sealed && independentJudgment === true
                ? t('persona.independentJudgmentOn')
                : t('persona.independentJudgmentOff')}
            </strong>
          </span>
        </span>
      }
    >
      <FixedInfoGrid
        t={t}
        controller={controller}
        state={state}
        editable={editable}
        birthday={birthday}
        {...(onBirthday === undefined ? {} : { onBirthday })}
      />
      {/* 人格偏好与她自己加的字段：紧接在基本信息下面，同一张卡、同一个封存标记。 */}
      <div style={{ marginTop: 8 }}>
        <SoulFieldList
          t={t}
          controller={controller}
          state={state}
          disabled={!editable}
          locked={!policy.soulEdit}
          skip={FIXED_INFO_KEYS}
        />
      </div>
    </CardPanel>
  )
}

/**
 * **小节卡**：说话风格 / 行为边界 / 原话，以及对方自己加的小节。
 *
 * 三个原生小节锁定（不能删、不能改名）—— 它们是"她自己的东西"，划分标准只有一个：
 * 这条属性属于谁。属于对方的（称呼 / 关系 / 注意事项）在身份卡上。
 * @param props - 字典、控制器、当前快照与模式权限。
 * @returns 小节卡。
 */
export function SoulSectionsCard({ t, controller, state, policy }: SoulCardProps) {
  const editable = !state.saving && state.writable && policy.soulEdit
  return (
    <CardPanel title={t('soul.sections')} hint={t('soul.sectionsHint')}>
      <SoulSectionList t={t} controller={controller} state={state} disabled={!editable} locked={!policy.soulEdit} />
    </CardPanel>
  )
}

/** 身份卡三张面板共用的属性。 */
interface IdentityCardProps {
  t: Translate
  controller: IdentityWorkbenchController
  state: IdentityWorkbenchState
  policy: ModePolicy
}

/**
 * **身份固定三项**：名字 / 性别 / 生日。
 *
 * 只有对方能改；Agent 只在出生那一刻（`humanity_init`）按对方说过的填一次 —— 封存的是灵魂，
 * 不是这里，所以没有封存标记。
 * @param props - 字典、控制器、当前快照与模式权限。
 * @returns 固定字段卡。
 */
export function IdentityCoreCard({ t, controller, state, policy }: IdentityCardProps) {
  const editable = !state.saving && state.writable && policy.identityEdit
  return (
    <CardPanel title={t('identity.core')} hint={t('identity.coreHint')}>
      <IdentityCoreFields controller={controller} state={state} disabled={!editable} locked={!policy.identityEdit} />
    </CardPanel>
  )
}

/**
 * **身份三个小节**：称呼 / 关系 / 注意事项。
 *
 * 小节集合是锁定的（不增不减不改名）：对方多出来的信息走词条，而不是再开一节 ——
 * "先立板块"那套结构没了，这一层就不该再长出新枝。
 * @param props - 字典、控制器、当前快照与模式权限。
 * @returns 小节卡。
 */
export function IdentitySectionsCard({ t, controller, state, policy }: IdentityCardProps) {
  const editable = !state.saving && state.writable && policy.identityEdit
  return (
    <CardPanel title={t('identity.sections')} hint={t('identity.sectionsHint')}>
      <IdentitySectionList t={t} controller={controller} state={state} disabled={!editable} locked={!policy.identityEdit} />
    </CardPanel>
  )
}

/**
 * **词条卡**：想到什么就加一条（职业、家人、习惯…），可加可删可改。
 *
 * 词条名不能与固定字段同名（宿主按 `card.entry-shadow` 拒绝）：那会让"谁说得算"变成两处。
 * @param props - 字典、控制器、当前快照与模式权限。
 * @returns 词条卡。
 */
export function IdentityEntriesCard({ t, controller, state, policy }: IdentityCardProps) {
  const editable = !state.saving && state.writable && policy.identityEdit
  return (
    <CardPanel title={t('identity.entries')} hint={t('identity.entriesHint')}>
      <IdentityEntryList t={t} controller={controller} state={state} disabled={!editable} locked={!policy.identityEdit} />
    </CardPanel>
  )
}
