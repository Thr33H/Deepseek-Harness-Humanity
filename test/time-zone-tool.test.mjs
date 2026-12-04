/**
 * 时区工具的回归钉。
 *
 * 这个工具改的是**整台部署的钟**，所以每一条闸都要钉住：
 * 1. 名字必须先校验（假名字绝不落到 `process.env.TZ`）；
 * 2. 写完必须回读（进程没真的变，就如实说没成，不许假装成功）；
 * 3. 已经对了就别动（少一次无谓的写）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { canonicalZone, localTimeIn } from '../lib/clock.js'
import { defineSetTimeZoneTool, SET_TIME_ZONE_TOOL } from '../lib/tool-time-zone.js'

/** 假 `defineTool`：原样返回定义。这里测的是判定逻辑，不是 DSH 的管线。 */
const define = (tool) => tool

/**
 * 搭一个最小环境。
 * @param {object} options - `zone` 当前时区、`writable` 设置是否可写、`apply` 替换写入行为。
 */
function harness(options = {}) {
  const state = { zone: options.zone ?? 'UTC', applied: [] }
  const tool = defineSetTimeZoneTool(define, {
    current: () => state.zone,
    writable: () => options.writable !== false,
    apply: async (next) => {
      state.applied.push(next)
      if (options.apply !== undefined) return options.apply(next, state)
      state.zone = next
    },
  })
  return { tool, state }
}

test('时区工具：工具名是模型可见的那个', () => {
  assert.equal(SET_TIME_ZONE_TOOL, 'humanity_set_time_zone')
})

test('时区工具：标准名字能改成，并返回改完的本地时间', async () => {
  const { tool, state } = harness()
  const value = await tool.execute({ timeZone: 'Asia/Shanghai' })
  assert.equal(value.ok, true)
  assert.deepEqual(state.applied, ['Asia/Shanghai'])
  assert.equal(state.zone, 'Asia/Shanghai')
  assert.match(value.message, /Asia\/Shanghai/)
  assert.match(value.message, /现在是/)
})

test('时区工具：别名会归一到规范名再写', async () => {
  const { tool, state } = harness()
  const value = await tool.execute({ timeZone: 'Asia/Chongqing' })
  assert.equal(value.ok, true)
  assert.deepEqual(state.applied, ['Asia/Shanghai'], '写进去的必须是规范名')
})

test('时区工具：假名字、空值、口语说法一律拒绝，且一次都不写', async () => {
  for (const bad of ['', '   ', '北京', '东八区', 'UTC+8', 'Asia/Nowhere']) {
    const { tool, state } = harness()
    const value = await tool.execute({ timeZone: bad })
    assert.equal(value.ok, false, `「${bad}」不该被当成时区`)
    assert.deepEqual(state.applied, [], `「${bad}」不该产生写入`)
  }
})

test('时区工具：设置只读时明确拒绝，不写', async () => {
  const { tool, state } = harness({ writable: false })
  const value = await tool.execute({ timeZone: 'Asia/Shanghai' })
  assert.equal(value.ok, false)
  assert.deepEqual(state.applied, [])
})

test('时区工具：已经对了就不写，并给出当前时间', async () => {
  const { tool, state } = harness({ zone: 'Asia/Shanghai' })
  const value = await tool.execute({ timeZone: 'Asia/Shanghai' })
  assert.equal(value.ok, true)
  assert.deepEqual(state.applied, [], '同一个时区不必再写一次')
})

test('时区工具：写成功但进程没变 ⇒ 如实说没成', async () => {
  // 设置写得进去、进程时区却没换过来：这是插件的缺陷，不能回一句"改好了"糊过去。
  const { tool } = harness({ apply: async () => {} })
  const value = await tool.execute({ timeZone: 'Asia/Shanghai' })
  assert.equal(value.ok, false)
  assert.match(value.message, /没有切过来/)
})

test('时区工具：写入被拒时把原因带出来', async () => {
  const { tool } = harness({
    apply: async () => {
      throw new Error('数据面还没挂上')
    },
  })
  const value = await tool.execute({ timeZone: 'Asia/Shanghai' })
  assert.equal(value.ok, false)
  assert.match(value.message, /数据面还没挂上/)
})

test('时间格式化：按指定时区算，不看进程现在是什么时区', () => {
  const at = new Date('2026-12-04T03:30:00.000Z')
  assert.match(localTimeIn('UTC', at), /03:30/)
  assert.match(localTimeIn('Asia/Shanghai', at), /11:30/)
})

test('时区名归一：认不出的返回 undefined', () => {
  assert.equal(canonicalZone('Asia/Shanghai'), 'Asia/Shanghai')
  assert.equal(canonicalZone('Etc/UTC'), 'UTC')
  assert.equal(canonicalZone('不是时区'), undefined)
  assert.equal(canonicalZone(''), undefined)
})
