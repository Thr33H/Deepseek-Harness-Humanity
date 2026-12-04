/**
 * 反重复提醒的测试。
 *
 * 钉四件事：
 * 1. 片段只从**她自己**的话里数（不依赖词表；虚词不算口头禅）；
 * 2. 更长的同频片段盖住短的，一次只报一个；
 * 3. 接进 `agent/pre-step` 时开关说了算；
 * 4. 同一组片段不唠叨（十分钟内只加一次），一轮里只在第一步加。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { frequentPhrases, installRepeatWatch, recentAssistantTexts, renderRepeatReminder } from '../lib/persona/repeat.js'

const quietLog = { info() {}, warn() {}, error() {}, debug() {} }

const textMessage = (text) => ({ content: [{ type: 'text', text }] })

/** 假会话：只认 `seq` / `eventAt`。 */
function fakeSession(texts) {
  const events = texts.map((text) => ({ type: 'assistant/message', data: { message: textMessage(text) } }))
  return { seq: events.length, eventAt: (index) => events[index] }
}

/** 假 cordis 上下文：只收 `agent/pre-step`，`get('agents')` 读不到（走"有 agent 就注入"那一支）。 */
function fakeContext() {
  const handlers = new Map()
  return {
    ctx: {
      on: (name, handler) => {
        handlers.set(name, handler)
        return () => handlers.delete(name)
      },
      get: () => undefined,
    },
    fire: async (payload, decision) => {
      const handler = handlers.get('agent/pre-step')
      assert.ok(handler, '没有注册 agent/pre-step')
      return handler(payload, async () => decision)
    },
  }
}

const makeMessage = (text) => ({ content: [{ type: 'text', text }], source: { kind: 'humanity-style' } })

test('数片段：只数她自己，不依赖词表', () => {
  const texts = ['我接住你，别怕。', '我接住你。', '嗯，我接住你。', '今天挺好。']
  const phrases = frequentPhrases(texts)
  const hit = phrases.find((entry) => entry.phrase === '我接住你')
  assert.ok(hit, JSON.stringify(phrases))
  assert.equal(hit.count, 3)
})

test('数片段：常见虚词不算口头禅', () => {
  const texts = ['我们走吧', '我们到了', '我们回家', '我们说好']
  assert.deepEqual(frequentPhrases(texts), [])
})

test('数片段：更长的同频片段盖住短的（只报一次）', () => {
  const phrases = frequentPhrases(['我接住你', '我接住你', '我接住你'])
  assert.equal(phrases.length, 1)
  assert.equal(phrases[0].phrase, '我接住你')
})

test('读消息：只取 assistant/message 的正文', () => {
  assert.deepEqual(recentAssistantTexts(fakeSession(['甲', '乙'])), ['甲', '乙'])
  assert.deepEqual(recentAssistantTexts(undefined), [])
})

test('提醒：把片段原样引出来，让 TA 换一个', () => {
  const text = renderRepeatReminder([{ phrase: '我认', count: 3 }])
  assert.match(text, /「我认」/)
  assert.match(text, /换个说法/)
})

test('接线：有重复就在 pre-step 里加一条；开关关掉不加', async () => {
  const agent = { session: fakeSession(['我接住你', '我接住你', '我接住你']) }

  const active = fakeContext()
  installRepeatWatch(active.ctx, { enabled: () => true, log: quietLog, makeMessage })
  const injected = await active.fire({ agent, step: 1 }, { kind: 'enter', messages: [] })
  assert.equal(injected.messages.length, 1)
  assert.match(injected.messages[0].content[0].text, /「我接住你」/)

  const off = fakeContext()
  installRepeatWatch(off.ctx, { enabled: () => false, log: quietLog, makeMessage })
  const none = await off.fire({ agent, step: 1 }, { kind: 'enter', messages: [] })
  assert.equal(none.messages.length, 0)
})

test('接线：同一组片段不唠叨（十分钟内只加一次）', async () => {
  const agent = { session: fakeSession(['我接住你', '我接住你', '我接住你']) }
  const harness = fakeContext()
  installRepeatWatch(harness.ctx, { enabled: () => true, log: quietLog, makeMessage })
  const first = await harness.fire({ agent, step: 1 }, { kind: 'enter', messages: [] })
  const second = await harness.fire({ agent, step: 1 }, { kind: 'enter', messages: [] })
  assert.equal(first.messages.length, 1)
  assert.equal(second.messages.length, 0)
})

test('接线：不是第一步就不加（一轮里只提醒一次）', async () => {
  const agent = { session: fakeSession(['我接住你', '我接住你', '我接住你']) }
  const harness = fakeContext()
  installRepeatWatch(harness.ctx, { enabled: () => true, log: quietLog, makeMessage })
  const out = await harness.fire({ agent, step: 2 }, { kind: 'enter', messages: [] })
  assert.equal(out.messages.length, 0)
})
