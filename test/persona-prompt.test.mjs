/**
 * 两张卡的**提示词注入**测试（T0）。
 *
 * 版式是 2026-12-01 用户定稿的：她是谁（`## 你是X` / `## 你怎么做`）与面前的人是谁
 * （`## 面前的人是谁`）**分开两段**。混成一段，模型迟早会把对方的属性安到自己头上 ——
 * 真机上出现过"把对 TA 的称呼写进底色自定义字段"。
 *
 * 三层，各钉一件事：
 * 1. **渲染规则**（纯函数）：开关关掉不注入、没出生只给引导语、两段各自独立、`{{` 中和；
 * 2. **独立判断**：并进人格段，夹在"她"和"他"中间；只在主 Agent、封存之后、开关打开时出现；
 * 3. **接线**（真实 `SystemPrompt`）：`text` 是函数 ⇒ 每轮重读；主 Agent 有、子代理没有；
 *    `ready()` 说"读不到"时连引导语都不注入（否则会向模型宣告一句可能是假话的"未初始化"）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'

import { createLog } from '../lib/log.js'
import { CARD_OPS_GUIDE, firstMeetingPrompt, INDEPENDENT_JUDGMENT_PROMPT } from '../lib/persona/prompt-texts.js'
import {
  installPersonaInjection,
  PERSONA_SECTION_NAME,
  PERSONA_SECTION_ORDER,
} from '../lib/persona/prompt.js'
import { renderIdentityPrompt, renderPersonaPrompt, renderSoulPrompt } from '../lib/persona/render.js'
import { createDefaultIdentity, createDefaultSoul } from '../lib/persona/model.js'
import { emptyIdentity, emptySoul } from './helpers/persona-fake.mjs'
import { fillSoulCore } from './helpers/persona-fake.mjs'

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

/** 一次 `ctx.inject` 回调需要在依赖就位后的微任务里跑，等一拍再断言。 */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

/** 未初始化那段开头要写"今天是几号"：测试钉死日期，否则结果随日历漂移。 */
const FIXED_NOW = new Date(2026, 11, 1)

/** 一份"已出生"的灵魂卡（姓名可解析成「小安」）。 */
function bornSoul(overrides = {}) {
  const soul = emptySoul()
  soul.foundation.fields[0].value = overrides.name ?? '小安'
  soul.foundation.fields[1].value = '女'
  soul.foundation.fields[2].value = '温和、直接'
  soul.foundation.fields[3].value = '中文'
  soul.foundation.initializedAt = '2026-12-01T00:00:00.000Z'
  soul.foundation.sealedAt = '2026-12-01T00:00:00.000Z'
  fillSoulCore(soul)
  soul.character = {
    derivedAt: '2026-12-01T00:00:00.000Z',
    axes: [
      { key: 'stability', min: 0.45, max: 0.7, value: 0.6, reason: '心也会翻' },
      { key: 'extraversion', min: 0.7, max: 0.95, value: 0.89, reason: '话往外喷' },
      { key: 'agreeableness', min: 0.1, max: 0.45, value: 0.375, reason: '不肯先退' },
      { key: 'openness', min: 0.6, max: 0.95, value: 0.765, reason: '想凑近' },
    ],
  }
  soul.sections[0].items = ['先给结论，再给依据']
  return soul
}

/** 一份"对方已经填过"的身份卡。 */
function filledIdentity() {
  const identity = emptyIdentity()
  identity.fields[0].value = '小明'
  identity.fields[1].value = '男'
  identity.fields[2].value = '5 月 20'
  identity.sections[0].items = ['老板']
  identity.sections[2].items = ['别拿家人开玩笑']
  identity.entries.push({ key: '职业', value: '程序员' })
  return identity
}

test('渲染：开关关掉 → 空串（两张卡都不注入，可一键关闭）', () => {
  assert.equal(renderPersonaPrompt(bornSoul(), filledIdentity(), { enabled: false }), '')
  assert.equal(renderPersonaPrompt(createDefaultSoul(), createDefaultIdentity(), { enabled: false }), '')
})

test('渲染：未出生时**只有引导语**（不是空串 —— 否则模型不知道要调 init）', () => {
  const text = renderPersonaPrompt(createDefaultSoul(), createDefaultIdentity(), { enabled: true, now: FIXED_NOW })

  assert.equal(text, firstMeetingPrompt('2026-12-01'), '未出生时注入的正是那段引导语（日期按 now 算）')
  assert.match(text, /第一次醒来/)
  assert.match(text, /humanity_init/)
  assert.doesNotMatch(text, /## 你是/, '未出生时没有任何人格段落')
  assert.equal(text.includes(CARD_OPS_GUIDE), false, '操作约定段只在已出生之后注入')
})

test('渲染：出生之后两段分开 —— 她是谁、面前的人是谁（身份卡空着就整段不写）', () => {
  const soul = bornSoul()
  const text = renderPersonaPrompt(soul, filledIdentity(), { enabled: true })

  const soulAt = text.indexOf('## 你是小安')
  const identityAt = text.indexOf('## 面前的人是谁：小明')
  assert.ok(soulAt >= 0, '灵魂段标题要带上她的名字')
  assert.ok(identityAt > soulAt, '身份段排在灵魂段之后（两件事，两段）')
  assert.match(text, /## 你怎么做/, '她那一侧的行为小节有自己的标题')
  assert.match(text, /- 姓名：小安/)
  assert.match(text, /- 人格偏好：温和、直接/)
  assert.match(text, /- 说话风格：先给结论，再给依据/)
  assert.match(text, /- 名字：小明/)
  assert.match(text, /- 称呼：老板/)
  assert.match(text, /- 词条：职业：程序员/)
  assert.equal(text.includes('## 面前的人是谁\n'), false, '有名字时标题要带名字')

  // 身份卡整张空着 ⇒ 第二段整个不出现（她还不认识对方，硬写"名字：—"只会让她演一个设定）。
  const withoutIdentity = renderPersonaPrompt(soul, emptyIdentity(), { enabled: true })
  assert.equal(withoutIdentity.includes('## 面前的人是谁'), false)
})

test('渲染：名字解析不出时标题降级成"你是谁"，不写假名字', () => {
  const soul = bornSoul({ name: '本名：；别名：' })

  assert.equal(renderSoulPrompt(soul)[0], '## 你是谁')
  assert.match(renderPersonaPrompt(soul, emptyIdentity(), { enabled: true }), /## 你是谁/)
})

test('渲染：还没有性格时没有"此刻的你"那一行；有了就是四句人话', () => {
  const noCharacter = bornSoul()
  noCharacter.character = { derivedAt: '', axes: [] }
  assert.equal(renderSoulPrompt(noCharacter).some((line) => line.includes('此刻的你')), false)

  const text = renderSoulPrompt(bornSoul()).join('\n')
  assert.match(text, /此刻的你：/)
  assert.match(text, /平时不让，只有认下的人才能让我松口/, '宜人性 0.375 必须说出来（2026-11-25 真机）')
  assert.match(text, /话往外冒，憋着比说错还难受/)
})

test('渲染：独立的两个渲染函数 —— 灵魂段与身份段各自为空时返回空数组', () => {
  assert.deepEqual(renderSoulPrompt(createDefaultSoul()), [])
  assert.deepEqual(renderIdentityPrompt(createDefaultIdentity()), [])
  assert.deepEqual(renderSoulPrompt(bornSoul(), { deAi: false }).at(-1), '- 说话风格：先给结论，再给依据。')
  assert.equal(renderIdentityPrompt(filledIdentity())[0], '## 面前的人是谁：小明')
})

test('渲染：两张卡的内容里出现 {{…}} 被中和，不让 DSH 的变量插值抛错（审计 S1-3）', () => {
  const soul = bornSoul()
  soul.sections[0].items = ['交付模板用 {{answer}} 占位，三花括号 {{{raw}}} 也一样']
  const identity = filledIdentity()
  identity.entries[0] = { key: '模板', value: '{{name}}' }

  const text = renderPersonaPrompt(soul, identity, { enabled: true })

  assert.equal(text.includes('{{'), false, '注入文本里不能再出现连续的 `{{`（会毁掉整轮 pre-step）')
  assert.match(text, /\{ \{answer\}\} 占位/, '中和方式是拆成 `{ {`，其余一字不动')
  assert.match(text, /\{ \{ \{raw\}\}\}/, '三花括号同样要中和')
})

test('渲染：形状残缺的文档也不抛（提示词路径上的输入不受我们控制）', () => {
  const cases = [
    undefined,
    null,
    {},
    { foundation: {} },
    { foundation: { fields: [{ key: '姓名' }] }, sections: [{}] },
    { foundation: { initializedAt: '2026-12-01T00:00:00.000Z', fields: [] }, sections: [], character: {} },
  ]
  for (const soul of cases) {
    // 不抛就是底线；残缺文档要么走引导语分支（initializedAt 读不出来），要么什么都不写。
    const text = renderPersonaPrompt(soul, undefined, { enabled: true, now: FIXED_NOW })
    assert.equal(typeof text, 'string')
    assert.equal(text.includes('null'), false)
  }
})

/* ───────────────────────── 独立判断（人格段里的分界） ───────────────────────── */

/**
 * 造一份已封存的灵魂卡 + 一份身份卡，直接走渲染入口。
 * @param options - `sealed`：封不封存；`flag`：设置里那个开关；`identity`：对方那张卡。
 */
function judgmentScene({ sealed = true, flag = true, identity = filledIdentity() } = {}) {
  const soul = bornSoul()
  soul.foundation.sealedAt = sealed ? '2026-12-01T00:00:00.000Z' : ''
  return renderPersonaPrompt(soul, identity, {
    enabled: true,
    now: FIXED_NOW,
    independentJudgment: flag,
  })
}

test('独立判断：夹在两张卡中间（她的定义 → 这一条 → 他是谁 → 操作）', () => {
  const text = judgmentScene()
  const soulAt = text.indexOf('## 你是小安')
  const judgmentAt = text.indexOf('## 保持你的独立')
  const identityAt = text.indexOf('## 面前的人是谁')
  const opsAt = text.indexOf(CARD_OPS_GUIDE)
  assert.ok(soulAt >= 0 && judgmentAt > soulAt, '先立住她')
  assert.ok(identityAt > judgmentAt, '再立住他')
  assert.ok(opsAt > identityAt, '操作说明压到最后')
})

test('独立判断：只在**封存之后**注入（封存前注入会让它去拒绝刚设定的人格）', () => {
  assert.match(judgmentScene(), /## 保持你的独立/)
  assert.equal(judgmentScene({ sealed: false }).includes('## 保持你的独立'), false)
})

test('独立判断：开关关掉就不注入，两张卡照常给', () => {
  const text = judgmentScene({ flag: false })
  assert.equal(text.includes('## 保持你的独立'), false)
  assert.match(text, /## 面前的人是谁/, '关掉的只是这一块')
})

test('独立判断：正文直接从"最高依据"开始（开头那句限定语已删）', () => {
  const text = judgmentScene()
  assert.match(text, /## 保持你的独立\n以事实、逻辑和可验证证据为最高依据/)
  assert.match(text, /以事实、逻辑和可验证证据为最高依据/)
  assert.doesNotMatch(text, /在遵守.{0,12}设定的前提下/)
  assert.ok(INDEPENDENT_JUDGMENT_PROMPT.startsWith('## 保持你的独立\n以事实、逻辑和可验证证据为最高依据'))
})
test('渲染：说话风格是一条拼出来的线（她写的 + 去 AI 味 + 原话），不再分开起标题', () => {
  const soul = bornSoul()
  soul.sections.find((section) => section.title === '原话').items = ['“就这？”', '“不行。”', '“这个我真不会。”']
  const text = renderPersonaPrompt(soul, filledIdentity(), { enabled: true })
  const line = text.split('\n').find((entry) => entry.startsWith('- 说话风格：'))
  assert.ok(line, '要有说话风格这一条')
  assert.match(line, /先给结论，再给依据/, '她写的条目在里面')
  assert.match(line, /不解释自己正在做什么/, '去 AI 味拼在里面')
  assert.match(line, /你会这么说：.*“就这？”/, '原话也拼在里面')
  assert.equal(text.includes('## 你说话是这样的'), false, '不再单独起标题')
  assert.equal(text.includes(' ## 别写成'), false)
})

test('渲染：去 AI 味默认拼进说话风格，且不出现「AI」这个说法', () => {
  const sealed = renderPersonaPrompt(bornSoul(), filledIdentity(), { enabled: true })
  assert.match(sealed, /不解释自己正在做什么/)
  assert.match(sealed, /不是…而是/)
  assert.match(sealed, /不替对方说话/)
  assert.equal(sealed.includes('别写成 AI'), false)
  assert.doesNotMatch(sealed, /^## 别写成/m)
  const fresh = renderPersonaPrompt(createDefaultSoul(), emptyIdentity(), { enabled: true })
  assert.equal(fresh.includes('不解释自己正在做什么'), false, '引导语阶段不掺文风纪律')
  assert.match(fresh, /第一次醒来/)
})

test('渲染：开关关掉 → 去 AI 味不拼进去；人格与原话照常', () => {
  const soul = bornSoul()
  soul.sections.find((section) => section.title === '原话').items = ['“就这？”']
  const text = renderPersonaPrompt(soul, filledIdentity(), { enabled: true, deAi: false })
  const line = text.split('\n').find((entry) => entry.startsWith('- 说话风格：'))
  assert.ok(line)
  assert.equal(line.includes('不解释自己正在做什么'), false, '开关关掉就不拼规则')
  assert.match(line, /“就这？”/, '原话是卡的内容，不跟着开关走')
  assert.match(text, /## 你是小安/)
  assert.match(text, /## 面前的人是谁/)
})

/* ───────────────────────── 接线（真实 SystemPrompt） ───────────────────────── */

/**
 * 装好 `systemPrompt` 与假 agents 注册表，再挂上人格注入。
 *
 * 注册表里的 `roots()` 必须返回**同一个对象**（`roots.includes(subject)` 比的是引用）——
 * 所以 main/child 由这里造、由用例从返回值里取，不许在用例里另造一个同 id 的对象。
 */
async function bootInjection(source) {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  const main = { id: 'main' }
  const child = { id: 'child', parentAgent: { id: 'main' } }
  const roots = [main]
  ctx.provide('agents', { roots: () => roots, list: () => [...roots, child] })
  const dispose = installPersonaInjection(ctx, createLog(ctx, 'test'), source)
  await tick()
  const textFor = async (agent) => seenText(await ctx.systemPrompt.assemble({ agent, scope: agent }))
  /** 只取人格段的文本（整份装配里还有 DSH 自己的固定段，不能拿总文本断言"注入为空"）。 */
  const personaTextFor = async (agent, name = PERSONA_SECTION_NAME) => {
    const assembly = await ctx.systemPrompt.assemble({ agent, scope: agent })
    return (assembly.sections ?? []).find((section) => section.name === name)?.text ?? ''
  }
  return {
    ctx,
    main,
    child,
    roots,
    textFor,
    personaTextFor,
    dispose: async () => {
      dispose()
      await ctx.fiber.dispose()
    },
  }
}

test('接线：`text` 是函数 ⇒ 改内容不重新注册，下一次 assemble 就是新的（热更新）', async () => {
  let soul = bornSoul()
  const harness = await bootInjection({
    readSoul: () => soul,
    readIdentity: () => filledIdentity(),
    enabled: () => true,
  })
  const main = harness.main
  try {
    assert.match(await harness.textFor(main), /## 你是小安/)

    // 模拟"对方在后台把姓名改成 小安二号"：只换数据，**不碰注册**。
    soul = bornSoul({ name: '小安二号' })
    const text = await harness.textFor(main)
    assert.match(text, /## 你是小安二号/)
    assert.doesNotMatch(text, /## 你是小安\n/)
  } finally {
    await harness.dispose()
  }
})

test('接线：主 Agent 有、子代理没有（裁决 2：人格只注入主 Agent）', async () => {
  const harness = await bootInjection({
    readSoul: () => bornSoul(),
    readIdentity: () => filledIdentity(),
    enabled: () => true,
  })
  const main = harness.main
  const child = harness.child
  try {
    assert.match(await harness.textFor(main), /## 你是小安/)
    const childText = await harness.textFor(child)
    assert.doesNotMatch(childText, /## 你是/)
    assert.doesNotMatch(childText, /面前的人是谁/)
    // 子代理那一段是**空贡献**（同名 section 遮蔽继承来的内容），不是整段没注册。
    const assembly = await harness.ctx.systemPrompt.assemble({ agent: child, scope: child })
    const section = assembly.sections.find((entry) => entry.name === PERSONA_SECTION_NAME)
    assert.equal(section?.text ?? '', '', '子代理拿到的是空段，不是继承来的内容')
  } finally {
    await harness.dispose()
  }
})

test('接线：开关关掉、或 ready() 说读不到 ⇒ 这一轮什么都不注入（连引导语都不给）', async () => {
  let enabled = true
  let ready = true
  const harness = await bootInjection({
    readSoul: () => createDefaultSoul(),
    readIdentity: () => createDefaultIdentity(),
    enabled: () => enabled,
    ready: () => ready,
  })
  const main = harness.main
  try {
    assert.match(await harness.textFor(main), /第一次醒来/, '就绪且确实未初始化 ⇒ 引导语照常给')

    ready = false
    assert.equal(await harness.personaTextFor(main), '', '读不到真文档时不得宣告"未初始化"——那可能是假话')

    ready = true
    enabled = false
    assert.equal(await harness.personaTextFor(main), '', '开关关掉 ⇒ 一键静音（引导语也不给）')
  } finally {
    await harness.dispose()
  }
})

test('接线：读取时抛错只让"这轮不注入"，绝不让 assemble 失败', async () => {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  const main = { id: 'main' }
  const dispose = installPersonaInjection(ctx, createLog(ctx, 'test'), {
    readSoul: () => {
      throw new Error('设置服务在读取途中掉了')
    },
    readIdentity: () => {
      throw new Error('设置服务在读取途中掉了')
    },
    enabled: () => true,
  })
  await tick()
  try {
    const assembly = await ctx.systemPrompt.assemble({ agent: main, scope: main })
    assert.equal(assembly.sections.find((section) => section.name === PERSONA_SECTION_NAME)?.text, '')
  } finally {
    dispose()
    await ctx.fiber.dispose()
  }
})

test('接线：没有 agents 服务时照常注册并注入（真机事故回归：不许把 agents 声明成依赖）', async () => {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  assert.equal(ctx.get('agents'), undefined)

  const dispose = installPersonaInjection(ctx, createLog(ctx, 'test'), {
    readSoul: () => bornSoul(),
    readIdentity: () => filledIdentity(),
    enabled: () => true,
  })
  await tick()
  const main = { id: 'main' }
  try {
    assert.match(seenText(await ctx.systemPrompt.assemble({ agent: main, scope: main })), /## 你是小安/)
  } finally {
    dispose()
    await ctx.fiber.dispose()
  }
})

test('接线：独立判断在人格段内部（不再单独成段），顺序夹在两张卡之间', async () => {
  const harness = await bootInjection({
    readSoul: () => bornSoul(),
    readIdentity: () => filledIdentity(),
    enabled: () => true,
    independentJudgment: () => true,
  })
  const main = harness.main
  try {
    const assembly = await harness.ctx.systemPrompt.assemble({ agent: main, scope: main })
    const names = assembly.sections.map((section) => section.name)
    assert.equal(names.includes('humanity:judgment'), false, '独立段已经并进人格段，不该再有第二个 section')
    const persona = assembly.sections.find((section) => section.name === PERSONA_SECTION_NAME)
    assert.match(
      persona.text,
      /## 你是小安[\s\S]*## 保持你的独立[\s\S]*## 面前的人是谁/,
      '顺序：她 → 独立 → 他',
    )
  } finally {
    await harness.dispose()
  }
})
