/**
 * 「数据真的可读之前，不许注入任何人格」的端到端回归（F1，2026-10-04；2026-12-01 改成两张卡）。
 *
 * 事故链条：存储只要**打不开**（一条记录不符合 schema 就够），`state.store` 永不赋值 ⇒
 * 卡片读到的是**默认文档**，而默认文档的 `initializedAt === ''` ⇒ `renderPersonaPrompt` 走
 * "未出生"分支、每轮注入「第一次见面」的引导语。**那句话可能是假的**：对方可能早就初始化过，
 * 只是这一轮读不到。
 *
 * 缺口在 `ready`：它必须同时判"命名空间接上了"与"存储读得到"。
 *
 * 这里钉**三态**，并且**走真实的 `installPersona`**（不是只测 `renderSectionText` 的入参），
 * 这样"`ready` 到底有没有把 store 算进去"是被真跑出来的，而不是靠读代码相信的：
 *   ① 设置就绪、**存储未就绪** ⇒ 人格段**空串**（不撒谎）
 *   ② 设置就绪、存储就绪、**灵魂卡未出生** ⇒ 注入**引导语**（这时说"未出生"是真话）
 *   ③ 设置就绪、存储就绪、**灵魂卡已封存** ⇒ 注入人格段（两张卡各一段）
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'

import { installDataPlane } from '../lib/data-plane.js'
import { createLog } from '../lib/log.js'
import { createPlaneSettings, installPlaneSettings } from '../lib/plane-settings.js'
import { installPersona } from '../lib/persona/index.js'
import { PERSONA_SECTION_NAME } from '../lib/persona/prompt.js'
import { SOUL_NAMESPACE, IDENTITY_NAMESPACE } from '../lib/persona/document.js'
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

/**
 * 起一个真实的最小组合：`SystemPrompt` + 数据面 + 真实的 `installPersona`。
 * @param options - `storeReady`：`deps.store()` 返回句柄还是 undefined（模拟存储打不开）。
 *   `withPlaneSettings`：数据面设置服务挂不挂（挂不上 = 命名空间接不上）。
 */
async function boot({ storeReady = true, withPlaneSettings = true } = {}) {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  await settle()

  const log = createLog(ctx, 'humanity-test')
  const documents = fakeDocuments()
  const plane = installDataPlane(ctx, log)
  if (withPlaneSettings) installPlaneSettings(createPlaneSettings(plane, () => documents, log))
  await settle()

  const handle = installPersona(ctx, log, {
    // 关键的一格：存储打不开时这里是 undefined。
    store: () => (storeReady ? { documents } : undefined),
    enabled: () => true,
    independentJudgment: () => true,
    historyRetentionDays: () => 30,
  })
  handle.notifyStoreReady()
  await settle()
  return { ctx, handle, plane, documents, agent: { id: 'f1-agent' } }
}

async function teardown(booted) {
  // 登记是进程级的：不摘除，下一条用例会在新上下文里继承这份已经失效的桥。
  installPlaneSettings(undefined)
  booted.handle.dispose()
  await booted.ctx.fiber.dispose()
}

/** 读出组装后人格段的文本（没注册或为空串都返回 ''）。 */
async function personaText(booted) {
  const assembly = await booted.ctx.systemPrompt.assemble({ agent: booted.agent, scope: booted.agent })
  const section = (assembly.sections ?? []).find((entry) => entry.name === PERSONA_SECTION_NAME)
  return section?.text ?? ''
}

/** 一份已封存的灵魂卡 + 一份填过的身份卡。 */
function sealedCards() {
  const soul = emptySoul()
  soul.foundation.fields[0].value = '小安'
  soul.foundation.fields[2].value = '温和、直接'
  soul.foundation.initializedAt = '2026-12-01T00:00:00.000Z'
  soul.foundation.sealedAt = '2026-12-01T00:00:00.000Z'
  fillSoulCore(soul)
  soul.sections[0].items = ['先给结论，再给依据']
  const identity = emptyIdentity()
  identity.fields[0].value = '小明'
  identity.sections[0].items = ['老板']
  return { soul, identity }
}

test('F1 ①：设置就绪但**存储未就绪** ⇒ 人格段是空串（不注入"还没出生"的假声明）', async () => {
  const booted = await boot({ storeReady: false })
  try {
    const text = await personaText(booted)
    assert.equal(text, '', '存储读不到时这一轮什么都不注入')
    assert.doesNotMatch(text, /第一次醒来/, '**不得**宣告"未出生"——那可能是假话')
    assert.doesNotMatch(text, /第一次见面/, '引导语也不得出现')
  } finally {
    await teardown(booted)
  }
})

test('F1 ②：存储就绪 + 灵魂卡未出生 ⇒ 注入引导语（此时"未出生"是真话）', async () => {
  const booted = await boot({ storeReady: true })
  try {
    const text = await personaText(booted)
    assert.match(text, /第一次醒来/, '真·未出生时要照常引导')
    assert.match(text, /humanity_init/, '要告诉她用哪个工具写下来')
    assert.doesNotMatch(text, /## 你是/, '未出生时没有底色可注入')
  } finally {
    await teardown(booted)
  }
})

test('F1 ③：存储就绪 + 两张卡已写入 ⇒ 注入两段人格（不是引导语）', async () => {
  const booted = await boot({ storeReady: true })
  try {
    const { soul, identity } = sealedCards()
    await booted.plane.replace(SOUL_NAMESPACE, soul, undefined)
    await booted.plane.replace(IDENTITY_NAMESPACE, identity, undefined)
    await settle()

    const text = await personaText(booted)
    assert.match(text, /## 你是小安/, '已封存 ⇒ 应注入人格段')
    assert.match(text, /## 面前的人是谁：小明/, '两张卡各一段')
    assert.match(text, /怎么改这两张卡/, '操作约定段要带上（工具名与分工在那里）')
    assert.doesNotMatch(text, /第一次醒来/, '已封存时不得再说未出生')
  } finally {
    await teardown(booted)
  }
})

test('F1 反向：设置命名空间**没接上**（数据面设置服务缺席）⇒ 也不注入', async () => {
  // 只看 store 是不够的：一份"存储有、设置没接上"的组合里，卡片读到的是默认文档。
  const booted = await boot({ storeReady: true, withPlaneSettings: false })
  try {
    assert.equal(await personaText(booted), '', '命名空间没接上 ⇒ 这一轮不注入')
  } finally {
    await teardown(booted)
  }
})

test('F1 钉子：绕过 ready 直接渲染默认文档 ⇒ 真的会出现"第一次醒来"（这就是被修掉的假声明）', async () => {
  const { renderPersonaPrompt } = await import('../lib/persona/render.js')
  const { createDefaultSoul, createDefaultIdentity } = await import('../lib/persona/model.js')
  const text = renderPersonaPrompt(createDefaultSoul(), createDefaultIdentity(), { enabled: true })
  assert.match(text, /第一次醒来/, '空默认文档的渲染结果就是那句假声明（故 gate 不可删）')
})

test('注入的两段各自独立：只有灵魂卡有内容时身份段整段不写', async () => {
  const booted = await boot({ storeReady: true })
  try {
    const { soul } = sealedCards()
    await booted.plane.replace(SOUL_NAMESPACE, soul, undefined)
    await settle()

    const text = await personaText(booted)
    assert.match(text, /## 你是小安/)
    assert.equal(text.includes('## 面前的人是谁'), false, '身份卡还空着 ⇒ 那一段整个不出现')
    assert.equal(text.includes('第一次醒来'), false, '已封存 ⇒ 不再是引导语')
  } finally {
    await teardown(booted)
  }
})

test('独立判断：并进人格段，只在灵魂卡封存之后出现', async () => {
  const booted = await boot({ storeReady: true })
  try {
    const before = await personaText(booted)
    assert.equal(before.includes('## 保持你的独立'), false, '未封存 ⇒ 不注入')

    const { soul } = sealedCards()
    await booted.plane.replace(SOUL_NAMESPACE, soul, undefined)
    await settle()

    const after = await personaText(booted)
    assert.match(after, /## 保持你的独立/)
    assert.ok(after.indexOf('## 保持你的独立') > after.indexOf('## 你是'), '在她之后（这是"她的立场"）')
  } finally {
    await teardown(booted)
  }
})
