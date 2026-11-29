/**
 * 记忆页：**一条时间线**。
 *
 * 这一版做两件事：**让记忆看得见**，以及**让她记得的东西由你清得掉**。
 * 每条显示四件事：发生了什么、什么时候、关于谁、现在还有多牢 ——
 * "多牢"用一条细轨表示（数字只有调试时才有意义，一眼看出"这条快没了"才是界面该干的事）。
 *
 * 删除与偷看都要走两步：先问一句，再确认。这道坎就是"翻她东西"的分量。
 * 沉浸模式下这两个动作**根本不渲染**（不是渲染成灰按钮）—— 只读模式里不该出现不能点的按钮。
 * @module deepseek-harness-humanity/client/pages/Memory
 */
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react'

import { headingWithHint, panel, panelTitle } from '../styles.js'

import { NS } from '../locales.js'
import type { MemoryWorkbenchController } from '../memory-controller.js'
import type { Translate } from '../PersonaIssues.js'
import type { MemoryEntryView } from '../memory-document.js'
import { policyOf, type ModePolicy } from '../mode.js'
import { useVisibleRefresh } from '../use-visible-refresh.js'

/**
 * 秘密的门槛：与宿主 `memory/constants.ts` 的 `DISCLOSURE_THRESHOLD` 同一个值。
 *
 * 这里重复一个字面量而不是 import 宿主模块（那会把整棵宿主树打进浏览器 bundle）。
 * 界面只负责"遮不遮"，判定权仍在宿主 —— 客户端写成什么都不会改变她说不说。
 */
const DISCLOSURE_THRESHOLD = 0.5

export interface MemoryPageProps extends PropsLocale<typeof NS> {
  controller: MemoryWorkbenchController
  /** 当前模式允许的动作；缺省（测试直接渲染）时按最保守的只读处理。 */
  policy?: ModePolicy
}

/** 顶部统计那一行。 */
const stats: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 16,
  fontSize: 13,
  color: 'var(--dsw-alias-label-secondary)',
}

/** 一条记忆。 */
const row: CSSProperties = {
  padding: '10px 0',
  borderTop: '1px solid var(--dsw-alias-border-l2)',
}

/** 每条顶部的小字。 */
const meta: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  gap: 10,
  fontSize: 12,
  color: 'var(--dsw-alias-label-secondary)',
}

/** 正文。 */
const what: CSSProperties = {
  margin: '6px 0 8px',
  fontSize: 13,
  lineHeight: 1.6,
  color: 'var(--dsw-alias-label-primary)',
  overflowWrap: 'anywhere',
}

/** 强度轨道。 */
const track: CSSProperties = {
  position: 'relative',
  height: 5,
  borderRadius: 3,
  background: 'var(--dsw-alias-border-l2)',
}

/** 强度填充。 */
const fill: CSSProperties = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  left: 0,
  borderRadius: 3,
  background: 'var(--dsw-alias-brand-primary)',
}

/** 秘密条目那一行的遮罩文字。 */
const secretMask: CSSProperties = { color: 'var(--dsw-alias-label-secondary)', fontStyle: 'italic' }

/** 新鲜度那个小圆点。 */
const dot: CSSProperties = {
  display: 'inline-block',
  width: 8,
  height: 8,
  borderRadius: 4,
  flex: '0 0 auto',
}

/** 「你看过」这个小标：比正文轻、比日期重一点，扫列表时能一眼挑出被翻过的那些。 */
const openedBadge: CSSProperties = {
  fontSize: 11,
  padding: '1px 6px',
  borderRadius: 6,
  color: 'var(--dsw-alias-label-secondary)',
  background: 'var(--dsw-alias-bg-layer-3)',
}

/** 筛选/搜索那一条：跟列表之间留一道气口。 */
const toolbar: CSSProperties = {
  display: 'flex',
  gap: 8,
  alignItems: 'center',
  flexWrap: 'wrap',
  margin: '10px 0 6px',
}

/** 原生下拉：跟主题走色，不用自己造一个。 */
const picker: CSSProperties = {
  boxSizing: 'border-box',
  padding: '5px 8px',
  borderRadius: 8,
  border: '0.5px solid var(--dsw-alias-border-l4)',
  background: 'var(--dsw-alias-bg-layer-1)',
  color: 'var(--dsw-alias-label-primary)',
  font: 'inherit',
  fontSize: 13,
  colorScheme: 'dark',
}

/** 二次确认时的提醒。 */
const warnText: CSSProperties = { color: 'var(--dsw-alias-state-warn-label)', fontSize: 12 }

/** 每行右侧的动作区：靠右，不跟正文挤在一起。 */
const rowActions: CSSProperties = { marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'baseline' }

/** 上一次动作的结论。 */
const noticeLine: CSSProperties = { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', margin: '4px 0' }

/** 「上一次她为什么想起」那一块：单独框起来，跟时间线分开。 */
const whyBox: CSSProperties = {
  margin: '10px 0 6px',
  padding: '10px 12px',
  borderRadius: 8,
  background: 'var(--dsw-alias-bg-layer-1)',
  border: '1px solid var(--dsw-alias-border-l2)',
}

/** 那一块的标题。 */
const whyTitle: CSSProperties = { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', margin: '0 0 6px' }

/** 触发这次回忆的那句话。 */
const whyCue: CSSProperties = {
  fontSize: 13,
  margin: '0 0 6px',
  color: 'var(--dsw-alias-label-primary)',
  overflowWrap: 'anywhere',
}

/** 想起的那几条。 */
const whyList: CSSProperties = {
  margin: 0,
  paddingLeft: 18,
  fontSize: 13,
  lineHeight: 1.6,
  color: 'var(--dsw-alias-label-primary)',
}

/** 相关度的说法（很相关 / 有点相关 / 沾了点边）。 */
const whyMatch: CSSProperties = { marginLeft: 8, fontSize: 11, color: 'var(--dsw-alias-label-secondary)' }

/** 空态/错误提示。 */
const notice: CSSProperties = {
  fontSize: 13,
  color: 'var(--dsw-alias-label-secondary)',
  padding: '12px 0',
}

/** 把 `about` 翻成人话。 */
const aboutText = (about: string, t: Translate): string => {
  switch (about) {
    case 'self':
      return t('memory.about.self')
    case 'user':
      return t('memory.about.user')
    case 'us':
      return t('memory.about.us')
    default:
      return t('memory.about.world')
  }
}

/** 把时间戳说成日期（时间线只需要到天）。 */
function dayOf(iso: string): string {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return ''
  const date = new Date(at)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/**
 * 强度 → 颜色（新鲜度的唯一出口）。
 *
 * 三档而不是渐变色：这张图是给人扫一眼用的，三档一眼就能分出"还牢 / 在淡 / 快忘"，
 * 连续渐变反而要凑近比对。阈值与宿主 `strengthAt` 的量级对齐（满值 1，衰减到 0.3 以下
 * 基本就是"提起来已经模糊了"）。
 * @param strength - 0–1 的强度。
 * @returns CSS 颜色。
 */
function freshnessColor(strength: number): string {
  if (strength >= 0.6) return '#3fb950'
  if (strength >= 0.3) return '#d29922'
  return '#f85149'
}

/**
 * 渲染一条记忆。
 *
 * 秘密（`cost` 高于门槛）不显示正文，只给一行"不想说"和一个**要走两步**的入口。
 * @param props - 这条记忆、字典、各动作回调与两个开关（能不能删 / 能不能看）。
 * @returns 一行。
 */
function EntryRow({
  entry,
  t,
  pending,
  onAsk,
  onConfirm,
  deleting,
  onDeleteAsk,
  onDeleteConfirm,
  canDelete,
  canReveal,
  canEditStrength,
  onStrength,
}: {
  entry: MemoryEntryView
  t: Translate
  pending: boolean
  onAsk(): void
  onConfirm(): void
  deleting: boolean
  onDeleteAsk(): void
  onDeleteConfirm(): void
  canDelete: boolean
  canReveal: boolean
  canEditStrength: boolean
  onStrength(percent: number): void
}) {
  const percent = `${Math.round(Math.min(1, Math.max(0, entry.strength)) * 100)}%`
  const secret = entry.cost > DISCLOSURE_THRESHOLD
  return (
    <div style={row}>
      <div style={meta}>
        {/* 新鲜度的颜色点：绿=还牢、黄=在淡、红=快忘了。强度本来就在衰减，只是以前没画出来。 */}
        <span style={{ ...dot, background: freshnessColor(entry.strength) }} title={t('memory.freshness')} />
        <span>{dayOf(entry.when)}</span>
        {/* "你看过"紧跟在日期后面：它是这一条的属性，不是另一件事（早先每次查看都会新写一条记忆）。 */}
        {entry.openedAt === '' ? null : (
          <span style={openedBadge} title={entry.openedAt}>
            {t('memory.opened')}
          </span>
        )}
        <span>{aboutText(entry.about, t)}</span>
        <span>{t(`memory.tier.${entry.tier}` as never)}</span>
        {entry.feltLabel !== '' ? <span>{t('memory.felt').replace('{label}', entry.feltLabel)}</span> : null}
        {entry.covers > 0 ? <span>{t('memory.covers').replace('{count}', String(entry.covers))}</span> : null}
        {entry.recalled > 0 ? <span>{t('memory.recalled').replace('{count}', String(entry.recalled))}</span> : null}
        {canDelete ? (
          <div style={rowActions}>
            {deleting ? (
              <>
                <span style={warnText}>{t('memory.delete.warn')}</span>
                <Button size="sm" variant="outline" onClick={onDeleteConfirm}>
                  {t('memory.delete.confirm')}
                </Button>
              </>
            ) : (
              <Button size="sm" variant="ghost" onClick={onDeleteAsk}>
                {t('memory.delete.ask')}
              </Button>
            )}
          </div>
        ) : null}
      </div>
      {secret ? (
        <p style={what}>
          <span style={secretMask}>🔒 {t('memory.secret')}</span>{' '}
          {canReveal ? (
            pending ? (
              <>
                <span style={warnText}>{t('memory.reveal.warn')}</span>{' '}
                <Button size="sm" variant="primary" onClick={onConfirm}>
                  {t('memory.reveal.confirm')}
                </Button>
              </>
            ) : (
              <Button size="sm" variant="ghost" onClick={onAsk}>
                {t('memory.reveal.ask')}
              </Button>
            )
          ) : null}
        </p>
      ) : (
        <p style={what}>{entry.what}</p>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ ...track, flex: 1 }} aria-hidden>
          <div style={{ ...fill, width: percent, background: freshnessColor(entry.strength) }} />
        </div>
        <span
          style={{
            minWidth: 32,
            textAlign: 'right',
            fontSize: 12,
            fontVariantNumeric: 'tabular-nums',
            color: 'var(--dsw-alias-label-secondary)',
          }}
          title={t('memory.strength')}
        >
          {canEditStrength ? null : Math.round(Math.min(1, Math.max(0, entry.strength)) * 100)}
        </span>
        {canEditStrength ? (
          <input
            type="number"
            min={0}
            max={100}
            step={1}
            style={{ width: 56, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
            defaultValue={Math.round(Math.min(1, Math.max(0, entry.strength)) * 100)}
            aria-label={t('memory.strength')}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              ;(event.target as HTMLInputElement).blur()
            }}
            onBlur={(event) => {
              const raw = Number(event.target.value)
              if (!Number.isFinite(raw)) return
              const next = Math.round(Math.min(100, Math.max(0, raw)))
              if (next !== Math.round(entry.strength * 100)) onStrength(next)
            }}
          />
        ) : null}
      </div>
    </div>
  )
}

/**
 * 记忆页（只返回内容块；容器与标题由外壳提供）。
 * @param props - 字典座位、控制器与当前模式权限。
 */
export function MemoryPage({ t, controller, policy = policyOf('immersive') }: MemoryPageProps) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  /** 已经点了"我要看"、正在等第二次确认的那一条。 */
  const [pendingId, setPendingId] = useState('')
  /** 已经点了"删掉"、正在等第二次确认的那一条。 */
  const [deletingId, setDeletingId] = useState('')
  /** 搜索词（只认正文与细节，不做模糊匹配：结果必须可解释）。 */
  const [query, setQuery] = useState('')
  /** 只看某一类"关于谁"。 */
  const [about, setAbout] = useState('')
  /** 排序：最新 / 最牢 / 最淡。 */
  const [sort, setSort] = useState<'newest' | 'strong' | 'weak'>('newest')

  useEffect(() => {
    void controller.load()
  }, [controller])

  // 切回本页时静默重取一次：记忆是"对话里长出来的"，钉在挂载那一刻就会一直是旧列表
  // （真机现场：左边聊天、右边工作台，聊完切回来还是旧值）。
  const reload = useCallback(() => {
    void controller.load({ quiet: true })
  }, [controller])
  useVisibleRefresh(reload)

  const { doc } = state
  const ready = state.status === 'ready'
  /** 今天记下的条数（统计行里的"今天新增"）。 */
  const todayKey = dayOf(new Date().toISOString())
  const todayCount = ready ? doc.entries.filter((entry) => dayOf(entry.when) === todayKey).length : 0
  /**
   * 筛过、排过的列表。
   *
   * 搜索走前端：这一页一次最多拿 200 条，全在手里，再往后端要一次只是多一圈延迟。
   * 只匹配正文与细节 —— 记忆的"当天的情绪/关于谁"这些标签不参与，否则搜"你"会命中一切。
   */
  const keyword = query.trim()
  const visible = ready
    ? doc.entries
        .filter((entry) => about === '' || entry.about === about)
        .filter((entry) => keyword === '' || entry.what.includes(keyword))
        .slice()
        .sort((left, right) => {
          if (sort === 'strong') return right.strength - left.strength
          if (sort === 'weak') return left.strength - right.strength
          return Date.parse(right.when) - Date.parse(left.when)
        })
    : []

  return (
    <section style={panel}>
      <h2 style={{ ...panelTitle, ...headingWithHint }}>
        {t('memory.title')}
        <Button size="sm" variant="ghost" onClick={() => void controller.load()}>
          {t('memory.reload')}
        </Button>
      </h2>

      {state.status === 'loading' ? <p style={notice}>{t('memory.loading')}</p> : null}
      {state.status === 'unavailable' ? <p style={notice}>{t('memory.unavailable')}</p> : null}
      {state.status === 'failed' ? <p style={notice}>{state.error ?? t('memory.failed')}</p> : null}
      {ready && doc.notice !== '' ? <p style={noticeLine}>{doc.notice}</p> : null}

      {ready ? (
        <>
          <div style={stats}>
            <span>{t('memory.total').replace('{count}', String(doc.stats.total))}</span>
            <span>
              {t('memory.stat.public')} {doc.stats.public}
            </span>
            <span>
              {t('memory.stat.private')} {doc.stats.private}
            </span>
            {todayCount > 0 ? (
              <span>
                {t('memory.stat.today')} {todayCount}
              </span>
            ) : null}
            <span>{t('memory.recalledTotal').replace('{count}', String(doc.stats.recalled))}</span>
          </div>

          {/* 搜索 / 筛选 / 排序：条目一多，只靠一路往下翻是不行的。 */}
          <div style={toolbar}>
            <Input
              style={{ flex: 1, minWidth: 160 }}
              value={query}
              placeholder={t('memory.search.placeholder')}
              aria-label={t('memory.search.placeholder')}
              onChange={(event) => setQuery(event.target.value)}
            />
            <select
              style={picker}
              value={about}
              aria-label={t('memory.filter.about')}
              onChange={(event) => setAbout(event.target.value)}
            >
              <option value="">{t('memory.filter.all')}</option>
              <option value="user">{t('memory.about.user')}</option>
              <option value="us">{t('memory.about.us')}</option>
              <option value="self">{t('memory.about.self')}</option>
              <option value="world">{t('memory.about.world')}</option>
            </select>
            <select
              style={picker}
              value={sort}
              aria-label={t('memory.sort')}
              onChange={(event) => setSort(event.target.value as 'newest' | 'strong' | 'weak')}
            >
              <option value="newest">{t('memory.sort.newest')}</option>
              <option value="strong">{t('memory.sort.strong')}</option>
              <option value="weak">{t('memory.sort.weak')}</option>
            </select>
          </div>

          {doc.lastRecall.items.length > 0 ? (
            <div style={whyBox}>
              <p style={whyTitle}>{t('memory.why.title')}</p>
              {doc.lastRecall.cue !== '' ? (
                <p style={whyCue}>{t('memory.why.cue').replace('{cue}', doc.lastRecall.cue)}</p>
              ) : null}
              <ul style={whyList}>
                {doc.lastRecall.items.map((item, index) => (
                  <li key={`${index}-${item.what}`}>
                    {item.withheld ? t('memory.why.withheld') : item.what}
                    {item.match !== '' ? (
                      <span style={whyMatch}>{t(`memory.why.match.${item.match}` as never)}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {doc.entries.length === 0 ? (
            <p style={notice}>{doc.dormant ? t('memory.dormant') : t('memory.empty')}</p>
          ) : visible.length === 0 ? (
            <p style={notice}>{t('memory.noMatch')}</p>
          ) : (
            visible.map((entry) => (
              <EntryRow
                key={entry.id}
                entry={entry}
                t={t}
                pending={pendingId === entry.id}
                onAsk={() => setPendingId(entry.id)}
                onConfirm={() => {
                  setPendingId('')
                  void controller.reveal(entry.id).then((ok) => {
                    if (ok) void controller.load({ quiet: true })
                  })
                }}
                deleting={deletingId === entry.id}
                onDeleteAsk={() => setDeletingId(entry.id)}
                onDeleteConfirm={() => {
                  setDeletingId('')
                  void controller.remove(entry.id).then((ok) => {
                    if (ok) void controller.load({ quiet: true })
                  })
                }}
                canDelete={policy.memoryDelete}
                canReveal={policy.memoryReveal}
                canEditStrength={policy.stateValues}
                onStrength={(percent) => {
                  void controller.setStrength(entry.id, percent).then((ok) => {
                    if (ok) void controller.load({ quiet: true })
                  })
                }}
              />
            ))
          )}
        </>
      ) : null}
    </section>
  )
}
