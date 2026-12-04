/**
 * 两张卡的**读写入口**（`installSoulStore` / `installIdentityStore`）的测试。
 *
 * 这里承接的是旧 `persona-section` / `persona-hot-read` 两个文件里仍然成立的两条行为
 * （旧 API `installPersonaSection` / `PERSONA_NAMESPACE` 已随拆分删除）：
 *
 * 1. **热读**：写入走同一个桥、读取每次现取 —— 工作台改完，下一轮读到的就是新的；
 *    读不到真文档时回退**中性默认值**，绝不返回上一次读到的东西（过时人格比不注入更糟）。
 * 2. **就绪门**：`attached`（命名空间挂上了）不等于 `ready`（存储真的可读）。
 *    工具注册与注入都等后者 —— 真机事故就是"按默认文档注册，封存了却还给她 init"。
 *
 * 另外钉住两张卡各自的独立性：两个命名空间、两个修订号、两份历史。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'

import { installDataPlane } from '../lib/data-plane.js'
import { createLog } from '../lib/log.js'
import { CardWriteRejected, installIdentityStore, installSoulStore } from '../lib/persona/document.js'
import { IDENTITY_NAMESPACE, SOUL_NAMESPACE } from '../lib/persona/document.js'
import { createPlaneSettings, installPlaneSettings } from '../lib/plane-settings.js'
import { emptyIdentity, emptySoul } from './helpers/persona-fake.mjs'
import { fillSoulCore } from './helpers/persona-fake.mjs'

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** 一份内存文档表（其余走真的数据面与真的卡片实现）。 */
function fakeDocuments() {
  const values = new Map()
  let revision = 0
  return {
    read: (ns) => (values.has(ns) ? { value: values.get(ns), revision, updatedAt: '' } : undefined),
    write: async (ns, value) => {
      values.set(ns, value)
      revision += 1
      return { value, revision, updatedAt: '' }
    },
    merge: async () => {
      throw new Error('卡片只用整份写入')
    },
    list: () => [...values.keys()],
    peek: (ns) => values.get(ns),
  }
}

/** 起一套"数据面 + 两张卡"的组合。 */
async function boot({ withPlaneSettings = true } = {}) {
  const ctx = new Context()
  const log = createLog(ctx, 'test')
  const documents = fakeDocuments()
  const history = []
  const plane = installDataPlane(ctx, log)
  if (withPlaneSettings) installPlaneSettings(createPlaneSettings(plane, () => documents, log))
  await settle()

  const sink = () => (entry) => history.push(entry)
  const soul = installSoulStore(ctx, log, sink)
  const identity = installIdentityStore(ctx, log, sink)
  await settle()

  return {
    ctx,
    plane,
    documents,
    history,
    soul,
    identity,
    dispose: async () => {
      // 登记是进程级的：不摘除，下一条用例会继承这份已经失效的桥。
      installPlaneSettings(undefined)
      await ctx.fiber.dispose()
    },
  }
}

/** 一份已封存的灵魂卡。 */
function sealedSoul() {
  const soul = emptySoul()
  soul.foundation.fields[0].value = '小安'
  soul.foundation.initializedAt = '2026-12-01T00:00:00.000Z'
  soul.foundation.sealedAt = '2026-12-01T00:00:00.000Z'
  fillSoulCore(soul)
  return soul
}

test('命名空间就是两个（与情绪那边抄的字面量一致，主源在本文件的 document.ts）', () => {
  assert.equal(SOUL_NAMESPACE, 'humanity-soul')
  assert.equal(IDENTITY_NAMESPACE, 'humanity-identity')
})

test('设置服务缺席：attached=false、ready=false，读到的是中性默认卡（只读）', async () => {
  const harness = await boot({ withPlaneSettings: false })
  try {
    assert.equal(harness.soul.attached, false, '没有设置服务不许声称已接入')
    assert.equal(harness.soul.ready, false)
    assert.deepEqual(harness.soul.read(), emptySoul(), '回退默认值（不是上一次读到的旧值）')
    assert.deepEqual(harness.identity.read(), emptyIdentity())
    await assert.rejects(
      () => harness.soul.write(sealedSoul(), 'user'),
      /设置服务未挂载/,
      '写不进就要明说，不许假装成功',
    )
  } finally {
    await harness.dispose()
  }
})

test('就绪门：attached（命名空间挂上）≠ ready（存储真的可读）', async () => {
  const harness = await boot()
  try {
    assert.equal(harness.soul.attached, true, '命名空间已挂上')
    assert.equal(harness.soul.ready, false, '但存储还没就绪 ⇒ 还不能按"读到的内容"做决定')

    harness.soul.notifyStoreReady()
    harness.identity.notifyStoreReady()
    assert.equal(harness.soul.ready, true)
    assert.equal(harness.identity.ready, true)
  } finally {
    await harness.dispose()
  }
})

test('热读：通过数据面写一次，下一次 read() 就是新值（读取每次现取，不缓存）', async () => {
  const harness = await boot()
  try {
    assert.deepEqual(harness.soul.read(), emptySoul())
    await harness.plane.replace(SOUL_NAMESPACE, sealedSoul(), undefined)
    await settle()

    assert.equal(harness.soul.read().foundation.fields[0].value, '小安', '工作台改完，这里立刻读得到')
    assert.equal(harness.soul.read().foundation.sealedAt, '2026-12-01T00:00:00.000Z')

    // 身份卡也是现取：两边各读各的命名空间。
    const identity = emptyIdentity()
    identity.fields[0].value = '小明'
    await harness.plane.replace(IDENTITY_NAMESPACE, identity, undefined)
    await settle()
    assert.equal(harness.identity.read().fields[0].value, '小明')
    assert.equal(harness.soul.read().foundation.fields[0].value, '小安', '写身份卡不影响灵魂卡')
  } finally {
    await harness.dispose()
  }
})

test('写入即生效：write() 落盘后，read() 与数据面看到的是同一份（规范化之后的）文档', async () => {
  const harness = await boot()
  try {
    const soul = sealedSoul()
    soul.sections[0].items = ['  先给结论  ', '先给结论', ' ']
    await harness.soul.write(soul, 'user')

    const live = harness.soul.read()
    assert.deepEqual(live.sections[0].items, ['先给结论'], '落盘的是规范化之后的值（去空白、去重）')
    const described = await harness.plane.describe()
    assert.deepEqual(described.namespaces.find((entry) => entry.ns === SOUL_NAMESPACE).value, live)
  } finally {
    await harness.dispose()
  }
})

test('身份卡的规范化：未知固定字段与未知小节折进词条（不丢内容）', async () => {
  const harness = await boot()
  try {
    const identity = emptyIdentity()
    identity.fields.push({ key: '职业', value: '程序员', custom: true })
    identity.sections.push({ title: '喜好', items: ['辣', '甜'] })
    await harness.identity.write(identity, 'user')

    const live = harness.identity.read()
    assert.deepEqual(live.fields.map((field) => field.key), ['名字', '性别', '生日'])
    assert.deepEqual(live.entries, [
      { key: '职业', value: '程序员' },
      { key: '喜好', value: '辣；甜' },
    ])
  } finally {
    await harness.dispose()
  }
})

test('写入被拒：抛 CardWriteRejected（带结构化 issues），且落盘那份一个字没变', async () => {
  const harness = await boot()
  try {
    await harness.soul.write(sealedSoul(), 'user')

    const duplicate = sealedSoul()
    duplicate.foundation.fields.push({ key: '姓名', value: '另一个名字', custom: true })

    await assert.rejects(
      () => harness.soul.write(duplicate, 'user'),
      (error) => {
        assert.ok(error instanceof CardWriteRejected, '要能按类型识别')
        assert.deepEqual(error.issues.map((issue) => issue.code), ['card.field-duplicate'])
        assert.equal(error.issues[0].severity, 'rejected')
        return true
      },
    )
    assert.equal(harness.soul.read().foundation.fields[0].value, '小安', '拒绝后文档没被改')
  } finally {
    await harness.dispose()
  }
})

test('封存语义：Agent 改固定字段被拒，对方（工作台）照常写；确认可以放行', async () => {
  const harness = await boot()
  try {
    await harness.soul.write(sealedSoul(), 'user')

    const changed = sealedSoul()
    changed.foundation.fields[0].value = '小安二号'

    await assert.rejects(
      () => harness.soul.write(changed, 'agent'),
      (error) => error instanceof CardWriteRejected && error.issues.some((issue) => issue.code === 'card.sealed'),
    )
    await harness.soul.write(changed, 'user')
    assert.equal(harness.soul.read().foundation.fields[0].value, '小安二号', '对方自己能改')

    const again = sealedSoul()
    again.foundation.fields[0].value = '小安三号'
    await harness.soul.write(again, 'agent', { confirmed: ['card.sealed'] })
    assert.equal(harness.soul.read().foundation.fields[0].value, '小安三号', '确认之后 Agent 也能改')
  } finally {
    await harness.dispose()
  }
})

test('历史：被取代 / 被删除的旧内容进 sink（两张卡共用同一个接收方，路径各自带前缀）', async () => {
  const harness = await boot()
  try {
    await harness.soul.write(sealedSoul(), 'user')
    harness.history.length = 0

    const next = sealedSoul()
    next.sections[0].items = ['先给结论']
    await harness.soul.write(next, 'agent')

    const soulEntries = harness.history.filter((entry) => entry.path === 'sections.说话风格')
    assert.equal(soulEntries.length, 0, '空的旧内容被加上时没有"被取代"的东西')

    harness.history.length = 0
    const changed = sealedSoul()
    changed.foundation.fields[0].value = '小安二号'
    await harness.soul.write(changed, 'user')
    const fieldEntries = harness.history.filter((entry) => entry.path === 'foundation.fields.姓名')
    assert.deepEqual(fieldEntries.map((entry) => entry.previous), ['小安'])
    assert.equal(fieldEntries[0].reason, 'superseded')
    assert.equal(fieldEntries[0].source, 'user')

    harness.history.length = 0
    const identity = emptyIdentity()
    identity.entries = [{ key: '职业', value: '程序员' }]
    await harness.identity.write(identity, 'user')
    const added = emptyIdentity()
    await harness.identity.write(added, 'user')
    const entryEntries = harness.history.filter((entry) => entry.path === 'entries.职业')
    assert.deepEqual(entryEntries.map((entry) => entry.previous), ['程序员'], '删掉的词条进历史')
    assert.equal(entryEntries[0].reason, 'removed')
  } finally {
    await harness.dispose()
  }
})

test('订阅：文档写入成功（任何来源）都通知；退订之后不再通知', async () => {
  const harness = await boot()
  try {
    let changed = 0
    const off = harness.soul.onDocumentChanged(() => {
      changed += 1
    })

    await harness.soul.write(sealedSoul(), 'user')
    assert.ok(changed > 0, '我方写入要通知')
    const afterOurWrite = changed

    await harness.plane.replace(SOUL_NAMESPACE, sealedSoul(), undefined)
    await settle()
    assert.ok(changed > afterOurWrite, '工作台（数据面）写入也要通知')
    const afterPlane = changed

    off()
    await harness.soul.write(sealedSoul(), 'user')
    assert.equal(changed, afterPlane, '退订之后不再通知')

    // 身份卡是另一个订阅源：灵魂卡的变化不该惊动它。
    let identityChanged = 0
    harness.identity.onDocumentChanged(() => {
      identityChanged += 1
    })
    await harness.soul.write(sealedSoul(), 'user')
    assert.equal(identityChanged, 0)
  } finally {
    await harness.dispose()
  }
})

test('订阅：命名空间已接上时 onAttached 立刻回调一次（晚订阅者不会错过"就绪"）', async () => {
  const harness = await boot()
  try {
    let attached = 0
    const off = harness.soul.onAttached(() => {
      attached += 1
    })
    assert.equal(attached, 1, '已经接上 ⇒ 立刻通知一次')
    off()

    let again = 0
    harness.soul.onAttached(() => {
      again += 1
    })
    assert.equal(again, 1)
  } finally {
    await harness.dispose()
  }
})
