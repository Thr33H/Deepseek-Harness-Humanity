/**
 * 身份卡页：**面前的人是谁**。
 *
 * 三块，顺序就是"认识一个人"的顺序：
 * 1. 固定三项（名字 / 性别 / 生日）—— 只有你能改，Agent 只在出生那一刻填一次；
 * 2. 三个锁定小节（称呼 / 关系 / 注意事项）—— 一条一行，不能增删小节；
 * 3. 词条：想到什么加一条，可加可删可改。
 *
 * 这三块与灵魂页那张卡是**两份独立的数据**：各自一个命名空间、各自一个修订号，
 * 一边读不到不影响另一边；保存也各存各的。
 * @module deepseek-harness-humanity/client/pages/IdentityCard
 */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'

import { NS } from '../locales.js'
import { policyOf, type ModePolicy } from '../mode.js'
import { IdentityCoreCard, IdentityEntriesCard, IdentitySectionsCard } from '../PersonaCards.js'
import type { IdentityWorkbenchController } from '../persona-controller.js'
import { EditorFooter, IssueNotices, StatusNotice } from '../CardIssues.js'
import { subtitle } from '../styles.js'
import { usePersonaWorkbench } from '../use-persona-workbench.js'

/** 身份卡页属性。 */
export interface IdentityCardPageProps extends PropsLocale<typeof NS> {
  controller: IdentityWorkbenchController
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
      <p style={{ ...subtitle, marginTop: 0 }}>{t('identity.pageNote')}</p>
      <IdentityCoreCard t={t} controller={controller} state={state} policy={policy} />
      <IdentitySectionsCard t={t} controller={controller} state={state} policy={policy} />
      <IdentityEntriesCard t={t} controller={controller} state={state} policy={policy} />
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
