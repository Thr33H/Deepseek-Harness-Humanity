/**
 * AI 味体检脚本的测试。
 *
 * 钉三件事：坏文本必须被数出来、干净文本不许误伤、命令行能跑。
 * 这个脚本本身不判"像不像人"，所以测试也只断言"该数的数到了"。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { measure } from '../scripts/ai-tells.mjs'

const BAD =
  '他不是冷漠，而是绝望。她声音不大，却带着不容置疑的力量。仿佛能穿透一切一般。' +
  '眼中闪过一丝悲伤，嘴角勾起一抹冷笑。缓缓抬起头，微微叹了口气。——这一刻，她终于明白了。'

const GOOD = '他把伞收起来，靠在门边。雨小了。\n“你迟到了。”她说。\n他看了一眼表，没解释。'

test('体检：坏文本命中已知指纹', () => {
  const result = measure('bad', BAD)
  const hits = Object.fromEntries(result.tells.map((entry) => [entry.key, entry.count]))
  assert.ok(hits['不是A而是B'] >= 1, '不是A而是B')
  assert.ok(hits['带着…'] >= 1, '带着')
  assert.ok(hits['仿佛/宛如/宛若'] >= 1)
  assert.ok(hits['眼中/嘴角/心头/心中'] >= 2)
  assert.ok(hits['缓缓/微微/轻轻/淡淡'] >= 2)
  assert.ok(hits['破折号——'] >= 1)
  assert.ok(result.tellDensity > 0)
})

test('体检：干净文本不误伤', () => {
  const result = measure('good', GOOD)
  const total = result.tells.reduce((sum, entry) => sum + entry.count, 0)
  assert.equal(total, 0)
  assert.equal(result.listLines, 0)
  assert.equal(result.parentheses, 0)
})

test('体检：情绪客服腔与认账腔能数出来（"我接住你""我认"这类）', () => {
  const text = '我会稳稳接住你。我懂你。你说得对，这条我认。收到，明白了。'
  const result = measure('comfort', text)
  const hits = Object.fromEntries(result.tells.map((entry) => [entry.key, entry.count]))
  assert.ok(hits['情绪客服腔'] >= 2, `情绪客服腔 ${hits['情绪客服腔']}`)
  assert.ok(hits['认账/收尾腔'] >= 2, `认账/收尾腔 ${hits['认账/收尾腔']}`)
})

test('体检：能找出她自己的高频片段（不是通用词表）', () => {
  const result = measure('repeat', '我接住你。我接住你。我接住你。别怕，我接住你。')
  assert.ok(
    result.phrases.some((entry) => entry.phrase.includes('我接住')),
    JSON.stringify(result.phrases),
  )
})

test('体检：命令行 --json 能跑（安装后 `pnpm ai-tells` 同一条路）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-tells-'))
  const file = join(dir, 'bad.md')
  writeFileSync(file, BAD)
  const out = execFileSync(process.execPath, ['scripts/ai-tells.mjs', '--json', file], { encoding: 'utf8' })
  const parsed = JSON.parse(out)
  assert.equal(parsed.results.length, 1)
  const hit = parsed.results[0].tells.find((entry) => entry.key === '不是A而是B')
  assert.ok(hit.count >= 1)
})
