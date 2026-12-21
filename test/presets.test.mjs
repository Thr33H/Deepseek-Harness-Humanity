/**
 * 她能做什么 —— **钉在清单上，不靠自觉**。
 *
 * 2026-12-05 用户裁定：**只留一个 `humanity`**，能力全给。
 * （那天之前是「沉浸/功能」两套，结果她在日常那套里连张表格、一个插件都做不了，
 * 用户的原话是"她现在啥也干不了"。工具多少不该由"她此刻在不在上班"决定。）
 *
 * 所以这份测试的性质变了：不再是"挡住她不许有的东西"，而是——
 * **清单变了必须先改这里**，并且逼你想一遍"这个能力她还缺不缺"。
 * 仍然留在门外的只有三类：子代理、工作流、计划模式（多人协作/项目管理的语言），
 * 以及 `tool-ask-user`（2026-11-15 用户裁定：弹框会把对话切成办手续）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { HUMANITY_PRESET_ID, humanityPlugins } from '../lib/presets.js'

/**
 * 把清单摊平成 id 列表（压缩组那种 `group: true` 的把子项展开）。
 * @param {Array<{id: string, group?: true, config?: unknown}>} list - 插件清单。
 * @returns {string[]} id 列表。
 */
function idsOf(list) {
  const out = []
  for (const entry of list) {
    out.push(entry.id)
    if (entry.group === true && Array.isArray(entry.config)) {
      for (const child of entry.config) out.push(child.id)
    }
  }
  return out
}

/** 故意没给她的能力（每一件都要有理由，见文件头）。 */
const LEFT_OUT = [
  'dsh-tool-subagent',   // 子代理
  'dsh-tool-workflow',   // 多智能体编排
  'dsh-plan-mode',       // 计划模式
  'dsh-tool-ask-user',   // 弹框提问（用户 2026-11-15 裁定不要）
]

test('她的能力面 = 这一张清单（多一个插件就得先改这里）', () => {
  const ids = idsOf(humanityPlugins())
  assert.deepEqual(ids, [
    'persona',
    'agent-instructions',
    'time-context',
    'tool-bash',
    'tool-fs',
    'tool-fs-search',
    'tool-jobs',
    'tool-schedule',
    'skill-filesystem',
    'tool-skill',
    'command-goal',
    'tool-goal',
    'tool-todo',
    'tool-web',
    'tool-cordis',
    'tool-document',
    'tool-plugin-manager',
    'present',
    'compaction',
    'compaction-basic',
    'command-compact',
    'tool-result-pruner',
  ], '能力清单变了 —— 这是她能做的事，请确认它该有')
})

test('该有的都有：命令、后台任务、技能、Office、插件开发、自己装插件', () => {
  const names = humanityPlugins().map((entry) => String(entry.name))
  for (const plugin of [
    'dsh-tool-bash',          // 能跑命令（做表格、跑脚本靠它）
    'dsh-tool-jobs',          // 长活可以丢后台
    'dsh-tool-document',      // Office（3.x 起从 dsh-tool-office 改名）
    'dsh-tool-skill',         // 读技能（Office 的工具要读了才出现）
    'dsh-tool-cordis',        // 改 DSH 插件
    'dsh-plugin-manager/tools', // 自己装插件
    'dsh-tool-present',       // 把东西递到对方面前
  ]) {
    assert.ok(
      names.some((name) => name.includes(plugin)),
      `能力清单里缺了 ${plugin}`,
    )
  }
})

test('仍然留在门外的四件：子代理、工作流、计划模式、弹框提问', () => {
  const names = humanityPlugins().map((entry) => String(entry.name))
  for (const plugin of LEFT_OUT) {
    assert.ok(
      !names.some((name) => name.includes(plugin)),
      `出现了 ${plugin} —— 它是被有意留在门外的，加之前先改这份测试并说明理由`,
    )
  }
})

test('她能写文件（上限由会话的沙箱模式守，不是靠这里关掉写）', () => {
  const fs = humanityPlugins().find((entry) => entry.id === 'tool-fs')
  assert.ok(fs, '清单里必须有 tool-fs（读写都靠它）')
  const config = fs.config ?? {}
  assert.notEqual(config.write, false, '她必须能写（她的本子、她的作品、她要生成的文件）')
  assert.notEqual(config.edit, false)
})

test('预设 id 不许漂（房间与会话都按这个 id 认人），而且只剩这一个', () => {
  assert.equal(HUMANITY_PRESET_ID, 'humanity')
})
