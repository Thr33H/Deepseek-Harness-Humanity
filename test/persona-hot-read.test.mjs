/**
 * 人格"热读"的测试（2026-09-23 真机反馈第 5 条：在工作台改了底色，对话里读不到）。
 *
 * 这条反馈指向一个**读取路径**的问题，不是渲染问题：
 * - `renderPersonaPrompt` 本身会把 `identityCard.fields` 里**所有**非空字段（含 `custom: true`）都渲出来；
 * - `PromptSection.text` 是函数，`assemble()` 每次拼装都重算（`dsh-system-prompt/lib/index.js:339`）。
 *
 * 于是唯一可疑的地方是**喂给它的那份文档是不是最新的**：`persona.read()` 每次都从数据面桥
 * `get()` 现取，写入也走同一个桥（同一个句柄、同一条读取路径），不存在"写进新的、读出旧的"。
 *
 * 这里钉两件事：
 * 1. **就绪边界**：读不到真文档时只给中性空文档，绝不把上一轮的旧值注入（那比不注入更糟）；
 * 2. **端到端热更新**（真实数据面 + 真实 `SystemPrompt`）：像工作台那样写一次，
 *    下一次 assemble 就带上新字段 —— 底色与信息一视同仁。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
/**
 * 一次装配里**模型真正会看到的文本**：系统提示词 + 各 section + 动态上下文。
 *
 * 人格与记忆走 `systemPrompt.section`（system role）；`assembly.prompt` 在某些组合下是 undefined，
 * 只看它或只看某一个数组都会得出"没注入"的错误结论。
 */
const seenText = (assembly) =>
  [
    assembly.prompt ?? '',
    ...(assembly.sections ?? []).map((section) => section.text),
    ...(assembly.contexts ?? []).map((entry) => entry.text),
  ].join('\n')

import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { createLog } from '../lib/log.js'
import { CORE_IDENTITY_KEYS } from '../lib/persona/constants.js'
import { createDefaultPersona } from '../lib/persona/model.js'
import { installPersonaInjection } from '../lib/persona/prompt.js'
import { renderPersonaPrompt } from '../lib/persona/render.js'
import { installPersonaSection, PERSONA_NAMESPACE } from '../lib/persona/section.js'
import { installDataPlane } from '../lib/data-plane.js'
import { createPlaneSettings, installPlaneSettings } from '../lib/plane-settings.js'

/** 一份"用户已经填过、并且加了自定义字段"的人格。 */
function personaWithCustomFields() {
  const persona = createDefaultPersona()
  persona.identityCard.fields[0].value = '小安'
  persona.identityCard.fields[1].value = '女'
  persona.identityCard.fields[2].value = '温和、直接'
  persona.identityCard.initializedAt = '2026-09-23T00:00:00.000Z'
  persona.identityCard.sealedAt = '2026-09-23T00:00:00.000Z'
  return persona
}

/** 等到 `ctx.inject` 的回调跑过（依赖就位后是微任务）。 */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

test('Bug A 设置服务尚未就绪时：读到的是空文档、不注入，绝不返回任何旧数据', async () => {
  // 真机现象："重启后第一个打开的旧会话读不到人格"。
  // 方案 3 的保证：就绪之前**只**给空文档（⇒ 渲染成空串 ⇒ 这一轮不注入），
  // 而不是把上一次进程读到的快照注入进去（那比不注入更糟：过时人格会和新人格打架）。
  const ctx = new Context() // 刻意**不挂** settings 服务
  const log = createLog(ctx, 'test')
  const persona = installPersonaSection(ctx, log, () => undefined)
  await tick()

  assert.equal(persona.attached, false, '没有设置服务时不该声称已接入')

  const read = persona.read()
  assert.equal(read.identityCard.fields.every((field) => field.value === ''), true, '必须是中性空文档')
  assert.equal(read.mutableLayer.userDefined.length, 0)

  // 注意：**文档本身**的 `initializedAt` 是空串，所以直接渲染会得到"人格尚未初始化"的引导语；
  // 真正决定"这一轮注不注入"的是注入 provider 的 `ready()` 闸（见下面两条接线用例与
  // prompt.ts 的 `PersonaPromptSource.ready`）—— 空文档不代表用户没初始化过，不能凭它指挥模型。
  assert.match(renderPersonaPrompt(read, { enabled: true }), /你第一次醒来/)

  await ctx.fiber.dispose()
})

test('Bug A（接线）：设置未就绪（ready=false）时，连"尚未初始化"的引导语都不注入', async () => {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  const agent = { id: 'main' }

  const dispose = installPersonaInjection(ctx, createLog(ctx, 'test'), {
    // 读取路径在设置未就绪时给空默认文档 —— 它的 initializedAt 也是空串，
    // 若不加 ready 闸，就会在启动窗口里向模型宣告"人格尚未初始化"（而用户其实早就初始化过）。
    read: () => createDefaultPersona(),
    ready: () => false,
    enabled: () => true,
  })
  await tick()

  const assembly = await ctx.systemPrompt.assemble({ agent, scope: agent })
  const text = seenText(assembly)
  assert.doesNotMatch(text, /你第一次醒来/, '未就绪 ⇒ 什么都不注入')
  assert.equal(assembly.sections.find((section) => section.name === 'humanity:persona')?.text, '')

  dispose()
  await ctx.fiber.dispose()
})

test('Bug A（接线）：已就绪且确实未初始化时才注入引导语', async () => {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  const agent = { id: 'main' }

  const dispose = installPersonaInjection(ctx, createLog(ctx, 'test'), {
    read: () => createDefaultPersona(),
    ready: () => true,
    enabled: () => true,
  })
  await tick()

  const assembly = await ctx.systemPrompt.assemble({ agent, scope: agent })
  const text = seenText(assembly)
  assert.match(text, /humanity_persona_init/)

  dispose()
  await ctx.fiber.dispose()
})

test('⭐ 端到端热更新：像工作台那样写一次底色，下一次 assemble 就带上新字段', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'humanity-hot-'))
  const ctx = new Context()
  try {
    await ctx.plugin(SystemPrompt, {})
    const log = createLog(ctx, 'test')
    // 人格文档现在住在自有数据面后面的文档表里：给一份内存表，其余走真实现。
    const values = new Map()
    let revision = 1
    const documents = {
      read: (ns) => (values.has(ns) ? { value: values.get(ns), revision, updatedAt: '' } : undefined),
      write: async (ns, value) => {
        values.set(ns, value)
        revision += 1
        return { value, revision, updatedAt: '' }
      },
      merge: async () => {
        throw new Error('人格只用整份写入')
      },
      list: () => [...values.keys()],
      peek: (ns) => values.get(ns),
    }
    const plane = installDataPlane(ctx, log)
    installPlaneSettings(createPlaneSettings(plane, () => documents, log))
    await tick()

    const persona = installPersonaSection(ctx, log, () => undefined)
    const disposeInjection = installPersonaInjection(ctx, log, {
      read: () => persona.read(),
      enabled: () => true,
    })
    await tick()

    // 装配主体 = agent 本身（`assembleContextFor` 的语义）；这里不提供 agents 注册表，
    // 于是走"有 agent 就注入"的那一支（与本条反馈无关，见 prompt.ts 的三级判定）。
    const agent = { id: 'main' }
    const assembled = async () => {
      const assembly = await ctx.systemPrompt.assemble({ agent, scope: agent })
      return seenText(assembly)
    }

    // 还没写过任何内容时：注入的是**初始化引导语**（而不是空串 —— 否则模型永远不知道要调 init）。
    const beforeAnyWrite = await assembled()
    assert.match(beforeAnyWrite, /humanity_persona_init/)
    assert.doesNotMatch(beforeAnyWrite, /人格底色/)

    // ① 用户在工作台保存第一版（含底色核心字段）—— 走的就是 `settings.replace` 这条路。
    const first = personaWithCustomFields()
    await plane.replace(PERSONA_NAMESPACE, first, undefined)
    assert.match(await assembled(), /姓名：小安/)

    // ② 用户又加了自定义字段（自定义字段A/B/C）并保存：**不重开会话、不重新注册**。
    const second = personaWithCustomFields()
    second.identityCard.fields.push({ key: '自定义字段A', value: '示例值A', custom: true })
    second.identityCard.fields.push({ key: '自定义字段B', value: '示例值B', custom: true })
    second.mutableLayer.sections[0].items = ['先生']
    await plane.replace(PERSONA_NAMESPACE, second, undefined)

    const text = await assembled()
    assert.match(text, /自定义字段A（自定义）：示例值A/, '底色的新字段必须在**下一轮**就出现')
    assert.match(text, /自定义字段B（自定义）：示例值B/)
    assert.match(text, /对TA的称呼：先生/, '信息同一轮写入也要生效（两层一视同仁）')

    disposeInjection()
  } finally {
    await ctx.fiber.dispose()
    await rm(dir, { recursive: true, force: true })
  }
})

test('⭐ 底色自定义字段确实被渲染（含顺序：核心三段式在前，自定义在后）', () => {
  const persona = personaWithCustomFields()
  persona.identityCard.fields.push({ key: '自定义字段A', value: '示例值A', custom: true })
  persona.identityCard.fields.push({ key: '归属地', value: '示例城市', custom: true })

  const text = renderPersonaPrompt(persona, { enabled: true })
  const lines = text.split('\n')

  assert.ok(lines.includes('- 姓名：小安'), '核心字段**不加**「（自定义）」标记')
  assert.ok(lines.includes('- 自定义字段A（自定义）：示例值A'))
  assert.ok(lines.includes('- 归属地（自定义）：示例城市'))
  assert.ok(
    lines.indexOf('- 姓名：小安') < lines.indexOf('- 自定义字段A（自定义）：示例值A'),
    '自定义字段跟随在底色字段列表之后（顺序来自文档本身，渲染不重排）',
  )
})

test('⭐ 空值的自定义字段不注入（只写名字没写内容不该进提示词）', () => {
  const persona = personaWithCustomFields()
  persona.identityCard.fields.push({ key: '自定义字段A', value: '   ', custom: true })

  assert.doesNotMatch(renderPersonaPrompt(persona, { enabled: true }), /自定义字段A/)
})
