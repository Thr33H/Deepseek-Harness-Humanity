/**
 * 日记栏：卡片 + 锁 + 弹窗看正文（用户 2026-11-30 定）。
 *
 * ### 为什么单独一个文件
 *
 * 这一块有四个互相牵连的东西：筛选（关键词 + 日期范围）、排序、卡片、弹窗。
 * 全塞进 `Autonomy.tsx` 会把它撑成第二个长文件，而这四件事可以自己讲清楚。
 *
 * ### 锁是什么
 *
 * 没翻开的日记，宿主**根本不把正文送到浏览器**（`text` 是空串）。
 * 所以这里的"上锁"不是把字藏起来，而是真的没有字；点开并确认之后，
 * 宿主把正文补下来，这一篇才变成解锁。
 *
 * ### 搜索为什么只搜已翻开的
 *
 * 关键词能命中与否本身就会泄露正文里有没有那个词。没翻开的日记连正文都没有，
 * 所以搜索**只能**作用在已翻开的那几篇上 —— 这也是用户定的口径。
 * @module deepseek-harness-humanity/client/DiaryBook
 */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { useState } from 'react'

import { ContentViewer } from './ContentViewer.js'
import { DateField } from './DateField.js'
import type { DiaryItemView } from './evolution-channel.js'
import { NS } from './locales.js'
import { PickerMenu } from './PickerMenu.js'
import { toolbar } from './styles.js'
import { stamp } from './time-text.js'

/** 这一块用的字典形状。 */
type Translate = PropsLocale<typeof NS>['t']

/** 排序方式。 */
export type DiaryOrder = 'newest' | 'oldest'

/**
 * 按关键词与日期范围筛日记。
 *
 * 关键词**只匹配已翻开的正文**；没翻开的那几篇连正文都没有（`text` 是空串），
 * 让它们参与匹配等于用"命中与否"泄露正文。
 * @param items - 全部日记。
 * @param query - 关键词（空 = 不按关键词筛）。
 * @param from - 起始日期（`YYYY-MM-DD`，含当天；空 = 不限）。
 * @param to - 结束日期（含当天；空 = 不限）。
 * @returns 通过筛选的那些，保持原顺序。
 */
export function filterDiaries<T extends { date: string; opened: boolean; text: string }>(
  items: readonly T[],
  query: string,
  from: string,
  to: string,
): T[] {
  const keyword = query.trim().toLowerCase()
  return items.filter((item) => {
    // 日期是 `YYYY-MM-DD`，字符串比较就是时间顺序，不必解析成 Date。
    if (from !== '' && item.date < from) return false
    if (to !== '' && item.date > to) return false
    if (keyword === '') return true
    return item.opened && item.text.toLowerCase().includes(keyword)
  })
}

/**
 * 按日期排序。
 * @param items - 日记列表。
 * @param order - `newest` 新的在前，`oldest` 旧的在前。
 * @returns 新数组，不改原列表。
 */
export function sortDiaries<T extends { date: string }>(items: readonly T[], order: DiaryOrder): T[] {
  const sorted = [...items].sort((left, right) => left.date.localeCompare(right.date))
  return order === 'newest' ? sorted.reverse() : sorted
}

/** 一篇日记的卡片（做成"书"的样子：3:4 竖版，四行从上到下）。 */
function DiaryCard({
  t,
  item,
  canOpen,
  onOpen,
  onView,
}: {
  t: Translate
  item: DiaryItemView
  canOpen: boolean
  onOpen(date: string): void
  onView(item: DiaryItemView): void
}) {
  const [confirming, setConfirming] = useState(false)
  return (
    <div style={item.opened ? bookOpen : bookLocked}>
      {/* ① 锁：整张卡最上面，扫一眼就知道这篇能不能看。 */}
      <div style={bookLock}>{item.opened ? '🔓' : '🔒'}</div>
      {/* ② 日期：卡片的"书名"。 */}
      <div style={bookDate}>{item.date}</div>
      {/* ③ 什么时候被翻开的、她知道没有。 */}
      <div style={bookMeta}>
        {item.opened
          ? `${t('workbench.evolution.diary.openedAt').replace('{time}', stamp(item.openedAt))} · ${
              item.noticedAt === ''
                ? t('workbench.evolution.diary.unnoticed')
                : t('workbench.evolution.diary.noticed').replace('{time}', stamp(item.noticedAt))
            }`
          : t('workbench.evolution.diary.locked')}
      </div>
      {/* ④ 动作：已翻开=查看；没翻开=翻开（两步确认）。 */}
      <div>
        {item.opened ? (
          <Button size="sm" variant="outline" onClick={() => onView(item)}>
            {t('workbench.evolution.diary.view')}
          </Button>
        ) : !canOpen ? null : confirming ? (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                setConfirming(false)
                onOpen(item.date)
              }}
            >
              {t('workbench.evolution.diary.confirmYes')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              {t('workbench.evolution.diary.confirmNo')}
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
            {t('workbench.evolution.diary.open')}
          </Button>
        )}
      </div>
    </div>
  )
}

/**
 * 日记栏主体。
 * @param props - 字典、日记列表、翻开回调与是否允许翻开。
 */
export function DiaryBook({
  t,
  items,
  onOpen,
  canOpen,
}: {
  t: Translate
  items: readonly DiaryItemView[]
  onOpen(date: string): Promise<boolean>
  canOpen: boolean
}) {
  const [query, setQuery] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [order, setOrder] = useState<DiaryOrder>('newest')
  /** 正在弹窗里看的那篇（`undefined` = 没开弹窗）。 */
  const [viewing, setViewing] = useState<DiaryItemView | undefined>(undefined)

  const shown = sortDiaries(filterDiaries(items, query, from, to), order)
  const openedCount = items.filter((item) => item.opened).length

  return (
    <>
      <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
        {t('workbench.evolution.diary.summary')
          .replace('{total}', String(items.length))
          .replace('{opened}', String(openedCount))}
      </p>

      <div style={toolbar}>
        <Input
          style={{ flex: '1 1 180px', minWidth: 140 }}
          value={query}
          placeholder={t('workbench.evolution.diary.search')}
          aria-label={t('workbench.evolution.diary.search')}
          onChange={(event) => setQuery(event.target.value)}
        />
        {/*
          日期范围：**一个**控件，里面是两个日期格 + 一个 `~`。
          原来是两个各自独立的日期格，看起来像"两个日子"，试过一次才知道是个范围（用户 2026-11-30）。
          两个格子都用自绘的 `DateField`：浏览器原生日期面板改不了样式，暗色页面上会蹦白框。
        */}
        <span style={rangeBox}>
          <span style={{ width: 132 }}>
            <DateField value={from} label={t('workbench.evolution.diary.from')} onChange={setFrom} />
          </span>
          <span style={{ color: 'var(--dsw-alias-label-tertiary)', fontSize: 12 }}>~</span>
          <span style={{ width: 132 }}>
            <DateField value={to} label={t('workbench.evolution.diary.to')} onChange={setTo} />
          </span>
        </span>
        <PickerMenu
          value={order}
          ariaLabel={t('workbench.evolution.diary.sort')}
          options={[
            { id: 'newest', label: t('workbench.evolution.diary.sortNewest') },
            { id: 'oldest', label: t('workbench.evolution.diary.sortOldest') },
          ]}
          onChange={(next) => setOrder(next)}
        />
      </div>

      {shown.length === 0 ? (
        <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>
          {items.length === 0 ? t('workbench.evolution.diary.empty') : t('workbench.evolution.diary.noMatch')}
        </p>
      ) : (
        <div style={cardGrid}>
          {shown.map((item) => (
            <DiaryCard
              key={item.date}
              t={t}
              item={item}
              canOpen={canOpen}
              onOpen={(date) => void onOpen(date)}
              onView={(entry) => setViewing(entry)}
            />
          ))}
        </div>
      )}

      {/*
        正文用 `MarkdownText` 渲染，而不是 `<pre>` 原样铺开 —— 日记是 markdown，
        原样显示会把 `# 标题`、`- 列表` 这些符号直接漏出来（用户 2026-11-30：「源码都漏出了」）。

        宽度：DSH 的 `Modal` 把卡片写死成 `min(380px, 100%)`，看长文太窄。
        它接受 `className` / `contentClassName`，所以下面用一段样式把它撑宽、并给内容区限高滚动。
        高度本身是自适应的（短日记就是小块），只有超过 80vh 才滚。
      */}
      <ContentViewer
        t={t}
        open={viewing !== undefined}
        title={viewing === undefined ? '' : viewing.date}
        text={viewing === undefined ? '' : viewing.text}
        onClose={() => setViewing(undefined)}
      />
    </>
  )
}


/** 卡片网格：宽了就多列，窄了自动一列。 */
const cardGrid = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
  gap: 12,
  marginTop: 4,
} as const

/**
 * "书"的公共骨架：**竖版 3:4**，四行从上到下（锁 / 日期 / 说明 / 动作）。
 *
 * 用 `aspectRatio` 而不是写死像素高：列宽随屏幕变，写死高度会让比例走样。
 * 四行用 `space-between` 撑开 —— 上两行靠顶、动作贴底，像一本书的封面。
 */
const bookBase = {
  aspectRatio: '3 / 4',
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'space-between',
  padding: '12px 12px 12px 14px',
  borderRadius: 10,
  // 左侧一道稍深的竖线：书脊那一下，让一排卡片看起来像摆在书架上的书。
  borderLeftWidth: 3,
  borderLeftStyle: 'solid',
  overflow: 'hidden',
} as const

/** 已翻开：实线边 + 书脊亮一点。 */
const bookOpen = {
  ...bookBase,
  border: '1px solid var(--dsw-alias-border-l3)',
  borderLeftColor: 'var(--dsw-alias-brand-primary)',
  background: 'var(--dsw-alias-bg-layer-1)',
} as const

/** 未翻开：虚线边 + 书脊灰，明显是"还没打开的书"。 */
const bookLocked = {
  ...bookBase,
  border: '1px dashed var(--dsw-alias-border-l2)',
  borderLeftColor: 'var(--dsw-alias-border-l3)',
  background: 'transparent',
} as const

/** ① 锁那一行。 */
const bookLock = {
  fontSize: 18,
  lineHeight: 1,
} as const

/** ② 日期：卡片的"书名"。 */
const bookDate = {
  fontWeight: 600,
  fontVariantNumeric: 'tabular-nums',
  fontSize: 15,
} as const

/** ③ 说明：两三行小字，压到最紧的行高，别把卡片撑破。 */
const bookMeta = {
  fontSize: 12,
  lineHeight: 1.5,
  color: 'var(--dsw-alias-label-secondary)',
  display: '-webkit-box',
  WebkitLineClamp: 3,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
} as const

/**
 * 日期范围的容器：**两个各自带框的日期格**，中间用 `~` 连起来。
 *
 * 试过把两个日期塞进同一个外框（内部无边框），结果读起来像"一个看不清的控件"；
 * 各成一框、中间一个连接符，才既看得出是范围、又看得清是两个日期（用户 2026-11-30）。
 */
const rangeBox = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
} as const

/** 范围里的单个日期格：宽度由外层固定（`DateField` 自己会撑满）。 */
