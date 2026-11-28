/**
 * 人格命名空间接线的测试（自有数据面）。
 *
 * 为什么不造假替身：这条接线的关键行为都在**真实的数据面 + 真实的文档表**上——
 * 注册时的 base 层、`validate` 钩子在浏览器直接写入时是否真的拦得住、`replace` 是不是整体替换。
 * 所以这里起真正的 cordis 上下文与真正的 `installDataPlane`，只把"文档表"换成内存实现。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { installDataPlane } from '../lib/data-plane.js'
import { createPlaneSettings, installPlaneSettings } from '../lib/plane-settings.js'
import { createLog } from '../lib/log.js'
import { createDefaultPersona } from '../lib/persona/model.js'
import { validatePersona } from '../lib/persona/validate.js'
import { installPersonaSection, PERSONA_NAMESPACE, PersonaWriteRejected } from '../lib/persona/section.js'

/** 内存文档表（形状与 `DocumentStore` 一致：read 给值 + 修订号，write 落盘并进一位）。 */
function memoryDocuments(seed = {}) {
  const store = new Map(Object.entries(seed))
  let revision = 1
  return {
    read: (ns) => (store.has(ns) ? { value: store.get(ns), revision, updatedAt: '' } : undefined),
    write: async (ns, value) => {
      store.set(ns, value)
      revision += 1
      return { value, revision, updatedAt: '' }
    },
    merge: async () => {
      throw new Error('人格只用整份写入')
    },
    list: () => [...store.keys()],
    peek: (ns) => store.get(ns),
    get revision() {
      return revision
    },
  }
}

/** 起一个真实数据面，并挂上人格命名空间。 */
async function boot(seed = {}) {
  const ctx = new Context()
  const log = createLog(ctx, 'test')
  const documents = memoryDocuments(seed)
  const plane = installDataPlane(ctx, log)
  installPlaneSettings(createPlaneSettings(plane, () => documents, log))

  /** 历史接收方替身：只记录收到的条目，避开存储依赖。 */
  const history = []
  const persona = installPersonaSection(ctx, log, () => (entry) => history.push(entry))
  // `ctx.inject` 的回调在依赖就位后的微任务里跑：等一拍再读。
  await new Promise((resolve) => setTimeout(resolve, 0))

  return {
    ctx,
    persona,
    history,
    plane,
    documents,
    dispose: async () => {
      await ctx.fiber.dispose()
    },
  }
}

/** 填一份"用户已经写过"的文档。 */
function filled() {
  const doc = createDefaultPersona()
  doc.identityCard.fields[0].value = '小安'
  doc.identityCard.fields[1].value = '女'
  doc.identityCard.fields[2].value = '温和、直接'
  doc.identityCard.initializedAt = '2026-09-23T00:00:00.000Z'
  doc.identityCard.sealedAt = '2026-09-23T00:00:00.000Z'
  doc.mutableLayer.sections[0].items = ['老板']
  doc.mutableLayer.sections[1].items = ['先给结论，再给依据']
  return doc
}

const descriptorOf = async (plane) =>
  (await plane.describe()).namespaces.find((entry) => entry.ns === PERSONA_NAMESPACE)

test('命名空间被注册，未写入时按默认（未初始化）人格解析', async () => {
  const harness = await boot()
  try {
    const descriptor = await descriptorOf(harness.plane)
    assert.ok(descriptor, 'humanity-persona 命名空间没有注册')
    assert.equal(descriptor.value.identityCard.initializedAt, '')
    assert.equal(descriptor.value.mutableLayer.sections.length, 4, '2026-11-16：新装预置 4 个原生小节（含关系、无交付格式）')
    assert.equal(harness.persona.attached, true)
  } finally {
    await harness.dispose()
  }
})

test('写入完整快照后能读回（replace 语义，不是深合并）', async () => {
  const harness = await boot()
  try {
    await harness.persona.write(filled(), 'user')

    const read = harness.persona.read()
    assert.equal(read.identityCard.fields[0].value, '小安')
    assert.deepEqual(read.mutableLayer.sections[1].items, ['先给结论，再给依据'])
  } finally {
    await harness.dispose()
  }
})

test('⭐ 旧数据缺核心字段（如新增的「主语言」）不会让命名空间注册失败 —— 规范化自动补齐', async () => {
  // 2026-09-23 真机事故回归：往 CORE_IDENTITY_KEYS 里加字段后，已有数据在 schema 下"缺核心字段"，
  // 而命名空间的 validate 钩子在**注册时**就会跑一次 ⇒ identity.core-missing 一抛，
  // **整个命名空间注册失败**，客户端永远连不上（用户什么都没做，插件看起来"把人格面板弄坏了"）。
  //
  // 造一份与真机同形的旧数据：三字段底色 + 旧小节名「当前状态」，**先放进文档表** ——
  // 这样它就是在"注册那一刻"被校验的那一份（复现真实事故的时序）。
  const legacy = filled()
  legacy.identityCard.fields = legacy.identityCard.fields.filter((field) => field.key !== '主语言')
  // 0.1.14：默认文档里已经没有「情绪」这一节了 ⇒ 旧数据就是**文档里直接有一节叫「当前状态」**，
  // 规范化那一步照样要把它改名成「情绪」并把内容带过来（迁移规则与"它是不是原生项"无关）。
  legacy.mutableLayer.sections.push({ title: '当前状态', items: ['待命中'] })

  const harness = await boot({ [PERSONA_NAMESPACE]: legacy })
  try {
    assert.equal(harness.persona.attached, true, '命名空间必须注册成功（事故里抛出的就是这一步）')
    const read = harness.persona.read()
    assert.deepEqual(
      read.identityCard.fields.map((field) => field.key),
      ['姓名', '性别', '人格偏好', '主语言'],
      '缺的核心字段被补成空值，顺序仍是核心字段优先',
    )
    assert.equal(read.identityCard.fields[3].value, '')
    assert.equal(read.identityCard.fields[3].custom, false)
    // 旧标题同一次规范化里被迁移，老数据不需要用户做任何事。
    assert.equal(read.mutableLayer.sections.some((section) => section.title === '情绪'), true)
    // 补齐之后照常可写（不再有任何"注册失败"的连锁反应）。
    await harness.persona.write(filled(), 'user')
    assert.equal(harness.persona.read().identityCard.fields[0].value, '小安')
  } finally {
    await harness.dispose()
  }
})

test('核心字段缺失规则本身仍在：不经规范化的调用方仍会被 core-missing 拒绝', () => {
  // 分层是有意的：`normalizePersona` 负责把"旧数据 / 手工改坏的文档"补成合法形状，
  // `validatePersona` 负责判定"这份文档能不能落盘"。补字段是**迁移**，不是校验放水。
  const broken = filled()
  broken.identityCard.fields = broken.identityCard.fields.filter((field) => field.key !== '性别')

  const validation = validatePersona(broken, filled(), 'user')
  assert.equal(validation.ok, false)
  assert.deepEqual(
    validation.issues.filter((issue) => issue.severity === 'rejected').map((issue) => issue.code),
    ['identity.core-missing'],
  )
})

test('Agent 改底色被拒，且拒绝是结构化的（P-011）', async () => {
  const harness = await boot()
  try {
    await harness.persona.write(filled(), 'user')

    const changed = filled()
    changed.identityCard.fields[2].value = 'Agent 自己想改的'

    await assert.rejects(harness.persona.write(changed, 'agent'), (error) => {
      assert.ok(error instanceof PersonaWriteRejected)
      assert.equal(error.issues[0].code, 'identity.sealed')
      assert.equal(error.issues[0].severity, 'rejected')
      return true
    })

    // 被拒之后生效文档不能被动过。
    assert.equal(harness.persona.read().identityCard.fields[2].value, '温和、直接')
  } finally {
    await harness.dispose()
  }
})

test('被取代的旧内容会进历史，且历史里没有"当前仍然有效"的值', async () => {
  const harness = await boot()
  try {
    await harness.persona.write(filled(), 'user')
    harness.history.length = 0

    const next = filled()
    next.identityCard.fields[0].value = '清'
    next.mutableLayer.sections[1].items = ['先结论']

    await harness.persona.write(next, 'user')

    assert.deepEqual(
      harness.history.map((entry) => [entry.path, entry.previous, entry.source]).sort(),
      [
        ['identityCard.fields.姓名', '小安', 'user'],
        ['mutableLayer.sections.说话风格', '先给结论，再给依据', 'user'],
      ],
    )
    // 没变的东西不该被记成历史。
    assert.equal(harness.history.some((entry) => entry.previous === '老板'), false)
  } finally {
    await harness.dispose()
  }
})

test('规范化在写入前生效：空白被去掉、空项被丢弃', async () => {
  const harness = await boot()
  try {
    const doc = filled()
    doc.mutableLayer.sections[2].items = ['   ', '  交付要短  ']

    await harness.persona.write(doc, 'user')

    assert.deepEqual(harness.persona.read().mutableLayer.sections[2].items, ['交付要短'])
  } finally {
    await harness.dispose()
  }
})

test('⭐ 数据面写入（工作台保存、点封存）也要通知订阅者重判 —— 否则封存后要重启才生效', async () => {
  const harness = await boot()
  try {
    let notified = 0
    const off = harness.persona.onDocumentChanged(() => {
      notified += 1
    })
    // 走数据面写一次：这就是工作台「保存 / 封存」走的那条路。
    await harness.plane.replace(PERSONA_NAMESPACE, filled())
    assert.ok(notified >= 1, '数据面写入没有通知订阅者：自进化、情绪、记忆与预设会一直停在未封存态')
    // Agent 工具那条路（section.write）同样要通知。
    const before = notified
    await harness.persona.write(filled(), 'agent')
    assert.ok(notified > before, 'Agent 工具写入没有通知订阅者')
    off()
  } finally {
    await harness.dispose()
  }
})
