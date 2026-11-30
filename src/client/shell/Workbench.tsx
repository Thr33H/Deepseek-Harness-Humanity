/**
 * Humanity 工作台的**外壳**：页面容器、标题、七个按钮、当前页。
 *
 * ### 为什么容器在这里而不在页面里
 *
 * 旧版每个页面各自套一层 `padding` + `maxWidth`，七页就有七份会各自漂移的内边距。
 * 现在只有这一处有容器：页面组件只返回内容块，标题与留白由外壳统一给。
 *
 * ### 为什么模式在这一层读
 *
 * 模式是**整块界面**的属性，不是某一页的。放在外壳读一次、算一次权限表（`policy`），
 * 再发给页面 —— 页面里不再出现 `if (mode === ...)` 这种分支。
 * @module deepseek-harness-humanity/client/shell/Workbench
 */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { useState, useSyncExternalStore } from 'react'

import type { WorkbenchMode } from '../../host/config.js'
import type { EmotionWorkbenchController } from '../emotion-controller.js'
import type { EvolutionWorkbenchController } from '../evolution-controller.js'
import { InfoHint } from '../InfoHint.js'
import { DEFAULT_PAGE, PAGES, type PageId } from '../ids.js'
import { NS } from '../locales.js'
import type { MemoryWorkbenchController } from '../memory-controller.js'
import { modeHintKey, modeLabelKey, policyOf } from '../mode.js'
import { AutonomyPage } from '../pages/Autonomy.js'
import { EmotionPage } from '../pages/Emotion.js'
import { IdentityCardPage } from '../pages/IdentityCard.js'
import { MemoryPage } from '../pages/Memory.js'
import { OverviewPage } from '../pages/Overview.js'
import { SettingsPage } from '../pages/Settings.js'
import { SoulPage } from '../pages/Soul.js'
import type { PersonaWorkbenchController } from '../persona-controller.js'
import type { SettingsWorkbenchController } from '../settings-controller.js'
import { column, navBar, navGrid, page as pageStyle, subtitle, title, titleRow } from '../styles.js'

/** 页面 id → 文案键（与 `PAGES` 一一对应，加页时两处一起改）。 */
const PAGE_LABEL = {
  overview: 'page.overview',
  soul: 'page.soul',
  identity: 'page.identity',
  emotion: 'page.emotion',
  memory: 'page.memory',
  autonomy: 'page.autonomy',
  settings: 'page.settings',
} as const satisfies Record<PageId, string>

/** 页面 id → 标题旁的说明键。 */
const PAGE_HINT = {
  overview: 'page.overviewHint',
  soul: 'page.soulHint',
  identity: 'page.identityHint',
  emotion: 'page.emotionHint',
  memory: 'page.memoryHint',
  autonomy: 'page.autonomyHint',
  settings: 'page.settingsHint',
} as const satisfies Record<PageId, string>

/** 工作台属性：座位注入的字典，加上闭包递进来的控制器。 */
export interface WorkbenchProps extends PropsLocale<typeof NS> {
  persona: PersonaWorkbenchController
  emotion: EmotionWorkbenchController
  memory: MemoryWorkbenchController
  evolution: EvolutionWorkbenchController
  settings: SettingsWorkbenchController
}

/**
 * 工作台外壳。
 * @param props - 字典座位与五个控制器。
 */
export function Workbench({ t, persona, emotion, memory, evolution, settings }: WorkbenchProps) {
  const [current, setCurrent] = useState<PageId>(DEFAULT_PAGE)

  // 设置控制器是模式的唯一来源：它读的是宿主那份配置，不是本地状态。
  // ⚠️ 必须**订阅**而不是只读一次快照：模式可能在设置页里被改（也在另一个窗口里被改），
  //    不订阅的话顶部说明与右侧标签会停在切换前的那一档（真机踩过：切到实验，标签还写沉浸）。
  const settingsState = useSyncExternalStore(settings.subscribe, settings.getSnapshot, settings.getSnapshot)
  const mode: WorkbenchMode = settingsState.config?.workbenchMode ?? 'standard'
  const policy = policyOf(mode)
  // 时间基准的真相住在自主那一份投影里（时区决定"她的一天"从几点开始），设置页只负责显示。
  const evolutionState = useSyncExternalStore(evolution.subscribe, evolution.getSnapshot, evolution.getSnapshot)

  const body =
    current === 'overview' ? (
      <OverviewPage
        t={t}
        persona={persona}
        emotion={emotion}
        memory={memory}
        evolution={evolution}
        // 同一个 birthday 必须同时喂给概览与灵魂：两页的年龄算法是同一份（见 `ageText`）。
        birthday={settingsState.config?.birthday ?? ''}
      />
    ) : current === 'soul' ? (
      <SoulPage
        t={t}
        controller={persona}
        policy={policy}
        birthday={settingsState.config?.birthday ?? ''}
        // 出生日期存在顶层配置里（不是人格文档）：它是"年龄的校准值"，与人设内容无关。
        // 沉浸模式下也要能改 —— 那是纯校准，不是改她的东西。
        onBirthday={(next) => void settings.patch({ birthday: next })}
      />
    ) : current === 'identity' ? (
      <IdentityCardPage t={t} controller={persona} policy={policy} />
    ) : current === 'emotion' ? (
      <EmotionPage t={t} controller={emotion} policy={policy} />
    ) : current === 'memory' ? (
      <MemoryPage t={t} controller={memory} policy={policy} />
    ) : current === 'autonomy' ? (
      <AutonomyPage t={t} controller={evolution} policy={policy} />
    ) : (
      <SettingsPage
        t={t}
        controller={settings}
        persona={persona}
        policy={policy}
        timeBase={evolutionState.doc.timeBase}
      />
    )

  return (
    <div style={pageStyle}>
      <div style={column}>
        <header>
          <div style={titleRow}>
            <h1 style={title}>{t(PAGE_LABEL[current])}</h1>
            <InfoHint label={t(PAGE_HINT[current])} />
          </div>
          <p style={subtitle}>{t(modeHintKey(mode))}</p>
        </header>

        {/* 切换页面只影响"画哪一块"，不触发任何数据写入。 */}
        <nav style={navBar} aria-label={t('page.nav')}>
          <div style={navGrid}>
            {PAGES.map((id) => (
              <Button
                key={id}
                size="sm"
                variant={current === id ? 'primary' : 'outline'}
                aria-current={current === id ? 'page' : undefined}
                style={{ width: '100%' }}
                onClick={() => setCurrent(id)}
              >
                {t(PAGE_LABEL[id])}
              </Button>
            ))}
          </div>
          {/* 当前模式常驻在导航条右侧：任何一页都看得见"我现在在哪种模式下"。 */}
          <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' }}>
            {t(modeLabelKey(mode))}
          </span>
        </nav>

        {body}
      </div>
    </div>
  )
}
