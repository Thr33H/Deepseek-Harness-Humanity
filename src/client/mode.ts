/**
 * 工作台模式 → 界面能改什么。
 *
 * ### 为什么是"一张表"而不是三套页面
 *
 * 三种模式的差别**只在开放程度**，不在内容与版式：沉浸能看到的东西和标准一样多，只是不能改；
 * 实验也只多出几个能直接写的中间值。若做成三套页面，同一份内容会有三份实现，
 * 改一处要改三处，迟早分叉。所以界面只有一套，每个可编辑点问一句 `can(...)`。
 *
 * ### 表为什么长这样
 *
 * 键是**动作**（"能不能改底色的值"），不是**控件**。控件会改版，动作不会；
 * 按动作命名，页面换版式时这张表不用动。
 *
 * 沉浸模式的白名单来自对方 2026-11-29 的裁定：时区、房间、醒来次数、记忆条数、独立判断
 * —— 都是"无关紧要、改了也不会伤到她"的那一类；另加**模式本身**，否则切进沉浸就出不来。
 * @module deepseek-harness-humanity/client/mode
 */
import type { WorkbenchMode } from '../host/config.js'

/** 模式标识（与宿主那份是同一个类型：值写错编译期就过不去）。 */
export type { WorkbenchMode }

/** 界面自己认识的三种模式（顺序即显示顺序）。 */
export const MODES: readonly WorkbenchMode[] = ['immersive', 'standard', 'lab']

/** 一个模式允许的动作集合。 */
export interface ModePolicy {
  /** 改人格底色（她是谁：姓名 / 性别 / 人格偏好 / 主语言 与自定义字段）。 */
  identityEdit: boolean
  /** 改信息（怎么和她相处：称呼 / 说话风格 / 行为边界 / 关系 与自定义小节）。 */
  mutableEdit: boolean
  /** 点「封存」。 */
  seal: boolean
  /** 改性格轴的**理由**。 */
  characterReason: boolean
  /** 改性格轴的**上下限范围**。 */
  characterRange: boolean
  /** 直接写性格轴的**当前值**。 */
  characterValue: boolean
  /** 删掉一条记忆。 */
  memoryDelete: boolean
  /** 越过隐私门槛看一条她不想说的记忆。 */
  memoryReveal: boolean
  /** 翻开某天的日记（不可逆）。 */
  diaryOpen: boolean
  /** 从她"自己整理"的候选队列里丢掉一条。 */
  growDrop: boolean
  /** 直接写"算出来的中间值"（情绪强度 / 敏感 / 关系温度 / 精力 / 记忆强度）。 */
  stateValues: boolean
  /** 改模块开关（人格 / 情绪 / 记忆 / 自主）。 */
  moduleSwitch: boolean
  /** 改时区（自动跟随 / 固定）。 */
  timeZone: boolean
  /** 改她的房间位置。 */
  room: boolean
  /** 改一天最多醒几次。 */
  wakes: boolean
  /** 改每轮记忆带进对话几条。 */
  memoryInject: boolean
  /** 拨独立判断开关。 */
  independentJudgment: boolean
  /** 改其余高级项（历史保留天数、记忆衰减、醒来间隔）。 */
  advanced: boolean
  /** 切换模式本身。**任何模式下都必须可写**：全锁的话切进去就出不来。 */
  switchMode: boolean
}

/** 把没写的动作补成"不可改"，只把要放开的写出来。 */
function policy(open: Partial<ModePolicy>): ModePolicy {
  const closed: ModePolicy = {
    identityEdit: false,
    mutableEdit: false,
    seal: false,
    characterReason: false,
    characterRange: false,
    characterValue: false,
    memoryDelete: false,
    memoryReveal: false,
    diaryOpen: false,
    growDrop: false,
    stateValues: false,
    moduleSwitch: false,
    timeZone: false,
    room: false,
    wakes: false,
    memoryInject: false,
    independentJudgment: false,
    advanced: false,
    switchMode: true,
  }
  return { ...closed, ...open }
}

/** 三种模式各自放开到哪儿。 */
const POLICIES: Readonly<Record<WorkbenchMode, ModePolicy>> = {
  /** 沉浸：只读，只留一份白名单。 */
  immersive: policy({
    timeZone: true,
    room: true,
    wakes: true,
    memoryInject: true,
    independentJudgment: true,
  }),
  /** 标准：与 0.9.x 的可编辑范围一致（性格只能改理由，记忆能删能看，日记能翻）。 */
  standard: policy({
    identityEdit: true,
    mutableEdit: true,
    seal: true,
    characterReason: true,
    memoryDelete: true,
    memoryReveal: true,
    diaryOpen: true,
    growDrop: true,
    moduleSwitch: true,
    timeZone: true,
    room: true,
    wakes: true,
    memoryInject: true,
    independentJudgment: true,
    advanced: true,
  }),
  /** 实验：在标准之上，连算出来的中间值也能直接写。 */
  lab: policy({
    identityEdit: true,
    mutableEdit: true,
    seal: true,
    characterReason: true,
    characterRange: true,
    characterValue: true,
    memoryDelete: true,
    memoryReveal: true,
    diaryOpen: true,
    growDrop: true,
    stateValues: true,
    moduleSwitch: true,
    timeZone: true,
    room: true,
    wakes: true,
    memoryInject: true,
    independentJudgment: true,
    advanced: true,
  }),
}

/**
 * 取一个模式的权限表。
 * @param mode - 当前模式；读到不认识的值时按**最保守**的那一档（沉浸）处理。
 * @returns 权限表。
 */
export function policyOf(mode: WorkbenchMode | undefined): ModePolicy {
  return POLICIES[mode ?? 'immersive'] ?? POLICIES.immersive
}

/** 字典键：模式名。 */
export type ModeLabelKey = 'mode.immersive' | 'mode.standard' | 'mode.lab'

/** 模式 → 文案键。 */
export function modeLabelKey(mode: WorkbenchMode): ModeLabelKey {
  if (mode === 'immersive') return 'mode.immersive'
  if (mode === 'lab') return 'mode.lab'
  return 'mode.standard'
}

/** 模式 → 一句说明（写在选择器下面）。 */
export function modeHintKey(mode: WorkbenchMode): 'mode.immersiveHint' | 'mode.standardHint' | 'mode.labHint' {
  if (mode === 'immersive') return 'mode.immersiveHint'
  if (mode === 'lab') return 'mode.labHint'
  return 'mode.standardHint'
}
