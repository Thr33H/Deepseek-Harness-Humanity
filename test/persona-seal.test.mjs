/**
 * 封存流程（一辈子一次的唯一通道）的回归钉。
 *
 * 这一层要证的四件事：
 * 1. **一次封存只调一次模型**，没有模型就不写（不猜、不编）；
 * 2. **草稿优先**：给定的非空固定字段不许被模型改写；
 * 3. **失败就什么都不写**：性格没给全、写入失败 —— 不能封出半个人；
 * 4. **一辈子一次**：已经封存的再请求，一律拒绝，且不再花钱调模型。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  buildSealPrompt,
  composeSealedSoul,
  createPersonaSealer,
  extractJson,
} from '../lib/persona/seal.js'
import { SOUL_CORE_KEYS, SOUL_SECTION_TITLES } from '../lib/persona/constants.js'
import { createDefaultIdentity, createDefaultSoul } from '../lib/persona/model.js'

const quietLog = { info: () => {}, warn: () => {}, error: () => {} }

/** 一份"什么都没写"的灵魂卡。 */
function emptySoul() {
  return createDefaultSoul()
}

/** 一份"什么都没写"的身份卡。 */
function emptyIdentity() {
  return createDefaultIdentity()
}

/** 四根轴（有宽有窄）。 */
function fourAxes() {
  return [
    { key: 'stability', min: 0.35, max: 0.62, reason: '看起来淡定，其实心里会翻' },
    { key: 'extraversion', min: 0.28, max: 0.52, reason: '不太主动，但熟了话会变多' },
    { key: 'agreeableness', min: 0.55, max: 0.8, reason: '不爱起冲突，但也不会什么都忍' },
    { key: 'openness', min: 0.72, max: 0.96, reason: '对没见过的东西几乎没有抵抗力' },
  ]
}

/** 一张填齐四项的灵魂卡草稿。 */
function filledFields() {
  return [
    { key: '姓名', value: '小安' },
    { key: '性别', value: '女' },
    { key: '人格偏好', value: '温和、直接' },
    { key: '主语言', value: '中文' },
  ]
}

/**
 * 假的两张卡：写入成功时替换掉当前值并记一笔。
 * @param soul - 初始灵魂卡。
 * @param identity - 初始身份卡。
 */
function fakeCards(soul = emptySoul(), identity = emptyIdentity()) {
  const writes = []
  let currentSoul = soul
  let currentIdentity = identity
  const soulStore = {
    read: () => currentSoul,
    write: async (next) => {
      writes.push({ card: 'soul', doc: next })
      currentSoul = next
    },
  }
  const identityStore = {
    read: () => currentIdentity,
    write: async (next) => {
      writes.push({ card: 'identity', doc: next })
      currentIdentity = next
    },
  }
  return {
    writes,
    soul: soulStore,
    identity: identityStore,
    soulStore,
    getSoul: () => currentSoul,
    getIdentity: () => currentIdentity,
  }
}

/**
 * 假的模型口：按 `axes` 返回一份 JSON（可覆盖成"没给全"或"乱码"）。
 * @param options - `axes`（性格）、`reply`（整段回复覆盖）、`route`（没有路由时传 null）。
 */
function fakeLlm(options = {}) {
  const calls = []
  const llm = {
    route: () => (options.route === null ? undefined : { provider: 'test', model: 'test' }),
    streamText: async (input) => {
      calls.push(input)
      if (options.throw !== undefined) throw options.throw
      return {
        text: options.reply ?? JSON.stringify({
          fields: {},
          sections: { 说话风格: [], 行为边界: [] },
          character: options.axes ?? fourAxes(),
        }),
        inputTokens: 1,
        outputTokens: 1,
        finishReason: 'stop',
      }
    },
  }
  return { llm, calls }
}

test('封存：一次模型调用，先写身份、再写灵魂（封存标记是提交点）', async () => {
  const cards = fakeCards()
  const model = fakeLlm()
  const sealer = createPersonaSealer({ ...cards, llm: model.llm, log: quietLog })

  const result = await sealer.seal({ fields: filledFields() })
  assert.equal(result.ok, true, result.ok ? '' : result.reason)
  assert.equal(model.calls.length, 1, '一次封存只调一次模型')

  const soul = cards.getSoul()
  assert.equal(soul.foundation.fields.find((field) => field.key === '姓名').value, '小安')
  assert.notEqual(soul.foundation.initializedAt, '')
  assert.equal(soul.foundation.sealedAt, soul.foundation.initializedAt, '出生即封存')
  assert.equal(soul.character.derivedAt, soul.foundation.initializedAt)
  assert.deepEqual(soul.character.axes.map((axis) => axis.key), ['stability', 'extraversion', 'agreeableness', 'openness'])
  assert.deepEqual(soul.character.axes.map((axis) => axis.value), [0.49, 0.4, 0.68, 0.84], '此刻的值取范围中点')
  assert.deepEqual(cards.writes.map((entry) => entry.card), ['identity', 'soul'], '身份先写、灵魂最后写')
})

test('封存：给定的固定字段原样保留，模型只补空的', async () => {
  const cards = fakeCards()
  const model = fakeLlm({
    reply: JSON.stringify({
      fields: { 姓名: '模型改的名字', 性别: '模型改的性别', 人格偏好: '', 主语言: '' },
      sections: { 说话风格: ['先给结论'], 行为边界: ['不查岗'] },
      character: fourAxes(),
    }),
  })
  const sealer = createPersonaSealer({ ...cards, llm: model.llm, log: quietLog })

  const result = await sealer.seal({ fields: filledFields() })
  assert.equal(result.ok, true)
  const soul = cards.getSoul()
  assert.equal(soul.foundation.fields.find((field) => field.key === '姓名').value, '小安', '对方给的姓名不许被模型改写')
  assert.deepEqual(soul.sections.find((section) => section.title === '说话风格').items, ['先给结论'])
  assert.deepEqual(soul.sections.find((section) => section.title === '行为边界').items, ['不查岗'])
})

test('封存：自定义小节原样保留（封存不是清理现场）', async () => {
  const soul = emptySoul()
  soul.sections.push({ title: '雷区', items: ['别拿家人开玩笑'] })
  const cards = fakeCards(soul)
  const model = fakeLlm()
  const sealer = createPersonaSealer({ ...cards, llm: model.llm, log: quietLog })

  const result = await sealer.seal({ fields: filledFields() })
  assert.equal(result.ok, true)
  const saved = cards.getSoul()
  assert.deepEqual(saved.sections.find((section) => section.title === '雷区').items, ['别拿家人开玩笑'])
})

test('封存：身份卡只原样写对方的信息，模型不生成（多了的键丢掉）', async () => {
  const cards = fakeCards()
  const model = fakeLlm()
  const sealer = createPersonaSealer({ ...cards, llm: model.llm, log: quietLog })

  const result = await sealer.seal({
    fields: filledFields(),
    identityFields: [
      { key: '名字', value: '小明' },
      { key: '职业', value: '程序员' },
    ],
  })
  assert.equal(result.ok, true)
  const identity = cards.getIdentity()
  assert.deepEqual(identity.fields.map((field) => [field.key, field.value]), [
    ['名字', '小明'],
    ['性别', ''],
    ['生日', ''],
  ], '只认三项，且值原样')
})

test('封存：四项没填齐 —— 拒绝，而且不调模型（不花这份钱）', async () => {
  const cards = fakeCards()
  const model = fakeLlm()
  const sealer = createPersonaSealer({ ...cards, llm: model.llm, log: quietLog })

  const result = await sealer.seal({ fields: [{ key: '姓名', value: '小安' }] })
  assert.equal(result.ok, false)
  assert.match(result.reason, /还没填/)
  assert.equal(model.calls.length, 0)
  assert.equal(cards.writes.length, 0)
})

test('封存：没有可用的默认模型 —— 拒绝，什么都不写', async () => {
  const cards = fakeCards()
  const model = fakeLlm({ route: null })
  const sealer = createPersonaSealer({ ...cards, llm: model.llm, log: quietLog })

  const result = await sealer.seal({ fields: filledFields() })
  assert.equal(result.ok, false)
  assert.match(result.reason, /没有可用的默认模型/)
  assert.equal(cards.writes.length, 0)
})

test('封存：模型给的性格缺一根 —— 整次不写（不封半个性格）', async () => {
  const cards = fakeCards()
  const model = fakeLlm({ axes: fourAxes().slice(0, 3) })
  const sealer = createPersonaSealer({ ...cards, llm: model.llm, log: quietLog })

  const result = await sealer.seal({ fields: filledFields() })
  assert.equal(result.ok, false)
  assert.match(result.reason, /性格没长出来/)
  assert.equal(cards.writes.length, 0, '性格没长出来之前，两张卡都不写')
})

test('封存：模型回复不是 JSON —— 拒绝，说清没拿到什么', async () => {
  const cards = fakeCards()
  const model = fakeLlm({ reply: '抱歉，我编不出来。' })
  const sealer = createPersonaSealer({ ...cards, llm: model.llm, log: quietLog })

  const result = await sealer.seal({ fields: filledFields() })
  assert.equal(result.ok, false)
  assert.match(result.reason, /没有返回可用的设定/)
  assert.equal(cards.writes.length, 0)
})

test('封存：已经封存过 —— 一律拒绝，而且不再调模型', async () => {
  const soul = emptySoul()
  soul.foundation.sealedAt = '2026-12-01T00:00:00.000Z'
  const cards = fakeCards(soul)
  const model = fakeLlm()
  const sealer = createPersonaSealer({ ...cards, llm: model.llm, log: quietLog })

  const result = await sealer.seal({ fields: filledFields() })
  assert.equal(result.ok, false)
  assert.match(result.reason, /已经封存过/)
  assert.equal(model.calls.length, 0)
})

test('封存：写入失败 —— 结果里原样带原因，可以重来', async () => {
  const cards = fakeCards()
  const model = fakeLlm()
  const sealer = createPersonaSealer({ ...cards, llm: model.llm, log: quietLog })
  // 灵魂写入失败：身份先写、灵魂是提交点，于是这一次什么都没封。
  cards.soul.write = async () => {
    throw new Error('存储拒绝写入')
  }
  const result = await sealer.seal({ fields: filledFields() })
  assert.equal(result.ok, false)
  assert.match(result.reason, /写入失败/)
  assert.match(result.reason, /存储拒绝写入/)
})

test('提示词：把草稿交出去，并且把"别改已填的、别编对方"写死', () => {
  const prompt = buildSealPrompt({
    soulFields: filledFields(),
    soulSections: SOUL_SECTION_TITLES.map((title) => ({ title, items: [] })),
    identityFields: [{ key: '名字', value: '小明' }],
  })
  assert.match(prompt.system, /绝不编造/)
  assert.match(prompt.system, /原样保留/)
  for (const key of SOUL_CORE_KEYS) assert.ok(prompt.system.includes(key), `缺字段名 ${key}`)
  const payload = JSON.parse(prompt.text)
  assert.equal(payload.TA.固定字段.姓名, '小安')
  assert.equal(payload.对方.固定字段.名字, '小明')
})

test('提示词：要求三句「原话」，并把行为化要求写死（不许只写标签）', () => {
  const prompt = buildSealPrompt({
    soulFields: filledFields(),
    soulSections: SOUL_SECTION_TITLES.map((title) => ({ title, items: [] })),
    identityFields: [{ key: '名字', value: '小明' }],
  })
  assert.match(prompt.system, /"原话":\[\]/)
  assert.match(prompt.system, /三条|3 条/)
  assert.match(prompt.system, /遮住名字/)
  assert.match(prompt.system, /不许只写形容词标签/)
  assert.match(prompt.system, /什么情况下怎么做/)
})

test('封存：模型给的原话三条落进灵魂卡（附在「你怎么做」之后单独渲染）', async () => {
  const cards = fakeCards()
  const model = fakeLlm({
    reply: JSON.stringify({
      fields: {},
      sections: {
        说话风格: ['被夸时先怼一句再收下'],
        行为边界: ['不查对方手机'],
        原话: ['“就这？”', '“不行。”', '“这个我真不会。”'],
      },
      character: fourAxes(),
    }),
  })
  const sealer = createPersonaSealer({ ...cards, llm: model.llm, log: quietLog })
  const result = await sealer.seal({ fields: filledFields() })
  assert.equal(result.ok, true, result.ok ? '' : result.reason)
  const voice = cards.getSoul().sections.find((section) => section.title === '原话')
  assert.deepEqual(voice.items, ['“就这？”', '“不行。”', '“这个我真不会。”'])
})

test('JSON 容错：外面包一层 ```json 围栏也读得出来', () => {
  const parsed = extractJson('```json\n{"fields":{"姓名":"小安"}}\n```')
  assert.deepEqual(parsed, { fields: { 姓名: '小安' } })
  assert.equal(extractJson('没有 JSON'), undefined)
})

test('合成：字段齐全才算数；范围与理由原样落进性格层', () => {
  const base = {
    fields: filledFields(),
    sections: SOUL_SECTION_TITLES.map((title) => ({ title, items: [] })),
  }
  const composed = composeSealedSoul(base, {
    fields: {},
    sections: {},
    character: fourAxes(),
  }, '2026-12-03T00:00:00.000Z')
  assert.equal(composed.ok, true)
  assert.equal(composed.soul.character.axes.length, 4)
  assert.equal(composed.soul.character.axes[0].reason, '看起来淡定，其实心里会翻')

  const missing = composeSealedSoul({ ...base, fields: base.fields.map((field) => ({ ...field, value: '' })) }, {}, '2026-12-03T00:00:00.000Z')
  assert.equal(missing.ok, false)
})
