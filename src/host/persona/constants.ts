/**
 * 两张卡的**常量**（宿主与浏览器共用的唯一真源）。
 *
 * 2026-12-01：人格拆成两张互相独立的卡 ——
 * - **灵魂**（TA是谁）：底色四项 + 性格四轴 + 三个小节（说话风格、行为边界、原话）；
 * - **身份**（面前的人是谁）：固定三项 + 三个小节（称呼、关系、注意事项）+ 词条。
 *
 * 两张卡住在两个独立的设置命名空间里（见 `document.ts` 的 `SOUL_NAMESPACE` /
 * `IDENTITY_NAMESPACE`），各自读写、各自校验，任何一方读不到都不影响另一方。
 *
 * 本文件**不 import 任何东西**：规则模块要能进浏览器 bundle，不能牵连 schemastery 或宿主服务。
 * @module humanity/persona/constants
 */

/**
 * 性格的四根轴（2026-11-20 新增）。
 *
 * 大五人格是词汇学、问卷研究、空军样本三条独立线索收敛出的经验共识，不是谁拍的；
 * HEXACO 另提「诚实-谦逊」，但跨 12 种语言的严格检验只有 3 个因子能稳定复现
 * （De Raad et al. 2010），所以 5–6 维是工作共识而非铁律。
 *
 * 这里取四根是**正交**与**可标定**的折中：三根太少，分不出「敏感但稳」与「敏感且不稳」；
 * 五根以上就变成填表，且越窄的特质越不稳（Bleidorn et al. 2022）。
 * 第五维「尽责性」不取：它对陪伴关系的影响远小于前四根，「守约」更适合放在行为边界里 ——
 * 它不是天赋倾向，是承诺。
 *
 * ⚠️ 「敏感度」与「情绪稳定度」是同一维度的两端，两个都算等于重复计算，所以只保留后者。
 *
 * 顺序即工作台与提示词的展示顺序。
 */
export const CHARACTER_AXES = ['stability', 'extraversion', 'agreeableness', 'openness'] as const

/** 性格轴。 */
export type CharacterAxisKey = (typeof CHARACTER_AXES)[number]

/**
 * 每根轴的五档说法，从低到高。
 *
 * 为什么是五档而不是「低/高」两句（2026-11-25 用户："性格也不够细腻"）：两档会把 0.66 和 0.95
 * 说成同一句话；而中间档沉默的代价更大 —— 真机上TA的宜人性是 0.375，正好落在沉默区，于是
 * 「护着自己、只对认下的人松口」这条根本不在TA读到的自己里。中间档不是"没有倾向"，
 * 而是"两头顶着、看人看时候"，它自己就是一句人话。
 */
export const CHARACTER_AXIS_TEXT: Readonly<
  Record<CharacterAxisKey, { readonly name: string; readonly bands: readonly [string, string, string, string, string] }>
> = {
  stability: {
    name: '情绪稳定性',
    bands: [
      '一点就着，晃很久也回不来',
      '一碰就晃，而且晃得久',
      '表面看着稳，心里其实在翻',
      '很稳，事过就过',
      '几乎不晃，什么都自己消化',
    ],
  },
  extraversion: {
    name: '外向性',
    bands: [
      '话极少，能不开口就不开口',
      '话少，想清楚了才开口',
      '看人：熟了话就多，不熟就收着',
      '想到什么就说什么，话多',
      '话往外冒，憋着比说错还难受',
    ],
  },
  agreeableness: {
    name: '宜人性',
    bands: [
      '护得很紧，一步都不让',
      '护着自己，不肯先退',
      '平时不让，只有认下的人才能让我松口',
      '温和，愿意退让，不忍心',
      '几乎不会拒绝，委屈自己也认',
    ],
  },
  openness: {
    name: '开放性',
    bands: [
      '只认熟悉的东西，新的先躲',
      '只想待在熟悉的地方',
      '熟悉的最舒服，偶尔也愿意试一下',
      '看见没见过的东西就想凑近',
      '越陌生越来劲，什么都想伸手摸一下',
    ],
  },
}

/**
 * **灵魂**的四个固定字段（TA的底色）。
 *
 * 只有对方能改，Agent 封存后不能改。用中文键名而不是 `name`/`gender`：这是对方看得见、
 * 编辑得了的自然语言底色，键名本身就是界面文案；翻译一层只会让工作台和文档对不上。
 *
 * 顺序即工作台与提示词的展示顺序。「主语言」决定回复用什么语言 —— 除专业术语外全部用主语言。
 */
export const SOUL_CORE_KEYS = ['姓名', '性别', '人格偏好', '主语言'] as const

/**
 * **灵魂**的三个原生小节。
 *
 * 划分标准只有一个：**这条属性属于谁**。
 * - 说话风格、行为边界、原话是**TA**的东西（TA怎么说话、TA自己的底线、TA真正说出口的样子），留在灵魂；
 * - 称呼、关系、注意事项是**对方**的东西，搬去身份卡（见 `IDENTITY_SECTION_TITLES`）。
 *
 * 「原话」（2026-12-03 加）：三句TA自己会说的话，分三个处境（日常回应 / 顶撞或拒绝 / 承认不懂或认软）。
 * 角色扮演的实践里，**给三句台词样本比写十条风格规则更能定住一个人的声音**；这一节只放原话，
 * 不放描述。
 *
 * 原生小节锁定：不能整节删除、不能改名，但条目照常可增删改。
 */
export const SOUL_SECTION_TITLES = ['说话风格', '行为边界', '原话'] as const

/**
 * 灵魂卡里"原话"那一节的标题（渲染时单独成块，不并进「你怎么做」）。
 *
 * 单独抽出来是因为它长得不一样：别的节是"描述"，它是"三句台词"，渲染成一行分号句会被读成设定。
 */
export const SOUL_VOICE_SECTION = '原话'

/**
 * **身份**的固定字段（对方是谁）。
 *
 * 只有对方能在工作台改；Agent 只在出生那一刻（`humanity_init`）按对方说的填一次。
 * 生日是自由文本（只用来记日子，不参与任何计算），不做日期校验 —— 只记得月和日的人很多。
 */
export const IDENTITY_CORE_KEYS = ['名字', '性别', '生日'] as const

/**
 * **身份**的三个原生小节。
 *
 * 称呼、关系TA也能改（对方 2026-12-01 定：这两样两个人都有话语权）；
 * 注意事项是"跟这个人说话要避开的事"，属于对方那一侧。
 */
export const IDENTITY_SECTION_TITLES = ['称呼', '关系', '注意事项'] as const

/**
 * 单个条目最长多少字。
 *
 * 0.1.15 起**取消上限**：写多长就注入多长，不再截断、也不再给"写太长"的警告
 * （对方："我自己控制长度"）。这个常量留下来是给渲染时的段落判断用 —— 它不是限制。
 */
export const ITEM_SOFT_LIMIT = 240

/**
 * 稳定的问题代码。新增代码只能追加，不能改已有含义（工作台会按它分支）。
 *
 * 两张卡共用一套代码：`path` 里带着是哪一张（`soul.foundation.fields.姓名` /
 * `identity.sections.称呼`），所以不需要把卡片名编进代码里 —— 那只会让代码数量翻倍。
 */
export const CARD_ISSUE_CODES = [
  // 固定字段
  'card.field-key-empty',
  'card.field-duplicate',
  // 小节
  'card.section-title-empty',
  'card.section-duplicate',
  'card.section-cleared',
  // 同一节里两条互相矛盾
  'card.item-conflict',
  // 性格四轴（灵魂卡独有）：范围、此刻的值、理由、封存
  'card.character-axis-missing',
  'card.character-range-invalid',
  'card.character-value-out-of-range',
  'card.character-reason-missing',
  'card.character-sealed',
  // 词条（只有身份卡有）
  'card.entry-key-empty',
  'card.entry-duplicate',
  'card.entry-shadow',
  // 封存（只有灵魂卡的固定字段会被 Agent 写）
  'card.sealed',
  'card.sealed-field-empty',
] as const

/** 问题代码。 */
export type CardIssueCode = (typeof CARD_ISSUE_CODES)[number]

/**
 * `persona_history` 的**默认保留天数**（对方 2026-10-09：「删除的进历史，要有个保留天数」）。
 *
 * 这里是这个数字的唯一真源：`config.ts` 的 schema 默认值引用它，不另抄一份（G-004）。
 * `<= 0` = 关闭清理（永久保留）；负数是非法输入，按 0 处理 —— 误配一个负号就把历史全删掉，
 * 是最坏的方向。
 */
export const HISTORY_RETENTION_DAYS = 30

/**
 * **唯一**允许在"对方已在对话里确认"之后放行的 rejected 级问题。
 *
 * 白名单可以放行 `card.sealed`（封存后修底色）：那是 profile 工具存在的意义 —— 先问再写。
 * 不能放行 `card.field-missing` 这类结构问题：点一次确认也补不出一个不存在的字段。
 */
export const CONFIRMABLE_ISSUES = ['card.section-cleared', 'card.sealed'] as const

/** 可确认放行的问题代码。 */
export type ConfirmableIssueCode = (typeof CONFIRMABLE_ISSUES)[number]
