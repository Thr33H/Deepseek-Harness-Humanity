/**
 * 灵魂页：**她是谁**。
 *
 * 三块，顺序就是"读这个人"的顺序：
 * 1. 她多大了（从封存那一刻算起 —— 封存才是她真正开始过日子的时刻）；
 * 2. 底色：姓名 / 性别 / 人格偏好 / 主语言 与自定义字段，对 Agent 封存、只有你能改；
 * 3. 性格：四根轴的天生范围、此刻的位置、以及当初为什么这么定。
 *
 * 这里**不放**"怎么和她相处"（那是身份卡页的事）：底色是"你是谁"，信息是"你们怎么处"，
 * 混在一页会让人分不清哪一条是谁的属性。
 * @module deepseek-harness-humanity/client/pages/Soul
 */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { CSSProperties } from 'react'

import { CharacterCardEditor } from '../CharacterCard.js'
import { InfoHint } from '../InfoHint.js'
import { NS } from '../locales.js'
import { policyOf, type ModePolicy } from '../mode.js'
import { IdentityCardEditor } from '../PersonaCards.js'
import { isDirty } from '../persona-document.js'
import type { PersonaWorkbenchController } from '../persona-controller.js'
import { EditorFooter, IssueNotices, StatusNotice } from '../PersonaIssues.js'
import { panel, panelTitle } from '../styles.js'
import { usePersonaWorkbench } from '../use-persona-workbench.js'

/** 灵魂页属性。 */
export interface SoulPageProps extends PropsLocale<typeof NS> {
  controller: PersonaWorkbenchController
  /** 当前模式允许的动作；缺省（测试直接渲染）时按最保守的只读处理。 */
  policy?: ModePolicy
  /** 手工校准的出生日期（`YYYY-MM-DD`；空串 = 按封存时刻算）。 */
  birthday?: string
  /** 改出生日期（写进顶层配置）。不传 = 不能改，只显示。 */
  onBirthday?(next: string): void
}

/**
 * 用哪个日期当"出生"：填了出生日期就用它，否则用封存时刻。
 *
 * 抽成纯函数是为了能直接测"哪个优先"，不必渲染整页。
 * @param birthday - 配置里填的出生日期（可能空）。
 * @param sealedAt - 人格封存时刻（ISO 8601，可能空）。
 * @returns 生日串（可能空 = 还没出生）。
 */
export function birthDateOf(birthday: string, sealedAt: string): string {
  const trimmed = (birthday ?? '').trim()
  return trimmed === '' ? sealedAt : trimmed
}

/**
 * 年龄的**显示文字**（概览页与灵魂页共用这一处）。
 *
 * ⚠️ 为什么必须共用：这两页曾经各算一遍，结果概览按封存时间、灵魂按校准后的出生日期，
 * 同一个身份在两页上显示成「0 岁」和「1 岁 5 个月」（用户 2026-11-29 当场指出）。
 * 一处算法、两处调用，这种分叉就不可能再发生。
 * @param t - 字典。
 * @param birthday - 手工校准的出生日期（空 = 用封存时刻）。
 * @param sealedAt - 人格封存时刻。
 * @param now - 当前时刻。
 * @returns 例如「1 岁 5 个月」/「3 天」/「还没出生」。
 */
export function ageText(
  t: (key: 'soul.age.unborn' | 'soul.age.days' | 'soul.age.yearsMonths', params?: Record<string, string>) => string,
  birthday: string,
  sealedAt: string,
  now: Date,
): string {
  const age = ageOf(birthDateOf(birthday, sealedAt), now)
  if (age === undefined) return t('soul.age.unborn')
  if (age.years === 0 && age.months === 0) return t('soul.age.days', { days: String(age.days) })
  return t('soul.age.yearsMonths', { years: String(age.years), months: String(age.months) })
}

/**
 * 距离"出生"多久了。
 *
 * 出生时刻取 `identityCard.sealedAt`：两条正常路径（对话里初始化、工作台首次保存）
 * 都会把初始化和封存落在同一刻，所以它就是她一岁的起点。封存时间为空 = 还没开始。
 * @param birthIso - 出生时刻（ISO 8601；空串表示还没封存）。
 * @param now - 当前时刻。
 * @returns 拆好的年月日；还没出生时 `undefined`。
 */
export function ageOf(birthIso: string, now: Date): { years: number; months: number; days: number } | undefined {
  const at = Date.parse(birthIso)
  if (birthIso === '' || !Number.isFinite(at)) return undefined
  const birth = new Date(at)
  let years = now.getFullYear() - birth.getFullYear()
  let months = now.getMonth() - birth.getMonth()
  if (now.getDate() < birth.getDate()) months -= 1
  if (months < 0) {
    years -= 1
    months += 12
  }
  // 不足一个月时按天算：一岁零一个月这种说法在第一个月里读起来像"没变化"。
  const days = Math.max(0, Math.floor((now.getTime() - at) / 86_400_000))
  return { years: Math.max(0, years), months: Math.max(0, months), days }
}

/** 基本信息里的一格（标签在上、控件在下）。 */
const cell: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4 }

/** 一格的标签。 */
const cellLabel: CSSProperties = { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }

/**
 * 原生日期输入（浏览器自带的日历选择器）。
 *
 * 为什么不用官方 `Input`：那个原语不渲染日历，只是一个文本框 —— 用户要的是"点开挑一天"。
 * 配色沿用 DSH 的令牌，避免在暗色主题下蹦出一块白框。
 */
const dateInput: CSSProperties = {
  boxSizing: 'border-box',
  // 与上面那一格（性别 / 语言）的输入框左右对齐：占满整格，不再缩成一个小框。
  flex: 1,
  minWidth: 0,
  padding: '6px 10px',
  borderRadius: 8,
  border: '0.5px solid var(--dsw-alias-border-l4)',
  background: 'var(--dsw-alias-bg-layer-1)',
  color: 'var(--dsw-alias-label-primary)',
  font: 'inherit',
  fontSize: 13,
  colorScheme: 'dark',
}

/**
 * 第一部分：**基本信息**（固定四项：姓名 / 性别 / 年龄 / 语言）。
 *
 * 为什么单独一块：这一页分三层 —— 固定信息、可增长的底色、性格。前两项原来混在同一张卡里，
 * 于是"哪些是不能删的、哪些是自己加的"看不出来。拎出来之后，下面那张卡的「添加字段」
 * 就只可能加"底色"里的东西。
 *
 * 年龄不是文档里的字段（它是算出来的），所以这一行没有输入框，只有值和出生日期校准。
 */
function FixedInfoPanel({
  t,
  controller,
  state,
  policy,
  birthday,
  onBirthday,
}: {
  t: PropsLocale<typeof NS>['t']
  controller: PersonaWorkbenchController
  state: ReturnType<typeof usePersonaWorkbench>
  policy: ModePolicy
  birthday: string
  onBirthday?(next: string): void
}) {
  const fields = state.draft.identityCard.fields
  const editable = !state.saving && state.writable && policy.identityEdit
  /** 固定项：文档里的键 + 界面上的名字（年龄单独一行，它不是字段）。 */
  const rows = [
    { key: '姓名', label: t('overview.name') },
    { key: '性别', label: t('overview.gender') },
    { key: '主语言', label: t('soul.language') },
  ] as const

  return (
    <section style={panel}>
      <h2 style={panelTitle}>{t('soul.fixedInfo.title')}</h2>
      {/* 两列（用户 2026-11-29）：每格"标签在上、控件在下"，与底色那块的纵向排布一致。 */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px 16px' }}>
        {rows.map((row) => {
          const index = fields.findIndex((field) => field.key === row.key)
          if (index < 0) return null
          const value = fields[index]?.value ?? ''
          return (
            <div key={row.key} style={cell}>
              <span style={cellLabel}>{row.label}</span>
              {editable ? (
                <Input
                  value={value}
                  aria-label={row.label}
                  onChange={(event) => controller.setIdentityValue(index, event.target.value)}
                />
              ) : (
                <span style={{ fontSize: 13 }}>{value === '' ? '—' : value}</span>
              )}
            </div>
          )
        })}
        {/* 生日：只显示日期本身（用户 2026-11-29：年龄改成生日、只显示日期），
            改期用浏览器自带的日历选择器，不再手打字符串。 */}
        <div style={cell}>
          <span style={cellLabel}>{t('soul.birthday')}</span>
          {onBirthday === undefined ? (
            <span style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
              {birthday === '' ? t('soul.birthdayUnset') : birthday}
            </span>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="date"
                style={dateInput}
                value={birthday}
                aria-label={t('soul.birthday')}
                // 选完直接写（日历只在真正的日期上触发 change）；清空 = 回到按封存时刻算。
                onChange={(event) => onBirthday(event.target.value)}
              />
              <InfoHint label={t('soul.birthdayHint')} />
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

/**
 * 灵魂页（只返回内容块；容器与标题由外壳提供）。
 *
 * 三部分（用户 2026-11-29 定）：基本信息（固定）→ 底色（可加自定义字段）→ 性格。
 * @param props - 字典座位、控制器与当前模式权限。
 */
export function SoulPage({
  t,
  controller,
  policy = policyOf('immersive'),
  birthday = '',
  onBirthday,
}: SoulPageProps) {
  const state = usePersonaWorkbench(controller)
  const notice = StatusNotice({ t, state })
  if (notice !== null) return notice

  return (
    <>
      <FixedInfoPanel
        t={t}
        controller={controller}
        state={state}
        policy={policy}
        birthday={birthday}
        {...(onBirthday === undefined ? {} : { onBirthday })}
      />
      <IdentityCardEditor t={t} controller={controller} state={state} policy={policy} />
      <CharacterCardEditor t={t} controller={controller} state={state} policy={policy} />
      <IssueNotices t={t} issues={state.issues} error={state.error} />
      <EditorFooter
        t={t}
        controller={controller}
        busy={state.saving}
        writable={state.writable}
        dirty={isDirty(state)}
        savedAt={state.savedAt}
      />
    </>
  )
}
