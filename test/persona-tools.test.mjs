/**
 * 人格 Agent 工具的测试（真实工具管线 + 真实数据面）。
 *
 * 为什么用**真实** `dsh-tools` / `dsh-system-prompt` 而不是替身：
 * 这一层要证明的恰恰是"DSH 的管线真的执行了我们的判定"——
 * - `defineTool` 真的把参数 schema 编译成了模型可见契约；
 * - `ctx.tools.guard()` 真的在**函数体之前**拦住了越权调用（替身测不到"先于函数体"）；
 * - 封存写进的是真的文档表，而不是内存里的一份副本。
 * 假货会把上面三条全部替换掉，于是测试全绿但线上仍然能被改。
 *
 * ### 2026-12-01：一张卡变两张
 *
 * 出生由 `humanity_init` **一次写两张卡**（她是谁 + 面前的人是谁），灵魂固定字段随即封存；
 * 之后的日常写入分成 `humanity_soul_update`（她那一侧）/ `humanity_identity_update`（对方那一侧），
 * 以及封存后唯一能改固定字段的 `humanity_soul_profile`（先问再写）。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'

import { installDataPlane } from '../lib/data-plane.js'
import { installIdentityStore, installSoulStore } from '../lib/persona/document.js'
import { CHARACTER_AXES, IDENTITY_SECTION_TITLES, SOUL_SECTION_TITLES } from '../lib/persona/constants.js'
import { IDENTITY_UPDATE_TOOL } from '../lib/persona/identity.js'
import { INIT_TOOL } from '../lib/persona/init.js'
import { SOUL_PROFILE_TOOL } from '../lib/persona/soul-profile.js'
import { SOUL_UPDATE_TOOL } from '../lib/persona/soul-update.js'
import { createPersonaSealer } from '../lib/persona/seal.js'
import { installPersonaTools } from '../lib/persona/tools.js'
import { NOT_INITIALIZED_REASON, SEALED_REASON } from '../lib/persona/tool-helpers.js'
import { OUTCOME_REASON } from '../lib/persona/tool-approval.js'
import { createLog } from '../lib/log.js'
import { createPlaneSettings, installPlaneSettings } from '../lib/plane-settings.js'

/** 等到某个工具真的出现在工具表里（最多 50 个宏任务）。 */
async function waitForTool(ctx, name) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (ctx.tools.schemas().some((schema) => schema.name === name)) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`工具 ${name} 没有在预期时间内注册`)
}

/** 起一套真实宿主：系统提示 + 工具管线 + 数据面，再挂上两张卡与全部人格工具。 */
async function boot(options = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'humanity-tools-'))
  const ctx = new Context()
  const log = createLog(ctx, 'test')
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, {})

  // 两张卡住在自有数据面后面的文档表里：给一份内存表，其余走真实现。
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
      throw new Error('卡片只用整份写入')
    },
    list: () => [...values.keys()],
    peek: (ns) => values.get(ns),
  }
  const plane = installDataPlane(ctx, log)
  installPlaneSettings(createPlaneSettings(plane, () => documents, log))
  if (options.approval !== undefined) {
    await ctx.plugin({
      name: 'fake-approval',
      apply(c) {
        c.provide('approval', {
          request: async (req) => {
            options.approval.seen.push(req)
            return typeof options.approval.outcome === 'function'
              ? options.approval.outcome(req)
              : options.approval.outcome
          },
        })
      },
    })
  }

  const history = []
  const sink = () => (entry) => history.push(entry)
  const soul = installSoulStore(ctx, log, sink)
  const identity = installIdentityStore(ctx, log, sink)
  // 数据面里的文档与存储是两件事：注册上只是"通道有了"，要先通知"数据可读了"，工具才会现身。
  soul.notifyStoreReady()
  identity.notifyStoreReady()
  // 预置一份文档（用来测"已出生"的注册形态）时，先写再装工具。
  if (options.soul !== undefined) await soul.write(options.soul, 'user')
  if (options.identity !== undefined) await identity.write(options.identity, 'user')
  // 身份卡那条写入可以人为失败：用来测"封存失败就什么都不写"（不再有半个人）。
  const identityForTools = options.identityWriteError === undefined
    ? identity
    : {
        ...identity,
        write: async () => {
          throw options.identityWriteError
        },
      }
  /** 假的封存模型：真正的封存流程会拿它的输出补全她那一侧并推导性格。 */
  const fakeLlm = options.llm ?? {
    route: () => ({ provider: 'test', model: 'test' }),
    streamText: async () => ({
      text: JSON.stringify({
        fields: {},
        sections: { 说话风格: [], 行为边界: [] },
        character: options.axes ?? fourAxes(),
      }),
      inputTokens: 1,
      outputTokens: 1,
      finishReason: 'stop',
    }),
  }
  const sealer = createPersonaSealer({ soul, identity: identityForTools, llm: fakeLlm, log })
  const tools = installPersonaTools(ctx, log, {
    soul,
    identity: identityForTools,
    sealer,
    ...(options.setBirthday === undefined ? {} : { setBirthday: options.setBirthday }),
  })
  await waitForTool(ctx, options.soul === undefined ? INIT_TOOL : SOUL_UPDATE_TOOL)

  return {
    ctx,
    soul,
    identity,
    tools,
    history,
    plane,
    call: (name, args) =>
      ctx.tools.execute({
        callId: `call-${name}`,
        name,
        arguments: args,
        signal: new AbortController().signal,
        ...(options.agent === undefined ? {} : { agent: options.agent }),
      }),
    textOf: (result) => result.content.map((block) => block.text ?? '').join('\n'),
    dispose: async () => {
      // 登记是进程级的：不摘除，下一条用例会继承这份已经失效的桥。
      installPlaneSettings(undefined)
      tools.dispose()
      await ctx.fiber.dispose()
      await rm(dir, { recursive: true, force: true })
    },
  }
}

/** 四根性格轴的范围（有宽有窄，理由各不同）。 */
function fourAxes() {
  return [
    { key: 'stability', min: 0.35, max: 0.62, reason: '看起来淡定，其实心里会翻' },
    { key: 'extraversion', min: 0.28, max: 0.52, reason: '不太主动，但熟了话会变多' },
    { key: 'agreeableness', min: 0.55, max: 0.8, reason: '不爱起冲突，但也不会什么都忍' },
    { key: 'openness', min: 0.72, max: 0.96, reason: '对没见过的东西几乎没有抵抗力' },
  ]
}

/** 一次完整的初始化参数：两张卡的固定字段（性格由封存流程推导，不再由模型给）。 */
function initArgs(overrides = {}) {
  return {
    soul: {
      fields: [
        { key: '姓名', value: '小安' },
        { key: '性别', value: '女' },
        { key: '人格偏好', value: '温和、直接' },
        { key: '主语言', value: '中文' },
      ],
    },
    identity: {
      fields: [
        { key: '名字', value: '小明' },
        { key: '性别', value: '男' },
        { key: '生日', value: '5 月 20' },
      ],
    },
    ...overrides,
  }
}

/** 把一次初始化做完，返回harness。 */
async function bootBorn(options = {}) {
  const harness = await boot(options)
  const result = await harness.call(INIT_TOOL, initArgs())
  assert.equal(result.isError, false, `前置条件：初始化应当成功（${harness.textOf(result)}）`)
  return harness
}

/* ───────────────────────── 注册与出生 ───────────────────────── */

test('出生：给了生日就写进顶层配置', async () => {
  const written = []
  const harness = await boot({ setBirthday: async (value) => { written.push(value) } })
  try {
    const ok = await harness.call(INIT_TOOL, initArgs({ birthday: '2001-11-11' }))
    assert.equal(ok.isError, false, harness.textOf(ok))
    assert.deepEqual(written, ['2001-11-11'], '生日写进顶层配置')
  } finally {
    await harness.dispose()
  }
})

test('出生：她没报生日 ⇒ 写封存日期（界面上不能只留一个空格子）', async () => {
  const written = []
  const harness = await boot({ setBirthday: async (value) => { written.push(value) } })
  try {
    const result = await harness.call(INIT_TOOL, initArgs())
    assert.equal(result.isError, false, harness.textOf(result))
    const bornDay = harness.soul.read().foundation.sealedAt.slice(0, 10)
    assert.deepEqual(written, [bornDay], '她说"按今天算"，那本身就是一个真实的日子')
    assert.doesNotMatch(harness.textOf(result), /不是 年-月-日/, '没报生日不是异常，不必惊动她')
  } finally {
    await harness.dispose()
  }
})

test('出生：生日写法认不出 ⇒ 落到出生那天，并告诉她去工作台改（不猜年份）', async () => {
  const written = []
  const dir = await import('node:fs/promises').then((fs) => fs.mkdtemp('birthday-'))
  const harness = await boot({
    setBirthday: async (value) => { written.push(value) },
    dir,
  })
  try {
    const bad = await harness.call(INIT_TOOL, initArgs({ birthday: '2001.11.11' }))
    assert.equal(bad.isError, false)
    const bornDay = harness.soul.read().foundation.sealedAt.slice(0, 10)
    assert.deepEqual(written, [bornDay], '认不出的写法不硬塞进配置，落回出生那天')
    assert.match(harness.textOf(bad), /不是 年-月-日 的写法/)
  } finally {
    await harness.dispose()
    await import('node:fs/promises').then((fs) => fs.rm(dir, { recursive: true, force: true }))
  }
})

test('封存写不进去：什么都没封 ⇒ 结果说清原因，可以重来（不再有半个人）', async () => {
  const harness = await boot({ identityWriteError: new Error('存储拒绝写入') })
  try {
    const result = await harness.call(INIT_TOOL, initArgs())
    assert.equal(result.isError, false, harness.textOf(result))

    const text = harness.textOf(result)
    assert.match(text, /写入失败/, '失败要在结果里说出来')
    assert.match(text, /存储拒绝写入/, '原因要原样带上')
    // 身份卡先写、灵魂最后写（封存标记是提交点）：身份写失败时灵魂一个字都没动。
    assert.equal(harness.soul.read().foundation.sealedAt, '', '灵魂没有封存')
    assert.equal(harness.soul.read().foundation.initializedAt, '', '也没有出生')
    assert.deepEqual(
      harness.identity.read().fields.map((field) => field.value),
      ['', '', ''],
      '身份卡同样没写进去',
    )
  } finally {
    await harness.dispose()
  }
})

test('生日写不进去：出生照常，结果里说清"没记上"', async () => {
  const harness = await boot({
    setBirthday: async () => {
      throw new Error('配置只读')
    },
  })
  try {
    const result = await harness.call(INIT_TOOL, initArgs({ birthday: '2001-11-11' }))
    assert.equal(result.isError, false)
    assert.match(harness.textOf(result), /生日没记上/)
    assert.match(harness.textOf(result), /配置只读/)
    assert.notEqual(harness.soul.read().foundation.sealedAt, '', '出生本身照常完成')
  } finally {
    await harness.dispose()
  }
})

test('出生前只注册 humanity_init（更新工具整批下线，模型看不见就不会模仿）', async () => {
  const harness = await boot()
  try {
    const names = harness.ctx.tools.schemas().map((schema) => schema.name)
    assert.ok(names.includes(INIT_TOOL), '未出生时必须有 init')
    for (const name of [SOUL_UPDATE_TOOL, SOUL_PROFILE_TOOL, IDENTITY_UPDATE_TOOL]) {
      assert.equal(names.includes(name), false, `未出生时不该有 ${name}`)
    }
    const init = harness.ctx.tools.schemas().find((schema) => schema.name === INIT_TOOL)
    // 参数 schema 是模型可见的部分：两张卡的固定字段名都要在里面。
    for (const key of ['姓名', '人格偏好', '主语言', '名字', '生日']) {
      assert.ok(JSON.stringify(init.parameters).includes(key), `init 的参数说明里缺少「${key}」`)
    }
  } finally {
    await harness.dispose()
  }
})

test('出生之后 init 整个下线，换成三个日常工具', async () => {
  const harness = await bootBorn()
  try {
    const names = harness.ctx.tools.schemas().map((schema) => schema.name)
    assert.equal(names.includes(INIT_TOOL), false, '封存之后 init 必须从工具表消失')
    for (const name of [SOUL_UPDATE_TOOL, SOUL_PROFILE_TOOL, IDENTITY_UPDATE_TOOL]) {
      assert.ok(names.includes(name), `出生之后必须有 ${name}`)
    }
  } finally {
    await harness.dispose()
  }
})

test('init：一次写两张卡，并把灵魂的固定字段封存', async () => {
  const harness = await boot()
  try {
    const result = await harness.call(INIT_TOOL, initArgs())
    assert.equal(result.isError, false)

    const soul = harness.soul.read()
    assert.deepEqual(
      soul.foundation.fields.map((field) => [field.key, field.value]),
      [
        ['姓名', '小安'],
        ['性别', '女'],
        ['人格偏好', '温和、直接'],
        ['主语言', '中文'],
      ],
    )
    // P-002：初始化与封存是**独立标记**，不靠内容比对。
    assert.notEqual(soul.foundation.initializedAt, '')
    assert.equal(soul.foundation.sealedAt, soul.foundation.initializedAt, '出生即封存')
    // 性格一起封存：范围落在 0–1，此刻的值取范围中点。
    assert.equal(soul.character.derivedAt, soul.foundation.initializedAt)
    assert.deepEqual(soul.character.axes.map((axis) => axis.key), [...CHARACTER_AXES])
    assert.deepEqual(
      soul.character.axes.map((axis) => axis.value),
      [0.49, 0.4, 0.68, 0.84],
    )

    const identity = harness.identity.read()
    assert.deepEqual(
      identity.fields.map((field) => [field.key, field.value]),
      [
        ['名字', '小明'],
        ['性别', '男'],
        ['生日', '5 月 20'],
      ],
    )

    const text = harness.textOf(result)
    assert.match(result.value.message, /已封存/, '结果里的一句话结论要说清"封存完成"')
    assert.match(text, /小安/)
    assert.match(text, /固定字段：/, '成功时展示实际写入的字段（P-003）')
    assert.match(text, /已封存/, '第一行是这次调用的一句话结论')
  } finally {
    await harness.dispose()
  }
})

test('init：固定字段全空时拒绝，一张卡都不写（封存一张空卡没有意义）', async () => {
  const harness = await boot()
  try {
    const result = await harness.call(INIT_TOOL, initArgs({ soul: { fields: [] } }))
    assert.equal(result.isError, false, '这是工具结果里的拒绝，不是管线错误')
    assert.match(harness.textOf(result), /还没填/)
    assert.equal(harness.soul.read().foundation.initializedAt, '')
    assert.equal(harness.identity.read().fields[0].value, '')
  } finally {
    await harness.dispose()
  }
})

test('init：封存模型没给全性格 ⇒ 整次不写（只写一半会让"她是谁"停在半成品）', async () => {
  const harness = await boot({ axes: fourAxes().slice(0, 3) })
  try {
    const result = await harness.call(INIT_TOOL, initArgs())
    assert.equal(result.isError, false)
    assert.match(harness.textOf(result), /性格没长出来/)

    // 固定字段一个字都没写进去（否则它会带着"已封存"的半张卡活下来）。
    assert.equal(harness.soul.read().foundation.initializedAt, '')
    assert.equal(harness.soul.read().foundation.sealedAt, '')
    assert.equal(harness.identity.read().fields[0].value, '', '对方那三项也不写')
  } finally {
    await harness.dispose()
  }
})

test('init：身份卡只认三项（多给的键折进词条之前就被丢掉）', async () => {
  const harness = await boot()
  try {
    const args = initArgs()
    args.identity.fields.push({ key: '职业', value: '程序员' })
    const result = await harness.call(INIT_TOOL, args)
    assert.equal(result.isError, false)

    const identity = harness.identity.read()
    assert.deepEqual(
      identity.fields.map((field) => field.key),
      ['名字', '性别', '生日'],
      '身份卡不允许自定义固定字段',
    )
    assert.deepEqual(identity.entries, [], 'init 也不写词条（那是身份整理的事）')
  } finally {
    await harness.dispose()
  }
})

test('封存之后再次初始化被拒：guard 在函数体之前拦下（钉到 guard 原文）', async () => {
  const harness = await bootBorn()
  try {
    const sealedAt = harness.soul.read().foundation.sealedAt
    const second = await harness.call(INIT_TOOL, initArgs())

    assert.equal(second.isError, true, '第二次初始化必须失败')
    assert.ok(harness.textOf(second).includes(SEALED_REASON), '这次拒绝必须来自 guard 的封存理由原文')
    assert.equal(harness.soul.read().foundation.fields[0].value, '小安', '被拒之后一个字都没变')
    assert.equal(harness.soul.read().foundation.sealedAt, sealedAt)
  } finally {
    await harness.dispose()
  }
})

/* ───────────────────────── 灵魂整理 ───────────────────────── */

test('soul_update：出生前被拒（guard 的未初始化理由原文）', async () => {
  const harness = await boot()
  try {
    const result = await harness.call(SOUL_UPDATE_TOOL, { sections: [{ title: '说话风格', items: ['话少'] }] })
    assert.equal(result.isError, true)
    assert.ok(harness.textOf(result).includes(NOT_INITIALIZED_REASON))
  } finally {
    await harness.dispose()
  }
})

test('soul_update：只改点名的小节，漏传的不动；自定义小节照常可写', async () => {
  const harness = await bootBorn()
  try {
    const result = await harness.call(SOUL_UPDATE_TOOL, {
      sections: [
        { title: '说话风格', items: ['先给结论，再给依据'] },
        { title: '雷区', items: ['别拿家人开玩笑'] },
      ],
    })
    assert.equal(result.isError, false, harness.textOf(result))

    const soul = harness.soul.read()
    assert.deepEqual(soul.sections.find((section) => section.title === '说话风格').items, ['先给结论，再给依据'])
    assert.deepEqual(soul.sections.find((section) => section.title === '雷区').items, ['别拿家人开玩笑'])
    assert.deepEqual(
      soul.sections.find((section) => section.title === '行为边界').items,
      [],
      '漏传 = 不动（这里原本就是空的）',
    )
    // 两张卡的固定字段都不受影响。
    assert.equal(soul.foundation.fields[0].value, '小安')
    assert.equal(harness.identity.read().fields[0].value, '小明')
    assert.match(harness.textOf(result), /你自己/)
  } finally {
    await harness.dispose()
  }
})

test('soul_update：传 items: [] = 显式清空 ⇒ 先问一次，拒绝就不写', async () => {
  const approval = { seen: [], outcome: 'rejected' }
  const harness = await bootBorn({ approval })
  try {
    await harness.call(SOUL_UPDATE_TOOL, { sections: [{ title: '行为边界', items: ['不接别的称呼'] }] })

    const cleared = await harness.call(SOUL_UPDATE_TOOL, { sections: [{ title: '行为边界', items: [] }] })
    assert.equal(approval.seen.length, 1, '会删掉对方能看到的内容，必须问一次')
    assert.match(approval.seen[0].reason, /行为边界/)
    assert.equal(cleared.isError, false)
    assert.ok(harness.textOf(cleared).includes(OUTCOME_REASON.rejected), '把"对方拒绝了"如实回报')
    assert.deepEqual(
      harness.soul.read().sections.find((section) => section.title === '行为边界').items,
      ['不接别的称呼'],
      '拒绝后内容还在',
    )
  } finally {
    await harness.dispose()
  }
})

test('soul_update：对方点确认才真的清空；没确认入口时 fail-closed（一律不写）', async () => {
  const approval = { seen: [], outcome: 'allowed-once' }
  const harness = await bootBorn({ approval })
  try {
    await harness.call(SOUL_UPDATE_TOOL, { sections: [{ title: '行为边界', items: ['不接别的称呼'] }] })
    const cleared = await harness.call(SOUL_UPDATE_TOOL, { sections: [{ title: '行为边界', items: [] }] })
    assert.equal(cleared.isError, false, harness.textOf(cleared))
    assert.deepEqual(harness.soul.read().sections.find((section) => section.title === '行为边界').items, [])
  } finally {
    await harness.dispose()
  }

  // 另一半：环境里没有审批服务 ⇒ unavailable ⇒ 不写（不是"默认同意"）。
  const sealed = await bootBorn()
  try {
    await sealed.call(SOUL_UPDATE_TOOL, { sections: [{ title: '行为边界', items: ['不接别的称呼'] }] })
    const denied = await sealed.call(SOUL_UPDATE_TOOL, { sections: [{ title: '行为边界', items: [] }] })
    assert.equal(denied.isError, false)
    assert.ok(sealed.textOf(denied).includes(OUTCOME_REASON.unavailable))
    assert.deepEqual(sealed.soul.read().sections.find((section) => section.title === '行为边界').items, ['不接别的称呼'])
  } finally {
    await sealed.dispose()
  }
})

test('soul_update：参数里夹带固定字段时 guard 直接拒（不依赖"schema 里没写"）', async () => {
  const harness = await bootBorn()
  try {
    const result = await harness.call(SOUL_UPDATE_TOOL, {
      sections: [{ title: '说话风格', items: ['话少'] }],
      fields: [{ key: '姓名', value: '别人' }],
    })
    assert.equal(result.isError, true)
    assert.ok(harness.textOf(result).includes(SEALED_REASON))
    assert.equal(harness.soul.read().foundation.fields[0].value, '小安')
  } finally {
    await harness.dispose()
  }
})

/* ───────────────────────── 固定字段修正 ───────────────────────── */

test('soul_profile：只改点名的键，走确认才写（封存语义不松动）', async () => {
  const approval = { seen: [], outcome: 'allowed-once' }
  const harness = await bootBorn({ approval })
  try {
    const result = await harness.call(SOUL_PROFILE_TOOL, { set: [{ key: '姓名', value: '小安二号' }] })

    assert.equal(result.isError, false, harness.textOf(result))
    assert.equal(approval.seen.length, 1, '必须先在对话里问一句')
    assert.match(approval.seen[0].toolName, /profile/)
    assert.equal(harness.soul.read().foundation.fields[0].value, '小安二号')
    assert.equal(harness.soul.read().foundation.fields[1].value, '女', '没点名的键一个字不动')
    assert.match(harness.textOf(result), /小安二号/)
  } finally {
    await harness.dispose()
  }
})

test('soul_profile：对方拒绝 / 没有确认入口都不写', async () => {
  const approval = { seen: [], outcome: 'rejected' }
  const harness = await bootBorn({ approval })
  try {
    const result = await harness.call(SOUL_PROFILE_TOOL, { set: [{ key: '姓名', value: '小安二号' }] })
    assert.equal(result.isError, false)
    assert.ok(harness.textOf(result).includes(OUTCOME_REASON.rejected))
    assert.equal(harness.soul.read().foundation.fields[0].value, '小安')
  } finally {
    await harness.dispose()
  }

  const bare = await bootBorn()
  try {
    const result = await bare.call(SOUL_PROFILE_TOOL, { set: [{ key: '姓名', value: '小安二号' }] })
    assert.equal(result.isError, false)
    assert.ok(bare.textOf(result).includes(OUTCOME_REASON.unavailable))
    assert.equal(bare.soul.read().foundation.fields[0].value, '小安')
  } finally {
    await bare.dispose()
  }
})

test('soul_profile：remove 只删自定义字段；核心四项删不掉；没有变化就不写', async () => {
  const approval = { seen: [], outcome: 'allowed-once' }
  const harness = await bootBorn({ approval })
  try {
    await harness.call(SOUL_PROFILE_TOOL, { set: [{ key: '癖好', value: '被打屁股' }] })
    assert.equal(harness.soul.read().foundation.fields.some((field) => field.key === '癖好'), true)
    assert.equal(approval.seen.length, 1, '新增自定义字段同样改了封存那一层，还是要问')

    const removed = await harness.call(SOUL_PROFILE_TOOL, { set: [], remove: ['癖好', '姓名'] })
    assert.equal(removed.isError, false, harness.textOf(removed))
    assert.equal(harness.soul.read().foundation.fields.some((field) => field.key === '癖好'), false, '自定义字段被删掉')
    assert.equal(
      harness.soul.read().foundation.fields.some((field) => field.key === '姓名'),
      true,
      '核心四项删不掉（删了工作台与注入都缺一角）',
    )

    approval.seen.length = 0
    const noop = await harness.call(SOUL_PROFILE_TOOL, { set: [{ key: '姓名', value: '小安' }] })
    assert.equal(noop.isError, false)
    assert.equal(noop.value.ok, true)
    assert.equal(approval.seen.length, 0, '没有变化时不该打扰对方')
    assert.match(noop.value.message, /没有任何变化/)
  } finally {
    await harness.dispose()
  }
})

/* ───────────────────────── 身份整理 ───────────────────────── */

test('identity_update：小节是快照（漏传不动），词条不传 = 不动', async () => {
  const harness = await bootBorn()
  try {
    const result = await harness.call(IDENTITY_UPDATE_TOOL, {
      sections: [{ title: '称呼', items: ['老板'] }],
    })
    assert.equal(result.isError, false, harness.textOf(result))

    const identity = harness.identity.read()
    assert.deepEqual(identity.sections.find((section) => section.title === '称呼').items, ['老板'])
    assert.deepEqual(identity.sections.find((section) => section.title === '关系').items, [], '漏传 = 不动')
    assert.deepEqual(identity.entries, [], '词条不传 = 不动')
    assert.equal(identity.fields[0].value, '小明', '固定三项不在这个工具里')
  } finally {
    await harness.dispose()
  }
})

test('identity_update：词条是整表 —— 传了就整表替换，传空数组 = 清空', async () => {
  const harness = await bootBorn()
  try {
    await harness.call(IDENTITY_UPDATE_TOOL, {
      sections: [],
      entries: [
        { key: '职业', value: '程序员' },
        { key: '家人', value: '一个妹妹' },
      ],
    })
    assert.deepEqual(
      harness.identity.read().entries.map((entry) => entry.key),
      ['职业', '家人'],
    )

    const cleared = await harness.call(IDENTITY_UPDATE_TOOL, { sections: [], entries: [] })
    assert.equal(cleared.isError, false, harness.textOf(cleared))
    assert.deepEqual(harness.identity.read().entries, [], '传空数组 = 清空整表')
  } finally {
    await harness.dispose()
  }
})

test('identity_update：词条与固定字段同名 / 重复键 ⇒ 拒绝并给出结构化原因', async () => {
  const harness = await bootBorn()
  try {
    const shadow = await harness.call(IDENTITY_UPDATE_TOOL, {
      sections: [],
      entries: [{ key: '名字', value: '冒牌' }],
    })
    assert.equal(shadow.isError, false, '校验不通过是工具结果里的拒绝，不是管线错误')
    assert.match(harness.textOf(shadow), /card\.entry-shadow/)
    assert.deepEqual(harness.identity.read().entries, [])

    const duplicate = await harness.call(IDENTITY_UPDATE_TOOL, {
      sections: [],
      entries: [
        { key: '职业', value: '程序员' },
        { key: '职业', value: '产品经理' },
      ],
    })
    assert.match(harness.textOf(duplicate), /card\.entry-duplicate/)
    assert.deepEqual(harness.identity.read().entries, [])
  } finally {
    await harness.dispose()
  }
})

test('identity_update：出生前被拒；夹带固定字段同样被 guard 拦下', async () => {
  const harness = await boot()
  try {
    const beforeBirth = await harness.call(IDENTITY_UPDATE_TOOL, { sections: [{ title: '称呼', items: ['老板'] }] })
    assert.equal(beforeBirth.isError, true)
    assert.ok(harness.textOf(beforeBirth).includes(NOT_INITIALIZED_REASON))
  } finally {
    await harness.dispose()
  }

  const born = await bootBorn()
  try {
    const smuggled = await born.call(IDENTITY_UPDATE_TOOL, {
      sections: [],
      fields: [{ key: '名字', value: '别人' }],
    })
    assert.equal(smuggled.isError, true)
    assert.ok(born.textOf(smuggled).includes(SEALED_REASON))
    assert.equal(born.identity.read().fields[0].value, '小明')
  } finally {
    await born.dispose()
  }
})

test('identity_update：多余的小节名折进词条（身份卡不允许自定义小节）', async () => {
  const harness = await bootBorn()
  try {
    const result = await harness.call(IDENTITY_UPDATE_TOOL, {
      sections: [{ title: '职业', items: ['程序员', '写过五年后端'] }],
    })
    assert.equal(result.isError, false, harness.textOf(result))

    const identity = harness.identity.read()
    assert.deepEqual(
      identity.sections.map((section) => section.title),
      [...IDENTITY_SECTION_TITLES],
      '小节集合锁定为三个',
    )
    assert.deepEqual(identity.entries, [{ key: '职业', value: '程序员；写过五年后端' }], '多余的信息不丢，折进词条')
  } finally {
    await harness.dispose()
  }
})

/* ───────────────────────── 历史与两张卡的隔离 ───────────────────────── */

test('写入被取代的旧内容进历史（两张卡共用同一张表，路径各自带前缀）', async () => {
  const harness = await bootBorn()
  try {
    harness.history.length = 0
    await harness.call(SOUL_UPDATE_TOOL, { sections: [{ title: '说话风格', items: ['先给结论'] }] })
    await harness.call(SOUL_UPDATE_TOOL, { sections: [{ title: '说话风格', items: ['先说结论，再补依据'] }] })

    const soulHistory = harness.history.filter((entry) => entry.path === 'sections.说话风格')
    assert.deepEqual(
      soulHistory.map((entry) => entry.previous),
      ['先给结论'],
      '被改写的旧条目留档（30 天内翻得回来）',
    )

    harness.history.length = 0
    await harness.call(IDENTITY_UPDATE_TOOL, { sections: [], entries: [{ key: '职业', value: '程序员' }] })
    await harness.call(IDENTITY_UPDATE_TOOL, { sections: [], entries: [{ key: '职业', value: '产品经理' }] })
    const entryHistory = harness.history.filter((entry) => entry.path === 'entries.职业')
    assert.deepEqual(entryHistory.map((entry) => entry.previous), ['程序员'])
    assert.equal(entryHistory[0].source, 'agent', '历史里要能看出是谁改的')
  } finally {
    await harness.dispose()
  }
})

test('两张卡各写各的：改她那一侧不会碰对方的卡（两个命名空间、两份数据）', async () => {
  const harness = await bootBorn()
  try {
    const identityBefore = JSON.stringify(harness.identity.read())
    await harness.call(SOUL_UPDATE_TOOL, { sections: [{ title: '说话风格', items: ['话少'] }] })
    assert.equal(JSON.stringify(harness.identity.read()), identityBefore, '身份卡一个字节都没动')

    const soulBefore = JSON.stringify(harness.soul.read().sections)
    await harness.call(IDENTITY_UPDATE_TOOL, { sections: [{ title: '关系', items: ['老板'] }] })
    assert.equal(JSON.stringify(harness.soul.read().sections), soulBefore, '灵魂卡一个字节都没动')
  } finally {
    await harness.dispose()
  }
})

test('两张卡的工具都用同一套结果契约：成功展示写入内容，失败说清为什么没写', async () => {
  const harness = await bootBorn()
  try {
    const ok = await harness.call(SOUL_UPDATE_TOOL, { sections: [{ title: '说话风格', items: ['先给结论'] }] })
    const okValue = ok.value
    assert.equal(okValue.ok, true)
    assert.equal(okValue.card, 'soul')
    assert.equal(okValue.action, 'update')
    assert.deepEqual(okValue.issues, [])
    assert.equal(okValue.sections.find((section) => section.title === '说话风格').items[0], '先给结论')

    const refused = await harness.call(IDENTITY_UPDATE_TOOL, {
      sections: [],
      entries: [{ key: '名字', value: '冒牌' }],
    })
    assert.equal(refused.value.ok, false)
    assert.equal(refused.value.card, 'identity')
    assert.ok(refused.value.issues.some((issue) => issue.severity === 'rejected'))
  } finally {
    await harness.dispose()
  }
})
