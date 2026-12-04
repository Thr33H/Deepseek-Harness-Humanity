/**
 * 时间基准：把**选定的时区**当整个 Node 进程的本地时区。
 *
 * ### 它解决的是什么
 *
 * 同一份"现在几点"在这套部署里原本有三处来源，而且互相矛盾（2026-11-19 实测现场）：
 * 容器里 `/etc/timezone` 是 `Etc/UTC`，而 `/etc/localtime` 又被挂成了上海时间 ——
 * `date` 说北京时间，Node 说 UTC。而 DSH 给模型注入的时间按**浏览器时区**（正确），
 * Humanity 的精力与日期却按 **Node 的进程时区**（UTC）算。症状不是报错，而是
 * "TA下午两点才睡醒""每日用量早上八点才归零"这类没人会立刻归因到时间上的怪事。
 *
 * ### 为什么能从根上解决
 *
 * Node 允许**运行时**改 `process.env.TZ`，改完 `Date` / `Intl` / `getHours()` 立刻跟着变
 * （Node 24 实测：`UTC` → `Asia/Shanghai`，`getTimezoneOffset()` 0 → -480）。所以只要把
 * 选定的时区写进进程，**进程内所有按本地时间算的东西就自动一致** —— 不需要给每个模块
 * 各传一份时区，也不必改容器。
 *
 * ### 只有一个来源（2026-12-04 对方定）
 *
 * 时区只有一个值：配置里的 `timeZone`。她（`humanity_set_time_zone`）改它、
 * 对方（设置页）改它，改的都是同一个字符串。所以这里**没有**第二条路：
 *
 * - 不再"跟随浏览器"：原来靠读网页消息里的 `source.clientTimeZone` 学，只走微信的部署
 *   永远学不到，而且会悄悄改掉刚选好的值；
 * - 容器环境里写死的 `TZ` 也**不压**选定的值 —— 它只是"还没人选"时的临时值。
 *
 * ### 边界（写清楚，不假装覆盖）
 *
 * 它改的是 **Node 进程**的时区。容器操作系统的 `date`、以及容器里另一个 Go 程序（Caddy）
 * 的日志仍是容器自己的时区 —— 那些不参与任何业务判断。
 * @module humanity/clock
 */
import type { Log } from './log.js'

/** 生效时区的来源。 */
export type ClockSource =
  /** 设置里选定的那个。 */
  | 'chosen'
  /** 还没人选，用进程出厂时区。 */
  | 'default'

/** 工作台要看的时区状态（全是要么真、要么"还不知道"，不编默认值）。 */
export interface ClockReport {
  /** 当前生效的时区（`Intl` 解析出的规范名，例如 `Asia/Shanghai` / `UTC`）。 */
  effective: string
  /** 它是怎么来的。 */
  source: ClockSource
}

/** 时间基准句柄。 */
export interface Clock {
  /** 当前状态（工作台与日志用；每次现算，不缓存）。 */
  report(): ClockReport
  /** 选定的时区变了之后调用：立刻重新算一次并应用。 */
  reconfigure(): void
}

/** 外部事实：选定的时区、日志、变化回调。 */
export interface ClockDeps {
  /** 选定的时区（IANA 名；空串 = 还没选）。现读不缓存。 */
  zone(): string
  /** 日志。 */
  log: Log
  /**
   * 生效时区变了之后的回调（宿主用来重投影一次工作台）。
   *
   * 为什么需要它：工作台的"时间基准"是投影出来的，不重投影就会一直显示旧时区 ——
   * 那正是这次事故的样子（界面上看不出任何异常）。
   */
  onChanged?(): void
}

/**
 * 进程当前解析出的时区。
 *
 * 用 `Intl` 而不是读 `process.env.TZ`：后者为空时（容器里就是这样）真实时区由系统文件决定，
 * 只有 Intl 会如实告诉你**实际生效的是哪一个**。
 * @returns 规范时区名。
 */
function currentZone(): string {
  return new Intl.DateTimeFormat('en-US').resolvedOptions().timeZone
}

/**
 * 把一个时区名解析成**规范名**。
 *
 * 为什么不直接用给的字符串：同一个时区有别名（`Asia/Chongqing` 解析出来是 `Asia/Shanghai`），
 * 也可能根本不是时区名。写进 `process.env.TZ` 之前必须先过这一道 —— 非法值会让 `Intl`
 * 在**别的模块**里抛错，一处坏数据拖垮整个进程。
 * @param name - 候选时区名。
 * @returns 规范名；认不出来时为 `undefined`。
 */
export function canonicalZone(name: string): string | undefined {
  if (name.trim() === '') return undefined
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions().timeZone
  } catch {
    return undefined
  }
}

/**
 * 这个字符串能不能当 IANA 时区用。
 * @param name - 候选时区名。
 * @returns 可用时为 `true`。
 */
export function isKnownTimeZone(name: string): boolean {
  return canonicalZone(name) !== undefined
}

/**
 * 这一刻在某个时区里是几号几点（给人看的一句话）。
 *
 * 显式带 `timeZone`，不依赖进程当前时区：即便进程还没切过来，这里算出的也是**目标时区**的时间。
 * 时区工具用它把结果交回给TA去跟对方核对。
 * @param zone - 时区名（调用方保证合法）。
 * @param at - 时刻（默认现在）。
 * @returns 例如 `2026年12月4日星期五 12:30`。
 */
export function localTimeIn(zone: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat('zh-CN', { timeZone: zone, dateStyle: 'full', timeStyle: 'short' }).format(at)
}

/** 进程环境（不在 `lib` 里引入 node 类型，与 `index.ts` 的 `dshHome()` 同一条做法）。 */
function environment(): Record<string, string | undefined> | undefined {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
}

/**
 * 装上时间基准。
 *
 * 做的事只有两件：把选定的时区写进进程环境、把状态报告给工作台。
 * 它不碰任何模块的状态 —— 改的是**进程**，所有按本地时间算的代码自动跟着走。
 * @param deps - 选定的时区、日志与变化回调。
 * @returns 时间基准句柄。
 */
export function installClock(deps: ClockDeps): Clock {
  const { log } = deps
  const env = environment()
  /** 进程出厂时区：还没人选的时候用它（换回"没选"状态时也回到它）。 */
  const fallback = currentZone()
  /** 生效时区是从哪来的（每次 `reconfigure` 重算）。 */
  let source: ClockSource = 'default'

  /**
   * 把时区写进进程（`Intl` 与 `Date` 会立刻跟着变）。
   *
   * 为什么不判断"外面有没有给 TZ"：选定的值说了算（2026-12-04 对方定）。
   * 外面给的 TZ 只影响 `fallback`，也就是"还没人选"时的起点。
   */
  const apply = (zone: string): void => {
    if (env === undefined) return
    if (currentZone() === zone) return
    env.TZ = zone
    log.info(`时间基准：进程时区已切到 ${zone}`)
    deps.onChanged?.()
  }

  /** 按当前选定的值算出生效时区并应用。 */
  const resolve = (): ClockSource => {
    const raw = deps.zone().trim()
    const chosen = canonicalZone(raw)
    if (chosen !== undefined) {
      source = 'chosen'
      apply(chosen)
      return 'chosen'
    }
    if (raw !== '') {
      // 配置里存了个认不出来的名字：说清楚，然后退回出厂时区（坏值绝不写进进程）。
      log.warn(`时间基准：选的时区「${raw}」认不出来，改用进程默认值 ${fallback}`)
    }
    source = 'default'
    apply(fallback)
    return 'default'
  }

  // 装上就先算一次：选好的时区要**立刻**生效，不能等存储打开或下一条消息。
  const initial = resolve()
  log.info(
    initial === 'chosen'
      ? `时间基准：用选定的时区 ${currentZone()}`
      : `时间基准：还没选时区，暂用进程默认值 ${fallback}`,
  )

  return {
    report: () => ({ effective: currentZone(), source }),
    reconfigure: () => resolve(),
  }
}
