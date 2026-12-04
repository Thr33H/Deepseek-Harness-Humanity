/**
 * 时间基准的回归测试。
 *
 * 这一层做的是**改整个进程的时区**（`process.env.TZ`），所以它坏了不会报错，
 * 只会让"她几点睡醒""今天是几号""每日用量几点归零"全部偏几个小时。
 *
 * 2026-12-04 起规则只剩一条：**时区只有一个来源 —— 选定的那个**。
 * 所以这里钉四件事：
 * 1. 选了就切过去，来源是 `chosen`；
 * 2. 没选（或取消了）就用进程出厂时区，来源是 `default`；
 * 3. 认不出来的名字绝不写进进程（一处坏数据不能拖垮整个进程的 Intl）；
 * 4. **容器里写死的 `TZ` 压不过选的**（这条是本次的行为变更，原来它会赢）。
 *
 * ⚠️ 测试会真的改进程时区。两个实测细节决定了这里怎么写：
 * - `delete process.env.TZ` **不会**把时区还原（Node 会停在最后设置的那个时区），
 *   所以每个用例开头用 `startAt()` 显式摆好起点；
 * - 结束时必须把原始时区**显式写回**（`restoreZone()`），否则会漏到本文件后面的用例。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { canonicalZone, installClock, isKnownTimeZone, localTimeIn } from '../lib/clock.js'

/** 当前进程解析出的时区（用来在结束时还原）。 */
const originalZone = new Intl.DateTimeFormat('en-US').resolvedOptions().timeZone

/**
 * 把进程时区摆到一个已知起点。
 * @param zone - 期望的起点时区。
 */
function startAt(zone) {
  process.env.TZ = zone
  assert.equal(new Intl.DateTimeFormat('en-US').resolvedOptions().timeZone, zone, '测试环境没能把时区设成预期值')
}

/** 还原原始时区。 */
function restoreZone() {
  process.env.TZ = originalZone
}

/** 假日志：把 info/warn 收起来供断言。 */
function fakeLog() {
  const infos = []
  const warns = []
  return {
    infos,
    warns,
    log: {
      info: (message) => infos.push(String(message)),
      warn: (message) => warns.push(String(message)),
      error: () => {},
      debug: () => {},
    },
  }
}

/**
 * 装一个时间基准，并返回"当前选定的时区"这个可变量。
 * @param initial - 初始选定的时区（空串 = 还没选）。
 */
function boot(initial) {
  let chosen = initial
  const { log, infos, warns } = fakeLog()
  let changes = 0
  const clock = installClock({
    log,
    zone: () => chosen,
    onChanged: () => {
      changes += 1
    },
  })
  return {
    clock,
    infos,
    warns,
    changes: () => changes,
    choose: (next) => {
      chosen = next
      clock.reconfigure()
    },
  }
}

test('没人选：用进程出厂时区，来源是 default', () => {
  startAt('UTC')
  const { clock, infos } = boot('')
  assert.equal(clock.report().effective, 'UTC')
  assert.equal(clock.report().source, 'default')
  assert.ok(infos.some((line) => line.includes('还没选时区')), '启动时该在日志里交代当前用的哪个钟')
  restoreZone()
})

test('选了就切过去，来源是 chosen', () => {
  startAt('UTC')
  const { clock } = boot('Asia/Shanghai')
  assert.equal(clock.report().effective, 'Asia/Shanghai')
  assert.equal(clock.report().source, 'chosen')
  assert.equal(new Intl.DateTimeFormat('en-US').resolvedOptions().timeZone, 'Asia/Shanghai')
  restoreZone()
})

test('换成另一个：跟着换，并且每次都通知外面一次', () => {
  startAt('UTC')
  const { clock, choose, changes } = boot('Asia/Shanghai')
  const before = changes()
  choose('America/New_York')
  assert.equal(clock.report().effective, 'America/New_York')
  assert.equal(changes(), before + 1, '生效时区变了就该通知一次（工作台要重投影）')
  restoreZone()
})

test('取消选择：回到进程出厂时区', () => {
  startAt('UTC')
  const { clock, choose } = boot('Asia/Shanghai')
  choose('')
  assert.equal(clock.report().effective, 'UTC')
  assert.equal(clock.report().source, 'default')
  restoreZone()
})

test('存了认不出来的名字：退回出厂时区并说一句，坏值不写进进程', () => {
  startAt('UTC')
  const { clock, warns } = boot('Mars/Olympus')
  assert.equal(clock.report().effective, 'UTC')
  assert.equal(clock.report().source, 'default')
  assert.ok(warns.some((line) => line.includes('认不出来')), '坏值要留一句警告')
  restoreZone()
})

test('别名归一到规范名再写进去', () => {
  startAt('UTC')
  const { clock } = boot('Asia/Chongqing')
  assert.equal(clock.report().effective, 'Asia/Shanghai', '写进进程的必须是规范名')
  restoreZone()
})

test('容器里写死的 TZ 压不过选的（2026-12-04 的行为变更）', () => {
  startAt('Europe/London')
  const { clock } = boot('Asia/Shanghai')
  assert.equal(clock.report().source, 'chosen')
  assert.equal(clock.report().effective, 'Asia/Shanghai', '选定的值说了算，机器那句只当"还没选"时的起点')
  restoreZone()
})

test('没选的时候，机器那句仍然是起点', () => {
  startAt('Europe/London')
  const { clock } = boot('')
  assert.equal(clock.report().effective, 'Europe/London')
  assert.equal(clock.report().source, 'default')
  restoreZone()
})

test('时区名归一：认得出真实 IANA 名与别名，认不出的返回 undefined', () => {
  assert.equal(canonicalZone('Asia/Shanghai'), 'Asia/Shanghai')
  assert.equal(canonicalZone('Asia/Chongqing'), 'Asia/Shanghai')
  assert.equal(canonicalZone('Etc/UTC'), 'UTC')
  assert.equal(canonicalZone('Asia/Nowhere'), undefined)
  assert.equal(canonicalZone('上海'), undefined)
  assert.equal(canonicalZone('   '), undefined)
})

test('时区校验：空串与瞎编的名字一律不认', () => {
  assert.equal(isKnownTimeZone('Asia/Shanghai'), true)
  assert.equal(isKnownTimeZone('UTC'), true)
  assert.equal(isKnownTimeZone('America/New_York'), true)
  assert.equal(isKnownTimeZone(''), false)
  assert.equal(isKnownTimeZone('Mars/Olympus'), false)
})

test('按指定时区格式化时间，不看进程时区', () => {
  const at = new Date('2026-12-04T03:30:00.000Z')
  assert.match(localTimeIn('UTC', at), /03:30/)
  assert.match(localTimeIn('Asia/Shanghai', at), /11:30/)
})
