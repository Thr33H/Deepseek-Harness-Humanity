/**
 * 两张卡的 schema 与默认值（宿主侧；浏览器不 import 本文件）。
 *
 * 位置说明：两张卡的数据都放在本插件自己的设置命名空间里，因为工作台只能通过设置 RPC
 * 读写宿主状态。真源只有一份 —— 若把数据放进存储领域、再往设置里镜像，就会出现两个写入方，
 * 谁赢取决于调用顺序，这是缺陷温床而不是设计。存储领域只承担历史/审计（append-only）。
 * @module humanity/persona/model
 */
import Schema from '@deepseek-ai/schemastery'

import {
  CHARACTER_AXES,
  IDENTITY_CORE_KEYS,
  IDENTITY_SECTION_TITLES,
  SOUL_CORE_KEYS,
  SOUL_SECTION_TITLES,
} from './constants.js'
import type { CharacterAxisEntry, CharacterLayer, IdentityDocument, SoulDocument } from './types.js'

/**
 * 文档结构版本。
 *
 * 为什么单独一个字段：G-004 要求数据结构版本化。schema 默认值能处理"新增字段"，
 * 但处理不了"含义变了"；有了显式版本，将来才能在写入路径上做一次性迁移。
 */
export const SOUL_SCHEMA_VERSION = 1
export const IDENTITY_SCHEMA_VERSION = 1

const CardFieldSchema = Schema.object({
  key: Schema.string().required(),
  value: Schema.string().default(''),
  custom: Schema.boolean().default(false),
})

const CardSectionSchema = Schema.object({
  title: Schema.string().required(),
  items: Schema.array(Schema.string()).default([]),
})

const CardEntrySchema = Schema.object({
  key: Schema.string().required(),
  value: Schema.string().default(''),
})

/**
 * 一根性格轴的 schema。
 *
 * **刻意不写范围约束**（`.min(0).max(1)`）：范围合法性由 `validate.ts` 判定，
 * 那里能给出带 `path` 的结构化问题、工作台能定位到那一根轴；schema 层的数值约束
 * 只会让**整份文档**解析失败 —— 一根轴越界害得整个灵魂读不出来，与"坏一条害死整库"同类。
 */
const CharacterAxisSchema = Schema.object({
  key: Schema.union(CHARACTER_AXES).required(),
  min: Schema.number().default(0),
  max: Schema.number().default(1),
  value: Schema.number().default(0.5),
  reason: Schema.string().default(''),
})

const CharacterLayerSchema = Schema.object({
  derivedAt: Schema.string().default(''),
  axes: Schema.array(CharacterAxisSchema).default([]),
  driftPending: Schema.object({
    axes: Schema.dict(Schema.number()).default({}),
    lastFlushAt: Schema.string().default(''),
  }).default({ axes: {}, lastFlushAt: '' }),
})

/** 灵魂卡 schema（默认值的唯一真源）。 */
export const SoulSchema = Schema.object({
  schemaVersion: Schema.number().default(SOUL_SCHEMA_VERSION),
  foundation: Schema.object({
    fields: Schema.array(CardFieldSchema).default(SOUL_CORE_KEYS.map((key) => ({ key, value: '', custom: false }))),
    initializedAt: Schema.string().default(''),
    sealedAt: Schema.string().default(''),
  }),
  sections: Schema.array(CardSectionSchema).default(SOUL_SECTION_TITLES.map((title) => ({ title, items: [] }))),
  character: CharacterLayerSchema,
})

/** 身份卡 schema。 */
export const IdentitySchema = Schema.object({
  schemaVersion: Schema.number().default(IDENTITY_SCHEMA_VERSION),
  fields: Schema.array(CardFieldSchema).default(IDENTITY_CORE_KEYS.map((key) => ({ key, value: '', custom: false }))),
  sections: Schema.array(CardSectionSchema).default(IDENTITY_SECTION_TITLES.map((title) => ({ title, items: [] }))),
  entries: Schema.array(CardEntrySchema).default([]),
})

/** 一份"还没出生"的中性默认灵魂（P-003：未初始化时也要保证 Agent 可用）。 */
export function createDefaultSoul(): SoulDocument {
  return SoulSchema({})
}

/** 一份空的身份卡（对方的信息还没填）。 */
export function createDefaultIdentity(): IdentityDocument {
  return IdentitySchema({})
}

/**
 * 初始化时模型给出的一根轴：**只有一个范围与理由，没有"此刻的值"**。
 *
 * 刻意不让模型给值：值应当从范围中间开始、被经历推动。让模型顺手写一个"TA现在就很敏感"，
 * 等于把一次没有依据的判断烙进TA的状态里。
 */
export interface CharacterAxisInput {
  key: string
  min: number
  max: number
  reason?: string
}

/** 推导性格的结论：失败时给一句能直接进工具结果的原因。 */
export type CharacterBuild = { ok: true; layer: CharacterLayer } | { ok: false; reason: string }

/** 浮点容差：与 `validate.ts` 用同一个口径。 */
const EPSILON = 1e-9

/** 夹到 [0, 1]。 */
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

/** 保留两位小数（落盘的数字要能被人看懂，`0.30000000000000004` 没有意义）。 */
const round2 = (value: number): number => Math.round(value * 100) / 100

/**
 * 把模型给的四根轴整理成性格层 —— **TA的笼子就是在这里定下来的**。
 *
 * 三条规则：
 * 1. 四根必须齐；少一根就整次失败（笼子缺一根，那一根就永远管不住了）；
 * 2. 范围必须在 0–1 且下限不高于上限；
 * 3. 此刻的值取**范围中点** —— TA刚出生，落在自己笼子的正中间，这是唯一一个不依赖任何经历的取值。
 * @param inputs - 模型给的轴。
 * @param now - 推导时刻（ISO 8601）。
 * @returns 结论：成功时是性格层，失败时是一句原因。
 */
export function createCharacter(inputs: readonly CharacterAxisInput[], now: string): CharacterBuild {
  const given = new Map<string, CharacterAxisInput>()
  for (const axis of inputs) {
    if (!(CHARACTER_AXES as readonly string[]).includes(axis?.key ?? '')) {
      return { ok: false, reason: `未知的轴「${axis?.key ?? ''}」：只认 ${CHARACTER_AXES.join(' / ')}` }
    }
    if (given.has(axis.key)) return { ok: false, reason: `轴「${axis.key}」给了两次` }
    given.set(axis.key, axis)
  }
  const missing = CHARACTER_AXES.filter((key) => !given.has(key))
  if (missing.length > 0) return { ok: false, reason: `缺了这几根轴：${missing.join('、')}` }

  const axes: CharacterAxisEntry[] = []
  for (const key of CHARACTER_AXES) {
    const axis = given.get(key) as CharacterAxisInput
    if (!Number.isFinite(axis.min) || !Number.isFinite(axis.max)) {
      return { ok: false, reason: `「${key}」的下限或上限不是数字` }
    }
    if (axis.min < -EPSILON || axis.max > 1 + EPSILON || axis.min > axis.max + EPSILON) {
      return {
        ok: false,
        reason: `「${key}」的范围不合法：要落在 0–1 之间，且下限不能高于上限（收到 ${axis.min}–${axis.max}）`,
      }
    }
    const min = round2(clamp01(axis.min))
    const max = round2(clamp01(axis.max))
    axes.push({ key, min, max, value: round2((min + max) / 2), reason: (axis.reason ?? '').trim() })
  }
  return { ok: true, layer: { derivedAt: now, axes } }
}
