/**
 * 时区选择：**可搜索**的下拉框。
 *
 * ### 为什么不再让人手填
 *
 * 时区名是 `Asia/Shanghai` 这种机器写法：让人手打一遍既难记又容易打错，而打错了**不会报错**，
 * 只会让TA的时间一直不对（真机 2026-12-04：她把中午当成半夜）。所以给一份完整清单，
 * 能打字筛、能点选。
 *
 * ### 清单从哪儿来
 *
 * `Intl.supportedValuesOf('timeZone')` —— **不写死**一份。写死的名单会随各国时区规则更新
 * 慢慢过期，而且我们手上没有一份能持续维护的权威名单；浏览器的时区库和运行时用的是同一份
 * 数据，不会两边分叉。`UTC` 不在那个列表里，但它是合法且常用的名字，手动补在最前面。
 *
 * ### 交互
 *
 * 点按钮展开；点面板外面自动收起（`useDismissOnOutsidePointer`）；选中即提交并收起。
 * 搜索同时匹配「时区名 / 本地化名字 / 偏移」，所以打 `shanghai`、`上海`、`+08` 都能找到。
 * @module deepseek-harness-humanity/client/TimeZonePicker
 */
import { Button, Input, useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives'
import type { CSSProperties } from 'react'
import { useMemo, useRef, useState } from 'react'

/** 一条可选时区（列表与搜索共用这一份）。 */
interface ZoneOption {
  /** IANA 名，就是最终写进配置的那个字符串。 */
  zone: string
  /** 当前偏移，例如 `UTC+08:00`。 */
  offset: string
  /** 排序用：偏移分钟数（东半球为正）。 */
  minutes: number
  /** 搜索用的合并小写串（时区名 + 本地化名字 + 偏移）。 */
  haystack: string
}

/** 弹层：贴在按钮下方。尺寸与配色对齐 `DateField` 的月历卡片。 */
const popover: CSSProperties = {
  position: 'absolute',
  top: 'calc(100% + 6px)',
  right: 0,
  zIndex: 20,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  width: 340,
  padding: 8,
  borderRadius: 10,
  border: '1px solid var(--dsw-alias-border-l2)',
  background: 'var(--dsw-alias-bg-layer-1)',
  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.28)',
}

/** 列表本体：可滚动，不把弹层撑出屏幕。 */
const listStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  maxHeight: 260,
  overflowY: 'auto',
}

/** 一行（用 `button` 而不是 `div`：键盘能到达，也不需要自己补 role）。 */
const itemStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
  padding: '6px 8px',
  border: 0,
  borderRadius: 8,
  background: 'transparent',
  color: 'var(--dsw-alias-label-primary)',
  font: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
}

/** 行右侧的偏移与空态文字。 */
const mutedStyle: CSSProperties = {
  fontSize: 12,
  fontVariantNumeric: 'tabular-nums',
  color: 'var(--dsw-alias-label-tertiary)',
}

/** 一个时区的当前偏移与分钟数。 */
function offsetOf(zone: string, at: Date): { text: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(at)
  const raw = parts.find((part) => part.type === 'timeZoneName')?.value ?? ''
  const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(raw)
  if (match === null) return { text: 'UTC+00:00', minutes: 0 }
  const sign = match[1] === '-' ? -1 : 1
  return {
    text: `UTC${match[1]}${match[2]}:${match[3]}`,
    minutes: sign * (Number(match[2]) * 60 + Number(match[3])),
  }
}

/** 一个时区的本地化名字（"中国标准时间"），只用来让中文也能搜到。 */
function nameOf(zone: string, at: Date): string {
  const parts = new Intl.DateTimeFormat(undefined, { timeZone: zone, timeZoneName: 'long' }).formatToParts(at)
  return parts.find((part) => part.type === 'timeZoneName')?.value ?? ''
}

/** 清单只建一次（`Intl` 每个时区要实例一个格式化器，别每次展开都重算）。 */
let cache: ZoneOption[] | undefined

/**
 * 建一次清单并按偏移排序。
 * @returns 全部可选时区（`UTC` 在最前）。
 */
function zoneOptions(): ZoneOption[] {
  if (cache !== undefined) return cache
  const at = new Date()
  const rows = ['UTC', ...Intl.supportedValuesOf('timeZone')].map((zone) => {
    const offset = offsetOf(zone, at)
    const name = nameOf(zone, at)
    return {
      zone,
      offset: offset.text,
      minutes: offset.minutes,
      haystack: `${zone} ${name} ${offset.text}`.toLowerCase(),
    }
  })
  rows.sort((left, right) => (left.minutes === right.minutes ? left.zone.localeCompare(right.zone) : left.minutes - right.minutes))
  cache = rows
  return rows
}

/** 时区选择器的属性。 */
export interface TimeZonePickerProps {
  /** 当前选定的时区（空串 = 还没选）。 */
  value: string
  disabled?: boolean
  /** 选定/清除之后回调（传空串 = 回到"还没选"）。 */
  onChange(zone: string): void
  /** 无障碍名字（按钮与列表都用它）。 */
  label: string
  /** 还没选时按钮上显示的字。 */
  placeholder: string
  /** 搜索框占位。 */
  searchPlaceholder: string
  /** 一个都没匹配上时显示的字。 */
  emptyText: string
  /** "不选，用系统默认"那一行。 */
  clearText: string
}

/**
 * 可搜索的时区下拉框。
 * @param props - 当前值、是否禁用、回调与四条文案。
 */
export function TimeZonePicker({
  value,
  disabled,
  onChange,
  label,
  placeholder,
  searchPlaceholder,
  emptyText,
  clearText,
}: TimeZonePickerProps) {
  const root = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  useDismissOnOutsidePointer(root, open, setOpen)

  // 清单在第一次展开时才建：418 个时区要实例 800 多个格式化器，不该拖慢页面本身。
  const all = useMemo(() => (open ? zoneOptions() : []), [open])
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return needle === '' ? all : all.filter((option) => option.haystack.includes(needle))
  }, [all, query])

  /** 收起来并提交（`''` = 回到"还没选"）。 */
  const commit = (next: string): void => {
    setOpen(false)
    setQuery('')
    onChange(next)
  }

  const first = matches[0]

  return (
    <div ref={root} style={{ position: 'relative' }}>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled === true}
        aria-label={label}
        aria-expanded={open}
        style={{ minWidth: 168 }}
        onClick={() => setOpen((state) => !state)}
      >
        {value === '' ? placeholder : value}
      </Button>
      {!open ? null : (
        <div style={popover} role="listbox" aria-label={label}>
          <Input
            autoFocus
            value={query}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setOpen(false)
                return
              }
              // 回车取第一条：键盘用户打完字不必再用鼠标点。
              if (event.key === 'Enter' && first !== undefined) {
                event.preventDefault()
                commit(first.zone)
              }
            }}
          />
          <div style={listStyle}>
            {value === '' ? null : (
              <button type="button" style={itemStyle} onClick={() => commit('')}>
                <span style={mutedStyle}>{clearText}</span>
              </button>
            )}
            {matches.length === 0 ? <span style={{ ...mutedStyle, padding: '6px 8px' }}>{emptyText}</span> : null}
            {matches.map((option) => (
              <button
                key={option.zone}
                type="button"
                style={{ ...itemStyle, fontWeight: option.zone === value ? 600 : 400 }}
                onClick={() => commit(option.zone)}
              >
                <span>{option.zone}</span>
                <span style={mutedStyle}>{option.offset}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
