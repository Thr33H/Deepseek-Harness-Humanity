/**
 * 灵魂页：**她是谁**。
 *
 * 三块，顺序就是"读这个人"的顺序：
 * 1. 基本信息（姓名 / 性别 / 语言 / 生日 + 人格偏好与自定义字段）—— 一张卡、一个封存标记；
 * 2. 说话风格、行为边界与原话（三个原生小节 + 自定义小节）；
 * 3. 性格：四根轴的天生范围、此刻的位置、以及当初为什么这么定。
 *
 * 这里**不放**"怎么和她相处"（称呼 / 关系 / 注意事项是身份卡的事）：两张卡拆开之后，
 * 一页只回答一个问题，混在一页会让人分不清哪一条是谁的属性。
 * @module deepseek-harness-humanity/client/pages/Soul
 */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { CharacterCardEditor } from '../CharacterCard.js'
import { NS } from '../locales.js'
import { policyOf, type ModePolicy } from '../mode.js'
import { SoulFoundationCard, SoulSectionsCard } from '../PersonaCards.js'
import type { SoulWorkbenchController } from '../persona-controller.js'
import { EditorFooter, IssueNotices, StatusNotice } from '../CardIssues.js'
import type { SoulWorkbenchState } from '../persona-state.js'
import { usePersonaWorkbench } from '../use-persona-workbench.js'

/** 灵魂页属性。 */
export interface SoulPageProps extends PropsLocale<typeof NS> {
  controller: SoulWorkbenchController
  /** 当前模式允许的动作；缺省（测试直接渲染）时按最保守的只读处理。 */
  policy?: ModePolicy
  /** 手工校准的出生日期（`YYYY-MM-DD`；空串 = 按封存时刻算）。 */
  birthday?: string
  /** 改出生日期（写进顶层配置）。不传 = 不能改，只显示。 */
  onBirthday?(next: string): void
  /** 独立判断底层指令此刻开着没有（顶层配置，不是这张卡的数据）。 */
  independentJudgment?: boolean
  /** 封存入口（工作台传"先把身份卡也存好"的版本；不传 = 这张卡自己请求封存）。 */
  onSeal?(): void
}

/**
 * 用哪个日期当"出生"：填了出生日期就用它，否则用封存时刻。
 *
 * 抽成纯函数是为了能直接测"哪个优先"，不必渲染整页。
 * @param birthday - 配置里填的出生日期（可能空）。
 * @param sealedAt - 灵魂卡封存时刻（ISO 8601，可能空）。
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
 * @param sealedAt - 灵魂卡封存时刻。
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
 * 出生时刻取 `foundation.sealedAt`：两条正常路径（对话里初始化、工作台首次保存）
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

/**
 * 灵魂页（只返回内容块；容器与标题由外壳提供）。
 * @param props - 字典座位、控制器与当前模式权限。
 */
export function SoulPage({
  t,
  controller,
  policy = policyOf('immersive'),
  birthday = '',
  onBirthday,
  independentJudgment,
  onSeal,
}: SoulPageProps) {
  const state = usePersonaWorkbench(controller)
  const notice = StatusNotice({ t, state })
  if (notice !== null) return notice

  return (
    <>
      <SoulFoundationCard
        t={t}
        controller={controller}
        state={state}
        policy={policy}
        birthday={birthday}
        {...(onBirthday === undefined ? {} : { onBirthday })}
        {...(independentJudgment === undefined ? {} : { independentJudgment })}
        {...(onSeal === undefined ? {} : { onSeal })}
      />
      <SoulSectionsCard t={t} controller={controller} state={state} policy={policy} />
      <CharacterCardEditor t={t} controller={controller} state={state} policy={policy} />
      <IssueNotices t={t} issues={state.issues} error={state.error} />
      <EditorFooter
        t={t}
        saving={state.saving}
        writable={state.writable}
        dirty={controller.dirty()}
        savedAt={state.savedAt}
        onSave={() => void controller.save()}
        onReload={() => void controller.load()}
      />
    </>
  )
}
