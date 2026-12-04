#!/usr/bin/env node
/**
 * AI 味体检：给一段（或几段）中文文本数一数"AI 指纹"。
 *
 * 为什么是数数而不是打分：这批指标来自 2026-12-03 的调研（stop-slop-zh / oh-story 禁用词表 /
 * novel-creator 润色指南 / 角色扮演实践），它们能客观地数出来；"像不像人"不能。所以这个脚本
 * 只报**可复现的密度**，不做"AI 率 87%"这种假精确。
 *
 * 用法：
 *   node scripts/ai-tells.mjs 文件1.md 文件2.md
 *   node scripts/ai-tells.mjs --json 文件1.md
 *   cat 文本 | node scripts/ai-tells.mjs --stdin
 *
 * 退出码恒为 0（这是体检，不是门槛）；需要当门槛时由调用方读 `--json` 的结果自己判。
 */
import { readFileSync } from 'node:fs'

/** 被数的"AI 指纹"。顺序即报告顺序；`note` 是给不懂的人看的一句话。 */
export const TELLS = [
  { key: '不是A而是B', pattern: /不是[^，。！？\n]{0,15}[，,]?\s*(?:而是|是)/g, note: '网文圈公认最毒的 AI 句式' },
  { key: '带着…', pattern: /带着/g, note: '万能状语（"…，带着一丝…"）' },
  { key: '仿佛/宛如/宛若', pattern: /仿佛|宛如|宛若/g, note: '比喻密度过高' },
  { key: '眼中/嘴角/心头/心中', pattern: /眼中|嘴角|心头|心中/g, note: '模板化情绪外化' },
  { key: '缓缓/微微/轻轻/淡淡', pattern: /缓缓|微微|轻轻|淡淡/g, note: '弱化副词泛滥' },
  { key: '这一刻/终于明白/才开始', pattern: /这一刻|终于明白|才刚刚开始/g, note: '收束/升华腔' },
  { key: '破折号——', pattern: /——/g, note: '用标点硬造停顿' },
  { key: '省略号……', pattern: /……/g, note: '同上；对话里少量可以，成片就是模板' },
  { key: '总结/元评论', pattern: /总之|综上所述|总而言之|由此可见|值得注意的是|不得不说/g, note: '助手/文章腔' },
  {
    key: '情绪客服腔',
    pattern: /接住|我懂你|我在这里|我在呢|你值得|抱抱|辛苦了|慢慢来|我会一直在|我保证/g,
    note: '通用安慰/承诺话，顶替了具体反应',
  },
  {
    key: '认账/收尾腔',
    pattern: /我认|行吧|你说得对|收到|明白了|这条我接/g,
    note: '用一句认可把话收掉（不是真的改了什么）',
  },
  {
    key: '夸赞腔',
    pattern: /非常深入|这个想法很好|说得对|很漂亮|你是专家/g,
    note: '附和式夸奖',
  },
]

/** 列表行：AI 习惯用清单把话说满。 */
const LIST_LINE = /^\s*(?:[-*•]|\d+[.、])\s+/gm

/** 按句切分（中文句末与换行）。 */
function sentencesOf(text) {
  return text
    .split(/[。！？\n]/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== '')
}

/** 统计一句的长度分布。 */
function sentenceStats(text) {
  const lengths = sentencesOf(text).map((sentence) => sentence.length)
  if (lengths.length === 0) return { count: 0, mean: 0, sd: 0, longRatio: 0 }
  const mean = lengths.reduce((sum, value) => sum + value, 0) / lengths.length
  const variance = lengths.reduce((sum, value) => sum + (value - mean) ** 2, 0) / lengths.length
  const long = lengths.filter((value) => value > 40).length
  return {
    count: lengths.length,
    mean: Math.round(mean * 10) / 10,
    sd: Math.round(Math.sqrt(variance) * 10) / 10,
    longRatio: Math.round((long / lengths.length) * 1000) / 1000,
  }
}

/** 重复的开头（同一段里前 6 个字重复 ≥3 次）。 */
function repeatedOpeners(text) {
  const seen = new Map()
  for (const sentence of sentencesOf(text)) {
    const opener = sentence.slice(0, 6).trim()
    if (opener.length < 2) continue
    seen.set(opener, (seen.get(opener) ?? 0) + 1)
  }
  return [...seen.entries()]
    .filter(([, count]) => count >= 3)
    .sort((left, right) => right[1] - left[1])
    .slice(0, 5)
    .map(([opener, count]) => ({ opener, count }))
}

/**
 * 她自己的高频片段（2–5 字），用来找"她的口头禅"。
 *
 * 这是去 AI 味里最耐用的一档：通用词表会过时、换模型就失效；但"她自己反复用的那几段"
 * 永远是真的 —— 词表禁掉一个，"禁完换一个词，照样刺耳"，而自己的重复数得出来。
 * @param text - 正文。
 * @param limit - 最多给几段。
 * @returns 高频片段（次数降序）。
 */
function topPhrases(text, limit = 8) {
  const clean = text.replace(/[\s，。！？、；：“”"'‘’（）()《》…—\-·]/g, '')
  if (clean.length < 8) return []
  const counts = new Map()
  for (let size = 2; size <= 5; size++) {
    for (let i = 0; i + size <= clean.length; i++) {
      const gram = clean.slice(i, i + size)
      counts.set(gram, (counts.get(gram) ?? 0) + 1)
    }
  }
  const items = [...counts.entries()].filter(([, count]) => count >= 3)
  items.sort((left, right) => right[1] * right[0].length - left[1] * left[0].length)
  const picked = []
  for (const [gram, count] of items) {
    if (picked.some(([other, otherCount]) => other.includes(gram) && otherCount >= count)) continue
    picked.push([gram, count])
    if (picked.length >= limit) break
  }
  return picked.map(([phrase, count]) => ({ phrase, count }))
}

/**
 * 量一段文本。
 * @param name - 文本名字（文件名或 stdin）。
 * @param text - 正文。
 * @returns 体检结果。
 */
export function measure(name, text) {
  const chars = text.length
  const per1k = (count) => Math.round((count / Math.max(1, chars)) * 1000 * 10) / 10
  const tells = TELLS.map((tell) => {
    const count = (text.match(tell.pattern) ?? []).length
    return { key: tell.key, note: tell.note, count, per1k: per1k(count) }
  })
  const listLines = (text.match(LIST_LINE) ?? []).length
  const parentheses = (text.match(/[（(]/g) ?? []).length
  return {
    name,
    chars,
    tells,
    tellDensity: Math.round(tells.reduce((sum, entry) => sum + entry.per1k, 0) * 10) / 10,
    listLines,
    parentheses,
    parenthesesPer1k: per1k(parentheses),
    ...sentenceStats(text),
    repeatedOpeners: repeatedOpeners(text),
    phrases: topPhrases(text),
  }
}

/** 一行密度表。 */
function renderReport(results) {
  const lines = []
  for (const result of results) {
    lines.push(`== ${result.name}（${result.chars} 字，${result.count} 句）`)
    const hits = result.tells.filter((entry) => entry.count > 0)
    if (hits.length === 0) {
      lines.push('   没有命中已知 AI 指纹')
    } else {
      for (const hit of hits) lines.push(`   ${hit.key}: ${hit.count} 处（${hit.per1k}/千字）—— ${hit.note}`)
    }
    lines.push(
      `   句长：均 ${result.mean} 字，标准差 ${result.sd}；列表行 ${result.listLines}；括号 ${result.parentheses} 处`,
    )
    if (result.repeatedOpeners.length > 0) {
      lines.push(`   重复开头：${result.repeatedOpeners.map((entry) => `「${entry.opener}」×${entry.count}`).join('，')}`)
    }
    if (result.phrases.length > 0) {
      lines.push(`   她的高频片段：${result.phrases.map((entry) => `「${entry.phrase}」×${entry.count}`).join('，')}`)
    }
    lines.push(`   合计命中密度：${result.tellDensity}/千字`)
    lines.push('')
  }
  return lines.join('\n')
}

/** 命令行入口。 */
function main(argv) {
  const json = argv.includes('--json')
  const stdin = argv.includes('--stdin')
  const paths = argv.filter((arg) => !arg.startsWith('--'))
  const inputs = []
  if (paths.length === 0 || stdin) {
    if (!stdin && paths.length === 0) {
      process.stderr.write('用法：node scripts/ai-tells.mjs [--json] [--stdin] 文件…\n')
    }
    const text = readFileSync(0, 'utf8')
    if (text.trim() !== '') inputs.push({ name: 'stdin', text })
  }
  for (const path of paths) {
    inputs.push({ name: path, text: readFileSync(path, 'utf8') })
  }
  const results = inputs.map((input) => measure(input.name, input.text))
  if (json) {
    process.stdout.write(`${JSON.stringify({ results }, null, 2)}\n`)
    return
  }
  process.stdout.write(`${renderReport(results)}\n`)
}

// 直接运行时才跑 CLI；被 import 时只导出 measure/TELLS（测试用）。
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('ai-tells.mjs')) {
  main(process.argv.slice(2))
}
