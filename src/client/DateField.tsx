/**
 * 日期选择：点击输入框弹出**自己的**月历，不再用浏览器原生的 `type="date"`。
 *
 * ### 为什么要自己画
 *
 * 浏览器原生日期框弹出的那块面板**改不了样式**：暗色页面上会蹦出一块白底蓝选的日历，
 * 跟旁边所有控件都不是一家人（用户 2026-11-30 截图指出）。而宿主只提供了 `Input`、
 * 没有日历原语可用，所以只能自己画一个 —— 用 DSH 的令牌配色，跟页面其余部分一致。
 *
 * ### 交互
 *
 * 点输入框开合；点日历外面自动收起（`useDismissOnOutsidePointer`）；点某一天即提交并收起。
 * 输入框本身仍然可编辑：手打 `2025-06-01` 也能用，不强迫所有人点日历。
 * @module deepseek-harness-humanity/client/DateField
 */
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives'
import type { CSSProperties } from 'react'
import { useRef, useState } from 'react'

/** 一周七天的表头（周一在前，与 DSH 的日历一致）。 */
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'] as const

/** 一个月最多 6 行，固定高度，避免切换月份时弹层跳动。 */
const ROWS = 6

/** 弹层：贴在输入框下方。尺寸与配色对齐宿主「自动化任务」里的月历卡片。 */
const popover: CSSProperties = {
  position: 'absolute',
  top: 'calc(100% + 6px)',
  left: 0,
  zIndex: 20,
  width: 232,
  padding: 8,
  borderRadius: 10,
  border: '1px solid var(--dsw-alias-border-l2)',
  background: 'var(--dsw-alias-bg-layer-1)',
  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.28)',
}

/** 顶部的翻页箭头与标题：标题居中、两侧各一个箭头（与宿主一致）。 */
const popHead: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 4,
}

/** 翻页箭头：26×26、圆角 8、无边框。 */
const navButton: CSSProperties = {
  display: 'inline-flex',
  flex: 'none',
  alignItems: 'center',
  justifyContent: 'center',
  width: 26,
  height: 26,
  padding: 0,
  border: 0,
  borderRadius: 8,
  background: 'transparent',
  color: 'var(--dsw-alias-label-secondary)',
  cursor: 'pointer',
}

/** 一格日期（也用于表头与底部按钮的基础）。 */
const cellBase: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  height: 28,
  padding: 0,
  border: 0,
  borderRadius: 8,
  background: 'transparent',
  color: 'var(--dsw-alias-label-primary)',
  fontSize: 13,
  fontVariantNumeric: 'tabular-nums',
  lineHeight: 1.6,
  cursor: 'pointer',
}

/** 星期表头：比日期小一号，三级色。 */
const weekdayCell: CSSProperties = {
  ...cellBase,
  height: 22,
  fontSize: 11,
  color: 'var(--dsw-alias-label-tertiary)',
  cursor: 'default',
}

/** 今天：一圈细线（不抢选中那天的填充色）。 */
const todayRing = 'inset 0 0 0 0.5px var(--dsw-alias-border-l3)'

/** 选中：宿主的 ghost-active 填充 + 一圈内描边。 */
const selectedFill: CSSProperties = {
  background: 'var(--dsw-alias-button-ghost-active-fill)',
  boxShadow: 'inset 0 0 0 1px var(--dsw-alias-button-ghost-active-border)',
}

/** 两位补零。 */
const pad = (value: number): string => String(value).padStart(2, '0')

/**
 * 把一个 `YYYY-MM-DD` 解析成 [年, 月, 日]。
 * @param value - 日期串（可能是空串）。
 * @returns 年月日；解析不出来给 `undefined`。
 */
function partsOf(value: string): [number, number, number] | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (match === null) return undefined
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (!Number.isFinite(year) || month < 1 || month > 12 || day < 1 || day > 31) return undefined
  return [year, month, day]
}

/**
 * 某个月的日历格子（前面补上个月尾巴，凑满 6 行）。
 * @param year - 年。
 * @param month - 月（1–12）。
 * @returns 42 个格子，每格是 [年, 月, 日] 与"是否属于本月"。
 */
function gridOf(year: number, month: number): { year: number; month: number; day: number; inMonth: boolean }[] {
  const first = new Date(year, month - 1, 1)
  // `getDay()` 周日是 0；这里要周一开头，所以整体左移一位。
  const offset = (first.getDay() + 6) % 7
  const cells = []
  for (let index = 0; index < ROWS * 7; index += 1) {
    const date = new Date(year, month - 1, 1 - offset + index)
    cells.push({
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      inMonth: date.getMonth() === month - 1,
    })
  }
  return cells
}

/** 日期框属性。 */
export interface DateFieldProps {
  /** 当前值（`YYYY-MM-DD` 或空串）。 */
  value: string
  /** 无障碍名称。 */
  label: string
  /** 选中某天 / 清空（空串）时回调。 */
  onChange(next: string): void
  /** 只读。 */
  disabled?: boolean
}

/**
 * 日期选择：外观就是宿主的 `Input`（`readOnly`），点它弹月历（用户 2026-11-30）。
 *
 * 为什么不自己画一个"像输入框"的框：第一版那么做过，边框与真正的 `Input` 总有细微差距
 * （0.5px 描边 + 不同层级的边框令牌），凑上去一看就是两个东西。现在直接用 `Input` 本体、
 * 设成只读，外观、悬浮底色、焦点环全部由宿主负责，天然一致。
 *
 * 为什么不做成可编辑输入框：这一天是从日历里挑的，手打只会引入「2025-6-6」「2025/6/6」
 * 这类还要另外校验的写法。
 *
 * 弹层是自绘的：浏览器原生日期面板**改不了样式**（暗色页面上会蹦白框），
 * 而宿主那个 `DatePicker` 在 `dsh-client-ui-schedule` 里，不在插件的模块白名单上，取不到。
 * @param props - 当前值、无障碍名、回调与只读标记。
 */
export function DateField({ value, label, onChange, disabled }: DateFieldProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useDismissOnOutsidePointer(root, open, setOpen)

  const parsed = partsOf(value)
  const today = new Date()
  const [viewYear, setViewYear] = useState(parsed?.[0] ?? today.getFullYear())
  const [viewMonth, setViewMonth] = useState(parsed?.[1] ?? today.getMonth() + 1)

  /** 翻月（`step` 为 ±1）。 */
  const shift = (step: number): void => {
    const next = new Date(viewYear, viewMonth - 1 + step, 1)
    setViewYear(next.getFullYear())
    setViewMonth(next.getMonth() + 1)
  }

  /** 提交一天并收起。 */
  const pick = (year: number, month: number, day: number): void => {
    onChange(`${year}-${pad(month)}-${pad(day)}`)
    setOpen(false)
  }

  const cells = gridOf(viewYear, viewMonth)
  const selected = parsed === undefined ? '' : `${parsed[0]}-${pad(parsed[1])}-${pad(parsed[2])}`

  return (
    <div ref={root} style={{ position: 'relative', flex: 1, minWidth: 0 }}>
      <Input
        readOnly
        value={value === '' ? '' : value.replace(/-/g, '/')}
        placeholder="YYYY/MM/DD"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled === true}
        style={{
          width: '100%',
          cursor: disabled === true ? 'default' : 'pointer',
          // 悬浮时边框/底色变化有个过渡（宿主输入框自己的过渡不一定覆盖到只读态）。
          transition: 'border-color 120ms ease, background-color 120ms ease',
        }}
        onClick={() => setOpen((was) => !was)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false)
          // 只读框也能用键盘开：Enter / 空格都算"点了它"。
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            setOpen((was) => !was)
          }
        }}
      />
      {open && disabled !== true ? (
        <div style={popover} role="dialog" aria-label={label}>
          <div style={popHead}>
            <button type="button" style={navButton} aria-label="上个月" onClick={() => shift(-1)}>
              ‹
            </button>
            <span style={{ flex: '1 1 auto', textAlign: 'center', fontSize: 13, lineHeight: 1.6 }}>
              {viewYear}年{pad(viewMonth)}月
            </span>
            <button type="button" style={navButton} aria-label="下个月" onClick={() => shift(1)}>
              ›
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 4 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
              {WEEKDAYS.map((day) => (
                <span key={day} style={weekdayCell}>
                  {day}
                </span>
              ))}
            </div>
            {[0, 1, 2, 3, 4, 5].map((week) => (
              <div key={week} style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
                {cells.slice(week * 7, week * 7 + 7).map((cell) => {
                  const key = `${cell.year}-${pad(cell.month)}-${pad(cell.day)}`
                  const isToday =
                    cell.year === today.getFullYear() &&
                    cell.month === today.getMonth() + 1 &&
                    cell.day === today.getDate()
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-current={isToday ? 'date' : undefined}
                      style={{
                        ...cellBase,
                        ...(key === selected ? selectedFill : {}),
                        color: cell.inMonth
                          ? 'var(--dsw-alias-label-primary)'
                          : 'var(--dsw-alias-label-tertiary)',
                        ...(isToday && key !== selected ? { boxShadow: todayRing } : {}),
                      }}
                      onClick={() => pick(cell.year, cell.month, cell.day)}
                    >
                      {cell.day}
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
          <div style={{ ...popHead, marginTop: 4 }}>
            <button
              type="button"
              style={{ ...cellBase, height: 26, padding: '0 8px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}
              onClick={() => {
                onChange('')
                setOpen(false)
              }}
            >
              清除
            </button>
            <button
              type="button"
              style={{ ...cellBase, height: 26, padding: '0 8px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}
              onClick={() => pick(today.getFullYear(), today.getMonth() + 1, today.getDate())}
            >
              今天
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
