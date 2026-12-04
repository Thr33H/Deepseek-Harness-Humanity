/**
 * 自进化的**整屋演练**：把 `installEvolution()` 整个装起来跑，而不是只测它的零件。
 *
 * 为什么要有这一份：这个模块有 135 条自检，但**没有一条**调用过 `installEvolution` 本身 ——
 * 它们测的是精力、日记、投递、收账计划这些被它调用的模块。于是"装配与事件接线"这一层
 * 一直是零覆盖：改一行线，谁也不会红，只能在真机上发现。
 *
 * 这里只钉四件最容易被接线改坏的事：
 * 1. 装得上（命名空间挂到数据面、句柄齐全）；
 * 2. 面板命令能穿过数据面走到模块里（改「一天醒几次」真的写进配置）；
 * 3. 一条助手消息真的会记账（而且重放不会重复记）；
 * 4. 卸载之后不再接事件（不许留幽灵监听）。
 *
 * 这里**不测业务判断**（那些在各自的文件里钉住了），只测"线接没接对"。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'

import { installDataPlane } from '../lib/data-plane.js'
import { installEvolution } from '../lib/evolution/index.js'
import { EVOLUTION_NAMESPACE } from '../lib/evolution/section.js'
import { createPlaneSettings, installPlaneSettings } from '../lib/plane-settings.js'
import { createLog } from '../lib/log.js'

/** 内存文档表（形状与 `DocumentStore` 一致：read 给值 + 修订号，write 落盘并进一位）。 */
function memoryDocuments(seed = {}) {
  const store = new Map(Object.entries(seed))
  let revision = 1
  return {
    read: (ns) => (store.has(ns) ? { value: store.get(ns), revision, updatedAt: '' } : undefined),
    write: async (ns, value) => {
      store.set(ns, value)
      revision += 1
      return { value, revision, updatedAt: '' }
    },
    merge: async () => {
      throw new Error('自进化只用整份写入')
    },
    list: () => [...store.keys()],
    peek: (ns) => store.get(ns),
    get revision() {
      return revision
    },
  }
}

/** 假调度服务：把每次调用记下来，任务用 id 串起来。 */
function fakeSchedule() {
  const calls = { create: [], edit: [], run: [], view: [], delete: [] }
  const tasks = new Map()
  let seq = 0
  const service = {
    async create(request) {
      seq += 1
      const id = `task-${seq}`
      calls.create.push(request)
      tasks.set(id, { id, ...request })
      return tasks.get(id)
    },
    async view(request) {
      calls.view.push(request?.id)
      const task = tasks.get(request?.id)
      if (task === undefined) throw new Error('没有这个任务')
      return task
    },
    async edit(request) {
      calls.edit.push(request)
      const current = tasks.get(request?.id) ?? { id: request?.id }
      const next = { ...current, ...(request?.patch ?? {}) }
      tasks.set(next.id, next)
      return next
    },
    async run(request) {
      calls.run.push(request?.id)
      return {}
    },
    async catalog() {
      return [...tasks.values()]
    },
    async delete(request) {
      calls.delete.push(request?.id)
      tasks.delete(request?.id)
      return {}
    },
  }
  return { calls, service }
}

/**
 * 装一套：真上下文 + 真数据面 + 内存文档表 + 假调度服务。
 * @param options - `schedule`：塞一个假调度服务进去（缺省则装一个并返回它的记录）。
 */
function boot(options = {}) {
  const ctx = new Context()
  const log = createLog(ctx, 'evolution-wiring')
  const documents = memoryDocuments(options.seed)
  const schedule = options.schedule ?? fakeSchedule()
  const written = []

  ctx.provide('schedule', schedule.service)

  const plane = installDataPlane(ctx, log)
  installPlaneSettings(createPlaneSettings(plane, () => documents, log))

  const module = installEvolution(ctx, log, {
    documents: () => documents,
    enabled: options.enabled ?? (() => true),
    wake: () => ({ maxPerDay: 8, minGapMinutes: 40, maxGapMinutes: 150 }),
    timeZone: () => 'UTC',
    started: () => true,
    userName: () => '小明',
    homeDir: () => undefined,
    room: () => '',
    ...(options.timeBase === undefined ? {} : { timeBase: options.timeBase }),
    writeSettings: async (patch) => {
      written.push(patch)
    },
  })

  return {
    ctx,
    log,
    module,
    plane,
    documents,
    schedule,
    written,
    dispose: async () => {
      module.dispose()
      installPlaneSettings(undefined)
      await ctx.fiber.dispose()
    },
  }
}

/** 让挂起来的一串微任务跑完（不用真定时器：这一层没有要等的时间）。 */
const flushMicrotasks = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
}

test('装配：整模块装得上，工作台命名空间挂到数据面，句柄齐全', async () => {
  const booted = boot()
  try {
    assert.equal(typeof booted.module.setEnabled, 'function')
    assert.equal(typeof booted.module.energyNow, 'function')
    assert.ok(booted.plane.mounted().includes(EVOLUTION_NAMESPACE), '自进化的命名空间应挂到数据面')
  } finally {
    await booted.dispose()
  }
})

test('重投影：时间基准变了，refresh() 必须把面板那一格刷过来', async () => {
  // 这条钉的是 2026-12-04 的真机症状：进程时区切到 Asia/Shanghai 了，
  // 工作台还写着 UTC —— 因为 `refresh()` 当时只走 `arm()`，而 `arm()` 在
  // "模块关着 / 正在排 / 被压住" 这几条路上是**直接返回**的，一条投影都不会写。
  let on = true
  let zone = 'UTC'
  const booted = boot({
    enabled: () => on,
    timeBase: () => ({ effective: zone, source: 'default' }),
  })
  try {
    await flushMicrotasks()
    assert.equal(booted.documents.peek(EVOLUTION_NAMESPACE).timeBase.effective, 'UTC', '初始应投影成 UTC')

    // 让 `arm()` 走"模块关着就返回"那条路：这正是真机上那次没刷新面板的形状。
    on = false
    zone = 'Asia/Shanghai'
    await booted.module.refresh('时间基准变化')
    await flushMicrotasks()

    assert.equal(
      booted.documents.peek(EVOLUTION_NAMESPACE).timeBase.effective,
      'Asia/Shanghai',
      '时间基准变了，面板必须跟着变（不能因为 arm 提前返回就不投影）',
    )
  } finally {
    await booted.dispose()
  }
})

test('命令链路：面板改「一天醒几次」→ 穿过数据面真的写进配置', async () => {
  const booted = boot()
  try {
    await flushMicrotasks()
    // 这就是界面做的事：往命名空间里放一条命令（`request`），宿主在 onChange 里消费。
    await booted.plane.update(EVOLUTION_NAMESPACE, { request: { op: 'cap', value: '5' } }, undefined)
    await flushMicrotasks()

    assert.deepEqual(booted.written[0], { modules: { evolution: { maxWakesPerDay: 5 } } }, '上限改动应落到套件配置')
  } finally {
    await booted.dispose()
  }
})

test('用量：一条助手消息记一次账，同一条重放不再记', async (t) => {
  const booted = boot()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    await flushMicrotasks()
    const session = { id: 'session-room' }
    const message = { id: 'msg-1', content: [{ type: 'text', text: '今天外面下雨。' }] }
    const usage = { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0 }

    booted.ctx.emit('session/event', session, { type: 'assistant/message', data: { message, usage } })
    t.mock.timers.tick(31_000)
    t.mock.timers.reset()
    await flushMicrotasks()

    const afterFirst = booted.documents.peek('humanity-evolution-state')
    assert.ok(afterFirst !== undefined, '记账之后状态文档应存在')
    assert.ok(afterFirst.tokensToday > 0, `应有 token 记账，实际 ${String(afterFirst.tokensToday)}`)
    const tokensAfterFirst = afterFirst.tokensToday

    // 同一条消息再来一次（会话重放 / 压缩）：不许重复记账。
    booted.ctx.emit('session/event', session, { type: 'assistant/message', data: { message, usage } })
    await flushMicrotasks()
    assert.equal(booted.documents.peek('humanity-evolution-state').tokensToday, tokensAfterFirst)
  } finally {
    await booted.dispose()
  }
})

test('卸载：摘掉之后不再接事件（不留幽灵监听）', async (t) => {
  const booted = boot()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    await flushMicrotasks()
    const before = booted.documents.peek('humanity-evolution-state')
    booted.module.dispose()
    installPlaneSettings(undefined)

    booted.ctx.emit('session/event', { id: 'session-room' }, {
      type: 'assistant/message',
      data: { message: { id: 'msg-after-dispose', content: [{ type: 'text', text: '还在吗' }] }, usage: { inputTokens: 500, outputTokens: 100 } },
    })
    t.mock.timers.tick(31_000)
    t.mock.timers.reset()
    await flushMicrotasks()

    assert.deepEqual(booted.documents.peek('humanity-evolution-state'), before, '卸载之后不该再记账')
  } finally {
    await booted.dispose()
  }
})
