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

test('取工具清单必须以"她这个 agent"为作用域，不能省略', async () => {
  const seen = []
  const tools = {
    definitions: (scope) => {
      seen.push(scope)
      return [{ name: 'read' }]
    },
  }
  const agent = { id: 'session-1' }
  await visibleToolNames(tools, agent)
  assert.deepEqual(seen, [agent], '必须把她的 agent 当 scope 传进去（省了就是整个部署的视图）')
  await visibleToolNames(tools, undefined)
  assert.equal(seen.length, 1, '没有 agent 时不要去问工具服务')
})

test('房间句柄不能直接当工具服务的 scope：真正的 scope 是句柄里的 agent', async () => {
  const tools = {
    definitions: (scope) =>
      scope !== undefined && scope.session !== undefined
        ? [{ name: 'read' }, { name: 'write' }]
        : [{ name: 'working_directory' }, { name: 'team_task_create' }],
  }
  const agent = { session: { id: 'session-1' } }
  // 正确：交进句柄，由它取 handle.agent。
  assert.deepEqual(await roomToolNames(tools, { agent }), ['read', 'write'])
  // 旧写法把**句柄**直接交给 visibleToolNames：句柄没有 session，退化成全局视图。
  assert.deepEqual(await visibleToolNames(tools, { agent }), ['working_directory', 'team_task_create'])
  // 反过来把 agent 当句柄传：拿不到 handle.agent，给空清单（宁可不列，也别列错的）。
  assert.deepEqual(await roomToolNames(tools, agent), [])
  assert.deepEqual(await roomToolNames(tools, undefined), [])
  assert.deepEqual(await roomToolNames(tools, {}), [])
})

test('条件注册按宿主解析算：有 resolve 就用它（2026-11-29 真机）', async () => {
  // 宿主的形状：definitions(scope) 不解析 `when:`；resolve(context) 才会按这一轮的真实上下文
  // 算出"这一步真正准入的工具集"。team_task_* 属于前者有、后者没有；web_* 反过来（按 provider 开）。
  const agent = { id: 'session-1' }
  const set = { dispose: () => {} }
  const tools = {
    definitions: (_scope, toolSet) =>
      toolSet === set
        ? [{ name: 'read' }, { name: 'write' }, { name: 'web_search' }]
        : [{ name: 'read' }, { name: 'write' }, { name: 'web_search' }, { name: 'team_task_list' }],
    resolve: async () => set,
  }
  assert.deepEqual(
    await visibleToolNames(tools, agent, { provider: 'p', model: 'm' }),
    ['read', 'write', 'web_search'],
    '必须走 resolve 的那一份：team_task_list 要没、web_search 要留',
  )
})

test('拿不到 resolve 的服务：退回"看到什么算什么"（不能因为解析不了就全丢）', async () => {
  const agent = { id: 'session-1' }
  const tools = { definitions: () => [{ name: 'read' }, { name: 'team_task_list' }] }
  assert.deepEqual(await visibleToolNames(tools, agent, { provider: 'p', model: 'm' }), ['read', 'team_task_list'])
})
