/**
 * 渠道这一层的回归钉。
 *
 * 它管的是"她的话怎么交给对方真正在用的聊天"。每个插件形状都不一样，所以这里钉的是
 * **它的判定**，不是某个插件的实现细节：
 * 1. 没有渠道服务时，什么都不做、也不算失败（写进会话就是终点）；
 * 2. 会话没绑定聊天、没有目标、目标不止一个 —— 都必须**如实说没发**，绝不猜着发；
 * 3. 只有一条目标时才发，且发的是它自己。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { installChannel } from '../lib/channel.js'

/** 假日志：只收 info。 */
const log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }

/**
 * 假上下文：`inject` 立刻把服务交出去（真宿主是服务就绪时回调，形状一样）。
 * @param service - `dshIm` 那个服务；`undefined` = 没装渠道插件。
 */
function fakeContext(service) {
  return {
    inject(names, callback) {
      assert.deepEqual(names, ['dshIm'], '只软依赖 dshIm 这一个服务')
      const dispose = callback({ dshIm: service })
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
  }
}

/**
 * 造一个假 `dshIm` 服务。
 * @param options - `conversation`（describeConversation 的返回）、`targets`、`sent`、`throwOn`。
 */
function fakeService(options = {}) {
  const calls = { send: [], listTargets: [], describe: [] }
  return {
    calls,
    async describeConversation(sessionId) {
      calls.describe.push(sessionId)
      return options.conversation === undefined ? { botId: 'bot_1', channel: 'qq', conversationKey: 'c2c:x' } : options.conversation
    },
    async listTargets(botId) {
      calls.listTargets.push(botId)
      const ids = options.targets ?? ['tgt_one']
      return ids.map((targetId) => ({ targetId }))
    },
    async send(botId, targetId, text) {
      calls.send.push({ botId, targetId, text })
      if (options.throwOn === 'send') throw new Error('平台拒绝')
      return { sent: options.sent !== false }
    },
  }
}

test('渠道：没装渠道插件 ⇒ 什么都不做，也不算失败', async () => {
  const channel = installChannel(fakeContext(undefined), log)
  assert.equal(channel.active(), false)
  const outcome = await channel.deliver('session-1', '一句话')
  assert.deepEqual(outcome, { ok: true }, '没有渠道可发时不该报错')
})

test('渠道：装了服务但这条会话没绑定聊天 ⇒ 说清楚只留在网页里', async () => {
  const service = fakeService({ conversation: undefined })
  service.describeConversation = async () => undefined
  const channel = installChannel(fakeContext(service), log)
  assert.equal(channel.active(), true)
  const outcome = await channel.deliver('session-1', '一句话')
  assert.equal(outcome.ok, false)
  assert.match(outcome.reason, /没有绑定/)
  assert.deepEqual(service.calls.send, [], '不该乱发')
})

test('渠道：只有一条目标 ⇒ 用它发出去', async () => {
  const service = fakeService({ targets: ['tgt_one'] })
  const channel = installChannel(fakeContext(service), log)
  const outcome = await channel.deliver('session-1', '  你好  ')
  assert.deepEqual(outcome, { ok: true })
  assert.deepEqual(service.calls.send, [{ botId: 'bot_1', targetId: 'tgt_one', text: '你好' }], '发出去的是修剪过的正文')
})

test('渠道：一条目标都没有 ⇒ 如实说没发，不猜', async () => {
  const service = fakeService({ targets: [] })
  const channel = installChannel(fakeContext(service), log)
  const outcome = await channel.deliver('session-1', '一句话')
  assert.equal(outcome.ok, false)
  assert.match(outcome.reason, /还没有配置投递目标/)
  assert.deepEqual(service.calls.send, [])
})

test('渠道：目标不止一个 ⇒ 也不猜，说清楚为什么', async () => {
  const service = fakeService({ targets: ['tgt_a', 'tgt_b'] })
  const channel = installChannel(fakeContext(service), log)
  const outcome = await channel.deliver('session-1', '一句话')
  assert.equal(outcome.ok, false)
  assert.match(outcome.reason, /2 个投递目标/)
  assert.deepEqual(service.calls.send, [])
})

test('渠道：平台没接受 ⇒ 把失败如实带出来', async () => {
  const service = fakeService({ sent: false })
  const channel = installChannel(fakeContext(service), log)
  const outcome = await channel.deliver('session-1', '一句话')
  assert.equal(outcome.ok, false)
  assert.match(outcome.reason, /没有接受/)
})

test('渠道：发送抛错 ⇒ 包成一句人话，不往上抛', async () => {
  const service = fakeService({ throwOn: 'send' })
  const channel = installChannel(fakeContext(service), log)
  const outcome = await channel.deliver('session-1', '一句话')
  assert.equal(outcome.ok, false)
  assert.match(outcome.reason, /平台拒绝/)
})

test('渠道：没有文字、或者太长 ⇒ 都不发', async () => {
  const service = fakeService()
  const channel = installChannel(fakeContext(service), log)
  assert.equal((await channel.deliver('session-1', '   ')).ok, false, '空话不发')
  assert.equal((await channel.deliver('session-1', '啊'.repeat(2001))).ok, false, '太长不发')
  assert.deepEqual(service.calls.send, [])
})
