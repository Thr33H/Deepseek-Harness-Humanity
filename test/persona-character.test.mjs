/**
 * 性格轴（2026-11-20 起）的测试 —— 拆成两张卡之后的版本。
 *
 * 钉四件事：
 * 1. **笼子只能定一次**：初始化时由 `createCharacter` 推导（缺一根就整次拒绝，半张笼子更糟）；
 * 2. **"此刻的值"不是笼子**：它被经历推着走，所以它变了不该被判成"改了封存的东西"；
 * 3. **给的是一句话不是数字**：模型看到数字会开始演数字（五档一律都说，中间档也有话说）；
 * 4. **性格住在灵魂卡里**：与身份卡无关，也不参与"固定字段封存"那条判定。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CHARACTER_AXES } from '../lib/persona/constants.js'
import { createCharacter, createDefaultSoul } from '../lib/persona/model.js'
import { bandOf, characterLine } from '../lib/persona/render-character.js'
import { renderPersonaPrompt, renderSoulPrompt } from '../lib/persona/render.js'
import { validateSoul } from '../lib/persona/validate.js'
import { emptyIdentity, emptySoul } from './helpers/persona-fake.mjs'
import { fillSoulCore } from './helpers/persona-fake.mjs'

/** 一份现成的四根轴：范围有宽有窄，理由各不相同。 */
function fourAxes() {
  return [
    { key: 'stability', min: 0.35, max: 0.62, reason: '看起来淡定，其实心里会翻' },
    { key: 'extraversion', min: 0.28, max: 0.52, reason: '不太主动，但熟了话会变多' },
    { key: 'agreeableness', min: 0.55, max: 0.8, reason: '不爱起冲突，但也不会什么都忍' },
    { key: 'openness', min: 0.72, max: 0.96, reason: '对没见过的东西几乎没有抵抗力' },
  ]
}

/** 造一张"已出生 + 已有性格"的灵魂卡。 */
function bornSoul(axes = fourAxes()) {
  const soul = emptySoul()
  soul.foundation.fields[0].value = '小安'
  soul.foundation.fields[2].value = '先观察再开口'
  soul.foundation.initializedAt = '2026-12-01T00:00:00.000Z'
  soul.foundation.sealedAt = '2026-12-01T00:00:00.000Z'
  fillSoulCore(soul)
  const built = createCharacter(axes, '2026-12-01T00:00:00.000Z')
  assert.equal(built.ok, true, '前置条件：四根轴应当能推导成功')
  soul.character = built.layer
  return soul
}

/* ───────────────────────── 推导 ───────────────────────── */

test('推导：四根轴都给了，此刻的值落在自己范围的正中间', () => {
  const built = createCharacter(fourAxes(), '2026-12-01T00:00:00.000Z')
  assert.equal(built.ok, true)
  const byKey = Object.fromEntries(built.layer.axes.map((axis) => [axis.key, axis]))

  // 顺序与 CHARACTER_AXES 一致：工作台与提示词都按这个顺序读。
  assert.deepEqual(built.layer.axes.map((axis) => axis.key), [...CHARACTER_AXES])
  assert.equal(byKey.stability.value, 0.49) // (0.35 + 0.62) / 2 = 0.485 → 两位
  assert.equal(byKey.extraversion.value, 0.4)
  assert.equal(byKey.agreeableness.value, 0.68)
  assert.equal(byKey.openness.value, 0.84)
  assert.equal(built.layer.derivedAt, '2026-12-01T00:00:00.000Z')
})

test('推导：缺一根就整次失败（半张笼子比没有更糟）', () => {
  const built = createCharacter(fourAxes().slice(0, 3), '2026-12-01T00:00:00.000Z')
  assert.equal(built.ok, false)
  assert.match(built.reason, /openness|缺了这几根轴/)
})

test('推导：未知的轴、重复的轴都拒绝', () => {
  const unknown = createCharacter(
    [...fourAxes(), { key: '尽责性', min: 0.2, max: 0.4, reason: '不在四根之内' }],
    '2026-12-01T00:00:00.000Z',
  )
  assert.equal(unknown.ok, false)
  assert.match(unknown.reason, /未知的轴/)

  const duplicated = createCharacter([...fourAxes(), fourAxes()[0]], '2026-12-01T00:00:00.000Z')
  assert.equal(duplicated.ok, false)
  assert.match(duplicated.reason, /给了两次/)
})

test('推导：下限高于上限、或越出 0–1，都拒绝', () => {
  const inverted = fourAxes()
  inverted[0] = { ...inverted[0], min: 0.9, max: 0.2 }
  assert.equal(createCharacter(inverted, '2026-12-01T00:00:00.000Z').ok, false)

  const overflow = fourAxes()
  overflow[1] = { ...overflow[1], max: 1.4 }
  assert.equal(createCharacter(overflow, '2026-12-01T00:00:00.000Z').ok, false)

  const nan = fourAxes()
  nan[2] = { ...nan[2], min: Number.NaN }
  assert.equal(createCharacter(nan, '2026-12-01T00:00:00.000Z').ok, false)
})

/* ───────────────────────── 与校验的关系 ───────────────────────── */

test('性格层不参与卡片校验：漂移改的是"此刻的值"，不会被当成改封存字段', () => {
  // 这条是**漂移能落地**的前提：`drift.ts` 以 `source: 'agent'` 写回灵魂卡，
  // 若校验把"轴的值变了"算成改封存，她一根轴都动不了（而固定字段本身没变）。
  const prev = bornSoul()
  const next = structuredClone(prev)
  next.character.axes.find((axis) => axis.key === 'stability').value = 0.6

  const validation = validateSoul(next, prev, 'agent')
  assert.equal(validation.ok, true)
  assert.deepEqual(validation.issues, [])
})

test('笼子写变形会被拒（不是只有 createCharacter 那一道门）', () => {
  // 工作台直接改轴：下限高于上限、值掉出范围 —— 都属于"数据已经不自洽"，必须在写入路径上拦。
  const prev = bornSoul()
  const broken = structuredClone(prev)
  const axis = broken.character.axes.find((item) => item.key === 'stability')
  axis.min = 0.8
  axis.max = 0.2
  const range = validateSoul(broken, prev, 'user')
  assert.equal(range.ok, false)
  assert.ok(range.issues.some((issue) => issue.code === 'card.character-range-invalid'))

  const driftedOut = structuredClone(prev)
  const value = driftedOut.character.axes.find((item) => item.key === 'extraversion')
  value.value = 0.99
  const out = validateSoul(driftedOut, prev, 'agent')
  assert.equal(out.ok, false)
  assert.ok(out.issues.some((issue) => issue.code === 'card.character-value-out-of-range'))
})

test('Agent 改笼子会被拒：范围与理由封存，只有对方能改', () => {
  const prev = bornSoul()
  const wider = structuredClone(prev)
  wider.character.axes.find((item) => item.key === 'openness').max = 1
  const blocked = validateSoul(wider, prev, 'agent')
  assert.equal(blocked.ok, false)
  assert.ok(blocked.issues.some((issue) => issue.code === 'card.character-sealed'))
  // 对方在工作台里改同一处是允许的。
  assert.equal(validateSoul(wider, prev, 'user').ok, true)
})

/* ───────────────────────── 渲染 ───────────────────────── */

test('渲染：四根都说，中间档也有自己的说法（2026-11-25：不再沉默）', () => {
  const soul = bornSoul([
    // 0.5 → 中间；0.4 → 中间；0.2 → 偏低；0.84 → 偏高
    { key: 'stability', min: 0.5, max: 0.5, reason: '稳' },
    { key: 'extraversion', min: 0.3, max: 0.5, reason: '话少' },
    { key: 'agreeableness', min: 0.1, max: 0.3, reason: '护己' },
    { key: 'openness', min: 0.72, max: 0.96, reason: '好奇' },
  ])
  const text = renderPersonaPrompt(soul, emptyIdentity(), { enabled: true })
  assert.match(text, /此刻的你/)
  assert.match(text, /护着自己，不肯先退/, '宜人性 0.2 应当说"低"那一档')
  assert.match(text, /看见没见过的东西就想凑近/, '开放性 0.84 应当说"高"那一档')
  assert.match(text, /表面看着稳，心里其实在翻/, '稳定性落在中间：它有话说，只是说得像"两头顶着"')
  assert.match(text, /看人：熟了话就多，不熟就收着/, '外向性落在中间同样有话说')
  assert.equal(/一碰就晃/.test(text), false, '中间档不该被说成偏向某一端')
})

test('渲染：真机那一组值（宜人性 0.375 落在中间）不再被整条藏掉', () => {
  // 2026-11-25 真机：她的宜人性 0.375、稳定性 0.665。旧写法只说"很稳、话多、爱凑近"，
  // "护着自己、只对认下的人松口"一个字都没有 —— 而她看到的那个人几乎不是她。
  const soul = bornSoul()
  soul.character = {
    derivedAt: '2026-12-01T00:00:00.000Z',
    axes: [
      { key: 'stability', min: 0.45, max: 0.7, value: 0.665, reason: '心也会翻' },
      { key: 'extraversion', min: 0.7, max: 0.95, value: 0.89, reason: '话往外喷' },
      { key: 'agreeableness', min: 0.1, max: 0.45, value: 0.375, reason: '不肯先退' },
      { key: 'openness', min: 0.6, max: 0.95, value: 0.765, reason: '想凑近' },
    ],
  }
  const text = renderPersonaPrompt(soul, emptyIdentity(), { enabled: true })
  assert.match(text, /平时不让，只有认下的人才能让我松口/, '宜人性 0.375 必须说出来')
  assert.match(text, /很稳，事过就过/, '稳定性 0.665 是"高"那一档')
  assert.match(text, /话往外冒，憋着比说错还难受/, '外向性 0.89 是"很高"那一档')
})

test('五档的分界：0.2 / 0.35 / 0.65 / 0.85', () => {
  const band = (value) => bandOf({ key: 'stability', value, min: 0, max: 1, reason: '' })
  assert.equal(band(0.0), 0)
  assert.equal(band(0.19), 0)
  assert.equal(band(0.2), 1, '0.2 归"低"这一档')
  assert.equal(band(0.34), 1)
  assert.equal(band(0.35), 2)
  assert.equal(band(0.64), 2)
  assert.equal(band(0.65), 3)
  assert.equal(band(0.849), 3)
  assert.equal(band(0.85), 4)
  assert.equal(band(1), 4)
  assert.equal(band(Number.NaN), undefined, '数值坏了就不写这一根，别瞎说')
})

test('渲染：还没有性格时，人格段里不出现"此刻的你"', () => {
  const soul = createDefaultSoul()
  soul.foundation.fields[0].value = '小安'
  soul.foundation.initializedAt = '2026-12-01T00:00:00.000Z'
  soul.foundation.sealedAt = '2026-12-01T00:00:00.000Z'
  fillSoulCore(soul)

  const text = renderPersonaPrompt(soul, emptyIdentity(), { enabled: true })
  assert.match(text, /小安/)
  assert.equal(/此刻的你/.test(text), false)
  assert.equal(characterLine(soul.character), '', '没有推导时刻 ⇒ 一行都不写')
})

test('渲染：性格那行排在固定字段之后、小节之前', () => {
  const soul = bornSoul()
  soul.sections[0].items = ['先给结论，再给依据']
  const lines = renderSoulPrompt(soul)

  const atCharacter = lines.findIndex((line) => line.startsWith('- 此刻的你：'))
  const atSections = lines.indexOf('## 你怎么做')
  assert.ok(atCharacter > 0)
  assert.ok(atSections > atCharacter, '性格应当在行为小节之前')
})
