/**
 * 概览页：**她此刻的样子**，一屏读完。
 *
 * 四组，从上到下就是"读一个人"的顺序：
 * 1. 她是谁 —— 姓名 / 性别 / 年龄 / 语言；
 * 2. 她此刻 —— 当前情绪 / 关系温度；
 * 3. 她的动向 —— 醒着还是在睡 / 下次醒来 / 有没有话留给你；
 * 4. 她的积累 —— 记忆 / 日记。
 *
 * ### 一条铁律：读不到就说读不到
 *
 * 通道没就绪、控制器缺席、宿主投影是空的 —— 一律显示"读不到"，
 * **绝不填一个推定值**。一个猜出来的数字会被当成系统当前状态读，那比空着更糟。
 * @module deepseek-harness-humanity/client/pages/Overview
 */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { useEffect, useSyncExternalStore } from 'react'

import type { EmotionWorkbenchController } from '../emotion-controller.js'
import type { EvolutionWorkbenchController } from '../evolution-controller.js'
import { InfoHint } from '../InfoHint.js'
import { NS } from '../locales.js'
import {
  metricLabelSmall,
  metricList,
  metricRow,
  metricRowBlock,
  metricValueBlock,
  metricValueStrong,
} from '../metric-styles.js'
import type { MemoryWorkbenchController } from '../memory-controller.js'
import type { SoulWorkbenchController } from '../persona-controller.js'
import { headingWithHint, panel, panelTitle } from '../styles.js'
import { stamp } from '../time-text.js'
import { ageText } from './Soul.js'

/** 概览页属性。四个控制器都可能缺席（宿主只接上一部分视图时）。 */
export interface OverviewPageProps extends PropsLocale<typeof NS> {
  /**
   * 灵魂卡控制器：这一页要的"她叫什么 / 多大"全在灵魂卡上。
   *
   * 身份卡（对方的名字 / 生日）不在这里读：概览回答的是"她此刻的样子"，
   * 对方的信息只在身份卡页维护。
   */
  soul?: SoulWorkbenchController
  emotion?: EmotionWorkbenchController
  memory?: MemoryWorkbenchController
  evolution?: EvolutionWorkbenchController
  /**
   * 手工校准的出生日期（空 = 按封存时刻算）。
   *
   * ⚠️ 必须传给这一页：年龄的算法与灵魂页**共用** `ageText`，漏传就会变成
   * "概览说 0 岁、灵魂说 1 岁"（用户当场发现过的那次分叉）。
   */
  birthday?: string
}

/** 缺席时的替身订阅（崩溃防线：缺一个控制器不该让整页白屏）。 */
const NOOP_SUBSCRIBE = (): (() => void) => () => {}

/** 一格指标。`hint` 是这一格自己的「?」：口径跟着值走，不在卡片底下堆总说明。 */
interface Metric {
  key: string
  label: string
  value: string
  hint?: string
  /** 这一行是**一整段话**（如"她留的话"）：名称一行、内容另起一行占满整宽。 */
  block?: boolean
}

/**
 * 渲染一行指标。
 * @param props - 这一格的内容（名称与值都已由页面本地化好）。
 * @returns 一行。
 */
function MetricRow({ metric }: { metric: Metric }) {
  const label = (
    <dt style={{ ...metricLabelSmall, ...headingWithHint }}>
      {metric.label}
      {metric.hint === undefined ? null : <InfoHint label={metric.hint} />}
    </dt>
  )
  // 整段话那一档：名称一行、内容另起一行。硬塞进右半边会被压成四五行碎句。
  if (metric.block === true) {
    return (
      <div style={metricRowBlock} data-overview-metric={metric.key}>
        {label}
        <dd style={metricValueBlock}>{metric.value}</dd>
      </div>
    )
  }
  return (
    <div style={metricRow} data-overview-metric={metric.key}>
      {label}
      <dd style={metricValueStrong}>{metric.value}</dd>
    </div>
  )
}

/**
 * 一组指标面板。
 * @param props - 标题、说明与指标列表。
 * @returns 一块面板。
 */
function MetricSection({
  t,
  title,
  hint,
  metrics,
}: {
  t: PropsLocale<typeof NS>['t']
  title: string
  hint?: string
  metrics: readonly Metric[]
}) {
  return (
    <section style={panel}>
      <h2 style={{ ...panelTitle, ...headingWithHint }}>
        {title}
        {hint === undefined ? null : <InfoHint label={hint} />}
      </h2>
      <dl style={metricList}>
        {metrics.map((metric) => (
          <MetricRow key={metric.key} metric={metric} />
        ))}
      </dl>
    </section>
  )
}

/** 从底色字段里取一项（没设过时给空串）。 */
function fieldValue(fields: readonly { key: string; value: string }[], key: string): string {
  return (fields.find((field) => field.key === key)?.value ?? '').trim()
}

/**
 * 概览页。
 * @param props - 字典座位与四个控制器。
 */
export function OverviewPage({ t, soul, emotion, memory, evolution, birthday = '' }: OverviewPageProps) {
  const soulController = soul ?? { subscribe: NOOP_SUBSCRIBE, getSnapshot: () => undefined }
  const emotionController = emotion ?? { subscribe: NOOP_SUBSCRIBE, getSnapshot: () => undefined }
  const memoryController = memory ?? { subscribe: NOOP_SUBSCRIBE, getSnapshot: () => undefined }
  const evolutionController = evolution ?? { subscribe: NOOP_SUBSCRIBE, getSnapshot: () => undefined }

  // 第三个参数是服务端渲染用的快照：缺了它 SSR 会直接报错。
  const soulState = useSyncExternalStore(
    soulController.subscribe,
    soulController.getSnapshot,
    soulController.getSnapshot,
  )
  const emotionState = useSyncExternalStore(
    emotionController.subscribe,
    emotionController.getSnapshot,
    emotionController.getSnapshot,
  )
  const memoryState = useSyncExternalStore(
    memoryController.subscribe,
    memoryController.getSnapshot,
    memoryController.getSnapshot,
  )
  const evolutionState = useSyncExternalStore(
    evolutionController.subscribe,
    evolutionController.getSnapshot,
    evolutionController.getSnapshot,
  )

  // 概览是首页：打开它就把四份数据各读一次（它们各自有别的轮询节奏，这里只保证"这一刻是新的"）。
  useEffect(() => {
    if (soul !== undefined) void soul.load()
    if (emotion !== undefined) void emotion.load({ quiet: true })
    if (memory !== undefined) void memory.load({ quiet: true })
    if (evolution !== undefined) void evolution.load({ quiet: true })
  }, [soul, emotion, memory, evolution])

  const unavailable = t('workbench.metric.unavailable')
  const fields = soulState?.draft.foundation.fields ?? []
  const sealedAt = soulState?.stored.foundation.sealedAt ?? ''

  // ── 她是谁 ────────────────────────────────────────────────────────────────
  const name = fieldValue(fields, '姓名')
  const identity: Metric[] = [
    { key: 'name', label: t('overview.name'), value: name === '' ? t('workbench.metric.nameEmpty') : name },
    { key: 'gender', label: t('overview.gender'), value: fieldValue(fields, '性别') || '—' },
    {
      key: 'age',
      label: t('overview.age'),
      value: ageText(t, birthday, sealedAt, new Date()),
      hint: t('overview.ageHint'),
    },
    { key: 'language', label: t('overview.language'), value: fieldValue(fields, '主语言') || '—' },
  ]

  // ── 她此刻 ────────────────────────────────────────────────────────────────
  const document = emotionState?.document
  const strongest = document?.charges.find((charge) => charge.intensity > 0)
  const now: Metric[] = [
    {
      key: 'emotion',
      label: t('overview.emotion'),
      value:
        document === undefined
          ? unavailable
          : strongest === undefined
            ? t('overview.emotionCalm')
            : `${strongest.targetLabel}${strongest.label} ${Math.round(strongest.intensity)}`,
      hint: t('overview.emotionHint'),
    },
    {
      key: 'warmth',
      label: t('overview.warmth'),
      value: document === undefined ? unavailable : Math.round(document.warmth).toString(),
      hint: t('overview.warmthHint'),
    },
  ]

  // ── 她的动向 ──────────────────────────────────────────────────────────────
  const evolutionDoc = evolutionState?.doc
  const status = evolutionDoc?.status
  const lookEmpty = status !== undefined
    && status.maxPerDay === 0
    && status.dayCount === 0
    && status.lastWakeAt === ''
    && status.nextAt === ''
  const tell = evolutionDoc?.tell
  const pending = tell === undefined ? '' : tell.pending !== '' ? tell.pending : tell.lastText
  const movement: Metric[] = [
    {
      key: 'sleep',
      label: t('overview.sleep'),
      value:
        status === undefined || evolutionState?.status !== 'ready' || lookEmpty
          ? unavailable
          : !status.started
            ? t('workbench.evolution.notStarted')
            : status.sleeping
              ? t('workbench.evolution.state.sleeping')
              : t('workbench.evolution.state.awake'),
    },
    {
      key: 'nextWake',
      label: t('overview.nextWake'),
      value: status === undefined || lookEmpty || !status.started ? '—' : stamp(status.nextAt),
      hint: t('overview.nextWakeHint'),
    },
    {
      key: 'tell',
      label: t('overview.tell'),
      value: pending === '' ? t('overview.tellEmpty') : pending,
      hint: t('overview.tellHint'),
      // 这一行是一整段话（她留下的原话），走"名称一行、内容下一行"的排法。
      block: true,
    },
  ]

  // ── 她的积累 ──────────────────────────────────────────────────────────────
  const memoryDoc = memoryState?.doc
  const memoryReady = memoryState?.status === 'ready' && memoryDoc !== undefined
  const collection: Metric[] = [
    {
      key: 'memory',
      label: t('overview.memory'),
      value: memoryReady
        ? t('overview.memoryValue', {
            count: String(memoryDoc.stats.total),
            // 兜底 0：旧宿主投影里没有这两个字段时，宁可说"公开 0"也不要印一个 `undefined`。
            publicCount: String(memoryDoc.stats.public ?? 0),
            privateCount: String(memoryDoc.stats.private ?? 0),
          })
        : unavailable,
      hint: t('overview.memoryHint'),
    },
    {
      key: 'diary',
      label: t('overview.diary'),
      value:
        evolutionState?.status !== 'ready' || lookEmpty
          ? unavailable
          : t('overview.diaryValue', {
              count: String(evolutionDoc?.diaryStats.total ?? 0),
              opened: String(evolutionDoc?.diaryStats.opened ?? 0),
            }),
      hint: t('overview.diaryHint'),
    },
  ]

  return (
    <>
      <MetricSection t={t} title={t('overview.identity')} metrics={identity} />
      <MetricSection t={t} title={t('overview.now')} metrics={now} />
      <MetricSection t={t} title={t('overview.movement')} metrics={movement} />
      <MetricSection t={t} title={t('overview.collection')} metrics={collection} />
    </>
  )
}
