/**
 * 身份卡页：**她以外的人是谁**。
 *
 * ⚠️ 现状（2026-11-29）：这一页装的是人格文档里的「信息」——对TA的称呼、说话风格、
 * 行为边界、关系。那是**她怎么跟你相处**，不是「你是谁」。你本人的硬信息（姓名、职业、
 * 生日、家人）系统里没有专门的地方放：宿主明确规定"你的稳定事实不要写进信息"，交给记忆模块。
 *
 * 所以这一页是**先立板块**：内容照搬信息的现有结构，等以后要拆「她以外的人」时再动。
 * 页头那句说明就是为了不让读者误会这一页的性质。
 * @module deepseek-harness-humanity/client/pages/IdentityCard
 */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'

import { NS } from '../locales.js'
import { policyOf, type ModePolicy } from '../mode.js'
import { MutableCardEditor } from '../PersonaCards.js'
import type { PersonaWorkbenchController } from '../persona-controller.js'
import { IssueNotices, StatusNotice } from '../PersonaIssues.js'
import { subtitle } from '../styles.js'
import { usePersonaWorkbench } from '../use-persona-workbench.js'

/** 身份卡页属性。 */
export interface IdentityCardPageProps extends PropsLocale<typeof NS> {
  controller: PersonaWorkbenchController
  /** 当前模式允许的动作；缺省（测试直接渲染）时按最保守的只读处理。 */
  policy?: ModePolicy
}

/**
 * 身份卡页（只返回内容块；容器与标题由外壳提供）。
 * @param props - 字典座位、控制器与当前模式权限。
 */
export function IdentityCardPage({ t, controller, policy = policyOf('immersive') }: IdentityCardPageProps) {
  const state = usePersonaWorkbench(controller)
  const notice = StatusNotice({ t, state })
  if (notice !== null) return notice

  return (
    <>
      <p style={{ ...subtitle, marginTop: 0 }}>{t('identity.standInNote')}</p>
      <MutableCardEditor t={t} controller={controller} state={state} policy={policy} />
      <IssueNotices t={t} issues={state.issues} error={state.error} />
    </>
  )
}
