/**
 * 两张卡的**校验与规范化**测试。
 *
 * 这里钉的是判定边界，尤其是两条最容易写错的：
 * 1. 同一个改法，"对方"（工作台）与"Agent"的结论必须不同 —— 对方在工作台里改是权威输入，
 *    Agent 改已封存的固定字段则被拒（P-013/P-023）；
 * 2. 低风险（去空白、去重条目）自动做，高风险（整节清空、封存字段）一律拒绝，
 *    而"对方在对话里确认过"只能放行 {@link CONFIRMABLE_ISSUES} 白名单里的那两条。
 *
 * 规范化与校验的分工也在这里钉住：`normalize*` 只做无损伤整理（绝不删除有内容的节），
 * `effective*` 才是"落盘/读取/比较"的口径。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CONFIRMABLE_ISSUES, IDENTITY_CORE_KEYS, SOUL_CORE_KEYS } from '../lib/persona/constants.js'
import { createDefaultIdentity, createDefaultSoul } from '../lib/persona/model.js'
import {
  effectiveIdentity,
  effectiveSoul,
  normalizeIdentity,
  normalizeSoul,
} from '../lib/persona/normalize.js'
import { stripControlChars } from '../lib/text.js'
import { validateIdentity, validateSoul } from '../lib/persona/validate.js'
import { emptyIdentity, emptySoul, withSoulSection } from './helpers/persona-fake.mjs'
import { fillSoulCore } from './helpers/persona-fake.mjs'

/** 取出结论里的代码，便于断言"有没有这一类问题"。 */
const codesOf = (validation) => validation.issues.map((issue) => issue.code)

/** 造一张"已出生 + 已封存"的灵魂卡。 */
function bornSoul() {
  const soul = emptySoul()
  soul.foundation.fields[0].value = '小安'
  soul.foundation.fields[1].value = '女'
  soul.foundation.fields[2].value = '温和、直接'
  soul.foundation.initializedAt = '2026-12-01T00:00:00.000Z'
  soul.foundation.sealedAt = '2026-12-01T00:00:00.000Z'
  fillSoulCore(soul)
  soul.sections.find((section) => section.title === '说话风格').items = ['先给结论，再给依据']
  soul.sections.find((section) => section.title === '行为边界').items = ['不接别的称呼']
  return soul
}

/** 造一张"对方已经填过"的身份卡。 */
function filledIdentity() {
  const identity = emptyIdentity()
  identity.fields[0].value = '小明'
  identity.fields[1].value = '男'
  identity.fields[2].value = '5 月 20'
  identity.sections.find((section) => section.title === '称呼').items = ['老板']
  identity.entries.push({ key: '职业', value: '程序员' })
  return identity
}

/* ───────────────────────── 规范化：无损整理 ───────────────────────── */

test('规范化：去空白、丢空行、去重条目，但**不排序**（顺序本身携带含义）', () => {
  const soul = emptySoul()
  soul.foundation.fields.push({ key: '  癖好  ', value: '  被打屁股  ', custom: true })
  soul.foundation.fields.push({ key: '', value: '   ', custom: true })
  soul.sections[0].items = ['  第二条  ', '第一条', '第一条', '   ']

  const normalized = normalizeSoul(soul)

  assert.deepEqual(normalized.foundation.fields.at(-1), { key: '癖好', value: '被打屁股', custom: true })
  assert.equal(normalized.foundation.fields.length, SOUL_CORE_KEYS.length + 1, '四项原生 + 癖好；空白行已丢')
  assert.deepEqual(normalized.sections[0].items, ['第二条', '第一条'], '顺序保持原样，重复条目只留一条')
})

test('规范化不修改入参（纯函数）', () => {
  const soul = emptySoul()
  soul.sections[1].items = ['  有空白  ']
  const before = JSON.stringify(soul)

  normalizeSoul(soul)

  assert.equal(JSON.stringify(soul), before)
})

test('规范化会补齐缺失的原生字段与原生小节（旧数据不会把工作台锁死）', () => {
  const soul = {
    ...emptySoul(),
    foundation: { fields: [{ key: '姓名', value: '小安', custom: false }], initializedAt: '', sealedAt: '' },
    sections: [],
  }

  const normalized = normalizeSoul(soul)

  assert.deepEqual(
    normalized.foundation.fields.map((field) => field.key),
    [...SOUL_CORE_KEYS],
    '补齐是安全的：缺席 = 从没写过，补空值不丢任何内容',
  )
  assert.deepEqual(
    normalized.sections.map((section) => section.title),
    ['说话风格', '行为边界', '原话'],
  )
})

test('规范化：键值都空的行丢掉，键空但有内容的行留下（让校验器告诉用户）', () => {
  const soul = emptySoul()
  soul.foundation.fields.push({ key: '', value: '没有名字的字段', custom: true })

  const normalized = normalizeSoul(soul)

  assert.equal(normalized.foundation.fields.length, SOUL_CORE_KEYS.length + 1)
  assert.equal(normalized.foundation.fields.at(-1).value, '没有名字的字段')

  const validation = validateSoul(normalized, emptySoul(), 'user')
  assert.equal(validation.ok, false, '必须拒绝并说清原因，而不是无声吃掉')
  assert.deepEqual(codesOf(validation), ['card.field-key-empty'])
})

test('身份卡规范化：未知固定字段与未知小节**折进词条**，一个字都不丢', () => {
  const identity = filledIdentity()
  identity.fields.push({ key: '职业', value: '后端', custom: true })
  identity.sections.push({ title: '喜好', items: ['辣', '', '甜'] })

  const normalized = normalizeIdentity(identity)

  assert.deepEqual(
    normalized.fields.map((field) => field.key),
    [...IDENTITY_CORE_KEYS],
    '身份卡只认三个固定字段',
  )
  assert.deepEqual(
    normalized.sections.map((section) => section.title),
    ['称呼', '关系', '注意事项'],
    '身份卡的小节集合锁定（多余的信息走词条）',
  )
  assert.deepEqual(normalized.entries, [
    { key: '职业', value: '程序员' },
    { key: '职业', value: '后端' },
    { key: '喜好', value: '辣；甜' },
  ])
})

test('生效口径：自定义空壳节被删掉，原生空节保留（schema 与展示顺序的一部分）', () => {
  const soul = bornSoul()
  withSoulSection(soul, '小明专属节', [])
  withSoulSection(soul, '健康情况', ['对花生过敏'])
  soul.sections[1].items = []

  const normalized = normalizeSoul(soul)
  assert.equal(
    normalized.sections.some((section) => section.title === '小明专属节'),
    true,
    '规范化**不删**空壳节（校验要看到调用方到底传了什么）',
  )

  const effective = effectiveSoul(normalized)
  assert.equal(effective.sections.some((section) => section.title === '小明专属节'), false, '自定义空壳 = 删掉')
  assert.equal(effective.sections.some((section) => section.title === '健康情况'), true, '有内容的自定义节保留')
  assert.equal(effective.sections.some((section) => section.title === '行为边界'), true, '原生节即使空着也保留')
  assert.equal(effectiveIdentity(effectiveIdentity(filledIdentity())).entries.length, 1, '身份卡的生效口径就是规范化（幂等）')
})

test('控制字符在规范化阶段被剥掉，换行/制表保留', () => {
  const soul = emptySoul()
  soul.foundation.fields[0].value = '小\u0000安\u001b[31m'
  soul.sections[0].items = ['老\u0007板\n第二行\t结束']

  const normalized = normalizeSoul(soul)

  assert.equal(normalized.foundation.fields[0].value, '小安')
  assert.equal(normalized.sections[0].items[0], '老板\n第二行\t结束')
  assert.equal(stripControlChars('\u001b[31m红色\u001b[0m'), '红色', 'ANSI 转义整条删掉，不留残渣')
})

/* ───────────────────────── 固定字段 ───────────────────────── */

test('字段：重复的固定字段名被拒，且点名是哪一张卡的哪一项', () => {
  const soul = bornSoul()
  const next = structuredClone(soul)
  next.foundation.fields.push({ key: '姓名', value: '另一个名字', custom: true })

  const validation = validateSoul(next, soul, 'user')

  assert.equal(validation.ok, false)
  assert.deepEqual(codesOf(validation), ['card.field-duplicate'])
  assert.equal(validation.issues[0].path, 'soul.foundation.fields.姓名', 'path 带卡片前缀，一眼看出是哪张卡')
  assert.equal(validation.issues[0].severity, 'rejected')
})

test('规范化**不合并**重复的固定字段名（合并 = 静默丢数据，校验器必须看得到）', () => {
  const soul = bornSoul()
  soul.foundation.fields.push({ key: '姓名', value: '另一个名字', custom: true })
  soul.foundation.fields.push({ key: '癖好', value: '被打屁股', custom: true })
  soul.foundation.fields.push({ key: '癖好', value: '熬夜', custom: true })

  const normalized = normalizeSoul(soul)

  assert.equal(
    normalized.foundation.fields.filter((field) => field.key === '姓名').length,
    2,
    '同名核心字段两条都要留下',
  )
  assert.equal(
    normalized.foundation.fields.filter((field) => field.key === '癖好').length,
    2,
    '同名自定义字段两条也都要留下',
  )
  // 这样校验器才报得出来；否则"保存成功"而第二条被吃掉了。
  assert.deepEqual(codesOf(validateSoul(normalized, soul, 'user')), ['card.field-duplicate', 'card.field-duplicate'])
})

test('字段：空键但**有内容**被拒（没有名字的字段进不了提示词）', () => {
  const identity = filledIdentity()
  const next = structuredClone(identity)
  next.fields.push({ key: '', value: '没有名字', custom: true })

  const validation = validateIdentity(next, identity, 'user')

  assert.equal(validation.ok, false)
  assert.deepEqual(codesOf(validation), ['card.field-key-empty'])
  assert.match(validation.issues[0].message, /没有名字/)
})

test('字段：空键且空值只是噪音（规范化已丢），不报错', () => {
  const identity = filledIdentity()
  const next = structuredClone(identity)
  next.fields.push({ key: '   ', value: '   ', custom: true })

  assert.equal(validateIdentity(normalizeIdentity(next), identity, 'user').ok, true)
})

/* ───────────────────────── 小节 ───────────────────────── */

test('小节：重复小标题被拒', () => {
  const soul = bornSoul()
  const next = structuredClone(soul)
  next.sections.push({ title: '说话风格', items: ['重复的'] })

  const validation = validateSoul(next, soul, 'user')

  assert.equal(validation.ok, false)
  assert.deepEqual(codesOf(validation), ['card.section-duplicate'])
  assert.equal(validation.issues[0].path, 'soul.sections.说话风格')
})

test('规范化**不合并**重复的小节标题（同样交给校验器拒绝）', () => {
  const soul = bornSoul()
  soul.sections.push({ title: '雷区', items: ['别拿家人开玩笑'] })
  soul.sections.push({ title: '雷区', items: ['别提体重'] })

  const normalized = normalizeSoul(soul)
  assert.equal(normalized.sections.filter((section) => section.title === '雷区').length, 2)

  const identity = filledIdentity()
  identity.sections.push({ title: '关系', items: ['同事'] })
  assert.equal(
    normalizeIdentity(identity).sections.filter((section) => section.title === '关系').length,
    2,
    '身份卡同样不合并：会保存一份自相矛盾的小节却显示"成功"才是最坏的',
  )
  assert.deepEqual(codesOf(validateSoul(normalized, soul, 'user')), ['card.section-duplicate'])
})

test('小节：没有标题却有条目被拒（它永远进不了提示词）', () => {
  const identity = filledIdentity()
  const next = structuredClone(identity)
  next.sections.push({ title: '', items: ['这条永远不会生效'] })

  const validation = validateIdentity(next, identity, 'user')

  assert.equal(validation.ok, false)
  assert.deepEqual(codesOf(validation), ['card.section-title-empty'])
  assert.match(validation.issues[0].message, /没有小标题/)
})

test('小节：Agent 把原来有内容的一节清空 ⇒ card.section-cleared（可确认的删除）', () => {
  const prev = bornSoul()
  const next = structuredClone(prev)
  next.sections[0].items = []

  const validation = validateSoul(next, prev, 'agent')

  assert.equal(validation.ok, false)
  assert.deepEqual(codesOf(validation), ['card.section-cleared'])
  assert.equal(validation.issues[0].path, 'soul.sections.说话风格', '按名字定位')
  assert.match(validation.issues[0].message, /确认/)
  assert.ok(CONFIRMABLE_ISSUES.includes('card.section-cleared'), '确认之后就能真的清空')
})

test('小节：对方确认后 section-cleared 降级为 warning 放行，仍如实汇报', () => {
  const prev = bornSoul()
  const next = structuredClone(prev)
  next.sections[0].items = []

  const confirmed = validateSoul(next, prev, 'agent', { confirmed: ['card.section-cleared'] })

  assert.equal(confirmed.ok, true)
  assert.deepEqual(codesOf(confirmed), ['card.section-cleared'], '仍要如实汇报"按确认删除了"')
  assert.equal(confirmed.issues[0].severity, 'warning')
})

test('小节：对方自己清空一节不算"删对方内容"（只对 Agent 生效）', () => {
  const prev = bornSoul()
  const next = structuredClone(prev)
  next.sections[0].items = []

  assert.equal(validateSoul(next, prev, 'user').ok, true)
  assert.equal(validateIdentity(structuredClone(filledIdentity()), filledIdentity(), 'user').ok, true)
})

test('小节：空节被清空不报 section-cleared（没有内容可删）', () => {
  const prev = bornSoul()
  const next = structuredClone(prev)
  next.sections[1].items = []
  const prevEmpty = structuredClone(prev)
  prevEmpty.sections[1].items = []

  assert.deepEqual(codesOf(validateSoul(next, prevEmpty, 'agent')), [])
})

test('小节：清空整节只在**没有** allowLoss 时拦；后台整理传了它才放行', () => {
  const prev = bornSoul()
  const next = structuredClone(prev)
  next.sections[0].items = []

  assert.equal(validateSoul(next, prev, 'agent', { allowLoss: true }).ok, true, '空闲整理没有人可问')
  assert.equal(validateSoul(next, prev, 'agent').ok, false, '交互路径永远不许传它')
})

/* ───────────────────────── 封存 ───────────────────────── */

test('封存：Agent 改固定字段被拒（对方本人改照常放行）', () => {
  const prev = bornSoul()
  const next = structuredClone(prev)
  next.foundation.fields[0].value = '小安二号'

  const asAgent = validateSoul(next, prev, 'agent')
  assert.equal(asAgent.ok, false)
  assert.deepEqual(codesOf(asAgent), ['card.sealed'])
  assert.equal(asAgent.issues[0].path, 'soul.foundation.fields')
  assert.match(asAgent.issues[0].message, /封存/)

  const asUser = validateSoul(next, prev, 'user')
  assert.equal(asUser.ok, true, '工作台里只有对方能改 —— 封存挡的是 Agent')
  assert.deepEqual(codesOf(asUser), [])
})

test('封存：没有 prev（第一次写入）也照样要求四项齐全', () => {
  assert.equal(validateSoul(bornSoul(), undefined, 'agent').ok, true)

  const blank = bornSoul()
  blank.foundation.fields[0].value = ''
  const rejected = validateSoul(blank, undefined, 'agent')
  assert.equal(rejected.ok, false)
  assert.ok(rejected.issues.some((issue) => issue.code === 'card.sealed-field-empty'))
})

test('封存态是不变量：封完之后把某一项清空，保存会被拒', () => {
  const prev = bornSoul()
  const next = structuredClone(prev)
  next.foundation.fields[0].value = ''
  const rejected = validateSoul(next, prev, 'user')
  assert.equal(rejected.ok, false)
  assert.ok(rejected.issues.some((issue) => issue.code === 'card.sealed-field-empty'))
})

test('封存：对方在对话里确认过 ⇒ card.sealed 降级为 warning 放行', () => {
  const prev = bornSoul()
  const next = structuredClone(prev)
  next.foundation.fields[0].value = '小安二号'

  const confirmed = validateSoul(next, prev, 'agent', { confirmed: ['card.sealed'] })

  assert.equal(confirmed.ok, true)
  assert.deepEqual(codesOf(confirmed), ['card.sealed'])
  assert.equal(confirmed.issues[0].severity, 'warning')
})

test('封存：身份卡没有封存这回事（它的固定字段本来就只有对方能改）', () => {
  const prev = filledIdentity()
  const next = structuredClone(prev)
  next.fields[0].value = '小明二号'

  assert.equal(validateIdentity(next, prev, 'agent').ok, true)
  assert.deepEqual(codesOf(validateIdentity(next, prev, 'agent')), [])
})

test('白名单是写死的：伪造一个未列入的确认码仍然被拒', () => {
  // prev 与 next 都带这条重复（字段值没变，所以不牵扯封存）：唯一的阻力就是 field-duplicate。
  const prev = bornSoul()
  prev.foundation.fields.push({ key: '姓名', value: '另一个名字', custom: true })
  const next = structuredClone(prev)

  const validation = validateSoul(next, prev, 'agent', { confirmed: ['card.field-duplicate'] })

  assert.equal(validation.ok, false, '结构问题不是"点一次确认"能补出来的')
  assert.deepEqual(codesOf(validation), ['card.field-duplicate'])
})

/* ───────────────────────── 词条（只有身份卡有） ───────────────────────── */

test('词条：空键、重复键、冒充固定字段名各自报出来', () => {
  const prev = filledIdentity()
  const next = structuredClone(prev)
  next.entries = [
    { key: '', value: '职业' },
    { key: '职业', value: '后端' },
    { key: '职业', value: '产品' },
    { key: '名字', value: '冒牌' },
  ]

  const validation = validateIdentity(next, prev, 'user')

  assert.equal(validation.ok, false)
  assert.deepEqual(codesOf(validation), ['card.entry-key-empty', 'card.entry-duplicate', 'card.entry-shadow'])
  assert.equal(validation.issues[0].path, 'identity.entries')
  assert.equal(validation.issues[1].path, 'identity.entries.职业')
  assert.equal(validation.issues[2].path, 'identity.entries.名字')
  assert.match(validation.issues[2].message, /固定字段名/)
})

test('词条：冒充的是**两张卡**的固定字段名都算（名字是对方的、姓名是她的）', () => {
  const prev = filledIdentity()
  for (const key of ['名字', '姓名', '生日', '人格偏好']) {
    const next = structuredClone(prev)
    next.entries = [{ key, value: '冒牌' }]
    const validation = validateIdentity(next, prev, 'user')
    assert.equal(validation.ok, false, `「${key}」是固定字段名，不能当词条键`)
    assert.deepEqual(codesOf(validation), ['card.entry-shadow'])
  }
})

test('词条：同名键不再被静默去重 —— 规范化原样交给校验层', () => {
  const identity = filledIdentity()
  identity.entries = [
    { key: '口味', value: '清淡' },
    { key: '口味', value: '嗜辣' },
  ]

  assert.equal(normalizeIdentity(identity).entries.length, 2, '静默去重就是静默丢数据')
  assert.deepEqual(codesOf(validateIdentity(normalizeIdentity(identity), filledIdentity(), 'user')), ['card.entry-duplicate'])
})

/* ───────────────────────── 同节矛盾 ───────────────────────── */

test('矛盾：同一节里"做 / 不做"两条 ⇒ card.item-conflict，并说清留哪一条', () => {
  const prev = bornSoul()
  const next = structuredClone(prev)
  next.sections[1].items = ['叫老板', '不准叫老板']

  const validation = validateSoul(next, prev, 'agent')

  assert.equal(validation.ok, false)
  assert.deepEqual(codesOf(validation), ['card.item-conflict'])
  assert.equal(validation.issues[0].path, 'soul.sections.行为边界.items')
  assert.match(validation.issues[0].message, /叫老板/)
  assert.match(validation.issues[0].message, /留哪一条/)
})

test('矛盾：对方在工作台里的编辑不受这条约束；旧账（两条本来都在）也不拦无关的保存', () => {
  const prev = bornSoul()
  const next = structuredClone(prev)
  next.sections[1].items = ['叫老板', '不准叫老板']
  assert.equal(validateSoul(next, prev, 'user').ok, true)

  const grandfathered = structuredClone(next)
  grandfathered.sections[0].items.push('话少')
  assert.equal(validateSoul(grandfathered, next, 'agent').ok, true, '旧矛盾不得变成"一个字都存不进去"的死结')
})

test('矛盾：分处两节不判冲突（结构是对方分的）', () => {
  const prev = bornSoul()
  const next = structuredClone(prev)
  next.sections[1].items = ['叫老板']
  next.sections[0].items = ['不准叫老板']

  assert.equal(validateSoul(next, prev, 'agent').ok, true)
})

/* ───────────────────────── 结论的合成 ───────────────────────── */

test('ok 为假当且仅当存在 rejected 级问题；path 一律带卡片前缀', () => {
  const soul = bornSoul()
  const clean = validateSoul(structuredClone(soul), soul, 'user')
  assert.equal(clean.ok, true)
  assert.deepEqual(clean.issues, [])

  const next = structuredClone(soul)
  next.foundation.fields.push({ key: '姓名', value: '别人', custom: true })
  const invalid = validateSoul(next, soul, 'agent')
  assert.equal(invalid.ok, false)
  assert.ok(invalid.issues.every((issue) => issue.code.startsWith('card.')))
  assert.ok(invalid.issues.every((issue) => issue.path.startsWith('soul.')))
  assert.ok(invalid.issues.every((issue) => issue.severity === 'rejected'))
})

test('两张卡的结论互不串味：灵魂的问题不出现在身份的结论里', () => {
  const soul = bornSoul()
  const soulNext = structuredClone(soul)
  soulNext.sections[0].items = []
  const identity = validateIdentity(structuredClone(filledIdentity()), filledIdentity(), 'user')

  assert.deepEqual(codesOf(validateSoul(soulNext, soul, 'agent')), ['card.section-cleared'])
  assert.deepEqual(codesOf(identity), [])
  assert.equal(identity.ok, true)
})
