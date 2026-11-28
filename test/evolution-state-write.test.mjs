/**
 * 状态写：**整份写回 + 并发**这一对组合曾经吃掉过真机上的一笔账。
 *
 * 2026-11-28 真机：醒来记账（`lastWakeAt` / 今天第几次）与排程补记（`nextAt`）几乎同时发生，
 * 两个写者各读了一份快照，后写的那份把对方的改动抹掉。症状不显眼但要命 ——
 * 她"今天还没醒过"，于是永远不会累、不会睡，也就不会有收账和日记。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { readState, updateState } from '../lib/evolution/state.js'

/** 假文档表：写是异步的（和真的一样），所以并发下能否串行看得出来。 */
function fakeDocuments() {
  const store = new Map()
  return {
    read: (ns) => (store.has(ns) ? { value: store.get(ns), revision: 1, updatedAt: '' } : undefined),
    write: async (ns, next) => {
      // 让一次写的落盘发生在下一个微任务：不排队时两个"读"会读到同一份旧值。
      await new Promise((resolve) => setTimeout(resolve, 0))
      store.set(ns, next)
      return { value: next, revision: 2, updatedAt: '' }
    },
    merge: async () => {
      throw new Error('状态只用 write')
    },
    list: () => [],
    peek: (ns) => store.get(ns),
  }
}

test('两个并发写各自改一个字段：两边的改动都要留下', async () => {
  const documents = fakeDocuments()
  await updateState(documents, () => ({ ...readState(documents), dayCount: 0, nextAt: '' }))

  await Promise.all([
    // 醒来记账
    updateState(documents, (current) => ({ ...current, dayCount: 1, lastWakeAt: '2026-11-28T10:48:37.000Z' })),
    // 排程补记
    updateState(documents, (current) => ({ ...current, nextAt: '2026-11-28T18:18:21.000Z' })),
  ])

  const after = readState(documents)
  assert.equal(after.dayCount, 1, '记账被排程那份旧快照盖掉了')
  assert.equal(after.lastWakeAt, '2026-11-28T10:48:37.000Z')
  assert.equal(after.nextAt, '2026-11-28T18:18:21.000Z', '排程补记没有落盘')
})

test('updateState 读的是队列里的**当前**状态，不是调用时那一份', async () => {
  const documents = fakeDocuments()
  await updateState(documents, () => ({ ...readState(documents), dayCount: 0 }))

  const first = updateState(documents, (current) => ({ ...current, dayCount: current.dayCount + 1 }))
  const second = updateState(documents, (current) => ({ ...current, dayCount: current.dayCount + 1 }))
  await Promise.all([first, second])

  assert.equal(readState(documents).dayCount, 2, '两次自增应该叠加；变成 1 说明读到了旧值')
})
