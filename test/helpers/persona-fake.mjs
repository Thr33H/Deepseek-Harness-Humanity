/**
 * 测试用的假设置通道（两张卡的工作台侧替身）。
 *
 * 为什么这里可以用假货、而 `persona-tools.test.mjs` 坚持用真货：两边要证的命题不同。
 * 工具那一侧要证"DSH 的管线真的执行了我们的判定"（guard 先于函数体、参数契约真的编译），
 * 所以必须真；工作台这一侧要证的是**状态机与本地校验**（保存前拦截、修订号回传、
 * 宿主拒绝的呈现），这些逻辑全在我们自己的代码里，一个按契约实现的通道替身就能测到，
 * 而且能构造真服务很难造的场景（修订号冲突、命名空间缺失、只读 provider）。
 *
 * ### 2026-12-01：两张卡、两个命名空间
 *
 * 灵魂与身份各住一个命名空间（`humanity-soul` / `humanity-identity`），各有自己的修订号：
 * 改灵魂卡不该让身份卡的保存变成冲突。替身必须把这一点表达出来，否则"两页各存各的"
 * 在测试里会退化成"共用一个修订号"——真机上点一下灵魂页的保存，身份页就报冲突。
 *
 * 通道的**契约**取自 DSH 0.1.5-rc.2 的
 * `dsh-api-settings-controller/lib/typert.remote-client.d.ts`：
 * `describe(): RemoteResult<SettingsDescribeValue>`、`replace(ns, section, expectedRevision)`。
 */
import {
  IDENTITY_CORE_KEYS,
  IDENTITY_SECTION_TITLES,
  SOUL_CORE_KEYS,
  SOUL_SECTION_TITLES,
} from '../../lib/persona/constants.js'
import { IDENTITY_NAMESPACE, SOUL_NAMESPACE } from '../../lib/persona/document.js'

/** 顶层配置命名空间（独立判断开关、生日、模式都写在这里）。 */
export const CONFIG_NAMESPACE = 'humanity'

/** 造一份"什么都没写"的灵魂卡（与宿主 schema 默认值同形）。 */
export function emptySoul() {
  return {
    schemaVersion: 1,
    foundation: {
      fields: SOUL_CORE_KEYS.map((key) => ({ key, value: '', custom: false })),
      initializedAt: '',
      sealedAt: '',
    },
    sections: SOUL_SECTION_TITLES.map((title) => ({ title, items: [] })),
    character: { derivedAt: '', axes: [], driftPending: { axes: {}, lastFlushAt: '' } },
  }
}

/** 造一份"对方什么都还没填"的身份卡。 */
export function emptyIdentity() {
  return {
    schemaVersion: 1,
    fields: IDENTITY_CORE_KEYS.map((key) => ({ key, value: '', custom: false })),
    sections: IDENTITY_SECTION_TITLES.map((title) => ({ title, items: [] })),
    entries: [],
  }
}

/** 深拷贝，避免测试与控制器共享同一份对象。 */

/**
 * 把灵魂卡的四个原生固定字段填满。
 *
 * 出生/封存的前提是四项都有内容（校验层会拒绝"填一半就封存"）；测试里造"已出生"的卡时用它补齐，
 * 免得每处夹具各写一份默认值。给 `values` 可以覆盖某一项（默认值只是让卡面成立，不是产品文案）。
 * @param soul - 要补的灵魂卡（原地修改）。
 * @param values - 按字段名覆盖的值。
 * @returns 同一张卡，方便链式使用。
 */
export function fillSoulCore(soul, values = {}) {
  const defaults = { 姓名: '小安', 性别: '女', 人格偏好: '温柔，但有底线', 主语言: '中文' }
  for (const field of soul.foundation.fields) {
    if (field.value !== '') continue
    if (defaults[field.key] === undefined) continue
    field.value = values[field.key] ?? defaults[field.key]
  }
  return soul
}
export const clone = (value) => JSON.parse(JSON.stringify(value))

/**
 * 给灵魂卡**造出/改掉**一个小节。
 *
 * 原生小节（说话风格 / 行为边界）里填条目与自定义小节是同一件事（都是 `sections` 的一项）；
 * 需要自定义小节时它会被显式加进去，测试的意图因此看得见。
 * @param soul - 灵魂卡（原地改）。
 * @param title - 小节标题。
 * @param items - 条目；省略则只保证小节存在。
 * @returns 同一张卡，便于串起来写。
 */
export function withSoulSection(soul, title, items) {
  const existing = soul.sections.find((section) => section.title === title)
  if (existing === undefined) {
    soul.sections.push({ title, items: items === undefined ? [] : [...items] })
    return soul
  }
  if (items !== undefined) existing.items = [...items]
  return soul
}

/**
 * 给身份卡**造出/改掉**一个小节（原生三个）与条目。
 * @param identity - 身份卡（原地改）。
 * @param title - 小节标题。
 * @param items - 条目；省略则只保证小节存在。
 * @returns 同一张身份卡。
 */
export function withIdentitySection(identity, title, items) {
  const existing = identity.sections.find((section) => section.title === title)
  if (existing === undefined) {
    identity.sections.push({ title, items: items === undefined ? [] : [...items] })
    return identity
  }
  if (items !== undefined) existing.items = [...items]
  return identity
}

/**
 * 造一个假通道（两张卡 + 顶层配置）。
 * @param options - 两张卡的初始文档与可覆盖的行为：
 *   `soul` / `identity`（初始文档）、`writable`（只读 provider）、`present`（哪些命名空间在，
 *   默认两个都在）、`failDescribe` / `failReplace` / `failUpdate`（远端拒绝的原因）、
 *   `revision`（两张卡的初始修订号）、`config`（顶层配置的初始值）、`configRevision`。
 * @returns 通道本体、调用记录与可变状态。
 */
export function createFakeChannel(options = {}) {
  const state = {
    docs: {
      [SOUL_NAMESPACE]: clone(options.soul ?? emptySoul()),
      [IDENTITY_NAMESPACE]: clone(options.identity ?? emptyIdentity()),
    },
    revisions: {
      [SOUL_NAMESPACE]: options.revision ?? 1,
      [IDENTITY_NAMESPACE]: options.revision ?? 1,
    },
    writable: options.writable ?? true,
    present: new Set(options.present ?? [SOUL_NAMESPACE, IDENTITY_NAMESPACE]),
  }
  const calls = { describe: 0, replace: [], update: [], seal: 0 }
  /** 顶层配置命名空间（独立判断 / 生日 / 模式）的替身：默认没有用户覆盖 ⇒ schema 默认值。 */
  const config = {
    value: {
      independentJudgment: options.independentJudgment ?? true,
      birthday: options.birthday ?? '',
      workbenchMode: options.workbenchMode ?? 'standard',
      ...clone(options.config ?? {}),
    },
    revision: options.configRevision ?? 7,
  }

  /** 已挂载的命名空间 → 视图；不在 `present` 里的不出现（模拟宿主那一半没挂上）。 */
  const views = () => {
    const list = []
    for (const ns of [SOUL_NAMESPACE, IDENTITY_NAMESPACE]) {
      if (!state.present.has(ns)) continue
      list.push({ ns, value: clone(state.docs[ns]), revision: state.revisions[ns] })
    }
    list.push({ ns: CONFIG_NAMESPACE, value: clone(config.value), revision: config.revision })
    return list
  }

  const channel = {
    async describe() {
      calls.describe += 1
      if (options.failDescribe !== undefined) return { ok: false, error: { message: options.failDescribe } }
      return { ok: true, value: { writable: state.writable, namespaces: views() } }
    },
    async replace(ns, section, expectedRevision) {
      calls.replace.push({ ns, section: clone(section), expectedRevision })
      if (options.failReplace !== undefined) return { ok: false, error: { message: options.failReplace } }
      if (!state.present.has(ns)) {
        return { ok: false, error: { message: `settings/unknown: 命名空间 ${ns} 不存在` } }
      }
      // 真实 provider 会带上乐观并发控制；替身至少要把"过期修订号"这件事表现出来。
      if (expectedRevision !== undefined && expectedRevision !== state.revisions[ns]) {
        return {
          ok: false,
          error: { message: `settings/conflict: revision ${state.revisions[ns]} != ${expectedRevision}` },
        }
      }
      state.docs[ns] = clone(section)
      state.revisions[ns] += 1
      return { ok: true, value: { ns, value: clone(state.docs[ns]), revision: state.revisions[ns] } }
    },
    async update(ns, patch, expectedRevision) {
      calls.update.push({ ns, patch: clone(patch), expectedRevision })
      if (options.failUpdate !== undefined) return { ok: false, error: { message: options.failUpdate } }
      if (expectedRevision !== undefined && expectedRevision !== config.revision) {
        return { ok: false, error: { message: 'settings/conflict: revision  != ' } }
      }
      config.value = { ...config.value, ...clone(patch) }
      config.revision += 1
      // 与真宿主契约一致：`settings.update` 返回 **void**（无 value）；新值只能写后回读 describe。
      // 旧假实现返回 view，把调用方的解析错误养成了「测试绿、真机坏」（2026-09-25 真机反馈）。
      return { ok: true, value: undefined }
    },
    /**
     * 封存：真宿主会调一次模型补全她那一侧、写两张卡、落封存标记，然后返回两张卡的投影。
     * 替身只做"标记 + 性格 + 返回投影"这一层，让控制器能测到"用返回值重建基线"。
     */
    async seal() {
      calls.seal += 1
      if (options.failSeal !== undefined) return { ok: false, error: { message: options.failSeal } }
      const soul = state.docs[SOUL_NAMESPACE]
      const now = '2026-12-03T00:00:00.000Z'
      soul.foundation.initializedAt = soul.foundation.initializedAt === '' ? now : soul.foundation.initializedAt
      soul.foundation.sealedAt = now
      soul.character = {
        ...soul.character,
        derivedAt: now,
        axes: [
          { key: 'stability', min: 0.35, max: 0.62, value: 0.49, reason: '替身推导' },
          { key: 'extraversion', min: 0.28, max: 0.52, value: 0.4, reason: '替身推导' },
          { key: 'agreeableness', min: 0.55, max: 0.8, value: 0.68, reason: '替身推导' },
          { key: 'openness', min: 0.72, max: 0.96, value: 0.84, reason: '替身推导' },
        ],
      }
      // 宿主封存时两张卡都写了一遍（身份原样），修订号跟着走。
      state.revisions[SOUL_NAMESPACE] += 1
      state.revisions[IDENTITY_NAMESPACE] += 1
      return { ok: true, value: { writable: state.writable, namespaces: views() } }
    },
  }

  return { channel, calls, state, config }
}
