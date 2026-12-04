/**
 * 两张卡的**读写**（真源分别是 `humanity-soul` / `humanity-identity` 两个设置命名空间）。
 *
 * 一张卡要做的四件事完全一样：注册命名空间、热读、校验后落盘、写历史。所以这里只有**一份**
 * 实现（`installCard`），两张卡各传一份"形状"进去 —— 复制两遍只会让两边慢慢长歪。
 *
 * ### 三个必须保持的行为
 *
 * 1. **读取每次现取**：工作台改了卡、对话里读不到，是前任踩过的坑。读和写查同一张表。
 * 2. **读不到就回退默认，绝不返回上一次读到的东西**：过时的人格比不注入更糟。
 * 3. **校验分两层**：命名空间的 `validate` 钩子拦浏览器直接写入（工作台走这条路），
 *    `write()` 的显式校验拦我们自己的代码（Agent 工具）。
 * @module humanity/persona/document
 */
import type { Context } from '@deepseek-ai/cordis'

import type { Log } from '../log.js'
import { fallbackSettings, type SectionSettings } from '../plane-settings.js'
import { IdentitySchema, SoulSchema, createDefaultIdentity, createDefaultSoul } from './model.js'
import { effectiveIdentity, effectiveSoul, normalizeIdentity, normalizeSoul } from './normalize.js'
import type {
  CardEntry,
  CardField,
  CardSection,
  IdentityDocument,
  SoulDocument,
  ValidateOptions,
  WriteSource,
} from './types.js'
import { validateIdentity, validateSoul } from './validate.js'
import type { CardIssue, CardValidation } from './types.js'

/** 灵魂卡的命名空间。改名等于丢对方数据（G-004），不要动。 */
export const SOUL_NAMESPACE = 'humanity-soul'

/** 身份卡的命名空间。 */
export const IDENTITY_NAMESPACE = 'humanity-identity'

/** 写入被拒。`issues` 是结构化的判定结果，调用方据此组织对对方说的话（P-011）。 */
export class CardWriteRejected extends Error {
  readonly code = 'CARD_WRITE_REJECTED'
  readonly issues: CardIssue[]

  constructor(issues: CardIssue[]) {
    super(issues.filter((issue) => issue.severity === 'rejected').map((issue) => issue.message).join(' '))
    this.name = 'CardWriteRejected'
    this.issues = issues
  }
}

/** 历史接收方：把被取代的旧内容交出去。存储未就绪时为空，此时静默跳过（历史是审计，不是功能前提）。 */
export type HistorySink = (entry: { at: string; source: WriteSource; path: string; previous: string; reason: string }) => void

/** 一张卡的读写入口（两张卡同形）。 */
export interface CardStore<T> {
  /** 当前生效文档（已规范化）。 */
  read(): T
  /**
   * 写入一份完整快照。
   * @param next - 待写入的文档（会被规范化）。
   * @param source - 写入来源，决定校验强度。
   * @param options - 确认白名单 / 是否允许内容变少（只有后台整理用）。
   * @throws CardWriteRejected 当校验出现 rejected 级问题时。
   */
  write(next: T, source: WriteSource, options?: ValidateOptions): Promise<void>
  /** 是否已接上设置服务；false 表示只读。 */
  readonly attached: boolean
  /** **数据真的可读了**（存储面就绪）。工具注册必须等它，不能等 `attached`。 */
  readonly ready: boolean
  /** 存储刚就绪：补一次"数据可读了"的重判。 */
  notifyStoreReady(): void
  /** 订阅「文档写入成功」（任何来源）；返回退订动作。 */
  onDocumentChanged(listener: () => void): () => void
  /** 订阅「命名空间刚接上」；返回退订动作。 */
  onAttached(listener: () => void): () => void
}

/** 接线状态：两张卡共享同一种形状。 */
interface StoreState<T> {
  bridge?: SectionSettings
  attached: boolean
  storeReady: boolean
  fallback: T
  changedListeners: Set<() => void>
  attachedListeners: Set<() => void>
}

/**
 * 一张卡的全部参数。
 *
 * 泛型而不是三个可选回调：两张卡的差异就这么几处，摊开写比藏进默认参数更不容易漏。
 */
interface CardSpec<T> {
  namespace: string
  schema: unknown
  /** 默认文档（也是设置服务缺席时的回退值）。 */
  fallback(): T
  normalize(doc: T): T
  effective(doc: T): T
  validate(next: T, prev: T | undefined, source: WriteSource, options: ValidateOptions): CardValidation
  /** 算"被新快照取代或删除的旧内容"（进历史）。 */
  superseded(before: T, after: T): Array<{ path: string; previous: string; reason: string }>
}

/** 一张卡的"内容视图"（历史比对照用）。 */
interface CardView {
  fields: readonly CardField[]
  sections: readonly CardSection[]
  entries: readonly CardEntry[]
}

/**
 * 通用的历史比对：字段值变了、小节的条目没了、词条没了。
 *
 * 只比对**有内容**的旧项：空值被删掉不算历史（那只是对方清空了自己没写过的东西）。
 * @param before - 旧文档的内容视图。
 * @param after - 新文档的内容视图。
 * @param fieldPath - 固定字段在路径里的写法。
 * @returns 被取代的条目（顺序稳定，方便测试与人工核对）。
 */
function supersededOf(before: CardView, after: CardView, fieldPath: string) {
  const superseded: Array<{ path: string; previous: string; reason: string }> = []
  for (const field of before.fields) {
    if (field.value === '') continue
    const next = after.fields.find((candidate) => candidate.key === field.key)
    if (next?.value === field.value) continue
    superseded.push({
      path: `${fieldPath}.${field.key}`,
      previous: field.value,
      reason: next === undefined ? 'removed' : 'superseded',
    })
  }
  for (const section of before.sections) {
    const nextItems = after.sections.find((candidate) => candidate.title === section.title)?.items ?? []
    for (const item of section.items) {
      if (nextItems.includes(item)) continue
      superseded.push({ path: `sections.${section.title}`, previous: item, reason: 'superseded' })
    }
  }
  for (const entry of before.entries) {
    if (entry.key === '') continue
    const next = after.entries.find((candidate) => candidate.key === entry.key)
    if (next?.value === entry.value) continue
    superseded.push({
      path: `entries.${entry.key}`,
      previous: entry.value,
      reason: next === undefined ? 'removed' : 'superseded',
    })
  }
  return superseded
}

/**
 * 把一张卡挂到自有数据面。
 *
 * ⚠️ `validate` 钩子**注册时也会跑一次**，它一抛整个命名空间就注册失败、客户端永远连不上
 * （2026-09-23 真机事故）。所以凡属"旧数据形状问题"的，都在 `normalize` 里修掉，不要留到这里拒。
 * @param ctx - 本插件的上下文。
 * @param log - 日志门面。
 * @param spec - 这张卡的全部参数。
 * @param history - 历史接收方；存储未就绪时返回 undefined。
 * @returns 读写入口。
 */
export function installCard<T>(ctx: Context, log: Log, spec: CardSpec<T>, history: () => HistorySink | undefined): CardStore<T> {
  const state: StoreState<T> = {
    attached: false,
    storeReady: false,
    fallback: spec.fallback(),
    changedListeners: new Set(),
    attachedListeners: new Set(),
  }

  /** 读当前生效值的原始形态（未规范化）。 */
  const readRaw = (): T => {
    if (state.bridge === undefined) return state.fallback
    try {
      const live = state.bridge.get(spec.namespace)
      return live === undefined || live === null ? state.fallback : (live as T)
    } catch {
      // 本函数在提示词拼装路径上被调用，那一层没有 try/catch：宁可这轮不注入，也不能把宿主带崩。
      return state.fallback
    }
  }

  const notifyChanged = (): void => {
    for (const listener of state.changedListeners) listener()
  }

  ctx.effect(() => {
    const hooks = {
      setSource: () => {},
      validate: (value: unknown) => {
        const result = spec.validate(spec.normalize(value as T), spec.effective(readRaw()), 'user', {})
        if (!result.ok) throw new CardWriteRejected(result.issues)
      },
      onChange: () => notifyChanged(),
    }
    const plane = fallbackSettings()
    if (plane === undefined) {
      log.error(`自有数据面缺席：${spec.namespace} 本次降级为只读默认值。`)
      return () => {}
    }
    plane.installSection(ctx, spec.namespace, spec.schema, state.fallback, hooks)
    state.bridge = plane
    state.attached = true
    for (const listener of state.attachedListeners) listener()
    log.info(`卡片命名空间 ${spec.namespace} 已挂到自有数据面`)
    return () => {
      state.bridge = undefined
      state.attached = false
      log.info(`数据面摘除：${spec.namespace} 回退到默认值`)
    }
  }, `humanity: ${spec.namespace}`)

  return {
    read: () => spec.effective(readRaw()),
    write: async (next, source, options = {}) => {
      const live = state.bridge
      if (live === undefined) throw new Error(`${spec.namespace} 的设置服务未挂载，无法写入`)
      const before = spec.effective(readRaw())
      const candidate = spec.normalize(next)
      const stored = spec.effective(next)
      const result = spec.validate(candidate, before, source, options)
      if (!result.ok) throw new CardWriteRejected(result.issues)
      // 先记历史、再落盘（P-009）：万一写入失败，历史里最多多一条"旧值"，不会出现"新值生效但旧的丢了"。
      const sink = history()
      if (sink !== undefined) {
        for (const entry of spec.superseded(before, stored)) {
          sink({ at: new Date().toISOString(), source, ...entry })
        }
      }
      await live.replace(spec.namespace, stored)
      notifyChanged()
    },
    get attached() {
      return state.attached
    },
    get ready() {
      return state.attached && state.storeReady
    },
    notifyStoreReady: () => {
      state.storeReady = true
      notifyChanged()
      log.info(`${spec.namespace} 数据已可读：工具注册按真实状态重判`)
    },
    onDocumentChanged: (listener) => {
      state.changedListeners.add(listener)
      return () => {
        state.changedListeners.delete(listener)
      }
    },
    onAttached: (listener) => {
      state.attachedListeners.add(listener)
      if (state.attached) listener()
      return () => {
        state.attachedListeners.delete(listener)
      }
    },
  }
}

/** 灵魂卡的读写入口。 */
export function installSoulStore(ctx: Context, log: Log, history: () => HistorySink | undefined): CardStore<SoulDocument> {
  return installCard<SoulDocument>(
    ctx,
    log,
    {
      namespace: SOUL_NAMESPACE,
      schema: SoulSchema,
      fallback: createDefaultSoul,
      normalize: normalizeSoul,
      effective: effectiveSoul,
      validate: validateSoul,
      superseded: (before, after) =>
        supersededOf(
          { fields: before.foundation.fields, sections: before.sections, entries: [] },
          { fields: after.foundation.fields, sections: after.sections, entries: [] },
          'foundation.fields',
        ),
    },
    history,
  )
}

/** 身份卡的读写入口。 */
export function installIdentityStore(
  ctx: Context,
  log: Log,
  history: () => HistorySink | undefined,
): CardStore<IdentityDocument> {
  return installCard<IdentityDocument>(
    ctx,
    log,
    {
      namespace: IDENTITY_NAMESPACE,
      schema: IdentitySchema,
      fallback: createDefaultIdentity,
      normalize: normalizeIdentity,
      effective: effectiveIdentity,
      validate: validateIdentity,
      superseded: (before, after) =>
        supersededOf(
          { fields: before.fields, sections: before.sections, entries: before.entries },
          { fields: after.fields, sections: after.sections, entries: after.entries },
          'fields',
        ),
    },
    history,
  )
}
