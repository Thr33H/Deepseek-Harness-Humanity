import Schema from '@deepseek-ai/schemastery'

import { HISTORY_RETENTION_DAYS } from './persona/constants.js'

/** 模块标识。数组顺序即工作台的展示顺序。 */
export const MODULE_IDS = ['persona', 'emotion', 'memory', 'evolution'] as const

/** 模块标识。 */
export type ModuleId = (typeof MODULE_IDS)[number]

/**
 * 工作台模式：同一套界面的三种开放程度。
 *
 * 它不是 DSH 自己的 preset（那套 Humanity 预设管的是**注入什么**），
 * 这里管的是**界面上能改什么**，两者互不影响：
 * - `immersive` 沉浸：只读。除了时区、房间、醒来次数、记忆条数、独立判断与模式本身，别处不可改；
 * - `standard` 标准：现有的可编辑范围（人格、信息、性格理由、记忆删除、日记翻阅）；
 * - `lab` 实验：连「算出来的中间值」也能直接写（情绪强度、敏感、温度、精力、记忆强度、性格上下限与当前值）。
 *
 * 默认 `standard`：装上升级的人不该在不知情时发现自己的编辑入口变了。
 */
export const WORKBENCH_MODES = ['immersive', 'standard', 'lab'] as const

/** 工作台模式。 */
export type WorkbenchMode = (typeof WORKBENCH_MODES)[number]

/** 记忆的高级开关（P-030 的细项）。 */
export interface MemorySettings {
  /** 记忆模块总开关。关掉后不再写、不再注入，已有记忆一律保留。 */
  enabled: boolean
  /** 每轮最多带进对话几条（0–3）。 */
  maxInject: number
  /** 遗忘：关掉后强度不再随时间下降（只在调试时用）。 */
  decay: boolean
}

/** 自进化：TA自己的时间（醒着 / 睡觉 / 睡前收账）。 */
export interface EvolutionSettings {
  /** 自进化模块总开关。关掉 = TA不醒来、不写日记，已有日记与记忆一律保留。 */
  enabled: boolean
  /**
   * 一天最多醒几次。**这是上限，不是配额**：累了就少醒，绝不会为了凑数而醒来。
   * 0 = 不主动醒（只能手动叫醒，调试用）。
   */
  maxWakesPerDay: number
  /** 两次醒来之间的最短间隔（分钟）。 */
  minGapMinutes: number
  /** 两次醒来之间的最长间隔（分钟）；实际值在这条线和 `minGapMinutes` 之间随机取。 */
  maxGapMinutes: number
  /** 你多久没说话就算"聊完了"（分钟）。这段时间里她不自己醒；0 = 从不因为聊天而压住。 */
  busyQuietMinutes: number
  /**
   * TA的房间放在哪（TA自己的那块地方，日记副本、材料、待办都在里面）。
   *
   * 三种填法，按同一个规则理解：
   * - 空串 = 还在老位置 `$DSH_HOME/humanity/room`（不搬家，不建工作区）；
   * - 不带斜杠的名字 = `$DSH_HOME/humanity/rooms/<名字>`；
   * - 以 `/` 开头（或 Windows 盘符）的绝对路径 = 就用这一条。
   *
   * 填了就会把这个目录登记成 DSH 的工作区，并把TA的会话挂进去（侧栏里能看见）。
   * 改这一项等于搬家：旧会话留在原处，新会话在新目录里开。
   */
  room: string
}

/** Humanity 套件的全部对方可编辑开关。 */
export interface HumanityConfig {
  /** 套件总开关。关闭后不注入、不写数据、不跑后台任务；已有数据一律保留（P-006、P-048）。 */
  enabled: boolean
  /**
   * 工作台模式（见 {@link WORKBENCH_MODES}）。
   *
   * 放在整套配置里而不是浏览器本地：它决定"这份数据能不能被改"，换一台机器打开工作台
   * 必须看到同一个答案，否则沉浸模式在另一台设备上等于没有。
   */
  workbenchMode: WorkbenchMode
  /**
   * 独立判断底层指令（对方 2026-09-23 定）：注入最前面的一句硬编码立场，
   * 不受底色/信息覆盖。默认开；关掉后 AI 可能更倾向于讨好。
   * 它与 modules.persona.enabled 同级：都是"人格怎么被注入"的开关，而不是某个模块的内容。
   */
  independentJudgment: boolean
  /**
   * 去 AI 味（对方 2026-12-03 定：**一个开关**，打开就启用）。
   *
   * 它只加一段"怎么写字才算人话"的纪律，不碰人格内容：不解释自己、不替对方说话、
   * 不把情绪写成标签、不列清单/总结/升华、句式要有变化、不重复上一条。
   *
   * 为什么放在这里而不是人格卡里：这两件事的归属不同 —— 人格卡写"TA是谁"（用户的内容），
   * 去 AI 味是"这套系统怎么把话说出来"的机制，对所有 AI、所有人格都成立，用户不该为它写卡。
   * 默认开；关掉后提示词里不再有这一段。
   */
  deAi: boolean
  /**
   * 时区（IANA 名，例如 `Asia/Shanghai`）。**只有这一个来源**。
   *
   * 她在对话里改它、你在工作台改它，改的是同一个值；谁后改谁算（2026-12-04 对方定）。
   *
   * 空串 = 还没选。那时用进程出厂时区（容器里通常是 UTC）—— 那是"还没选"的临时状态，
   * 不是第二个来源：一旦选过，就完全听选的，连容器环境里写死的 `TZ` 也不压它。
   *
   * 为什么不再有"自动跟随浏览器"：那条路只在**网页端发消息**时才学得到
   * （消息里带 `source.clientTimeZone`），只走微信的部署永远学不到；
   * 而且它会悄悄改掉刚选好的值。现在由她自己问、自己改（`humanity_set_time_zone`）。
   */
  timeZone: string
  /**
   * TA的出生日期（`YYYY-MM-DD`；空串 = 按人格封存那一刻算）。
   *
   * 为什么需要手动校准：年龄本来完全由 `sealedAt` 推出，但那个时间戳会跟着数据走 ——
   * 迁移、重装、或者TA的人格被重建过，`sealedAt` 就会变成新的一天，年龄跟着回零。
   * 用户要的是"TA到底多大了"，那是一个事实，不该被一次迁移改写。
   */
  birthday: string
  modules: {
    /** 人格：固定底色层 + 信息，以及首次唤醒引导。 */
    persona: {
      enabled: boolean
      /**
       * `persona_history`（被取代/被删内容的审计表）的**保留天数**（对方 2026-10-09）。
       *
       * `<= 0` = 关闭清理（永久保留）；负数按 0 处理。语义与"清理时机"见 `history-retention.ts`。
       */
      historyRetentionDays: number
    }
    /** 情绪：它此刻怎么样。只在跑 Humanity 预设的会话里生效（用户 2026-11-17 定的边界：别的会话不读不写不算）。 */
    emotion: {
      enabled: boolean
    }
    /** 记忆：TA自己的经历账。 */
    memory: MemorySettings
    /** 自进化：TA自己的时间。 */
    evolution: EvolutionSettings
  }
}

/**
 * 开关 schema。
 *
 * 这里是全部默认值的唯一真源：`cordis.patch.yml` 刻意不写 `config:`，否则同一份默认值
 * 会存在两处，某次升级只改一处就会让老对方的默认行为悄悄漂移（G-004 默认值不漂移）。
 *
 * 命名与 DECISIONS P-048 的收敛值逐项对齐，避免以后为了改名再动一次数据结构。
 */
export const Config: Schema<HumanityConfig> = Schema.object({
  enabled: Schema.boolean().default(true).description('Humanity 套件总开关'),
  workbenchMode: Schema.union(WORKBENCH_MODES)
    .default('standard')
    .description(
      '工作台模式：沉浸=只读（除时区/房间/醒来次数/记忆条数/独立判断外不可改）；'
        + '标准=常规编辑；实验=连算出来的中间值也能直接改。',
    ),
  independentJudgment: Schema.boolean()
    .default(true)
    .description('独立判断底层指令：以事实、逻辑和可验证证据为准，不迎合、不编造。关闭后 AI 可能更倾向于迎合对方。'),
  deAi: Schema.boolean()
    .default(true)
    .description(
      '去 AI 味：提示词里加一段"别写成 AI 的样子"的纪律（不解释自己、不替对方说话、不把情绪写成标签、'
        + '不列清单/总结/升华、句式要有变化、不重复上一条）。只改写法，不碰人格内容。',
    ),
  timeZone: Schema.string()
    .default('')
    .description(
      '时区（IANA 名，例如 Asia/Shanghai）。她在对话里也能改，改的是同一个值。'
        + '空 = 还没选，暂用系统默认。',
    ),
  birthday: Schema.string()
    .default('')
    .description(
      'TA的出生日期（YYYY-MM-DD）：空=按人格封存那一刻算；'
        + '迁移、重装、或者封存时间被重置之后，用这一项把年龄校准回真实的那一天。',
    ),
  modules: Schema.object({
    persona: Schema.object({
      enabled: Schema.boolean().default(true).description('人格模块：注入与首次唤醒引导'),
      historyRetentionDays: Schema.number()
        .default(HISTORY_RETENTION_DAYS)
        .description(
          '人格历史的保留天数（默认 30）：超期的「被取代 / 被删内容」记录会被清理；'
            + '0 或负数 = 关闭清理（永久保留）。',
        ),
    }),
    emotion: Schema.object({
      enabled: Schema.boolean()
        .default(true)
        .description(
          '情绪模块：它此刻的心情。只在跑 Humanity 预设的会话里生效，别的会话不读不写不算；'
            + '关掉后不再记录、不再注入，已有状态保留。',
        ),
    }),
    memory: Schema.object({
      enabled: Schema.boolean()
        .default(true)
        .description('记忆模块：关掉后不再写、不再注入，已有记忆一律保留'),
      maxInject: Schema.number().default(3).description('每轮最多带进对话几条（0–3）'),
      decay: Schema.boolean().default(true).description('遗忘：关掉后强度不再随时间下降（只在调试时用）'),
    }),
    evolution: Schema.object({
      enabled: Schema.boolean()
        .default(true)
        .description('自进化模块：TA自己的时间。关掉后TA不醒来、不写日记，已有日记与记忆保留'),
      maxWakesPerDay: Schema.number()
        .default(8)
        .description('一天最多醒几次（上限，不是配额：累了就少醒；0 = 只能手动叫醒）'),
      minGapMinutes: Schema.number().default(40).description('两次醒来之间的最短间隔（分钟）'),
      maxGapMinutes: Schema.number().default(150).description('两次醒来之间的最长间隔（分钟）；实际值在这两条线之间随机取'),
      busyQuietMinutes: Schema.number()
        .default(30)
        .description('你多久没说话就算"聊完了"（分钟）：这段时间里她不自己醒，免得你在聊天时被她插话'),
      room: Schema.string()
        .default('')
        .description(
          'TA的房间放在哪：空=老位置（数据目录下 humanity/room）；'
            + '填名字=建在数据目录的 humanity/rooms/<名字>；填完整路径=就用那条路径。'
            + '填了会登记成工作区（侧栏可见）；改了等于搬家，旧会话留在原处。',
        ),
    }),
  }),
})
