/**
 * 名字解析的**边界钉子**（`nameOfValue` / 标题行）。
 *
 * 背景：两条缺陷都只在**异常数据**上触发，所以常规用例（真实形态、常见形态）全绿也证明不了它们被修好。
 * 本文件专门钉"异常侧"：
 *
 * - **缺陷①（空锚点）**：`本名：；别名：` 这类"标签写了、值空着"的输入，旧版本返回 **`"："`**
 *   ⇒ 标题变成「## 你是：」。**比降级更糟**（降级只是不写名字，这个是写了个假名字）。
 * - **缺陷②（超长截断）**：25–120 字的值（含从标签里解析出的超长名字）在旧版本会被切成
 *   `前 24 字…` 塞进标题，而"超长 ⇒ 降级、不猜"才是本模块的意图。
 *
 * 2026-12-01：人格拆成两张卡后，名字解析抽成了 `persona/name.ts` 的 `nameOfValue(value)`；
 * 标题仍然是灵魂卡的「## 你是X」（取的是灵魂卡「姓名」字段），降级形态是「## 你是谁」。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { NAME_LIMIT, nameOfValue } from '../lib/persona/name.js'
import { createDefaultSoul } from '../lib/persona/model.js'
import { renderPersonaPrompt, renderSoulPrompt } from '../lib/persona/render.js'
import { emptyIdentity } from './helpers/persona-fake.mjs'
import { fillSoulCore } from './helpers/persona-fake.mjs'

/** 单元级：喂一个姓名值，取 `nameOfValue` 的结果。 */
const nameOf = (value) => nameOfValue(value)

/**
 * 端到端：渲染真人格段，取**标题行**（`## 你是…`）。
 *
 * 2026-11-15 起名字只出现在标题里（身份陈述句已删除）；2026-12-01 起姓名住在灵魂卡里。
 * @param value - 「姓名」字段的值。
 * @returns 标题行；找不到时 undefined。
 */
function titleLineOf(value) {
  const soul = createDefaultSoul()
  soul.foundation.fields[0].value = value
  soul.foundation.initializedAt = '2026-12-01T00:00:00.000Z'
  soul.foundation.sealedAt = '2026-12-01T00:00:00.000Z'
  fillSoulCore(soul)
  const text = renderPersonaPrompt(soul, emptyIdentity(), { enabled: true })
  return text.split('\n').find((line) => line.startsWith('## 你是'))
}

/** 取不到名字时的标题（只陈述"你是谁"，不写名字，也不留占位符）。 */
const UNNAMED_TITLE = '## 你是谁'

/** 名字准入上限与常量同源。 */
test('名字上限来自常量（24 收下、25 降级）', () => {
  assert.equal(NAME_LIMIT, 24)
})

// ───────────────────────────── 缺陷①：空锚点 / 纯标点 ─────────────────────────────

test('缺陷①：空锚点（标签写了、值空着）⇒ 降级，**绝不返回标点当名字**', () => {
  const cases = [
    ['本名：；别名：', '生产实测的那一条（§12.3）'],
    ['本名：；', '只有本名、且空'],
    ['本名：', '只有标签与冒号'],
    ['姓名：；别名：', '换个标签词同样形态'],
    ['本名： ： ', '冒号后只有空白'],
    ['别名：；本名：', '两个标签都空'],
  ]
  for (const [value, why] of cases) {
    assert.equal(nameOf(value), undefined, `${why}：${JSON.stringify(value)} ⇒ 必须降级`)
  }
})

test('缺陷①：纯标点/纯空白的值 ⇒ 降级（"够格当名字"的判据 = 至少一个实义字符）', () => {
  const cases = ['：', '。。', '。。。', '；', '、', '「」', '「：」', '　', '  ', '—', '…']
  for (const value of cases) {
    assert.equal(nameOf(value), undefined, `纯标点/空白不得当名字：${JSON.stringify(value)}`)
  }
})

test('缺陷①（端到端）：空锚点时标题**不带名字**，不出现「：」这种假名字', () => {
  const line = titleLineOf('本名：；别名：')
  assert.equal(line, UNNAMED_TITLE, '空锚点 ⇒ 标题退回不带名字的形态')
  assert.doesNotMatch(line, /「/, '降级形态里不应有任何名字引号')
  assert.doesNotMatch(line, /本名|别名/, '标签不得混进标题')
})

test('缺陷①（端到端）：整张灵魂卡只有名字取不出来时也不会变成空段', () => {
  const soul = createDefaultSoul()
  soul.foundation.fields[0].value = '本名：；别名：'
  soul.foundation.fields[2].value = '慢热'
  soul.foundation.initializedAt = '2026-12-01T00:00:00.000Z'
  soul.foundation.sealedAt = '2026-12-01T00:00:00.000Z'
  fillSoulCore(soul)

  const lines = renderSoulPrompt(soul)
  assert.equal(lines[0], UNNAMED_TITLE)
  assert.ok(lines.includes('- 姓名：本名：；别名：'), '原始值仍然原样展示（降级只影响标题）')
})

// ───────────────────────────── 缺陷②：超长 ⇒ 降级，不截断 ─────────────────────────────

test('缺陷②：25–120 字的裸值 ⇒ 降级（**不再截成 `前 24 字…`**）', () => {
  for (const length of [25, 30, 50, 119, 120]) {
    const value = '阿'.repeat(length)
    assert.equal(nameOf(value), undefined, `${length} 字的裸值不得被截断当名字`)
  }
})

test('缺陷②：名字上限是**准入**判据，不是截断点（24 收下、25 降级）', () => {
  assert.equal(nameOf('阿'.repeat(24)), '阿'.repeat(24), '恰好 24 字仍在准入内')
  assert.equal(nameOf('阿'.repeat(25)), undefined, '25 字 ⇒ 降级')
})

test('缺陷②：从标签里解析出的超长名字 ⇒ 也降级（两道闸口径统一）', () => {
  const cases = ['本名：' + '阿'.repeat(30), '本名：「' + '阿'.repeat(30) + '」', '别名：' + '阿'.repeat(40)]
  for (const value of cases) {
    assert.equal(nameOf(value), undefined, `解析出的名字超 24 字 ⇒ 降级：${JSON.stringify(value.slice(0, 12))}…`)
  }
})

test('缺陷②（端到端）：超长值进不了标题，标题里**永不出现截断标记 `…`**', () => {
  for (const value of ['阿'.repeat(30), '很长的名字'.repeat(12), '本名：' + '阿'.repeat(40)]) {
    const line = titleLineOf(value)
    assert.equal(line, UNNAMED_TITLE, '超长 ⇒ 不带名字')
    assert.doesNotMatch(line, /…/, '标题不得出现截断标记')
  }
})

test('缺陷②：>120 字仍降级（已正确的行为，钉住不许回退）', () => {
  for (const length of [121, 130, 400]) {
    assert.equal(nameOf('阿'.repeat(length)), undefined, `${length} 字 ⇒ 降级`)
  }
})

// ───────────────────────────── 原有正确行为：这一版不许碰坏 ─────────────────────────────

test('回归：常见形态逐一对齐（简单 / 引号 / 无引号 / 标签顺序颠倒 / 半角冒号）', () => {
  const cases = [
    ['本名：「示例」；别名：「例子」', '示例', '用户卡形态'],
    ['小安', '小安', '干净名字整串收下'],
    ['「小安」', '小安', '只有一对引号'],
    ['本名：小安；别名：小亮', '小安', '无引号'],
    ['别名：「例子」；本名：「示例」', '示例', '标签顺序颠倒'],
    ['本名: 示例', '示例', '半角冒号'],
    ['别名：「例子」', '例子', '只有别名时它就是唯一线索'],
  ]
  for (const [value, expected, why] of cases) {
    assert.equal(nameOf(value), expected, `${why}：${JSON.stringify(value)} ⇒ ${JSON.stringify(expected)}`)
  }
})

test('回归：能当名字的结果里**绝不含**标签 / 分隔符 / 省略号', () => {
  const inputs = [
    '本名：「示例」；别名：「例子」',
    '本名：「示例」；别名：「例子」；昵称：「小例」',
    '小安',
    '「示例」',
    '姓名：示例',
    '本名：示例；别名：例子',
    '名称：示例；全名：示例示例',
    '本名：示例\n',
    ' 小安 ',
  ]
  for (const value of inputs) {
    const name = nameOf(value)
    assert.ok(name !== undefined, `这一组都该解析出名字：${JSON.stringify(value)}`)
    assert.doesNotMatch(name, /本名|别名|姓名|名字|名称|全名|昵称/, `标签漏进名字：${JSON.stringify(name)}`)
    assert.doesNotMatch(name, /[;；,，:：]/, `分隔符漏进名字：${JSON.stringify(name)}`)
    assert.doesNotMatch(name, /…/, `名字里不得有截断标记：${JSON.stringify(name)}`)
    assert.ok(name.length <= NAME_LIMIT, `名字超过准入上限：${name.length}`)
  }
})

test('回归：保守降级三类不变（多行 / 多引号段无标签 / 空值）', () => {
  const cases = [
    ['本名：小安\n别名：小亮', '多行：不猜哪一行是名字'],
    ['小安\n小亮', '多行（无标签）'],
    ['「小安」和「小亮」', '多个引号段，看不出哪个是名字'],
    ['', '空值'],
    ['   ', '全空白'],
  ]
  for (const [value, why] of cases) {
    assert.equal(nameOf(value), undefined, `${why}：${JSON.stringify(value)}`)
  }
})

test('回归：真实形态 ⇒ 标题取到名字本身，不是整串标签', () => {
  const line = titleLineOf('本名：「示例」；别名：「例子」')
  assert.equal(line, '## 你是示例', `标题应恰好是「## 你是示例」，实际 ${JSON.stringify(line)}`)
})
