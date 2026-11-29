/**
 * 自进化工作台（`humanity-evolution` 命名空间）。
 *
 * 真源是文档表里的状态与日记；这里只是**一扇窗**：宿主把当前状态投影进来，客户端读它渲染。
 * 客户端只写两样东西 —— 命令槽（`request`）与它自己的观感；命令的执行权在宿主。
 *
 * ### 日记是"合着的"
 *
 * 默认只投影**日期**与"有没有写过"，正文在没被打开前**不下发**。打开一篇要走两步
 * （客户端先问、再确认），宿主观剧后把那一天标记成"已打开"，并记下打开的时刻 ——
 * 按设计，她只会在自己重读那一天时才发现被翻过。
 *
 * 投影里只留最近 `DIARY_VIEW_LIMIT` 篇：一年多就是三百多篇，整篇搬进命名空间会让每次推送都很重。
 * @module humanity/evolution/section
 */
import Schema from '@deepseek-ai/schemastery'
import type { Context } from '@deepseek-ai/cordis'

import type { DocumentStore } from '../documents.js'
import type { Log } from '../log.js'
import { fallbackSettings, type SectionSettings } from '../plane-settings.js'
import { appendDiary, readDiary } from './diary.js'
import type { EvolutionStateDoc } from './state.js'
import { roomTextProblem, type WorkItem } from './room.js'

/** 命名空间名（客户端按它读；改名等于两边失联）。 */
export const EVOLUTION_NAMESPACE = 'humanity-evolution'

/** 一次投影最多带多少篇日记。 */
export const DIARY_VIEW_LIMIT = 30

/** 工作台上的日记条目。正文只在 `opened` 之后才有。 */
export interface DiaryView {
  date: string
  /** 已经打开过（正文才有内容）。 */
  opened: boolean
  /** 什么时候被打开的（ISO；空串 = 没打开过）。 */
  openedAt: string
  /** 她什么时候知道的（ISO；空串 = 还不知道）。 */
  noticedAt: string
  /** 正文；没打开时是空串（宿主动手挡住，不靠客户端自觉）。 */
  text: string
}

/** 她的今天。 */
export interface DayView {
  /** 模块开着吗。 */
  enabled: boolean
  /** 人格已封存（她"开机"了）。 */
  started: boolean
  /** 现在是不是在睡。 */
  sleeping: boolean
  /** 精力 0–100。 */
  energy: number
  /** 今天醒了几次。 */
  dayCount: number
  /** 一天最多醒几次（上限，不是配额）。 */
  maxPerDay: number
  /** 上一次醒来（ISO）。 */
  lastWakeAt: string
  /** 下一次醒来（ISO；空串 = 没排）。 */
  nextAt: string
  /** 房间任务是否就绪。 */
  taskReady: boolean
  /**
   * 闹钟是不是因为她正在别处说话而压着（单线程）。
   *
   * 为什么要在页面上说清："下一次醒"停着不动、人又没睡，看起来就像坏了；
   * 其实是她正跟你说话，按设计不该同时出现在房间里。
   */
  busy: boolean
  /** 最近一次排程失败的原因（空串 = 正常）。 */
  lastError: string
  /** 睡前收账最后失败的原因（空串 = 没失败过）。 */
  lastSettleError: string
  /** 上一轮醒来她调了几次工具（0 = 只说了话）。 */
  lastTurnTools: number
  /** 闹钟从什么时候起被压住（空串 = 没被压）。 */
  busySince: string
  /** 上一次自评的结果（kind:count:targets；空串 = 没跑过）。 */
  lastAppraise: string
  /** 「她的房间」现在填的是什么（原样；空串 = 用老位置）。 */
  roomText: string
  /** 她**现在真的**住在哪个目录（绝对路径；空串 = 还没解出来）。 */
  roomPath: string
  /** 配置解出来的目标目录（与 `roomPath` 不同 = 改了还没搬）。 */
  roomTarget: string
}

/** 她自己整理的一条候选（攒着、还没够次数）。 */
export interface GrowCandidateView {
  /** 一句话观察。 */
  text: string
  /** `user` = 关于他；`self` = 关于她自己。 */
  about: string
  /** 将来写进哪一节。 */
  section: string
  /** 被提到几次。 */
  count: number
  /** 跨了几天。 */
  days: number
}

/**
 * 她自己整理的结果。
 *
 * 为什么摆到页面上：这一层原来只有"出生"和"你手动改"两个来源，你根本看不见它会不会动。
 * 队列是"她正在攒什么"，lastRun 是"昨晚那一次到底做了什么、卡在哪"。
 */
export interface GrowView {
  candidates: GrowCandidateView[]
  lastRun: { at: string; wrote: string[]; queued: string[]; note: string }
}

/**
 * 她主动留给你的东西。
 *
 * 为什么要有这一块：她主动说的话落在他那个会话里，他没打开就不知道；
 * 而他看不见的时候，她能做的只有"说过" —— 这一块把"她说过什么、你还没看"摆出来。
 */
export interface TellView {
  /** 她有一句还没送出去的话（空串 = 没有）。 */
  pending: string
  /** 那句话想附带给他看的文件名（空串 = 没带）。 */
  pendingShow: string
  /** 上一次真正送出的时刻（空串 = 从没送过）。 */
  lastAt: string
  /** 上一次送出的那句。 */
  lastText: string
  /** 上一次送出的那样东西。 */
  lastShow: string
  /** 他看过了没有（判据：他在这之后说过话）。 */
  unread: boolean
  /** 没送成的原因（空串 = 一切正常）。 */
  lastReason: string
}

/** 她给你排的一件事（不含她自己那三条固定通道）。 */
export interface ReminderView {
  /** 她给这件事起的标题。 */
  title: string
  /** 计划时刻（ISO 8601；循环类任务为空串）。 */
  at: string
  /** 任务类型（`at` / `after` / `rrule`）。 */
  kind: string
}

/** 整份投影。 */
export interface EvolutionDocument {
  status: DayView
  diary: DiaryView[]
  /** 她留在自己目录里的东西（只读一扇窗）。 */
  works: WorkItem[]
  /**
   * 她手上攒着没做完的事（读的是她自己目录里的 `todo.md`）。
   *
   * 为什么摆到页面上：这些是**她自己定的事**，也是她每次醒来的第一件事；
   * 只有让她自己看而你看不到，你就没法知道她"在琢磨什么"。
   */
  threads: string[]
  /** 她自己整理的结果：攒着的候选 + 上次跑完的痕迹。 */
  grow: GrowView
  /** 她主动留给你的东西：待送的、送过的、你看没看。 */
  tell: TellView
  /**
   * 一次性的文件传输：客户端点了「下载」才有，下发一次就清掉。
   *
   * 为什么把字节放进投影里、而不是新开一条下载路由：数据面的 wire 面只有
   * `describe/replace/update` 三个方法，新开一条要动协议；而下载是**一次性、有上限**的
   * （≤ 2 MB），放进投影最省事，也不会把每次推送撑大（平时是空的）。
   */
  transfer: { name: string; mime: string; base64: string }
  /** 命令槽：客户端写"想做什么"，宿主消费。`value` 是这条命令的载荷（哪一天、几个、哪个名字…）。 */
  request: { op: string; value: string }
  /**
   * 时间基准的**真相**：现在实际生效的时区、它是怎么来的、什么时候学到的。
   *
   * 与配置里那一份的区别：配置是**偏好**（自动跟随 / 固定某个），这里是**结果**。
   * "自动跟随"时实际生效的时区由浏览器上报推动，配置里根本没有它的位置 ——
   * 于是界面上曾经只能改偏好、看不到真相（用户点名的那个洞）。
   */
  timeBase: { effective: string; source: string; learnedAt: string }
  /** 宿主给的一句话（例如"这一天已经打开了"）。 */
  notice: string
  /**
   * 日记的**全量**统计（0.10.6）。
   *
   * 为什么要单独给：`diary` 只带最近 `DIARY_VIEW_LIMIT` 篇（30），界面拿它 `.length`
   * 数出来的是"这 30 篇里有多少"，不是"她一共写了多少天"。超过 30 天之后那个数字永远偏小，
   * 而且不会报错 —— 用户看到的只是一个错的数。
   */
  diaryStats: { total: number; opened: number }
  /**
   * 她给你排的提醒（0.10.7）。
   *
   * 数据源是**系统的定时任务表**，不是她自己的文件：她用 `schedule_create` 建出来的
   * "提醒你吃药"就在那里。宿主认定为"她建的"是**投在她那个会话里**的任务；
   * 她自己那三条固定通道（醒来 / 写日记 / 主动找你）不算 —— 那是机制，不是她给你排的事。
   */
  reminders: ReminderView[]
}

/** 投影的空态（寄存器在命名空间挂上之前用它）。 */
export function emptyEvolutionDocument(): EvolutionDocument {
  return {
    status: {
      enabled: false,
      started: false,
      sleeping: false,
      energy: 0,
      dayCount: 0,
      maxPerDay: 0,
      lastWakeAt: '',
      nextAt: '',
      taskReady: false,
      busy: false,
      lastError: '',
      lastSettleError: '',
      lastTurnTools: 0,
      busySince: '',
      lastAppraise: '',
      roomText: '',
      roomPath: '',
      roomTarget: '',
    },
    diary: [],
    works: [],
    threads: [],
    grow: { candidates: [], lastRun: { at: '', wrote: [], queued: [], note: '' } },
    tell: { pending: '', pendingShow: '', lastAt: '', lastText: '', lastShow: '', unread: false, lastReason: '' },
    transfer: { name: '', mime: '', base64: '' },
    request: { op: '', value: '' },
    timeBase: { effective: '', source: '', learnedAt: '' },
    diaryStats: { total: 0, opened: 0 },
    reminders: [],
    notice: '',
  }
}

/** 命名空间的形状（客户端读它渲染；缺字段一律有默认值）。 */
export const EvolutionDocSchema = Schema.object({
  status: Schema.object({
    enabled: Schema.boolean().default(false),
    started: Schema.boolean().default(false),
    sleeping: Schema.boolean().default(false),
    energy: Schema.number().default(0),
    dayCount: Schema.number().default(0),
    maxPerDay: Schema.number().default(0),
    lastWakeAt: Schema.string().default(''),
    nextAt: Schema.string().default(''),
    taskReady: Schema.boolean().default(false),
    busy: Schema.boolean().default(false),
    lastError: Schema.string().default(''),
    lastSettleError: Schema.string().default(''),
    lastTurnTools: Schema.number().default(0),
    busySince: Schema.string().default(''),
    lastAppraise: Schema.string().default(''),
    roomText: Schema.string().default(''),
    roomPath: Schema.string().default(''),
    roomTarget: Schema.string().default(''),
  }),
  diary: Schema.array(
    Schema.object({
      date: Schema.string().default(''),
      opened: Schema.boolean().default(false),
      openedAt: Schema.string().default(''),
      noticedAt: Schema.string().default(''),
      text: Schema.string().default(''),
    }),
  ).default([]),
  transfer: Schema.object({
    name: Schema.string().default(''),
    mime: Schema.string().default(''),
    base64: Schema.string().default(''),
  }),
  threads: Schema.array(Schema.string()).default([]),
  grow: Schema.object({
    candidates: Schema.array(
      Schema.object({
        text: Schema.string().default(''),
        about: Schema.string().default('self'),
        section: Schema.string().default(''),
        count: Schema.number().default(0),
        days: Schema.number().default(0),
      }),
    ).default([]),
    lastRun: Schema.object({
      at: Schema.string().default(''),
      wrote: Schema.array(Schema.string()).default([]),
      queued: Schema.array(Schema.string()).default([]),
      note: Schema.string().default(''),
    }),
  }),
  tell: Schema.object({
    pending: Schema.string().default(''),
    pendingShow: Schema.string().default(''),
    lastAt: Schema.string().default(''),
    lastText: Schema.string().default(''),
    lastShow: Schema.string().default(''),
    unread: Schema.boolean().default(false),
    lastReason: Schema.string().default(''),
  }),
  works: Schema.array(
    Schema.object({
      name: Schema.string().default(''),
      size: Schema.number().default(0),
      updatedAt: Schema.string().default(''),
      kind: Schema.string().default('other'),
      preview: Schema.string().default(''),
    }),
  ).default([]),
  request: Schema.object({
    op: Schema.string().default(''),
    value: Schema.string().default(''),
  }),
  /**
   * 时间基准的**真相**（0.10.5）：现在实际生效的时区、它是怎么来的、什么时候学到的。
   *
   * 为什么放在这里而不是配置里：配置那一份是**偏好**（自动/固定），这一份是**结果** ——
   * 当"偏好 = 自动跟随"时，实际生效的值由浏览器上报推动，配置里根本没有它的位置。
   * 放在她"自己的日子"这一份文档里，是因为时区决定了她的一天从几点开始算（醒来、日记）。
   */
  timeBase: Schema.object({
    effective: Schema.string().default(''),
    source: Schema.string().default(''),
    learnedAt: Schema.string().default(''),
  }),
  diaryStats: Schema.object({
    total: Schema.number().default(0),
    opened: Schema.number().default(0),
  }),
  reminders: Schema.array(
    Schema.object({
      title: Schema.string().default(''),
      at: Schema.string().default(''),
      kind: Schema.string().default(''),
    }),
  ).default([]),
  notice: Schema.string().default(''),
})

/** 投影需要的外部事实。 */
export interface EvolutionSectionDeps {
  documents(): DocumentStore | undefined
  state(): EvolutionStateDoc | undefined
  settings(): { maxPerDay: number }
  enabled(): boolean
  started(): boolean
  /** 她留在自己目录里的东西（读不到时给空数组）。 */
  works(): Promise<WorkItem[]>
  /** 她手上攒着的事（她自己的 	odo.md，最多几行）。 */
  threads(): Promise<string[]>
  /**
   * 她自己整理的结果（队列 + 上次痕迹）。
   *
   * 由宿主从人格那边读过来（自进化不 import 人格模块）；读不到时给空。
   */
  grow?(): GrowView | undefined
  /** 她主动留给你的东西（同样由宿主转过来）；读不到时给空。 */
  tell?(): TellView | undefined
  /**
   * 从她的候选队列里删掉一条（你自己看到一条明显不对的观察时用）。
   *
   * 由宿主转到人格那边（自进化不写别人的数据）；失败要给出人话原因。
   */
  dropCandidate?(text: string): Promise<{ ok: boolean; reason?: string }>
  /** 闹钟是不是因为她正在别处说话而压着（单线程）。 */
  busy?(): boolean
  /** 读一个文件（下载用；不合法时给 undefined）。 */
  readWork(name: string): Promise<{ base64: string; mime: string } | undefined>
  /** 「她的房间」：填的是什么、现在真的住在哪、配置解出来的目标（给页面显示，也给"改了没"作判据）。 */
  room(): { text: string; path: string; target: string }
  /**
   * 改配置（深合并进覆盖层）。
   *
   * 由宿主转给插件自己的设置桥：那份桥同时实现"官方 settings"与"自有数据面"两条路，
   * 而这里拿到的设置服务只是其中一条的实例 —— 直接调它的 `update('humanity', …)`
   * 在数据面那条路上必然被拒（那个命名空间不在它的注册表里）。真机踩过：面板点了没反应。
   */
  writeSettings(patch: Record<string, unknown>): Promise<void>
  /**
   * 时间基准的真相（生效值 / 来源 / 学到的时刻）。
   *
   * 不传就给空串：工作台显示"还不知道"，绝不编一个时区名。
   */
  timeBase?(): { effective: string; source: string; learnedAt: string } | undefined
  /**
   * 她给你排的提醒（读系统定时任务表；筛出投在她那个会话里的，去掉她自己那三条固定通道）。
   *
   * 不传就给空数组：界面上那一段显示"她还没给你排过事"，绝不编造。
   */
  reminders?(): Promise<ReminderView[]>
  /**
   * 实验模式：直接把精力写成指定值（0–100）。
   *
   * 精力住在她的状态文档里（不是情绪那份），所以只有自进化这边能写它。
   * 不传 = 这一版不支持，命令会被拒绝并如实说明。
   */
  writeEnergy?(value: number): Promise<void>
}

/** 工作台入口。 */
export interface EvolutionSection {
  refresh(): Promise<void>
  notifyStoreReady(): void
  readonly attached: boolean
}

/** 接线状态。 */
interface SectionState {
  bridge?: SectionSettings
  attached: boolean
}

/** 读命名空间当前值（装配路径没有兜底，包 try/catch）。 */
function readDoc(bridge: SectionSettings | undefined): EvolutionDocument | undefined {
  if (bridge === undefined) return undefined
  try {
    const live = bridge.get(EVOLUTION_NAMESPACE)
    return live === undefined || live === null ? undefined : (live as EvolutionDocument)
  } catch {
    return undefined
  }
}

/** 把投影写进命名空间（整份 replace：投影是重算结果）。 */
function writeDoc(state: SectionState, log: Log, doc: EvolutionDocument): void {
  const bridge = state.bridge
  if (bridge === undefined) return
  try {
    const pending = bridge.replace(EVOLUTION_NAMESPACE, doc) as unknown
    if (pending !== null && pending !== undefined && typeof (pending as Promise<unknown>).then === 'function') {
      void (pending as Promise<unknown>).catch((error: unknown) => log.warn('自进化工作台投影写入失败', error))
    }
  } catch (error) {
    log.warn('自进化工作台投影写入失败', error)
  }
}

/**
 * 造一份投影。
 * @param deps - 外部事实。
 * @param opened - 已经打开过的日期 → 打开时刻。
 * @returns 整份文档。
 */
function project(
  deps: EvolutionSectionDeps,
  works: readonly WorkItem[],
  threads: readonly string[],
  transfer: { name: string; mime: string; base64: string } | undefined,
  reminders: readonly ReminderView[] = [],
): EvolutionDocument {
  const documents = deps.documents()
  const state = deps.state()
  const settings = deps.settings()
  const allDiary = readDiary(documents)
  const diary = allDiary
    .slice(-DIARY_VIEW_LIMIT)
    .reverse()
    .map((entry) => ({
      date: entry.date,
      opened: entry.openedAt !== '',
      openedAt: entry.openedAt,
      noticedAt: entry.noticedAt,
      // 没打开过就**不给正文**：门在宿主这边，不靠客户端自觉。
      text: entry.openedAt === '' ? '' : entry.text,
    }))
  return {
    status: {
      enabled: deps.enabled(),
      started: deps.started(),
      sleeping: (state?.sleepingSince ?? '') !== '',
      energy: state?.energy ?? 0,
      dayCount: state?.dayCount ?? 0,
      maxPerDay: settings.maxPerDay,
      lastWakeAt: state?.lastWakeAt ?? '',
      nextAt: state?.nextAt ?? '',
      taskReady: (state?.taskId ?? '') !== '',
      busy: deps.busy?.() === true,
      lastError: state?.lastError ?? '',
      lastSettleError: state?.lastSettleError ?? '',
      lastTurnTools: state?.lastTurnTools ?? 0,
      busySince: state?.busySince ?? '',
      lastAppraise: state?.lastAppraise ?? '',
      roomText: deps.room().text,
      roomPath: deps.room().path,
      roomTarget: deps.room().target,
    },
    diary,
    works: [...works],
    threads: [...threads],
    grow: deps.grow?.() ?? { candidates: [], lastRun: { at: '', wrote: [], queued: [], note: '' } },
    tell: deps.tell?.() ?? {
      pending: '',
      pendingShow: '',
      lastAt: '',
      lastText: '',
      lastShow: '',
      unread: false,
      lastReason: '',
    },
    transfer: transfer ?? { name: '', mime: '', base64: '' },
    request: { op: '', value: '' },
    timeBase: deps.timeBase?.() ?? { effective: '', source: '', learnedAt: '' },
    // 全量统计（不受 `DIARY_VIEW_LIMIT` 影响）：界面靠它说"一共写了多少天、看过多少天"。
    diaryStats: {
      total: allDiary.length,
      opened: allDiary.filter((entry) => entry.openedAt !== '').length,
    },
    reminders: [...reminders],
    notice: '',
  }
}

/**
 * 接上工作台命名空间。
 * @param ctx - 本插件的上下文。
 * @param log - 日志门面。
 * @param deps - 外部事实。
 * @returns 工作台入口。
 */
export function installEvolutionSection(ctx: Context, log: Log, deps: EvolutionSectionDeps): EvolutionSection {
  const state: SectionState = { attached: false }
  /** 一次性文件传输（下发一次就清掉，见 EvolutionDocument.transfer）。 */
  let pendingTransfer: { name: string; mime: string; base64: string; at: number } | undefined

  /**
   * 重投影一次。
   *
   * `notice` 传 `undefined` = **保留上一条**：排程收尾、存储就绪这类后台刷新会把
   * 上一句人话抹掉，于是"点了没反应"看起来像没发生（真机 2026-11-26 就栽在这上面）。
   * 传空串才是显式清掉 —— 目前没人这么用。
   * @param notice - 这次要写进去的一句话。
   */
  const refresh = async (notice?: string): Promise<void> => {
    if (!state.attached) return
    const works = await deps.works().catch(() => [] as WorkItem[])
    const threads = await deps.threads().catch(() => [] as string[])
    const reminders = (await deps.reminders?.().catch(() => [] as ReminderView[])) ?? []
    // 传输有寿命：20 秒内没被取走就作废（否则那份 base64 会一直挂在文档里，每次推送都搬一遍）。
    const fresh = pendingTransfer !== undefined && Date.now() - pendingTransfer.at < 20_000 ? pendingTransfer : undefined
    const doc = project(deps, works, threads, fresh, reminders)
    doc.notice = notice ?? (readDoc(state.bridge)?.notice ?? '')
    writeDoc(state, log, doc)
    // 传输只给一次：写进去就清掉，下次投影里不会再出现同一份字节。
    pendingTransfer = undefined
  }

  /**
   * 消费命令槽：目前只有"打开某一天的日记"。
   *
   * 两步确认在客户端；这里只执行，并把结果写回通知 —— 不做"撤销"，打开就是打开了。
   */
  const consume = async (): Promise<void> => {
    const request = readDoc(state.bridge)?.request
    /**
     * 没有命令就**什么都不做**（尤其不要重投影）。
     *
     * ⚠️ 每次写投影都会触发 `onChange`，而 `onChange` 就是 `consume` —— 如果这里在
     * "没有命令"时也重投影，就形成"写 → 变更 → 再写"的自我触发循环。生产里靠"同值写入去重"
     * 才没有炸（2026-11-24 写测试时才发现：假替身不去重，测试直接挂死）。
     */
    if (request === undefined || request.op === '') return
    // 实验模式：直接把精力写成指定值。
    if (request.op === 'energy') {
      const value = Number(request.value)
      if (!Number.isFinite(value) || value < 0 || value > 100) {
        await refresh('精力要填 0–100 之间的数。')
        return
      }
      if (deps.writeEnergy === undefined) {
        await refresh('这一版不能直接改精力。')
        return
      }
      try {
        await deps.writeEnergy(Math.round(value))
        await refresh(`精力已直接写成 ${Math.round(value)}。`)
      } catch (error) {
        await refresh(`没改成（${error instanceof Error ? error.message : String(error)}）。`)
      }
      return
    }
    // 改"一天最多醒几次"：写的是套件配置（覆盖层里的 modules.evolution）。
    if (request.op === 'cap') {
      const value = Number(request.value)
      if (!Number.isInteger(value) || value < 0 || value > 24) {
        await refresh('次数上限要是 0–24 之间的整数。')
        return
      }
      try {
        await deps.writeSettings({ modules: { evolution: { maxWakesPerDay: value } } })
        await refresh(value === 0 ? '已改成 0：她不会自己醒了（只能手动叫）。' : `已改成一天最多 ${value} 次。`)
      } catch (error) {
        await refresh(`没改成（${error instanceof Error ? error.message : String(error)}）。`)
      }
      return
    }
    /**
     * 改"她的房间"：这里只写配置，真正的搬家由排程那一步做。
     *
     * 为什么不在这里直接开会话：开会话要牵动闹钟、收账卡片与状态落盘，那条路已经在
     * `arm` 里写好了（重启后也要走同一条）；这里再写一遍就成了两套并存的搬家逻辑。
     */
    if (request.op === 'room') {
      const text = request.value.trim()
      // 先拦形状问题（例如名字里带了斜杠）：写进配置再失败，她要等下次排程才知道。
      const problem = roomTextProblem(text)
      if (problem !== undefined) {
        await refresh(problem)
        return
      }
      try {
        await deps.writeSettings({ modules: { evolution: { room: text } } })
        await refresh(
          text === ''
            ? '已清空：她一空闲就搬回老位置（现在这间留在原地）。'
            : `已记下「${text}」：她一空闲就搬过去（旧会话留在原处；正在跟你说话时会等说完）。`,
        )
      } catch (error) {
        await refresh(`没改成（${error instanceof Error ? error.message : String(error)}）。`)
      }
      return
    }
    /**
     * 从她的候选队列里删掉一条。
     *
     * 执行权在宿主：这里只把"删哪一条"交出去，真正的读写归人格那边（`grow-queue.ts`）。
     */
    if (request.op === 'grow-drop') {
      const text = request.value
      if (deps.dropCandidate === undefined) {
        await refresh('这一版没有接上「删候选」的能力。')
        return
      }
      const outcome = await deps.dropCandidate(text).catch((error: unknown) => ({
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      }))
      await refresh(outcome.ok ? `从她的候选队列里删掉了「${text}」。` : `没删成：${outcome.reason ?? '未知原因'}`)
      return
    }
    if (request.op === 'read') {
      const name = request.value
      const item = await deps.readWork(name)
      if (item === undefined) {
        await refresh('这个文件读不到（可能太大，或者已经不在了）。')
        return
      }
      // 放进下一次投影；下发之后由 refresh 自己清掉，不会长期挂在文档里。
      pendingTransfer = { name, mime: item.mime, base64: item.base64, at: Date.now() }
      await refresh()
      return
    }
    if (request.op !== 'open' || request.value === '') {
      await refresh()
      return
    }
    const documents = deps.documents()
    const entry = readDiary(documents).find((item) => item.date === request.value)
    if (entry === undefined) {
      await refresh('那一天没有日记。')
      return
    }
    // 打开就是打开了：记下时刻并落盘（重启之后也算数）。
    if (entry.openedAt === '') {
      await appendDiary(documents, { ...entry, openedAt: new Date().toISOString() })
    }
    await refresh(`你翻开了 ${request.value} 那天写的日记。`)
  }

  ctx.effect(() => {
    const hooks = {
      setSource: () => {},
      validate: () => {},
      onChange: () => {
        void consume()
      },
    }
    const plane = fallbackSettings()
    if (plane === undefined) {
      log.error('自有数据面缺席：自进化工作台本次不可用（其余功能照常）。')
      return () => {}
    }
    plane.installSection(ctx, EVOLUTION_NAMESPACE, EvolutionDocSchema, emptyEvolutionDocument(), hooks)
    state.bridge = plane
    state.attached = true
    void refresh()
    return () => {
      state.bridge = undefined
      state.attached = false
    }
  })

  return {
    refresh: () => refresh(),
    notifyStoreReady: () => {
      void refresh()
    },
    get attached() {
      return state.attached
    },
  }
}
