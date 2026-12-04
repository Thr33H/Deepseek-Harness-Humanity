/**
 * 两张卡的**数据模型**默认值与结构回归测试。
 *
 * 与 `host-config.test.mjs` 同一个思路：把默认值**逐字段钉死**。
 * G-004 要求"默认值定死、升级不漂移"，而两张卡是用户看得见、会长期持有的数据，
 * 它们的默认值漂了比开关漂了更难察觉 —— 少一个字段，工作台就少一格可编辑项，
 * 而文档读起来一切正常。
 *
 * 2026-12-01：人格拆成**灵魂**（她是谁，固定四项 + 两个小节 + 性格）与
 * **身份**（面前的人是谁，固定三项 + 三个小节 + 词条），两个命名空间各存一份。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  IDENTITY_CORE_KEYS,
  IDENTITY_SECTION_TITLES,
  SOUL_CORE_KEYS,
  SOUL_SECTION_TITLES,
} from '../lib/persona/constants.js'
import {
  createDefaultIdentity,
  createDefaultSoul,
  IDENTITY_SCHEMA_VERSION,
  IdentitySchema,
  SOUL_SCHEMA_VERSION,
  SoulSchema,
} from '../lib/persona/model.js'

test('空输入解析出完整的默认灵魂卡：四个固定字段 + 两个原生小节', () => {
  const soul = createDefaultSoul()

  assert.equal(soul.schemaVersion, SOUL_SCHEMA_VERSION)
  assert.deepEqual(
    soul.foundation.fields.map((field) => field.key),
    [...SOUL_CORE_KEYS],
    '灵魂固定字段的顺序即工作台与提示词的展示顺序',
  )
  assert.deepEqual(
    soul.sections.map((section) => section.title),
    [...SOUL_SECTION_TITLES],
  )
})

test('空输入解析出完整的默认身份卡：三个固定字段 + 三个原生小节 + 空词条', () => {
  const identity = createDefaultIdentity()

  assert.equal(identity.schemaVersion, IDENTITY_SCHEMA_VERSION)
  assert.deepEqual(
    identity.fields.map((field) => field.key),
    [...IDENTITY_CORE_KEYS],
  )
  assert.deepEqual(
    identity.sections.map((section) => section.title),
    [...IDENTITY_SECTION_TITLES],
  )
  assert.deepEqual(identity.entries, [])
})

test('默认灵魂是"未出生、未封存"的空白状态，而不是某个具体人格', () => {
  const soul = createDefaultSoul()

  assert.equal(soul.foundation.initializedAt, '', '空串 = 还没出生（第一次见面）')
  assert.equal(soul.foundation.sealedAt, '', '空串 = 固定字段还没封存')
  for (const field of soul.foundation.fields) {
    assert.equal(field.value, '', `默认不该预设「${field.key}」的值`)
    assert.equal(field.custom, false, `「${field.key}」是原生字段`)
  }
  for (const section of soul.sections) assert.deepEqual(section.items, [])
})

test('默认性格层是"还没有性格"：没有推导时刻、没有轴、漂移累积为空', () => {
  const { character } = createDefaultSoul()

  assert.equal(character.derivedAt, '', '空串 = 还没推导过性格（不是"四根都是 0"）')
  assert.deepEqual(character.axes, [], '未初始化时文档里没有任何轴')
  assert.deepEqual(character.driftPending, { axes: {}, lastFlushAt: '' }, '漂移累积住在文档里（重启不丢）')
})

test('默认身份卡是"对方什么都还没填"：三项皆空、三个小节皆空', () => {
  const identity = createDefaultIdentity()

  for (const field of identity.fields) {
    assert.equal(field.value, '')
    assert.equal(field.custom, false)
  }
  for (const section of identity.sections) assert.deepEqual(section.items, [])
})

test('默认值直接来自常量，不是抄一遍（改常量忘了改默认值就会红）', () => {
  // 改 SOUL_CORE_KEYS / SOUL_SECTION_TITLES 而忘改默认值，是这类代码最典型的分叉。
  assert.equal(SOUL_CORE_KEYS.length, 4)
  assert.equal(SOUL_SECTION_TITLES.length, 3)
  assert.equal(IDENTITY_CORE_KEYS.length, 3)
  assert.equal(IDENTITY_SECTION_TITLES.length, 3)
  assert.deepEqual(
    createDefaultSoul().foundation.fields.map((field) => field.key),
    [...SOUL_CORE_KEYS],
  )
  assert.deepEqual(
    createDefaultSoul().sections.map((section) => section.title),
    [...SOUL_SECTION_TITLES],
  )
  assert.deepEqual(
    createDefaultIdentity().fields.map((field) => field.key),
    [...IDENTITY_CORE_KEYS],
  )
  assert.deepEqual(
    createDefaultIdentity().sections.map((section) => section.title),
    [...IDENTITY_SECTION_TITLES],
  )
})

test('未提供的兄弟键取默认值，但数组字段是整体替换而不是逐项合并', () => {
  const soul = SoulSchema({ foundation: { fields: [{ key: '姓名', value: '测试', custom: false }] } })

  assert.equal(soul.foundation.fields[0].value, '测试')
  // 数组不长出"补齐"的项：漏传就是漏传（规范化负责补齐，schema 不替调用方猜）。
  assert.deepEqual(
    soul.foundation.fields.map((field) => field.key),
    ['姓名'],
  )
  // 未提供的兄弟键仍取默认值。
  assert.equal(soul.foundation.initializedAt, '')
  assert.equal(soul.foundation.sealedAt, '')
  assert.deepEqual(
    soul.sections.map((section) => section.title),
    [...SOUL_SECTION_TITLES],
    '没提到的小节整段取默认值',
  )
})

test('灵魂允许自定义字段与小节：schema 照原样收下（身份卡不允许，由规范化折进词条）', () => {
  const soul = SoulSchema({
    foundation: { fields: [{ key: '癖好', value: '被打屁股', custom: true }] },
    sections: [{ title: '雷区', items: ['别拿家人开玩笑'] }],
  })

  assert.deepEqual(soul.foundation.fields.at(-1), { key: '癖好', value: '被打屁股', custom: true })
  assert.deepEqual(soul.sections.at(-1), { title: '雷区', items: ['别拿家人开玩笑'] })
})

test('两份文档互不共享结构：改灵魂卡的默认值不会影响身份卡', () => {
  const soul = createDefaultSoul()
  const identity = createDefaultIdentity()
  soul.foundation.fields[0].value = '小安'
  soul.sections[0].items.push('先给结论')

  assert.equal(identity.fields[0].value, '', '身份卡不该被灵魂卡的改动带跑')
  assert.deepEqual(identity.sections[0].items, [])
  assert.notEqual(soul.schemaVersion, undefined)
  assert.equal(IdentitySchema({}).schemaVersion, IDENTITY_SCHEMA_VERSION)
})
