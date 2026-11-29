/**
 * 能力清单：**从真实工具表长出来**，不是写死在提示词里。
 *
 * 这是这个插件"通用"的关键之一：换一套预设、增减一个工具插件，她被告知的
 * "能做什么"必须跟着变；不认识的工具照样列出来，不能被漏掉。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { capabilityLines, describeCapabilities, roomToolNames, toolNamesOf, visibleToolNames } from '../lib/evolution/capabilities.js'

test('从工具定义里取名字：去重、保序、丢掉空名', () => {
  assert.deepEqual(
    toolNamesOf([{ name: 'web_search' }, { name: 'read' }, { name: 'web_search' }, { name: '' }, {}]),
    ['web_search', 'read'],
  )
  assert.deepEqual(toolNamesOf([]), [])
})

test('认识的工具翻成人话；不认识的照抄工具名（不丢）', () => {
  const hints = describeCapabilities(['web_search', 'brand_new_tool'], '小明')
  assert.deepEqual(hints, [
    { name: 'web_search', label: '查东西' },
    { name: 'brand_new_tool', label: 'brand_new_tool' },
  ])
})

test('标签里的 {who} 换成对方的称呼；没设称呼就用"对方"', () => {
  assert.deepEqual(describeCapabilities(['humanity_tell_him'], '小明'), [
    { name: 'humanity_tell_him', label: '留话给小明' },
  ])
  assert.deepEqual(describeCapabilities(['humanity_tell_him'], ''), [
    { name: 'humanity_tell_him', label: '留话给对方' },
  ])
})

test('渲染成一行一个工具；清单为空就是空', () => {
  const lines = capabilityLines(describeCapabilities(['web_search', 'brand_new_tool'], ''))
  assert.deepEqual(lines, ['- 查东西：`web_search`', '- `brand_new_tool`'])
  assert.deepEqual(capabilityLines([]), [])
})

test('取工具清单必须以"她这个 agent"为作用域，不能省略', () => {
  const agent = { id: 'agent-her' }
  // 省略作用域 = 全局视图：真机 2026-11-26 就因此把 univer_*、team_task_* 当成她的工具。
  const tools = {
    definitions: (scope) => (scope === agent ? [{ name: 'read' }, { name: 'grep' }] : [{ name: 'not_hers' }]),
  }
  assert.deepEqual(visibleToolNames(tools, agent), ['read', 'grep'])
  assert.deepEqual(visibleToolNames(tools, undefined), [], '没有 agent 宁可不给，也不能拿全局的')
  assert.deepEqual(visibleToolNames(undefined, agent), [], '工具服务不在')
  assert.deepEqual(
    visibleToolNames({ definitions: () => { throw new Error('boom') } }, agent),
    [],
    '取清单抛错也不该影响她过日子',
  )
})

test('房间句柄不能直接当工具服务的 scope：真正的 scope 是句柄里的 agent', () => {
  // 模拟宿主：scope 是那个 agent（带 session）才返回她自己的工具；否则退化成全局视图。
  const tools = {
    definitions: (scope) =>
      scope !== undefined && scope.session !== undefined
        ? [{ name: 'read' }, { name: 'write' }]
        : [{ name: 'working_directory' }, { name: 'team_task_create' }],
  }
  const agent = { session: { id: 'session-1' } }
  // 正确：交进句柄，由它取 handle.agent。
  assert.deepEqual(roomToolNames(tools, { agent }), ['read', 'write'])
  // 旧写法把**句柄**直接交给 visibleToolNames：句柄没有 session，退化成全局视图。
  assert.deepEqual(visibleToolNames(tools, { agent }), ['working_directory', 'team_task_create'])
  // 反过来把 agent 当句柄传：拿不到 handle.agent，给空清单（宁可不列，也别列错的）。
  assert.deepEqual(roomToolNames(tools, agent), [])
  // 句柄还没有 agent（房间没建出来）：空清单，不猜。
  assert.deepEqual(roomToolNames(tools, undefined), [])
  assert.deepEqual(roomToolNames(tools, {}), [])
})

test('条件注册的工具不算"她能用"：注册过但这一步没激活的，要剔掉（2026-11-29 真机）', () => {
  // 宿主的形状：team_task_* 这类注册时带 `when:`，只对开了团队的会话生效。
  // definitions(scope) 不带某一步的 toolSet 时会把它们一并列出来，于是唤醒词告诉她"你能用"，
  // 她照着去调，回的是 unknown tool。
  const agent = { id: 'session-1' }
  const tools = {
    definitions: () => [{ name: 'read' }, { name: 'team_task_list' }, { name: 'write' }],
    executable: (name) => (name.startsWith('team_task_') ? undefined : { name }),
  }
  assert.deepEqual(visibleToolNames(tools, agent), ['read', 'write'], '条件注册的必须剔除')
})

test('拿不到 executable 的服务：退回"看到什么算什么"（不能因为筛不了就全丢）', () => {
  const agent = { id: 'session-1' }
  const tools = { definitions: () => [{ name: 'read' }, { name: 'write' }] }
  assert.deepEqual(visibleToolNames(tools, agent), ['read', 'write'])
})
