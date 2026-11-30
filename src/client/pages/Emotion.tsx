/**
 * 情绪页：**只读观察窗**（用户 2026-11-17 定的定位）。
 *
 * 页面自己不做任何计算：强度、档位、中文名、原因全部由宿主投影过来
 * （`host/emotion/view.ts` 是唯一的一处换算）。这里只负责排成人能一眼看懂的样子 ——
 * 同一档位在工作台与注入里必须是同一个值，不能在两边各判一次。
 *
 * 与旧版的差别只有两处，都是"重做"带来的：
 * 1. 页面容器（`page` / `column`）与页面标题由外壳统一提供，这里不再各套一层内边距；
 * 2. 顶部那段"这一页是什么"的说明收进标题旁的问号，不占版面。
 * @module deepseek-harness-humanity/client/pages/Emotion
 */
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { useEffect, useSyncExternalStore } from 'react'

import type { EmotionChargeView } from '../../host/emotion/view.js'
import {
  EMOTION_KINDS,
  EMOTION_LABELS,
  EMOTION_TARGETS,
  EMOTION_TARGET_LABELS,
  EMOTION_TIERS,
  RENDER_FLOOR,
  SENSITIVITY_HALF_LIFE_MINUTES,
  SENSITIVITY_MAX_BOOST,
  SOOTHE_QUIET_MINUTES,
} from '../../host/emotion/constants.js'
import { historySlotOf, HISTORY_WINDOW_MS } from '../../host/emotion/history.js'
import type { EmotionWorkbenchController } from '../emotion-controller.js'
import { FactorHint, InfoHint } from '../InfoHint.js'
import { NS } from '../locales.js'
import { policyOf, type ModePolicy } from '../mode.js'
import { headingWithHint, hint, panel, panelTitle, subtitle, type as typography } from '../styles.js'

/** 情绪页属性。 */
export interface EmotionPageProps extends PropsLocale<typeof NS> {
  controller: EmotionWorkbenchController
  /** 当前模式允许的动作；缺省（测试直接渲染）时按最保守的只读处理。 */
  policy?: ModePolicy
}

/**
 * 某个档位的分数线（从宿主常量里取，页面不另记一份）。
 * @param id - 档位名。
 * @returns 分数线；找不到时给 0（不编数字）。
 */
function tierAt(id: 'faint' | 'clear' | 'burst'): number {
  return EMOTION_TIERS.find((tier) => tier.id === id)?.at ?? 0
}

/** 强度条的底槽（与性格轨道同一套画法）。 */
const barTrack = {
  position: 'relative',
  height: 6,
  borderRadius: 3,
  background: 'var(--dsw-alias-border-l2)',
  overflow: 'visible',
} as const




/** 一条情绪的小分区：两行（第一行名称 · 原因，第二行轨道 · 数值 · 档位）。 */
const chargeBlock = {
  padding: '10px 0 2px',
  borderTop: '1px solid var(--dsw-alias-border-l1)',
} as const




/** 次要文字（原因、多久、档位）。 */
const meta = {
  margin: '4px 0 0',
  ...typography.note,
} as const

/** 一条情绪的标题行：名称 · 原因 · 值 · 档位 · 敏感倍率，一行排开。 */
const chargeLine = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexWrap: 'wrap',
} as const


/** 档位键（t 的键是字面量联合，动态拼字符串过不了类型检查）。 */
const TIER_KEYS = {
  burst: 'emotion.tier.burst',
  clear: 'emotion.tier.clear',
  faint: 'emotion.tier.faint',
  calm: 'emotion.tier.calm',
} as const

/** 两个时刻之间隔了多少分钟（无法判断时 `undefined`）。 */
function minutesBetween(iso: string, now: number): number | undefined {
  const at = Date.parse(iso)
  if (iso === '' || Number.isNaN(at)) return undefined
  return Math.max(0, Math.round((now - at) / 60_000))
}

/** 一段时长说成人话（分钟 / 小时 / 天）。 */
function spanText(t: EmotionPageProps['t'], minutes: number): string {
  if (minutes < 60) return t('emotion.duration.minutes', { n: String(minutes) })
  if (minutes < 60 * 24) return t('emotion.duration.hours', { n: String(Math.round(minutes / 60)) })
  return t('emotion.duration.days', { n: String(Math.round(minutes / (60 * 24))) })
}

/**
 * 把"多久之前"说成人话。
 * @param t - 字典。
 * @param since - 起始时刻（ISO 8601；空串表示未知）。
 * @param now - 当前时刻（毫秒）。
 * @returns 例如 `已经 3 小时`；不足一分钟返回 `刚刚`；无法判断时返回空串。
 */
function durationText(t: EmotionPageProps['t'], since: string, now: number): string {
  const minutes = minutesBetween(since, now)
  if (minutes === undefined) return ''
  if (minutes < 1) return t('emotion.agoNow')
  return t('emotion.since', { duration: spanText(t, minutes) })
}

/**
 * "多久之前"的简短说法。
 *
 * 不用绝对时间：`settledAt` 存的是 UTC，直接截断显示会让人看到比自己手表早 8 小时的时间；
 * 相对时间在任何时区都不会错。
 * @param t - 字典。
 * @param iso - 时刻（ISO 8601）。
 * @param now - 当前时刻（毫秒）。
 */
function agoText(t: EmotionPageProps['t'], iso: string, now: number): string {
  const minutes = minutesBetween(iso, now)
  if (minutes === undefined) return ''
  if (minutes < 1) return t('emotion.agoNow')
  return t('emotion.ago', { duration: spanText(t, minutes) })
}

/**
 * 三条曲线各自代表"冲谁"，颜色固定（用户 2026-11-29 定的方案）。
 *
 * 为什么一个图里画三条而不是三种情绪各画一条：同一种情绪冲你、冲自己、冲事是完全不同的
 * 两回事，分开成一格一格会让"信任"出现三次；画在一张图上才能看出"同一股情绪冲着谁更重"。
 */
const TARGET_COLORS: Record<string, string> = {
  user: '#4a9eff',
  self: '#3fb950',
  world: '#d29922',
}

/**
 * 一条情绪的曲线图：最多三条线（对TA / 对自己 / 对事），颜色区分。
 *
 * ### 为什么不用图表库
 *
 * 客户端 bundle 只允许 react 与 DSH 自带的原语，引第三方图表库会让整个界面加载失败。
 * 而这里要的东西极其简单（几条折线 + 三根刻度线），手写反而更小、更没有依赖。
 *
 * ### 横轴按**真实时刻**定位
 *
 * 早先按"第几个点"均分，结果一个格子（12 分钟）和几小时在图上一样宽，疏密是假的。
 * 现在横向固定代表"最近 24 小时"，点落在它发生的时刻上：左边 24 小时前、右边现在。
 * 没画刻度文字（用户说不必），但**间距本身**就是时间。
 *
 * ### 纵轴固定 0–100
 *
 * 曾经按峰值自适应，结果**同一个高度可能是 4 也可能是 49**（用户：「看着跟满了一样，
 * 但实际只有 49」）。曲线是拿来看"占到多少"的，高度必须能直接读数。
 * @param props - 采样点、每条线（颜色 + 槽位）、窗口起点与长度。
 */
function Sparkline({
  points,
  lines,
  nowMs,
  windowMs,
}: {
  points: readonly { at: string; values: number[] }[]
  lines: { color: string; slot: number }[]
  nowMs: number
  windowMs: number
}) {
  const WIDTH = 100
  const HEIGHT = 56
  const startMs = nowMs - windowMs
  /** 时刻 → 横向百分比（夹在 0–100，窗口外的点贴边）。 */
  const xOf = (iso: string): number => {
    const at = Date.parse(iso)
    if (!Number.isFinite(at)) return 0
    return Math.max(0, Math.min(100, ((at - startMs) / windowMs) * 100))
  }
  const yOf = (value: number): number => {
    const clamped = Math.max(0, Math.min(100, value))
    return HEIGHT - (clamped / 100) * HEIGHT
  }
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      style={{
        display: 'block',
        width: '100%',
        height: HEIGHT,
        marginTop: 6,
        // 边框把"画布"框出来：没有边框时曲线和卡片背景混在一起，看不出这块是图。
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 6,
        background: 'var(--dsw-alias-bg-layer-1)',
      }}
      aria-hidden
    >
      {[0.25, 0.5, 0.75].map((ratio) => (
        <line
          key={ratio}
          x1={0}
          x2={WIDTH}
          y1={HEIGHT - ratio * HEIGHT}
          y2={HEIGHT - ratio * HEIGHT}
          stroke="var(--dsw-alias-border-l2)"
          strokeWidth={0.5}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {lines.map((line) => (
        <polyline
          key={line.color}
          points={points
            .map((point) => `${xOf(point.at).toFixed(2)},${yOf(point.values[line.slot] ?? 0).toFixed(2)}`)
            .join(' ')}
          fill="none"
          stroke={line.color}
          strokeWidth={1.4}
          // 线宽不跟着 viewBox 横向拉伸（否则宽屏上会变成一条粗带）。
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  )
}

/** 一条情绪在某个对象上的样子（一个格子里的三条线之一）。 */
interface TargetSeries {
  target: string
  label: string
  value: number
  color: string
  slot: number
}

/**
 * 一种情绪（8 个格子之一）：
 *
 * 第一行：名称（取最重的那条对象）+ 原因 + 值 + 档位 + 敏感倍率；
 * 第二行：三条线的图例（颜色 · 对象 · 当前值）；
 * 第三行：曲线图。
 *
 * 实验模式下值那一格变成输入框，改的是**当前最重的那条对象**（见 `onSet`）。
 * @param props - 字典、情绪种类、三条序列、当前时刻、能否编辑与提交回调、敏感说明。
 */
function EmotionRow({
  t,
  kindLabel,
  main,
  now,
  editable,
  onSet,
  onSensitivity,
  series,
  points,
  sensitivity,
}: {
  t: EmotionPageProps['t']
  kindLabel: string
  main: EmotionChargeView | undefined
  now: number
  editable: boolean
  onSet(target: string, value: number): void
  /** 改这一格的敏感水平（0–1）——实验模式下由倍率输入框折算过来。 */
  onSensitivity(target: string, level: number): void
  series: TargetSeries[]
  /** 这一整页共用的采样点（横轴对所有格子一致）。 */
  points: readonly { at: string; values: number[] }[]
  sensitivity: { factor: string; hint: string; muted: boolean }
}) {
  const absent = main === undefined || main.intensity <= 0
  const cur = main === undefined ? 0 : Math.max(0, Math.min(100, main.intensity))
  const duration = main === undefined || absent ? '' : durationText(t, main.since, now)
  const cause = main === undefined || main.cause === '' ? t('emotion.noCause') : main.cause
  return (
    <div style={chargeBlock}>
      <div style={chargeLine}>
        <span style={{ fontWeight: absent ? 400 : 600, whiteSpace: 'nowrap', minWidth: 72 }}>{kindLabel}</span>
        <span style={{ ...meta, margin: 0, flex: 1, color: absent ? 'var(--dsw-alias-label-tertiary)' : meta.color }}>
          {absent
            ? t('emotion.absent')
            : `${main?.targetLabel ?? ''}${
                main?.targetLabel === '' ? '' : ' '
              }${t('emotion.cause')}：${cause}${duration === '' ? '' : ` · ${duration}`}`}
        </span>
        <span style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums', minWidth: 56, textAlign: 'right' }}>
          {editable && main !== undefined ? (
            <Input
              type="number"
              min={0}
              max={100}
              step={1}
              style={{ width: 56, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
              defaultValue={Math.round(cur)}
              aria-label={`${main.targetLabel}${kindLabel}`}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                ;(event.target as HTMLInputElement).blur()
              }}
              onBlur={(event) => {
                const raw = Number(event.target.value)
                if (!Number.isFinite(raw)) return
                const next = Math.round(Math.min(100, Math.max(0, raw)))
                if (next !== Math.round(cur)) onSet(main.target, next)
              }}
            />
          ) : (
            Math.round(cur)
          )}
        </span>
        <span style={{ ...meta, margin: 0, minWidth: 40 }}>
          {absent ? '' : t(TIER_KEYS[main!.tier as keyof typeof TIER_KEYS] ?? 'emotion.tier.calm')}
        </span>
        <FactorHint
          factor={sensitivity.factor}
          label={sensitivity.hint}
          muted={sensitivity.muted}
          editable={editable}
          {...(editable && main !== undefined
            ? {
                onCommit: (next: number) => {
                  // 界面给的是**倍率**，宿主存的是**水平**（0–1）：在这里换算，用户不用心算。
                  onSensitivity(main.target, (next - 1) / SENSITIVITY_MAX_BOOST)
                },
              }
            : {})}
        />
      </div>
      {/* 图例：颜色 · 冲谁 · 此刻多少。没有值得画的线也留着，让人知道这图本该有三条。 */}
      <div style={{ ...meta, margin: '6px 0 0', display: 'flex', gap: 14, flexWrap: 'wrap' }}>
        {series.map((line) => (
          <span key={line.target} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                background: line.value > 0 ? line.color : 'var(--dsw-alias-border-l3)',
              }}
            />
            {line.label}
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>{Math.round(line.value)}</span>
          </span>
        ))}
      </div>
      <Sparkline
        points={points}
        lines={series.map((line) => ({ color: line.color, slot: line.slot }))}
        nowMs={now}
        windowMs={HISTORY_WINDOW_MS}
      />
    </div>
  )
}

/**
 * 情绪页（只返回内容块；容器与标题由外壳提供）。
 * @param props - 字典座位与情绪控制器。
 */
export function EmotionPage({ t, controller, policy = policyOf('immersive') }: EmotionPageProps) {
  // 第三个参数是服务端渲染用的快照：缺了它 SSR 会直接报错。
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)

  // 情绪是在**别处**（对话里）变的，这一页不会收到任何推送 —— 第三方没有那种事件可用。
  // 所以：切到这一页时重读一次，页面开着时每 30 秒重读一次。少了这一步，用户会看到
  // 一份"永远停在上次打开时"的旧心情（真机实测踩过）。
  useEffect(() => {
    void controller.load({ quiet: true })
    const timer = setInterval(() => {
      void controller.load({ quiet: true })
    }, 30_000)
    return () => {
      clearInterval(timer)
    }
  }, [controller])

  const now = Date.now()
  const document = state.document

  /**
   * 「它怎么算的」的整段口径（原来单独占一块，现在收进标题旁的问号）。
   *
   * 四项参数都从宿主常量里取，页面不另记一份 —— 改了常量，这里跟着变。
   */
  const paramsHint = [
    t('emotion.params.hint'),
    t('emotion.params.floor', { floor: RENDER_FLOOR }),
    t('emotion.params.tiers', { faint: tierAt('faint'), clear: tierAt('clear'), burst: tierAt('burst') }),
    t('emotion.params.sensitivity', {
      boost: (1 + SENSITIVITY_MAX_BOOST).toFixed(1),
      hours: Math.round(SENSITIVITY_HALF_LIFE_MINUTES / 60),
    }),
    t('emotion.params.soothe', { minutes: SOOTHE_QUIET_MINUTES }),
  ].join(' ')

  if (state.status === 'loading') return <p style={subtitle}>{t('emotion.loading')}</p>
  if (state.status === 'unavailable') return <p style={subtitle}>{t('emotion.unavailable')}</p>
  if (state.status === 'failed') return <p style={subtitle}>{t('emotion.failed', { message: state.error ?? '' })}</p>
  if (document === undefined) return null

  /**
   * 这一条情绪的"磨出来的敏感"：倍率写在格子上，原因留给悬停。
   *
   * 倍率 = `1 + 0.5 × 水平`（上限 1.5 倍），与宿主 `sensitivity.ts` 里的算法一致 ——
   * 那个加成直接乘进下一次评估的力度，所以界面上给出的必须是同一个数。
   * @param charge - 这一格最重的那条（没有就传 `undefined`）。
   * @returns 倍率文字、悬停说明、以及"还没磨出来"的标记。
   */
  const sensitivityOf = (charge: EmotionChargeView | undefined): {
    factor: string
    hint: string
    muted: boolean
  } => {
    const entry =
      charge === undefined
        ? undefined
        : document.sensitivities.find((item) => item.kind === charge.kind && item.target === charge.target)
    const factor = (1 + SENSITIVITY_MAX_BOOST * (entry?.level ?? 0)).toFixed(2)
    if (entry === undefined) {
      return { factor: `×${factor}`, hint: t('emotion.sensitivityNone', { factor }), muted: true }
    }
    return {
      factor: `×${factor}`,
      hint: t('emotion.sensitivityFactor', {
        factor,
        cause: entry.cause === '' ? t('emotion.noCause') : entry.cause,
      }),
      muted: false,
    }
  }

  /**
   * 「冲谁」在图例里的写法。
   *
   * 宿主那份 `EMOTION_TARGET_LABELS` 把 `world` 写成空串（注入时"有点烦"比"对这件事有点烦"
   * 自然），但在这一页，空串会让「信任」和「对TA信任」看起来像两种东西 —— 图例必须写全。
   * @param target - 情绪对象。
   * @returns 界面上的叫法。
   */
  const targetTextOf = (target: string): string =>
    target === 'world' ? '对事' : (EMOTION_TARGET_LABELS[target as keyof typeof EMOTION_TARGET_LABELS] ?? target)

  /**
   * 八张图共用的横轴数据。
   *
   * 有历史就用历史；**一个点都没有时**（刚装上、刚重启）用"当前值"在窗口两端各放一个点，
   * 画成一条贯穿全宽的平线 —— 那表示"这 24 小时没记到变化，此刻就是这个值"，
   * 比一张空白图诚实（空白会被读成"没有这种情绪"）。
   */
  const chartPoints: { at: string; values: number[] }[] = (() => {
    if (document.history.points.length >= 2) return document.history.points
    const current = new Array<number>(document.history.points[0]?.values.length ?? 0).fill(0)
    for (const [index, value] of (document.history.points[0]?.values ?? []).entries()) current[index] = value
    for (const charge of document.charges) {
      const slot = historySlotOf(charge.kind, charge.target)
      if (slot >= 0) current[slot] = Math.round(charge.intensity)
    }
    if (current.length === 0) return []
    return [
      { at: new Date(now - HISTORY_WINDOW_MS).toISOString(), values: current },
      { at: new Date(now).toISOString(), values: current },
    ]
  })()

  return (
    <>
      {/* ① 眼中的你（用户 2026-11-29 定的顺序：眼中的你 → 关系温度 → 情绪） */}
      {document.perceived === '' ? null : (
        <section style={panel}>
          <h2 style={{ ...panelTitle, ...headingWithHint }}>
            {t('emotion.perceived')}
            <InfoHint label={t('emotion.perceivedHint')} />
          </h2>
          <p style={{ margin: '8px 0 0' }}>{document.perceived}</p>
        </section>
      )}

      {/* ② 关系温度 */}
      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('emotion.warmth')}
          <InfoHint label={t('emotion.warmthHint')} />
        </h2>
        <div style={{ ...barTrack, marginTop: 10 }}>
          <span
            style={{
              display: 'block',
              height: '100%',
              width: `${Math.max(0, Math.min(100, document.warmth))}%`,
              borderRadius: 3,
              background: 'var(--dsw-alias-label-primary)',
            }}
          />
        </div>
        {document.warmthCause === '' ? null : <p style={meta}>{document.warmthCause}</p>}
        {policy.stateValues ? (
          <div style={{ ...meta, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>{t('emotion.setValue')}</span>
            <Input
              type="number"
              min={0}
              max={100}
              step={1}
              style={{ width: 64, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
              defaultValue={Math.round(document.warmth)}
              aria-label={t('emotion.warmth')}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                ;(event.target as HTMLInputElement).blur()
              }}
              onBlur={(event) => {
                const raw = Number(event.target.value)
                if (!Number.isFinite(raw)) return
                const next = Math.round(Math.min(100, Math.max(0, raw)))
                if (next !== Math.round(document.warmth)) void controller.setWarmth(next)
              }}
            />
          </div>
        ) : null}
      </section>

      {/* ③ 情绪（这一块含「此刻的情绪」与「磨出来的敏感」两部分，版式还要再单独设计） */}
      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('emotion.block.title')}
          {/* 算法口径收进问号：那是"好奇才看"的东西，不该每块底下铺三行灰字。 */}
          <InfoHint label={paramsHint} />
        </h2>

        {document.charges.length === 0 ? (
          <p style={{ ...hint, margin: 0 }}>{t('emotion.empty')}</p>
        ) : (
          /**
           * 八种**全部列出来**，每种一格（哪怕此刻全是 0）：这一页是观察窗，
           * 藏起没在发生的那几种等于让人以为她情绪很少。
           */
          EMOTION_KINDS.map((kind) => {
            const charges = document.charges.filter((charge) => charge.kind === kind)
            // 这一格的主行：取最强的那条对象（它的原因/档位最能代表"这股情绪此刻是什么样"）。
            const main = charges.reduce<EmotionChargeView | undefined>(
              (best, charge) => (best === undefined || charge.intensity > best.intensity ? charge : best),
              undefined,
            )
            const series: TargetSeries[] = EMOTION_TARGETS.map((target) => {
              const charge = charges.find((item) => item.target === target)
              return {
                target,
                label: targetTextOf(target),
                value: charge?.intensity ?? 0,
                color: TARGET_COLORS[target] ?? 'var(--dsw-alias-label-secondary)',
                slot: historySlotOf(kind, target),
              }
            })
            return (
              <EmotionRow
                key={kind}
                t={t}
                kindLabel={EMOTION_LABELS[kind]}
                main={main}
                now={now}
                editable={policy.stateValues}
                onSet={(target, value) => {
                  void controller.setCharge(kind, target, value)
                }}
                onSensitivity={(target, level) => {
                  void controller.setSensitivity(kind, target, level)
                }}
                series={series}
                points={chartPoints}
                sensitivity={sensitivityOf(main)}
              />
            )
          })
        )}
        {document.compositeLabel === '' ? null : (
          <p style={{ ...meta, marginTop: 16 }}>
            {t('emotion.composite')}：
            <strong style={{ color: 'var(--dsw-alias-label-primary)' }}>{document.compositeLabel}</strong>
            {document.compositeParts.length === 2 ? `（${document.compositeParts.join(' + ')}）` : ''}
          </p>
        )}
        {document.charges.some((charge) => charge.tier === 'burst') && (
          <p style={{ ...meta, marginTop: 12 }}>{t('emotion.tier.burstHint')}</p>
        )}

      </section>

      <p style={{ ...subtitle, marginTop: 16 }}>
        {t('emotion.settledAt', { time: agoText(t, document.settledAt, now) })}
        {' · '}
        {t('emotion.globalHint')}
      </p>
    </>
  )
}
