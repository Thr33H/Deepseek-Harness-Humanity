/**
 * 自主页（原「自进化」）：**她的今天** + **她的日记** + **她自己攒起来的东西**。
 *
 * 三件事必须一眼看得出来：
 * 1. 她今天醒了几次、还剩多少力气、下一次什么时候醒（这是"她有自己的日子"唯一的证据）；
 * 2. 日记是**合着的** —— 只显示日期。翻开要走两步（先问、再确认），因为翻开就不可撤销；
 * 3. 她给你留的话、自己攒的候选、手上的待办、留下的东西，都在这一页。
 *
 * 模式控制"能不能动"：醒来次数与房间在任何模式下都能改（白名单）；
 * 翻日记、丢候选只在标准与实验里出现。
 * @module deepseek-harness-humanity/client/pages/Autonomy
 */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { useState, useSyncExternalStore } from 'react'

import { PickerMenu } from '../PickerMenu.js'

import { ContentViewer } from '../ContentViewer.js'
import { row, rowFirst, rowList, rowMeta, rowText } from '../list-styles.js'
import { DiaryBook } from '../DiaryBook.js'
import { InfoHint } from '../InfoHint.js'
import type { DiaryItemView } from '../evolution-channel.js'
import type { EvolutionWorkbenchController } from '../evolution-controller.js'
import { NS } from '../locales.js'
import { policyOf, type ModePolicy } from '../mode.js'
import { headingWithHint, navBar, panel, panelTitle, toolbar } from '../styles.js'

/**
 * 自主页的子标签（用户 2026-11-30 定的四栏：此刻 / 待办 / 日记 / 作品）。
 *
 * - `now`：她此刻（状态、精力、下一次醒）+ 她留给你的 + 她给你排的事；
 * - `todos`：她手上攒着的待办 + 她自己正攒着的观察；
 * - `diary`：她的日记；
 * - `works`：她留下的文件 + 她住的地方（都是"她名下的东西"）。
 */
const TABS = ['now', 'todos', 'diary', 'works'] as const

/** 子标签。 */
type Tab = (typeof TABS)[number]

/** 子标签的文案键。 */
const TAB_LABEL: Record<
  Tab,
  'autonomy.tab.now' | 'autonomy.tab.todos' | 'autonomy.tab.diary' | 'autonomy.tab.works'
> = {
  now: 'autonomy.tab.now',
  todos: 'autonomy.tab.todos',
  diary: 'autonomy.tab.diary',
  works: 'autonomy.tab.works',
}

/** 子标签那一排按钮的网格（四列等宽，与顶层导航同一套做法）。 */
const tabGrid = {
  display: 'grid',
  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
  gap: 8,
  flex: 1,
  minWidth: 0,
} as const

/** 作品栏每页显示几条。 */
const WORKS_PER_PAGE = 10

/** 类型筛选的三个选项文案（下拉按钮与菜单条目共用一套，避免两处写不一样的词）。 */
const WORK_KIND_LABEL = {
  all: 'workbench.evolution.works.kindAll',
  text: 'workbench.evolution.works.kindText',
  other: 'workbench.evolution.works.kindOther',
} as const

/**
 * 作品栏的筛选（搜索 + 类型）。
 *
 * 抽成纯函数是为了能直接测：页面里的筛选发生在 `useState` 之后，服务端渲染点不动，
 * 而这段逻辑（大小写、去空格、类型分支）恰恰是最容易写错的地方。
 * @param works - 全部作品。
 * @param query - 搜索词（空 = 不筛）。
 * @param kind - `all` / `text` / `other`。
 * @returns 通过筛选的那些，保持原顺序。
 */
export function filterWorks<T extends { name: string; kind: string }>(
  works: readonly T[],
  query: string,
  kind: 'all' | 'text' | 'other',
): T[] {
  const keyword = query.trim().toLowerCase()
  return works.filter((item) => {
    const byKind = kind === 'all' ? true : kind === 'text' ? item.kind === 'text' : item.kind !== 'text'
    if (!byKind) return false
    return keyword === '' || item.name.toLowerCase().includes(keyword)
  })
}

/**
 * 「她留给你的」里的一句话：左边一条竖线当引号。
 *
 * 这一块原来是一整段长文字直接铺在卡片里，跟上面的"她此刻"之间没有任何分界，
 * 读起来像一段没头的散文（用户 2026-11-30）。竖线 + 一行小标题把它框成"引用"。
 */
const quoteBlock = {
  borderLeft: '2px solid var(--dsw-alias-border-l3)',
  paddingLeft: 12,
  margin: '10px 0 0',
} as const

/** 引用块的小标题：谁、什么时候。 */
const quoteLabel = {
  fontSize: 12,
  color: 'var(--dsw-alias-label-secondary)',
  marginBottom: 4,
} as const

/** 引用块的正文。 */
const quoteText = {
  fontSize: 13,
  lineHeight: 1.75,
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
} as const

/** 精力条：这一页最该先被看见的东西。 */const energyTrack = {  position: 'relative',
  height: 8,
  borderRadius: 4,
  background: 'var(--dsw-alias-border-l2)',
  marginTop: 6,
} as const

/** 精力条里表示当前值的那一段。 */
const energyFill = {
  display: 'block',
  height: '100%',
  borderRadius: 4,
  background: 'var(--dsw-alias-label-primary)',
} as const
import { stamp } from '../time-text.js'

type Translate = PropsLocale<typeof NS>['t']

/** 精力的一句话描述（不显示小数点：她不是仪表盘）。 */
function energyText(t: Translate, energy: number): string {
  const value = Math.max(0, Math.min(100, Math.round(energy)))
  const level = value >= 70 ? 'fresh' : value >= 40 ? 'ok' : value >= 25 ? 'tired' : 'spent'
  return t(`workbench.evolution.energy.${level}` as never).replace('{value}', String(value))
}

/**
 * 自评结果 → 人话。
 *
 * 形如 `applied:2:world,self` / `no-feeling:0:` / `skipped:0:`。
 * 区分"没感觉"与"没跑"很重要：前者是正常结果，后者说明这条路没接上。
 */
function appraiseText(t: Translate, raw: string): string {
  const [kind, count, targets] = raw.split(':')
  if (kind === 'applied') {
    return t('workbench.evolution.appraise.applied')
      .replace('{count}', count ?? '0')
      .replace('{targets}', targets ?? '')
  }
  if (kind === 'no-feeling') return t('workbench.evolution.appraise.none')
  return t('workbench.evolution.appraise.skipped')
}

/** 属性。 */
export interface AutonomyPageProps extends PropsLocale<typeof NS> {
  controller: EvolutionWorkbenchController
  /** 当前模式允许的动作；缺省（测试直接渲染）时按最保守的只读处理。 */
  policy?: ModePolicy
}

/**
 * 渲染自主页（只返回内容块；容器与标题由外壳提供）。
 * @param props - 字典座位、控制器与当前模式权限。
 */
export function AutonomyPage({
  t,
  controller,
  policy = policyOf('immersive'),
  initialTab = 'now',
}: AutonomyPageProps & { initialTab?: Tab }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const status = state.doc.status
  /**
   * 三件事都算"暂时读不到"，绝不能说成"人格还没封存"：
   * 1. 还没读到（idle）；2. 通道不可用；3. **读到了但是空的** —— 撞上重启窗口时会拿到
   * 一份空投影，旧逻辑据此显示"她还没有开始过日子"，而她其实已经在过了（真机）。
   */
  const lookedEmpty =
    status.maxPerDay === 0 && status.dayCount === 0 && status.lastWakeAt === '' && status.nextAt === ''
  const unavailable = state.status !== 'ready' || lookedEmpty

  /** 停在哪个子标签；默认"此刻"——一进来先看她还动不动得了。 */
  const [tab, setTab] = useState<Tab>(initialTab)
  /** 作品栏的搜索词、类型筛选与页码（用户 2026-11-30：为以后考虑，先把这些做出来）。 */
  const [workQuery, setWorkQuery] = useState('')
  const [workKind, setWorkKind] = useState<'all' | 'text' | 'other'>('all')
  const [workPage, setWorkPage] = useState(0)
  /** 正在弹窗里看的那个文件（`undefined` = 没开）。 */
  const [viewingWork, setViewingWork] = useState<{ name: string; preview: string } | undefined>(undefined)

  /**
   * 作品栏当前要显示的那一页。
   *
   * 搜索与分类都在客户端做：宿主一次给 80 条（见 `evolution/index.ts` 的 `works`），
   * 在这个量级上本地筛选既快又不用新开接口。翻页按每页 10 条。
   */
  const filteredWorks = filterWorks(state.doc.works, workQuery, workKind)
  const workPageCount = Math.max(1, Math.ceil(filteredWorks.length / WORKS_PER_PAGE))
  // 条件变了之后页码可能越界（搜到最后一页又清空搜索）：夹回去，不留一页空白。
  const workPageNow = Math.min(workPage, workPageCount - 1)
  const shownWorks = filteredWorks.slice(
    workPageNow * WORKS_PER_PAGE,
    (workPageNow + 1) * WORKS_PER_PAGE,
  )

  return (
    <>
      {/* 子标签：这一页块太多，靠滚动找不到东西，所以改成点着看。 */}
      <nav style={navBar} aria-label={t('autonomy.tab.nav')}>
        <div style={tabGrid}>
          {TABS.map((id) => (
            <Button
              key={id}
              size="sm"
              variant={tab === id ? 'primary' : 'outline'}
              aria-current={tab === id ? 'page' : undefined}
              style={{ width: '100%' }}
              onClick={() => setTab(id)}
            >
              {t(TAB_LABEL[id])}
            </Button>
          ))}
        </div>
      </nav>

      {tab === 'now' ? (
      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('autonomy.now.title')}
          <InfoHint label={t('workbench.evolution.todayHint')} />
        </h2>
        {unavailable ? (
          <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>
            {t('workbench.metric.unavailable')}
          </p>
        ) : !status.started ? (
          <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>
            {t('workbench.evolution.notStarted')}
          </p>
        ) : (
          <>
            {/* 一句话先回答"她现在动不动得了"：这一页其他内容都排在这句之后。 */}
            <p style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>
              {status.sleeping ? t('workbench.evolution.state.sleeping') : t('workbench.evolution.state.awake')}
            </p>
            {/*
              精力单独放大并配一条进度：它决定她还能不能自己动，是这一页的"总开关"。
              数字旁边必须有一句人话（"快没力气了"），否则读者不知道 16 算不算糟。
            */}
            <div style={{ marginTop: 12 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
                  {t('workbench.evolution.field.energy')}
                </span>
                <span style={{ fontSize: 18, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                  {Math.round(status.energy)}
                </span>
                <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
                  {energyText(t, status.energy)}
                </span>
                {policy.stateValues ? (
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    style={{ width: 64 }}
                    defaultValue={Math.round(status.energy)}
                    aria-label={t('workbench.evolution.field.energy')}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter') return
                      ;(event.target as HTMLInputElement).blur()
                    }}
                    onBlur={(event) => {
                      const raw = Number(event.target.value)
                      if (!Number.isFinite(raw)) return
                      const next = Math.round(Math.min(100, Math.max(0, raw)))
                      if (next !== Math.round(status.energy)) void controller.setEnergy(next)
                    }}
                  />
                ) : null}
              </div>
              <div style={energyTrack}>
                <span style={{ ...energyFill, width: `${Math.max(0, Math.min(100, status.energy))}%` }} />
              </div>
            </div>
            <dl style={{ margin: '14px 0 0', display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '8px 16px' }}>
              <dt style={{ color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.field.nextWake')}</dt>
              <dd style={{ margin: 0, fontVariantNumeric: 'tabular-nums' }}>
                {stamp(status.nextAt)}
                {status.busy ? (
                  <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
                    {t('workbench.evolution.busy')}
                    {status.busySince !== ''
                      ? ` ${t('workbench.evolution.busySince').replace('{time}', stamp(status.busySince))}`
                      : ''}
                  </span>
                ) : null}
              </dd>
              <dt style={{ color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.field.wakes')}</dt>
              {/* 上限本身是"调参"，已经搬到设置页（前面的页面只查）。这里只如实报今天的次数与上限。 */}
              <dd style={{ margin: 0 }}>
                {t('workbench.evolution.wakesValue')
                  .replace('{count}', String(status.dayCount))
                  .replace('{max}', String(status.maxPerDay))}
              </dd>
              <dt style={{ color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.field.lastWake')}</dt>
              <dd style={{ margin: 0, fontVariantNumeric: 'tabular-nums' }}>{stamp(status.lastWakeAt)}</dd>
              <dt style={{ color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.field.lastTurn')}</dt>
              <dd style={{ margin: 0 }}>
                {status.lastTurnTools > 0
                  ? t('workbench.evolution.lastTurn.tools').replace('{count}', String(status.lastTurnTools))
                  : t('workbench.evolution.lastTurn.talk')}
                {status.lastAppraise !== '' ? ` · ${appraiseText(t, status.lastAppraise)}` : ''}
              </dd>
            </dl>
          </>
        )}
        {status.lastError !== '' ? (
          <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
            {t('workbench.evolution.error').replace('{reason}', status.lastError)}
          </p>
        ) : null}
      </section>
      ) : null}

      {tab === 'now' ? (
      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('workbench.evolution.tell.title')}
          <InfoHint label={t('workbench.evolution.tell.hint')} />
        </h2>
        {state.doc.tell.pending !== '' ? (
          // 待送的那句：左边一条竖线，跟"已经送出去的那句"在视觉上分开。
          <div style={quoteBlock}>
            <div style={quoteLabel}>{t('workbench.evolution.tell.pending')}</div>
            <div style={quoteText}>
              {state.doc.tell.pending}
              {state.doc.tell.pendingShow !== ''
                ? ` · ${t('workbench.evolution.tell.withWork').replace('{name}', state.doc.tell.pendingShow)}`
                : ''}
            </div>
          </div>
        ) : null}
        {state.doc.tell.lastAt !== '' ? (
          <div style={quoteBlock}>
            <div style={quoteLabel}>
              {t('workbench.evolution.tell.lastAt').replace('{time}', stamp(state.doc.tell.lastAt))}
            </div>
            <div style={quoteText}>
              {state.doc.tell.lastText === '' ? t('workbench.evolution.tell.onlyWork') : state.doc.tell.lastText}
              {state.doc.tell.lastShow !== ''
                ? ` · ${t('workbench.evolution.tell.withWork').replace('{name}', state.doc.tell.lastShow)}`
                : ''}
            </div>
            <div style={rowMeta}>
              <span>
                {state.doc.tell.unread ? t('workbench.evolution.tell.unread') : t('workbench.evolution.tell.seen')}
              </span>
              {state.doc.tell.lastReason !== '' ? (
                <span>{t('workbench.evolution.tell.reason').replace('{reason}', state.doc.tell.lastReason)}</span>
              ) : null}
            </div>
          </div>
        ) : null}
        {state.doc.tell.lastAt === '' && state.doc.tell.pending === '' ? (
          <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.tell.empty')}</p>
        ) : null}
      </section>
      ) : null}

      {tab === 'now' ? (
      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('autonomy.reminders.title')}
          <InfoHint label={t('autonomy.reminders.hint')} />
        </h2>
        {state.doc.reminders.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>{t('autonomy.reminders.empty')}</p>
        ) : (
          <div style={rowList}>
            {state.doc.reminders.map((item, index) => (
              <div key={`${item.title}-${String(index)}`} style={index === 0 ? rowFirst : row}>
                <div style={rowText}>{item.title}</div>
                <div style={rowMeta}>
                  <span>
                    {item.at === '' ? t('autonomy.reminders.repeating') : stamp(item.at)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      ) : null}

      {tab === 'todos' ? (
      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('workbench.evolution.threads.title')}
          <InfoHint label={t('workbench.evolution.threads.hint')} />
        </h2>
        {state.doc.threads.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.threads.empty')}</p>
        ) : (
          <div style={rowList}>
            {state.doc.threads.map((line, index) => (
              <div key={line} style={index === 0 ? rowFirst : row}>
                <div style={rowText}>{line}</div>
              </div>
            ))}
          </div>
        )}
      </section>
      ) : null}

      {tab === 'todos' ? (
      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('workbench.evolution.grow.title')}
          <InfoHint label={t('workbench.evolution.grow.hint')} />
        </h2>
        {state.doc.grow.lastRun.at !== '' ? (
          <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
            {t('workbench.evolution.grow.lastRun').replace('{time}', stamp(state.doc.grow.lastRun.at))}
            {state.doc.grow.lastRun.wrote.length > 0
              ? ` · ${t('workbench.evolution.grow.wrote').replace('{list}', state.doc.grow.lastRun.wrote.join('、'))}`
              : ''}
            {state.doc.grow.lastRun.note !== '' ? ` · ${state.doc.grow.lastRun.note}` : ''}
          </p>
        ) : null}
        {state.doc.grow.candidates.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.grow.empty')}</p>
        ) : (
          <div style={rowList}>
            {state.doc.grow.candidates.map((item, index) => (
              <div key={`${item.text}-${String(index)}`} style={index === 0 ? rowFirst : row}>
                <div style={rowText}>{item.text}</div>
                <div style={rowMeta}>
                  <span>
                    {item.about === 'user'
                      ? t('workbench.evolution.grow.aboutUser')
                      : t('workbench.evolution.grow.aboutSelf')}
                  </span>
                  <span>{t('workbench.evolution.grow.count').replace('{count}', String(item.count))}</span>
                  <span>{t('workbench.evolution.grow.days').replace('{days}', String(item.days))}</span>
                  {policy.growDrop ? (
                    <span style={{ marginLeft: 'auto' }}>
                      <Button size="sm" variant="ghost" onClick={() => void controller.dropCandidate(item.text)}>
                        {t('workbench.evolution.grow.drop')}
                      </Button>
                    </span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      ) : null}

      {tab === 'diary' ? (
      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('workbench.evolution.diary.title')}
          <InfoHint label={t('workbench.evolution.diary.hint')} />
        </h2>
        {state.doc.notice !== '' ? (
          <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>{state.doc.notice}</p>
        ) : null}
        {status.lastSettleError !== '' ? (
          <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
            {t('workbench.evolution.diary.settleFailed').replace('{reason}', status.lastSettleError)}
          </p>
        ) : null}
        {/*
          日记整体交给 `DiaryBook`：卡片 + 锁 + 搜索/日期范围/排序 + 弹窗看正文。
          这一页只负责"外面那张卡片和标题"，内容不再自己拼。
        */}
        <DiaryBook
          t={t}
          items={state.doc.diary}
          canOpen={policy.diaryOpen}
          onOpen={(date) => controller.open(date)}
        />
      </section>
      ) : null}

      {tab === 'works' ? (
      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('workbench.evolution.works.title')}
          <InfoHint label={t('workbench.evolution.works.hint')} />
        </h2>
        {state.doc.works.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.works.empty')}</p>
        ) : (
          <>
            {/* 顶部一行统计，跟记忆页同一个骨架：先给"一共有多少"，再逐条列。 */}
            <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
              {t('workbench.evolution.works.summary')
                .replace('{total}', String(state.doc.works.length))
                .replace('{text}', String(state.doc.works.filter((item) => item.kind === 'text').length))
                .replace('{other}', String(state.doc.works.filter((item) => item.kind !== 'text').length))}
            </p>
            {/* 搜索 · 分类 · 翻页：与记忆页共用同一套控件（`Input` + 主题化的下拉 + `Button`），
                不用原生裸标签——那样会一个好看一个难看。 */}
            <div style={toolbar}>
              <Input
                style={{ flex: '1 1 180px', minWidth: 140 }}
                value={workQuery}
                placeholder={t('workbench.evolution.works.search')}
                aria-label={t('workbench.evolution.works.search')}
                onChange={(event) => setWorkQuery(event.target.value)}
              />
              {/* 类型筛选：用全站统一的下拉（`PickerMenu`，内部是 DSH 的 `Menu`）。 */}
              <PickerMenu
                value={workKind}
                ariaLabel={t('workbench.evolution.works.kind')}
                options={[
                  { id: 'all', label: t(WORK_KIND_LABEL.all) },
                  { id: 'text', label: t(WORK_KIND_LABEL.text) },
                  { id: 'other', label: t(WORK_KIND_LABEL.other) },
                ]}
                onChange={(next) => setWorkKind(next)}
              />
              <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
                {t('workbench.evolution.works.page')
                  .replace('{page}', String(workPageNow + 1))
                  .replace('{total}', String(workPageCount))}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={workPageNow <= 0}
                onClick={() => setWorkPage(workPageNow - 1)}
              >
                {t('workbench.evolution.works.prev')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={workPageNow >= workPageCount - 1}
                onClick={() => setWorkPage(workPageNow + 1)}
              >
                {t('workbench.evolution.works.next')}
              </Button>
            </div>
            {filteredWorks.length === 0 ? (
              <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>
                {t('workbench.evolution.works.noMatch')}
              </p>
            ) : null}
            {/* 宿主最多给 80 条（见 `evolution/index.ts` 的 works）：到顶了要说明白，别让人以为那就是全部。 */}
            {state.doc.works.length >= 80 ? (
              <p style={{ margin: '0 0 4px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
                {t('workbench.evolution.works.capped')}
              </p>
            ) : null}
            {shownWorks.map((item) => (
              /**
               * ⚠️ 下载按钮**必须常显**，不能藏在折叠区里。
               * 真机：它原来在 `<details>` 展开后才出现，用户「点哪里啊，我没看到」——
               * 一个功能看不见，等于没有。
               */
              <div key={item.name} style={{ padding: '10px 0 8px', borderTop: '1px solid var(--dsw-alias-border-l2)' }}>
                {/* 元信息行：类型点 · 大小 · 更新时间 —— 与记忆页每条顶部那一行对齐。 */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                  <span
                    aria-hidden
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 4,
                      // 文本是绿的、其余（图片等）是黄的：这一页最常问的就是"哪个能直接看"。
                      background: item.kind === 'text' ? '#3fb950' : '#d29922',
                    }}
                  />
                  <span style={{ color: 'var(--dsw-alias-label-secondary)' }}>
                    {item.kind === 'text'
                      ? t('workbench.evolution.works.kindText')
                      : t('workbench.evolution.works.kindOther')}
                  </span>
                  <span style={{ color: 'var(--dsw-alias-label-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                    {Math.max(1, Math.round(item.size / 1024))} KB · {stamp(item.updatedAt)}
                  </span>
                  <span style={{ marginLeft: 'auto' }}>
                    <Button size="sm" variant="ghost" onClick={() => void controller.download(item.name)}>
                      {t('workbench.evolution.works.download')}
                    </Button>
                  </span>
                </div>
                {/* 文件本身占一行大字：它是这条的主语，不该被挤在元信息里。 */}
                <p style={{ margin: '4px 0 0', fontWeight: 600 }}>{item.name}</p>
                {item.kind === 'text' && item.preview !== '' ? (
                  <div style={{ marginTop: 6 }}>
                    {/* 预览走弹窗（跟日记正文同一个查看器：可拖宽、宽度会被记住）。 */}
                    <Button size="sm" variant="ghost" onClick={() => setViewingWork(item)}>
                      {t('workbench.evolution.works.previewToggle')}
                    </Button>
                  </div>
                ) : (
                  <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
                    {t('workbench.evolution.works.noPreview')}
                  </p>
                )}
              </div>
            ))}
          </>
        )}
      </section>
      ) : null}

      {/* 作品预览的弹窗（跟日记正文共用一个查看器）。 */}
      <ContentViewer
        t={t}
        open={viewingWork !== undefined}
        title={viewingWork?.name ?? ''}
        text={viewingWork?.preview ?? ''}
        onClose={() => setViewingWork(undefined)}
      />
    </>
  )
}
