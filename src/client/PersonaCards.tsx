/**
 * 人格编辑区的**两张卡片**：「底色」（含独立判断模式开关）与「信息」。
 *
 * 底色与信息是两种不同权限的数据 —— 前者对 Agent 封存、只有用户能改；后者由 Agent 整理。
 * 分成两张卡片、各有标题，边界一眼可见；「独立判断模式」开关放在底色顶部
 * （它决定 AI 的行为底线，与"底色"同级），下方用横线隔开字段。
 *
 * 0.10 起这两张卡被拆到**两个页面**（灵魂 / 身份卡）：卡片本身不关心自己在哪一页，
 * 只接收"当前模式允许做什么"（`policy`）。这样页面搬家不用改卡片，卡片改版也不用动页面。
 * @module deepseek-harness-humanity/client/PersonaCards
 */
import { Button, Tag } from '@deepseek-ai/dsh-client-ui-primitives'

import { InfoHint } from './InfoHint.js'
import type { ModePolicy } from './mode.js'
import { IdentityFields, MutableFields } from './PersonaFields.js'
import { isDirty, type PersonaWorkbenchState } from './persona-document.js'
import type { PersonaWorkbenchController } from './persona-controller.js'
import type { Translate } from './PersonaIssues.js'
import { headingWithHint, panel, panelTitle } from './styles.js'

/** 两张卡片共用的属性：字典、控制器、当前快照与当前模式的权限。 */
export interface CardProps {
  t: Translate
  controller: PersonaWorkbenchController
  state: PersonaWorkbenchState
  policy: ModePolicy
}

/**
 * 卡片自带的**保存**按钮（底色与信息各要一个，别共用一个底栏）。
 *
 * 说清楚它的边界：保存写的是**整份人格文档**（两张卡的改动一起落盘）——
 * 按钮放在各自卡片上只是"改完就地保存"的位置便利，不是"只保存这一张卡"。
 * 因此禁用条件跟随**整份草稿**的脏标记；`enabled` 由当前模式给（沉浸模式里整张卡是只读的）。
 * @param props - 字典、控制器、当前快照与"这张卡能不能改"。
 * @returns 保存按钮。
 */
export function CardSaveButton({ t, controller, state, enabled }: CardProps & { enabled: boolean }) {
  const busy = state.saving
  return (
    <Button
      size="sm"
      variant="primary"
      disabled={busy || !state.writable || !isDirty(state) || !enabled}
      onClick={() => void controller.save()}
    >
      {busy ? t('persona.saving') : t('persona.save')}
    </Button>
  )
}

/**
 * 底色卡片：标题（带封存标记）+ 「独立判断模式」开关 + 横线 + 底色字段。
 *
 * 为什么开关在这里：它决定 AI 的行为底线，与"底色"同级；但它不是底色字段，
 * 所以用一条横线把它和字段区分开 —— 看得见是同一张卡里的两件事。
 * @param props - 字典座位、控制器、当前快照与当前模式权限。
 * @returns 底色卡片。
 */
export function IdentityCardEditor({ t, controller, state, policy }: CardProps) {
  const sealed = state.stored.identityCard.sealedAt !== ''
  // 只读有三种来源，合成一个"能不能改"：正在保存、部署本身只读、当前模式下不允许。
  const editable = !state.saving && state.writable && policy.identityEdit
  return (
    <section style={panel}>
      <h2 style={{ ...panelTitle, ...headingWithHint }}>
        {t('persona.identityCard')}{' '}
        <Tag tone={sealed ? 'neutral' : 'outline'}>{sealed ? t('persona.sealed') : t('persona.unsealed')}</Tag>
        {/* 未封存时给一个**显式**入口：封存原本只发生在"首次保存"，预填 / 旧数据那种
            "已初始化但未封存"的卡在界面上永远封不上，独立判断开关一直是灰的。 */}
        {sealed || !policy.seal ? null : (
          <Button
            size="sm"
            variant="outline"
            disabled={state.saving || !state.writable}
            onClick={() => void controller.seal()}
          >
            {t('persona.sealAction')}
          </Button>
        )}
        {/* 保存按钮同理：这个模式下改不了，就不该有"保存"这个动作。 */}
        {policy.identityEdit ? (
          <CardSaveButton t={t} controller={controller} state={state} policy={policy} enabled={policy.identityEdit} />
        ) : null}
        <InfoHint label={t('persona.identityHint')} />
        {/*
          独立判断的开关**不在这里**：它属于"调参"，已经搬到设置页的人格栏
          （用户 2026-11-30：前面的页面只查，设置页才改）。这里只在标题行**靠右**报一句开/关，
          不给控件、也不写"去哪儿改"（那属于设置页自己的事）。
        */}
        <span
          style={{
            marginLeft: 'auto',
            fontSize: 12,
            fontWeight: 400,
            color: 'var(--dsw-alias-label-secondary)',
            whiteSpace: 'nowrap',
          }}
        >
          {t('persona.independentJudgment')}
          {'：'}
          <strong style={{ color: 'var(--dsw-alias-label-primary)' }}>
            {sealed && state.independentJudgment
              ? t('persona.independentJudgmentOn')
              : t('persona.independentJudgmentOff')}
          </strong>
        </span>
      </h2>

      {/* 这里**不画** `<hr>`：字段块自己带 `border-top`，两者叠在一起就是两条线（用户 2026-11-29 指出）。 */}

      <IdentityFields
        t={t}
        controller={controller}
        disabled={!editable}
        state={state}
        locked={!policy.identityEdit}
        // 姓名 / 性别 / 主语言 归「基本信息」面板，这里只剩下人格偏好与自定义字段。
        except={FIXED_INFO_KEYS}
      />
    </section>
  )
}

/** 被「基本信息」面板单独渲染的固定项（灵魂页用，底色卡据此排除它们）。 */
export const FIXED_INFO_KEYS = ['姓名', '性别', '主语言'] as const

/**
 * 信息卡片：信息的标准 / 自定义小标题。
 *
 * 与底色分成两张卡：底色对 Agent 封存、只有用户能改，信息由 Agent 整理 ——
 * 共用一个标题会让人以为它们是同一种数据。
 *
 * 2026-11-16：标题上的"注入账目"（进了几条 / 掉了几条 / 被裁到 120 字）整块删除 ——
 * 对方取消了字数限制，这些提示从此永远为 0，留着只会误导。
 * @param props - 字典座位、控制器、当前快照与当前模式权限。
 * @returns 信息卡片。
 */
export function MutableCardEditor({ t, controller, state, policy }: CardProps) {
  const shared = { t, controller, disabled: state.saving || !state.writable || !policy.mutableEdit }

  return (
    <section style={panel}>
      <h2 style={{ ...panelTitle, ...headingWithHint }}>
        {t('persona.mutableCard')}
        <InfoHint label={t('persona.mutableHint')} />
        {policy.mutableEdit ? (
          <CardSaveButton t={t} controller={controller} state={state} policy={policy} enabled={policy.mutableEdit} />
        ) : null}
      </h2>
      <MutableFields {...shared} state={state} locked={!policy.mutableEdit} />
      {/* ⚠️ 0.1.14：「用户定义」区块已下线（"跟添加小节重复了"）。
          `mutableLayer.userDefined` 的数据**仍在文档里**、仍随保存原样写回，只是不再渲染。 */}
    </section>
  )
}
