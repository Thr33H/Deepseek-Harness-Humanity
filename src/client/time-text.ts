/**
 * 时间戳的**显示口径**（只这一处，避免三个页面各写一份、各差一小时）。
 *
 * 一律用相对时间或月-日时:分，**不显示原始 ISO**：宿主存的是 UTC，直接截断显示会让人
 * 看到比自己手表早 8 小时的时间，而相对时间在任何时区都不会错。
 * @module deepseek-harness-humanity/client/time-text
 */

/** 两位补零。 */
const pad = (value: number): string => String(value).padStart(2, '0')

/**
 * 时刻 → `11-24 10:43`（不显示年份：工作台只看最近）。
 * @param iso - ISO 8601 时刻；空串或无法解析时给一个破折号。
 * @returns 显示用文字。
 */
export function stamp(iso: string): string {
  if (iso === '') return '—'
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return '—'
  const date = new Date(at)
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 时刻 → `MM-DD`（只要日期时用）。
 * @param iso - ISO 8601 时刻。
 * @returns 显示用文字。
 */
export function dayStamp(iso: string): string {
  if (iso === '') return '—'
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return '—'
  const date = new Date(at)
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
