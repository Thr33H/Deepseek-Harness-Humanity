/**
 * 两张卡的**数据形状**（宿主与浏览器共用的唯一真源）。
 *
 * 与 `constants.ts` 的分工：这里只放形状（interface / 联合类型），不放值。
 * @module humanity/persona/types
 */
import type { CardIssueCode, CharacterAxisKey } from './constants.js'

/** 一张卡里的一项固定字段。`custom` 区分原生字段与对方自己加的字段（身份卡不允许自定义）。 */
export interface CardField {
  key: string
  value: string
  custom: boolean
}

/** 一个小节及其条目（自然语言短文本，每项一行）。 */
export interface CardSection {
  title: string
  items: string[]
}

/** 身份卡的一个词条：键值对。 */
export interface CardEntry {
  key: string
  value: string
}

/**
 * 底色：只有对方能改的固定字段，加上"什么时候出生、什么时候封存"。
 *
 * `initializedAt` 空串 = 还没出生（第一次见面）。封存后 Agent 写不了这几项 ——
 * 唯一的例外是 `humanity_soul_profile`：它先在对话里问一句，对方点头才写。
 */
export interface FoundationCard {
  fields: CardField[]
  initializedAt: string
  sealedAt: string
}

/**
 * 性格的一根轴：**一个范围 + 此刻的值**。
 *
 * 底色决定"TA最多能变到哪儿"（`min`/`max` 是TA天生画出来的笼子），经历只能在笼子里推 `value`。
 * 没有笼子，一根轴被反复往一个方向推，跑一年就会漂成另一个人。
 */
export interface CharacterAxis {
  /** 这根轴能推到的最低点（0–1）。 */
  min: number
  /** 这根轴能推到的最高点（0–1）。 */
  max: number
  /** 此刻的值，恒在 `[min, max]` 内。 */
  value: number
  /** 为什么是这个范围 —— 初始化时TA自己的话。空的理由等于一个没有来历的设定。 */
  reason: string
}

/** 一根轴连同它的键。 */
export interface CharacterAxisEntry extends CharacterAxis {
  key: CharacterAxisKey
}

/**
 * 性格层。`derivedAt` 为空串 = **还没有性格**（未初始化）；这时文档里没有任何轴，
 * 校验不能因此判它"缺轴"。
 */
export interface CharacterLayer {
  /** 笼子的推导时刻（ISO 8601）。 */
  derivedAt: string
  axes: CharacterAxisEntry[]
  /**
   * 还没落地的性格累积（由情绪推动，满一天且够阈值才写进四根轴）。
   *
   * 存进文档而不是内存：门槛是"攒够 0.01 且隔 24 小时"，而真机一天重启十几次 ——
   * 放内存里等于永远攒不满，四根轴从早到晚一模一样（2026-11-24 查出来的）。
   */
  driftPending?: { axes: Record<string, number>; lastFlushAt: string }
}

/** **灵魂卡**：TA是谁。 */
export interface SoulDocument {
  schemaVersion: number
  foundation: FoundationCard
  /** 说话风格、行为边界（顺序与 `SOUL_SECTION_TITLES` 一致）。 */
  sections: CardSection[]
  character: CharacterLayer
}

/** **身份卡**：面前的人是谁。 */
export interface IdentityDocument {
  schemaVersion: number
  /** 名字、性别、生日（顺序与 `IDENTITY_CORE_KEYS` 一致；不允许自定义字段）。 */
  fields: CardField[]
  /** 称呼、关系、注意事项（顺序与 `IDENTITY_SECTION_TITLES` 一致）。 */
  sections: CardSection[]
  /** 词条：TA想到什么就加一条（职业、家人……）。 */
  entries: CardEntry[]
}

/** 谁在写。对方在工作台里的编辑是权威输入，Agent 的自动整理才受高风险约束。 */
export type WriteSource = 'user' | 'agent'

/** 问题的严重度：`rejected` 挡住写入，`warning` 只提示。 */
export type IssueSeverity = 'rejected' | 'warning'

/**
 * 结构化的校验结论。
 *
 * `code` 是机器可读的稳定标识（P-011：插件返回结构化原因，不输出生硬文案），
 * `path` 指向文档里的位置（带 `soul.` / `identity.` 前缀，一眼看出是哪张卡），
 * `message` 是给工作台中性渲染用的一句话。
 */
export interface CardIssue {
  code: CardIssueCode
  path: string
  severity: IssueSeverity
  message: string
}

/** 校验结论。`ok === false` 表示必须拒绝这次写入。 */
export interface CardValidation {
  ok: boolean
  issues: CardIssue[]
}

/** 校验的额外上下文。 */
export interface ValidateOptions {
  /**
   * 已经过对方在**对话里**确认（走审批/提问 seam）的 rejected 问题代码。
   * 命中的问题会**降级为 warning**（仍然出现在结论里，Agent 才能如实汇报"按你的确认删除了"），
   * 不在 {@link CONFIRMABLE_ISSUES} 白名单里的代码一律忽略。
   */
  confirmed?: readonly string[]
  /**
   * 允许"内容变少"（整节被清空）。
   *
   * 只有**空闲整理**用得到：它在后台跑，没有人可以问；删掉的东西照样进历史，
   * 而"搬走的条目必须在另一边落地"那条规则由整理器自己把关（见 `grow.ts`）。
   * 交互路径永远不许传它 —— 那样"删对方内容要问一句"就失效了。
   */
  allowLoss?: boolean
}
