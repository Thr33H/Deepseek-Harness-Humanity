/**
 * 「立场快照」的回归测试（2026-12-01：两张卡之后）。
 *
 * 这一层要钉的是**评估器到底拿到了什么**：两张卡里会改变"这件事意味着什么"的那几样
 * （性格 / 偏好 / 底线 / 关系 / 称呼 / 注意事项 / 词条 / 自定义小节）必须被读出来、
 * 压成一小段、并且**每次现读**。
 *
 * 现场（2026-11-20）：人格写着「对亲近的人有强烈偏好」，评估器却把老板越界的要求
 * 判成「对对方厌烦（因为又发来越界的亲密要求）」—— 因为它拿到的只有"一句话 + 她当前的情绪"。
 * 现场（2026-11-21）：人格里的「特殊癖好」是**自定义底色字段**，第一版快照没取，于是拍屁股
 * 那类事它只能按"第一次见面"猜。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  IDENTITY_NAMESPACE as IDENTITY_NS_FROM_PERSONA,
  SOUL_NAMESPACE as SOUL_NS_FROM_PERSONA,
} from '../lib/persona/document.js'
import {
  IDENTITY_NAMESPACE,
  SOUL_NAMESPACE,
  readStance,
  renderStance,
  stanceReader,
} from '../lib/emotion/stance.js'

/** 一份形状与线上一致的**灵魂卡**（含性格层、两个原生小节、自定义字段与自定义小节）。 */
const soul = () => ({
  schemaVersion: 1,
  foundation: {
    fields: [
      { key: '姓名', value: '沈迟', custom: false },
      { key: '性别', value: '女', custom: false },
      { key: '人格偏好', value: '慢热，想清楚才开口；不绕弯子，讨厌敷衍，喜欢真的东西。', custom: false },
      { key: '主语言', value: '中文', custom: false },
      { key: '特殊癖好', value: '被打屁股', custom: true },
    ],
    initializedAt: '2026-11-21T00:00:00.000Z',
    sealedAt: '2026-11-21T00:00:00.000Z',
  },
  sections: [
    { title: '说话风格', items: ['句子短，语气松。'] },
    { title: '行为边界', items: [] },
    { title: '雷区', items: ['别拿家人开玩笑'] },
  ],
  character: {
    derivedAt: '2026-11-21T05:01:03.041Z',
    axes: [
      { key: 'stability', min: 0.35, max: 0.75, value: 0.55, reason: '' },
      { key: 'extraversion', min: 0.55, max: 0.92, value: 0.74, reason: '' },
    ],
  },
})

/** 一份形状与线上一致的**身份卡**（三个原生小节 + 词条）。 */
const identity = () => ({
  schemaVersion: 1,
  fields: [
    { key: '名字', value: '小明', custom: false },
    { key: '性别', value: '男', custom: false },
    { key: '生日', value: '5 月 20', custom: false },
  ],
  sections: [
    { title: '称呼', items: ['小明'] },
    { title: '关系', items: ['第一次见面，还在互相摸脾气'] },
    { title: '注意事项', items: ['别拿家人开玩笑'] },
  ],
  entries: [{ key: '咖啡', value: '不加糖' }],
})

test('命名空间抄得对：情绪这边写的必须等于人格那边的常量（抄错就永远读不到）', () => {
  assert.equal(SOUL_NAMESPACE, SOUL_NS_FROM_PERSONA)
  assert.equal(IDENTITY_NAMESPACE, IDENTITY_NS_FROM_PERSONA)
})

test('读得出那几样：性格、人格偏好、自定义字段、底线、关系、称呼、注意事项、自定义小节、词条', () => {
  const stance = readStance(soul(), identity())
  assert.ok(stance !== undefined)
  assert.match(stance.character, /此刻的你/, '性格层被渲染成了一句话')
  // 人格偏好与"特殊癖好"都要在 —— 后者是自定义底色字段，第一版漏过它。
  assert.deepEqual(stance.traits, [
    { key: '人格偏好', value: '慢热，想清楚才开口；不绕弯子，讨厌敷衍，喜欢真的东西。' },
    { key: '特殊癖好', value: '被打屁股' },
  ])
  // 姓名/性别/主语言不参与"意义判断"，不进立场。
  assert.equal(stance.traits.some((entry) => entry.key === '姓名'), false)
  assert.deepEqual(stance.boundaries, [], '空的行为边界就是"没写明"，不要编')
  assert.deepEqual(stance.relation, ['第一次见面，还在互相摸脾气'], '关系来自身份卡')
  assert.deepEqual(stance.address, ['小明'], '称呼来自身份卡')
  assert.deepEqual(stance.notes, ['别拿家人开玩笑'], '注意事项来自身份卡')
  // 非原生小节进"其他设定"（说话风格是"怎么表达"，不是"什么有意思"，不进）。
  assert.deepEqual(stance.sections, [{ title: '雷区', items: ['别拿家人开玩笑'] }])
  assert.deepEqual(stance.custom, [{ key: '咖啡', value: '不加糖' }], '词条来自身份卡')
})

test('形状残缺也不炸：形状不对 / 两张都空 / 只有姓名都读成 undefined', () => {
  assert.equal(readStance(undefined, undefined), undefined)
  assert.equal(readStance(null, null), undefined)
  assert.equal(readStance('不是对象', 42), undefined)
  assert.equal(readStance({}, {}), undefined, '什么都没有 = 没有人格')
  assert.equal(
    readStance(
      { foundation: { fields: [{ key: '姓名', value: '沈迟' }] }, sections: [] },
      { sections: [], entries: [] },
    ),
    undefined,
    '只有姓名不算立场（它不改变"这件事意味着什么"）',
  )
})

test('两张卡各自残缺时，能读出来的那一半照常进立场（任何一方读不到不影响另一方）', () => {
  const onlySoul = readStance(soul(), undefined)
  assert.ok(onlySoul !== undefined)
  assert.match(onlySoul.character, /此刻的你/)
  assert.deepEqual(onlySoul.address, [], '身份卡读不到 ⇒ 那几格为空，不编')

  const onlyIdentity = readStance(undefined, identity())
  assert.ok(onlyIdentity !== undefined)
  assert.deepEqual(onlyIdentity.address, ['小明'])
  assert.deepEqual(onlyIdentity.traits, [])
  assert.equal(onlyIdentity.character, '')
})

test('渲染：第二人称、开头点明"以这个为准"，底线为空时明说别替自己补', () => {
  const text = renderStance(readStance(soul(), identity()))
  assert.match(text, /【你的立场】/, '开头要有这个小标题')
  assert.match(text, /以这个为准/)
  assert.match(text, /- 你是谁：/, '性格那行去掉原前缀后放进"你是谁"')
  assert.equal(text.includes('此刻的你'), false, '渲染时吃掉 characterLine 的前缀，读起来才不像提示词碎片')
  assert.match(text, /- 你的人格偏好：慢热/)
  assert.match(text, /- 你的特殊癖好：被打屁股/, '自定义底色字段要进立场')
  assert.match(text, /- 你的底线：没有特别写明/)
  assert.match(text, /- 你和对方的关系：第一次见面/)
  assert.match(text, /- 你叫对方：小明/)
  assert.match(text, /- 跟对方说话要避开：别拿家人开玩笑/)
  assert.match(text, /- 你的雷区：别拿家人开玩笑/, '非原生小节也要进')
  assert.match(text, /- 对方的咖啡：不加糖/, '词条按"对方的X"呈现')
  assert.equal(text.includes('说话风格'), false, '说话风格不参与"意义判断"')
  assert.equal(renderStance(undefined), '', '没有立场就不加这一段')
})

test('底线写了就照写（不替她补、也不替她删）', () => {
  const soulDoc = soul()
  soulDoc.sections[1] = { title: '行为边界', items: ['不接别的称呼', '不聊工作上的事'] }
  const text = renderStance(readStance(soulDoc, identity()))
  assert.match(text, /你的底线：不接别的称呼；不聊工作上的事/)
  assert.equal(text.includes('没有特别写明'), false)
})

test('现读：两张卡任一改过之后，下一次读到的是新的（不缓存）', () => {
  let soulDoc = soul()
  let identityDoc = identity()
  const read = stanceReader((ns) => (ns === SOUL_NAMESPACE ? soulDoc : ns === IDENTITY_NAMESPACE ? identityDoc : undefined))

  assert.match(read()?.traits[0]?.value ?? '', /慢热/)
  assert.deepEqual(read()?.address, ['小明'])

  soulDoc = { ...soul(), foundation: { fields: [{ key: '人格偏好', value: '冷淡，不喜亲近。' }] } }
  identityDoc = { ...identity(), sections: [{ title: '称呼', items: ['老板'] }] }

  assert.match(read()?.traits[0]?.value ?? '', /冷淡/, '第二次读到的是改过之后的')
  assert.deepEqual(read()?.address, ['老板'], '身份卡那边也是现读')
})

test('stanceReader 读的是两个命名空间（不是同一个），读不到/抛错都退回"没有立场"', () => {
  const asked = []
  const read = stanceReader((ns) => {
    asked.push(ns)
    return undefined
  })
  assert.equal(read(), undefined)
  assert.deepEqual(asked, [SOUL_NAMESPACE, IDENTITY_NAMESPACE], '两次读取、两个命名空间')

  const broken = stanceReader(() => {
    throw new Error('设置服务还没接上')
  })
  assert.equal(broken(), undefined, '读卡片只是锦上添花，绝不能让情绪评估跟着失败')
})
