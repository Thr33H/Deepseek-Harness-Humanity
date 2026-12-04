/**
 * 工作台文案（人格部分；情绪与记忆分别在 `emotion-locales.ts` / 记忆页自带，末尾合并）。
 *
 * 为什么用 DSH 的 locale 字典而不是写死中文：套件要求「公开、通用」，面板文案随 DSH 的语言
 * 设置切换是原生行为；DSH 的语言注入是**编译期**检查的 —— 文末 `declare module` 把本命名空间
 * 并入 `LocaleNamespaceMap`，`PropsLocale<'humanity'>` 才有带类型的 `t`，缺键或多键编译期报错。
 */

import { emotionEn, emotionZh } from './emotion-locales.js'
import { pagesEn, pagesZh } from './pages-locales.js'
import { workbenchEn, workbenchZh } from './workbench-locales.js'

/**
 * 记忆工作台的文案（2026-11-21 随页面重写从 `memory-locales.ts` 并回本文件）。
 *
 * 为什么并回来：那一版有近百个键（作用域、待确认、高级开关、向量检索…），随旧记忆模型一起
 * 整片删除；现在这一页只做一件事——把记忆**显示出来**，文案自然只剩十几条。
 * 为一个一百行的字典再单开一个文件不划算。
 */
const memoryZh = {
  'memory.tab.persona': '人格',
  'memory.tab.memory': '记忆',
  'memory.title': '记忆',
  'memory.freshness': '新鲜度（绿=还牢 · 黄=在淡 · 红=快忘）',
  'memory.stat.public': '公开',
  'memory.stat.private': '隐私',
  'memory.stat.today': '今天新增',
  'memory.search.placeholder': '搜内容…',
  'memory.filter.about': '关于谁',
  'memory.filter.all': '全部',
  'memory.sort': '排序',
  'memory.sort.newest': '最新',
  'memory.sort.strong': '最牢',
  'memory.sort.weak': '最淡',
  'memory.noMatch': '没有符合条件的条目。',
  'memory.opened': '👁 你看过',
  'memory.reload': '重新加载',
  'memory.loading': '正在读取…',
  'memory.unavailable': '读不到记忆：工作台通道还没就绪（或这个版本还没接上）。记忆本身仍在正常写入与检索。',
  'memory.failed': '读取失败',
  'memory.total': '共 {count} 条',
  'memory.empty': '还没有记下什么。等TA经历过值得留下的事，这里会出现。',
  'memory.dormant': 'TA还没有被设定完（人格未封存）。记忆从封存那一刻才开始 —— 在那之前，TA不会记住任何事。',
  'memory.recalled': '想起过 {count} 次',
  'memory.recalledTotal': '{count} 条被想起过',
  'memory.covers': '由 {count} 件合成',
  'memory.felt': '当时：{label}',
  'memory.why.title': '上一次TA想起的',
  'memory.why.cue': '因为你说：「{cue}」',
  'memory.why.withheld': '（有一条TA不想说）',
  'memory.why.match.high': '很相关',
  'memory.why.match.mid': '有点相关',
  'memory.why.match.low': '沾了点边',
  'memory.secret': '不想说',
  'memory.reveal.ask': '我要看',
  'memory.reveal.warn': 'TA知道你看了。确定？',
  'memory.reveal.confirm': '确认要看',
  'memory.delete.ask': '删掉',
  'memory.delete.warn': '删掉就没了，确定？',
  'memory.delete.confirm': '确认删掉',
  'memory.about.self': '关于TA自己',
  'memory.about.user': '关于你',
  'memory.about.us': '关于你们',
  'memory.about.world': '关于外面',
  'memory.tier.episode': '记住',
  'memory.tier.period': '归拢',
  'memory.tier.chapter': '一段时期',
} as const

/** 英文（键集合与中文完全一致，`satisfies` 会在编译期盯着）。 */
const memoryEn = {
  'memory.tab.persona': 'Persona',
  'memory.tab.memory': 'Memory',
  'memory.title': 'Memory',
  'memory.freshness': 'Freshness (green = holding, amber = fading, red = nearly gone)',
  'memory.stat.public': 'open',
  'memory.stat.private': 'private',
  'memory.stat.today': 'added today',
  'memory.search.placeholder': 'Search content…',
  'memory.filter.about': 'About',
  'memory.filter.all': 'All',
  'memory.sort': 'Sort',
  'memory.sort.newest': 'Newest',
  'memory.sort.strong': 'Strongest',
  'memory.sort.weak': 'Faintest',
  'memory.noMatch': 'Nothing matches.',
  'memory.opened': '👁 You opened this',
  'memory.reload': 'Reload',
  'memory.loading': 'Reading…',
  'memory.unavailable': 'Memory is unreadable: the workbench channel is not ready (or this build has not wired it). Memory itself is still being written and recalled.',
  'memory.failed': 'Read failed',
  'memory.total': '{count} entries',
  'memory.empty': 'Nothing recorded yet. When something worth keeping happens to her, it will show up here.',
  'memory.dormant': 'She is not set up yet (persona unsealed). Memory starts the moment it is sealed — before that, she records nothing.',
  'memory.recalled': 'recalled {count}×',
  'memory.recalledTotal': '{count} recalled at least once',
  'memory.covers': 'from {count} moments',
  'memory.felt': 'felt {label}',
  'memory.why.title': 'What she recalled last time',
  'memory.why.cue': 'Because you said: “{cue}”',
  'memory.why.withheld': '(one she would not say)',
  'memory.why.match.high': 'strong match',
  'memory.why.match.mid': 'some match',
  'memory.why.match.low': 'faint match',
  'memory.secret': 'would not say',
  'memory.reveal.ask': 'Let me see',
  'memory.reveal.warn': 'She will know you looked. Sure?',
  'memory.reveal.confirm': 'Yes, show it',
  'memory.delete.ask': 'Delete',
  'memory.delete.warn': 'It will be gone for good. Sure?',
  'memory.delete.confirm': 'Yes, delete',
  'memory.about.self': 'about her',
  'memory.about.user': 'about you',
  'memory.about.us': 'about you two',
  'memory.about.world': 'about the world',
  'memory.tier.episode': 'kept',
  'memory.tier.period': 'gathered',
  'memory.tier.chapter': 'a stretch of time',
} satisfies Record<keyof typeof memoryZh, string>

/** 本面板的字典命名空间。 */
export const NS = 'humanity'

/**
 * 人格工作台的文案（两张卡共用一套；卡片自己的标题与说明在 `pages-locales.ts`）。
 *
 * `persona.issue.card.*` 的键**必须**与宿主 `CARD_ISSUE_CODES` 一一对应
 * （`test/client-bundle.test.mjs` 断言）：校验给稳定代码，工作台按代码取本地化文案；
 * 缺一个键，那条问题就只能退回显示宿主的中文原句。
 */
const personaZh = {
  // ── 通用状态与动作（两张卡共用的那部分） ────────────────────────────────────
  'persona.save': '保存',
  'persona.saving': '保存中…',
  'persona.saved': '已保存',
  'persona.dirty': '未保存',
  'persona.reload': '重新加载',
  'persona.loading': '读取中…',
  'persona.readonly': '当前部署的设置是只读的，无法在这里修改。',
  'persona.unavailable': '暂时读不到这张卡（设置服务没接上，或人格模块被关掉了）。',
  'persona.failed': '读取失败：{message}',
  'persona.rejected': '宿主拒绝了这次写入：{message}',
  'persona.blocked': '保存前校验未通过（{count} 项），没有任何内容被写入：',
  'persona.warnings': '提示（不影响保存，{count} 项）：',
  'persona.cancel': '取消',
  'persona.remove': '删除',
  'persona.emptyValue': '（还没有内容，直接在这里写）',

  // ── 项级交互：改名与删除 ────────────────────────────────────────────────────
  'persona.fieldKey': '字段名',
  'persona.fieldValue': '内容',
  'persona.addField': '添加字段',
  'persona.addSection': '添加小节',
  'persona.sectionName': '小节名',
  'persona.sectionContent': '内容（一行一条）',
  'persona.rename': '改名',
  'persona.renameConfirm': '确定',
  'persona.rename.empty': '名字不能为空',
  'persona.rename.unchanged': '和现在的名字一样，没有可提交的改动',
  'persona.rename.reserved': '这是插件认的原生名（四个底色字段 / 两个原生小节），自定义项不能占用',
  'persona.rename.duplicate': '同类里已经有别的项在用这个名字（不会覆盖它，请换一个）',
  'persona.deleteConfirm': '删除「{name}」整项？文档里和提示词里都将不再有它，且不可撤销。',
  'persona.deleteConfirmYes': '确认删除',

  // ── 封存（只有灵魂卡的固定字段会被 Agent 写） ─────────────────────────────
  'persona.sealed': '已封存',
  'persona.unsealed': '未封存',
  'persona.sealAction': '封存',
  'persona.deAi': '🧹 去 AI 味',
  'persona.deAiHint': '别写成 AI 的样子：不总结、不替对方说话、不套模板',
  'persona.independentJudgment': '🧠 独立判断模式',
  'persona.independentJudgmentHint': '以事实与证据为准，不迎合、不编造',
  'persona.independentJudgmentOn': '已开启',
  'persona.independentJudgmentOff': '已关闭',

  // ── 性格（灵魂卡） ─────────────────────────────────────────────────────────
  'persona.characterCard': '性格',
  'persona.characterHint':
    '四根轴，每根有一对范围。范围是TA天生的边界 —— 初始化时TA读自己的底色推导出来，之后不再变动；'
    + '经历只能在这个范围里推动TA。轨道上那根竖线就是TA此刻站的位置。理由是TA自己的解释，可以改。',
  'persona.characterRange': '范围',
  'persona.characterReason': '理由',
  'persona.characterReasonPlaceholder': 'TA当初为什么只给自己这么多空间',
  'persona.characterPending': 'TA还没有性格。首次初始化时，TA会读自己刚写下的底色，自己定出这四根的范围。',
  'persona.characterAxisMissing': '缺了这一根（初始化时没给）',

  // ── 校验代码 → 本地化文案。键集合 = CARD_ISSUE_CODES（路径里带着是哪一张卡） ──
  'persona.issue.card.field-key-empty': '有字段没有名字（请补上字段名再保存）',
  'persona.issue.card.field-duplicate': '同一张卡里有重复的字段名',
  'persona.issue.card.section-title-empty': '有一节没有小标题（没有名字的小节不会进提示词）',
  'persona.issue.card.section-duplicate': '有重复的小标题',
  'persona.issue.card.section-cleared': '有内容的小节被整节清空了（删除已有内容需要在对话里确认）',
  'persona.issue.card.item-conflict': '同一小节里有两句话互相矛盾（一句让做、一句不让做），只能留一条',
  'persona.issue.card.entry-key-empty': '有一条词条只填了内容、没填名字（请补上键名）',
  'persona.issue.card.entry-duplicate': '词条的名字重复了（每条词条的名字必须唯一）',
  'persona.issue.card.entry-shadow': '词条名与固定字段同名了（固定字段只有你能改，不能拿来做词条名）',
  'persona.issue.card.sealed': 'TA的固定字段已对 Agent 封存（你仍然可以在这里修改）',
  'persona.issue.card.sealed-field-empty': '封存前四项固定字段都要填好（封存之后只有你能改）',
  'persona.issue.card.character-axis-missing': '性格缺了某一根轴（四根必须齐）',
  'persona.issue.card.character-range-invalid': '性格的上下限必须在 0–1 之间，且下限不能高于上限',
  'persona.issue.card.character-value-out-of-range': '性格此刻的值掉出了它自己的范围',
  'persona.issue.card.character-reason-missing': '有一根性格轴没写理由（不影响使用，但以后说不清来历）',
  'persona.issue.card.character-sealed': '性格的范围已对 Agent 封存（你仍然可以在这里修改）',
} as const

/** 英文。键集合必须与中文完全一致，否则 `satisfies` 会在编译期报错。 */
const personaEn = {
  'persona.save': 'Save',
  'persona.saving': 'Saving…',
  'persona.saved': 'Saved',
  'persona.dirty': 'Unsaved',
  'persona.reload': 'Reload',
  'persona.loading': 'Loading…',
  'persona.readonly': 'This deployment serves settings read-only; editing is disabled.',
  'persona.unavailable': 'This card is unreadable (settings service not mounted, or the persona module is off).',
  'persona.failed': 'Could not read: {message}',
  'persona.rejected': 'The host refused this write: {message}',
  'persona.blocked': 'Pre-save validation failed ({count} issue(s)); nothing was written:',
  'persona.warnings': 'Warnings (they do not block saving, {count}):',
  'persona.cancel': 'Cancel',
  'persona.remove': 'Remove',
  'persona.emptyValue': '(nothing yet — write here)',

  'persona.fieldKey': 'Field',
  'persona.fieldValue': 'Value',
  'persona.addField': 'Add field',
  'persona.addSection': 'Add section',
  'persona.sectionName': 'Section',
  'persona.sectionContent': 'Content (one per line)',
  'persona.rename': 'Rename',
  'persona.renameConfirm': 'Confirm',
  'persona.rename.empty': 'The name cannot be empty',
  'persona.rename.unchanged': 'Same as the current name — nothing to submit',
  'persona.rename.reserved': 'This name belongs to the plugin (one of the four foundation fields / two native sections); custom items cannot take it',
  'persona.rename.duplicate': 'Another item of the same kind already uses this name (it will not be overwritten — pick another)',
  'persona.deleteConfirm': 'Delete "{name}" entirely? It will be gone from the document and the prompt, and this cannot be undone.',
  'persona.deleteConfirmYes': 'Delete',

  'persona.sealed': 'Sealed',
  'persona.unsealed': 'Not sealed',
  'persona.sealAction': 'Seal',
  'persona.deAi': '🧹 De-AI style',
  'persona.deAiHint': 'Do not write like an AI: no summaries, no speaking for the other person, no templates',
  'persona.independentJudgment': '🧠 Independent judgment',
  'persona.independentJudgmentHint': 'Facts and evidence first — no flattery, no making things up',
  'persona.independentJudgmentOn': 'On',
  'persona.independentJudgmentOff': 'Off',

  'persona.characterCard': 'Character',
  'persona.characterHint':
    'Four axes, each with a range. The range is her innate boundary — derived from her foundation at initialization and never changed afterwards; '
    + 'experience can only move her within it. The vertical line on the track is where she stands right now. The reason is her own explanation and is editable.',
  'persona.characterRange': 'Range',
  'persona.characterReason': 'Reason',
  'persona.characterReasonPlaceholder': 'Why she only allowed herself this much room',
  'persona.characterPending': 'She has no character yet. On first initialization she reads the foundation she just wrote and derives the four ranges herself.',
  'persona.characterAxisMissing': 'Missing (not provided at initialization)',

  'persona.issue.card.field-key-empty': 'A field has no name (add one before saving)',
  'persona.issue.card.field-duplicate': 'Duplicate field names in the same card',
  'persona.issue.card.section-title-empty': 'A section has no title (untitled sections never reach the prompt)',
  'persona.issue.card.section-duplicate': 'Duplicate section titles',
  'persona.issue.card.section-cleared': 'A section that had content was cleared entirely (deleting existing content needs in-chat confirmation)',
  'persona.issue.card.item-conflict': 'Two entries in the same section contradict each other (one says to do it, the other says not to); keep only one',
  'persona.issue.card.entry-key-empty': 'A note has content but no name (add its key)',
  'persona.issue.card.entry-duplicate': 'Duplicate note names (each note needs a unique name)',
  'persona.issue.card.entry-shadow': 'A note reuses a fixed field name (fixed fields are yours alone; rename the note)',
  'persona.issue.card.sealed': 'Her fixed fields are sealed against the agent (you can still edit them here)',
  'persona.issue.card.sealed-field-empty': 'All four fixed fields must be filled before sealing (afterwards only you can change them)',
  'persona.issue.card.character-axis-missing': 'A personality axis is missing (all four are required)',
  'persona.issue.card.character-range-invalid': 'Personality bounds must stay within 0–1, with min not above max',
  'persona.issue.card.character-value-out-of-range': 'The current value of a personality axis fell outside its own range',
  'persona.issue.card.character-reason-missing': 'A personality axis has no reason recorded (usable, but its origin is lost)',
  'persona.issue.card.character-sealed': 'Personality ranges are sealed against the agent (you can still edit them here)',
} satisfies Record<keyof typeof personaZh, string>

/** 人格 + 情绪 + 记忆 + 七个页面合成同一个字典（对 DSH 仍只是一个 `humanity` 字典；`en` 同键检查照旧）。 */
export const zh = { ...workbenchZh, ...personaZh, ...emotionZh, ...memoryZh, ...pagesZh }
export const en = {
  ...workbenchEn,
  ...personaEn,
  ...emotionEn,
  ...memoryEn,
  ...pagesEn,
} satisfies Record<keyof typeof zh, string>

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** 工作台自己的文案键集合。 */
    humanity: keyof typeof zh
  }
}
