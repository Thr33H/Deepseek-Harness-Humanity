/**
 * 情绪时间线的纯函数测试。
 *
 * 这里钉四件事：
 * ① 采样取"同一种情绪里最强的那一条"；
 * ② 值变了立刻记、没变则每 30 分钟补一笔（少了补点，安静几小时后曲线上会出现空白）；
 * ③ 超过 24 小时的点会丢、总量有上限（这份数据每轮都随投影下发）；
 * ④ 读坏数据不抛、不对齐的点整条丢掉（八个下标错位会让整页情绪张冠李戴）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  HISTORY_BUCKET_MS,
  HISTORY_MAX_POINTS,
  HISTORY_SLOT_COUNT,
  HISTORY_WINDOW_MS,
  appendHistory,
  asHistory,
  emptyHistory,
  historySlotOf,
  sampleOf,
} from '../lib/emotion/history.js'
import { EMOTION_KINDS, EMOTION_TARGETS } from '../lib/emotion/constants.js'

/** 拼一个只带 charges 的最小状态（`sampleOf` 只读它）。 */
const stateOf = (charges) => ({ charges })

test('采样：每个「种类 × 对象」各占一个槽（同种情绪冲谁不同，必须分开记）', () => {
  const point = sampleOf(
    stateOf([
      { kind: 'anger', target: 'user', intensity: 30 },
      { kind: 'anger', target: 'self', intensity: 70 },
      { kind: 'joy', target: 'user', intensity: 12 },
    ]),
    '2026-11-29T00:00:00.000Z',
  )
  assert.equal(point.values.length, HISTORY_SLOT_COUNT, '八种 × 三个对象')
  assert.equal(HISTORY_SLOT_COUNT, EMOTION_KINDS.length * EMOTION_TARGETS.length)
  // 同一股愤怒冲你和冲自己是两个槽 —— 只按种类记会让两条曲线画出同一条线（真机踩过）。
  assert.equal(point.values[historySlotOf('anger', 'user')], 30, '对对方的愤怒')
  assert.equal(point.values[historySlotOf('anger', 'self')], 70, '对自己的愤怒是另一个槽')
  assert.equal(point.values[historySlotOf('joy', 'user')], 12)
  assert.equal(point.values[historySlotOf('fear', 'self')], 0, '没有的那种就是 0')
})

test('分桶：同一格只留一个点并取最大值；换格才新增', () => {
  const t0 = Date.parse('2026-11-29T00:00:00.000Z')
  const at = (ms) => new Date(ms).toISOString()
  const joyAt = (value, ms) => sampleOf(stateOf([{ kind: 'joy', target: 'user', intensity: value }]), at(ms))
  const joySlot = historySlotOf('joy', 'user')

  let doc = appendHistory(emptyHistory(), joyAt(20, t0), t0)
  assert.equal(doc.points.length, 1)

  // 同一格里先 20 再 60：不新增点，但值要抬到 60（一格之内的高峰不能被后面的回落抹掉）。
  doc = appendHistory(doc, joyAt(60, t0 + 60_000), t0 + 60_000)
  assert.equal(doc.points.length, 1, '同一格不新增点')
  assert.equal(doc.points[0].values[joySlot], 60, '同格取最大值')

  // 值没变再来一次：原样返回（引用相等 = 不写盘）。
  assert.equal(appendHistory(doc, joyAt(60, t0 + 120_000), t0 + 120_000), doc, '没变就不写')

  // 换到下一格：新增一个点（哪怕值更小，那是真实的回落）。
  const later = t0 + HISTORY_BUCKET_MS + 1_000
  doc = appendHistory(doc, joyAt(5, later), later)
  assert.equal(doc.points.length, 2, '换格就是新点')
  assert.equal(doc.points[1].values[joySlot], 5, '回落照记，不被上格的最大值盖住')
})

test('分桶：变化再密也不会撑爆点数，且始终覆盖 24 小时', () => {
  const t0 = Date.parse('2026-11-28T00:00:00.000Z')
  let doc = emptyHistory()
  // 故意灌满**整整两天**（每 1 分钟一次）：一半以上的点本该被窗口与格子挤掉。
  const total = Math.round((HISTORY_WINDOW_MS / 60_000) * 2)
  for (let index = 0; index < total; index += 1) {
    const now = t0 + index * 60_000
    doc = appendHistory(doc, sampleOf(stateOf([]), new Date(now).toISOString()), now)
  }
  assert.ok(doc.points.length <= HISTORY_MAX_POINTS, `最多 ${HISTORY_MAX_POINTS} 个点，实际 ${doc.points.length}`)
  const newest = Date.parse(doc.points[doc.points.length - 1].at)
  const oldest = Date.parse(doc.points[0].at)
  assert.ok(newest - oldest <= HISTORY_WINDOW_MS, '跨度不超过 24 小时')
  // 关键：两天的采样压下来之后，曲线仍然覆盖接近一整天（不是只剩最近十几分钟）。
  assert.ok(
    newest - oldest > HISTORY_WINDOW_MS * 0.9,
    `分桶后仍应覆盖约 24 小时，实际只覆盖了 ${Math.round((newest - oldest) / 60_000)} 分钟`,
  )
})

test('读坏数据：形状不对就当没有历史，不抛', () => {
  assert.deepEqual(asHistory(undefined), { points: [] })
  assert.deepEqual(asHistory({ points: 'nope' }), { points: [] })
  assert.deepEqual(asHistory({ points: [{ at: '', values: [] }] }), { points: [] })
  // 值的个数对不上 → 整个点丢掉。这条同时把 0.10.25 之前的老格式（只按种类记 8 个值）
  // 挡在外面：混着读会让「对对方的愤怒」读到「对自己的愤怒」的槽。
  assert.deepEqual(asHistory({ points: [{ at: '2026-11-29T00:00:00.000Z', values: [1, 2, 3, 4, 5, 6, 7, 8] }] }), {
    points: [],
  })
  // 正常的点保留，数值夹到 0–100。
  const ok = asHistory({
    points: [{ at: '2026-11-29T00:00:00.000Z', values: new Array(HISTORY_SLOT_COUNT).fill(120) }],
  })
  assert.equal(ok.points.length, 1)
  assert.equal(ok.points[0].values[0], 100)
})
