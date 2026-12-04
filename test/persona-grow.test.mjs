/**
 * 「她自己整理自己」的回归钉（2026-12-01：读写**两张卡**）。
 *
 * 钉七件事：
 * 1. 同一件事只留一条，且**极性相反不算同一件**（爱吃 / 不爱吃）；
 * 2. 升级要**够次数 + 跨够多天**（一天连说三遍不算），久不再提就作废；
 * 3. 模型给的是**整节快照**：只接受已有小节、一次不能加太多；
 * 4. **搬家必须落地**：旧条目从一张卡消失时，必须出现在**另一张卡**里；
 * 5. **删要有交代**：真要扔掉的东西写进 `removed` 才放行；
 * 6. **凭空消失 ⇒ 这一整天都不写**（两条卡一起停在原地，`lastRun.note` 有原因）；
 * 7. 已经在卡里的观察**不进队列**（省得攒到升级才发现白攒）。
 *
 * 写入用 `allowLoss`：这一趟在后台跑，没有人能在对话里点确认 —— 所以删内容的判定
 * 必须由**搬家规则**在写入之前守住，而不是交给确认对话框。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  GROW_DOC_KEY,
  dueCandidates,
  mergeObservation,
  pruneQueue,
  readGrowQueue,
  sameTopic,
} from '../lib/persona/grow-queue.js'
import { cardOfSection, growDay, parseGrow } from '../lib/persona/grow.js'
import { emptyIdentity, emptySoul } from './helpers/persona-fake.mjs'
import { fillSoulCore } from './helpers/persona-fake.mjs'

/* ───────────────────────── 夹具 ───────────────────────── */

/** 只支持读写文档的假文档表（队列住这里）。 */
function fakeDocuments(initial = {}) {
  const store = new Map(Object.entries(initial))
  return {
    read: (ns) => (store.has(ns) ? { value: store.get(ns), revision: 1, updatedAt: '' } : undefined),
    write: async (ns, next) => {
      store.set(ns, next)
      return { value: next, revision: 2, updatedAt: '' }
    },
    peek: (ns) => store.get(ns),
  }
}

/** 一份"已出生 + 有几条内容"的灵魂卡。 */
function soulDoc() {
  const soul = emptySoul()
  soul.foundation.fields[0].value = '小安'
  soul.foundation.initializedAt = '2026-11-20T00:00:00.000Z'
  soul.foundation.sealedAt = '2026-11-20T00:00:00.000Z'
  fillSoulCore(soul)
  soul.sections.find((section) => section.title === '说话风格').items = ['不使用官腔官话']
  soul.sections.find((section) => section.title === '行为边界').items = ['不聊工作上的事']
  return soul
}

/** 一份"对方已经填过"的身份卡。 */
function identityDoc() {
  const identity = emptyIdentity()
  identity.fields[0].value = '小明'
  identity.sections.find((section) => section.title === '称呼').items = ['「小明」']
  identity.sections.find((section) => section.title === '关系').items = ['小明是我的老板']
  identity.entries.push({ key: '职业', value: '程序员' })
  return identity
}

/** 假卡片读写入口：记下每一次写入（含 options）。 */
function fakeCard(document) {
  const box = { current: document, writes: [] }
  return {
    box,
    read: () => box.current,
    write: async (next, source, options) => {
      box.writes.push({ next, source, options })
      box.current = next
    },
  }
}

/** 假的模型调用：固定回一段原文，并记下收到的提示词。 */
function fakeLlm(payload) {
  const seen = []
  return {
    seen,
    route: () => ({ provider: 'p', model: 'm' }),
    streamText: async (input) => {
      seen.push(input)
      return { text: payload, inputTokens: 0, outputTokens: 0, finishReason: 'stop' }
    },
  }
}

/** 空队列。 */
function emptyQueue() {
  return { candidates: [], lastRun: { at: '', wrote: [], queued: [], note: '' } }
}

/** 一次整理的输入。 */
const DAY = '2026-11-25'
const NOW = '2026-11-25T15:00:00.000Z'
const input = (overrides = {}) => ({
  material: { hers: [], talk: ['他说：在吗'] },
  date: DAY,
  nowIso: NOW,
  ...overrides,
})

/** 起一套 grow 依赖。 */
function bootGrow({ payload, soul = soulDoc(), identity = identityDoc(), documents = fakeDocuments() } = {}) {
  const soulCard = fakeCard(soul)
  const identityCard = fakeCard(identity)
  const llm = fakeLlm(payload)
  const deps = {
    documents: () => documents,
    soul: soulCard,
    identity: identityCard,
    llm,
    log: { info() {}, warn() {}, debug() {}, error() {} },
  }
  return { deps, soulCard, identityCard, llm, documents }
}

/* ───────────────────────── 队列：纯规则 ───────────────────────── */

test('队列：同一件事再说一次只加次数，不新起一条', () => {
  let queue = emptyQueue()
  queue = mergeObservation(queue, { text: '爱吃糖葫芦', about: 'user', section: '关系' }, '2026-11-24', '2026-11-24T10:00:00.000Z')
  queue = mergeObservation(queue, { text: '想吃糖葫芦', about: 'user', section: '关系' }, DAY, NOW)

  assert.equal(queue.candidates.length, 1)
  assert.equal(queue.candidates[0].count, 2)
  assert.deepEqual(queue.candidates[0].days, ['2026-11-24', DAY])
})

test('队列：极性相反不算同一件事（爱吃 / 不爱吃）', () => {
  assert.equal(sameTopic('爱吃糖葫芦', '不爱吃糖葫芦'), false)
  let queue = emptyQueue()
  queue = mergeObservation(queue, { text: '爱吃糖葫芦', about: 'user', section: '关系' }, DAY, NOW)
  queue = mergeObservation(queue, { text: '不爱吃糖葫芦', about: 'user', section: '关系' }, DAY, NOW)
  assert.equal(queue.candidates.length, 2)
})

test('队列：够三次且跨三天才到条件；每日上限为 0 时一条都不写', () => {
  const oneDay = {
    ...emptyQueue(),
    candidates: [{
      text: '爱吃糖葫芦', about: 'user', section: '关系', count: 3,
      days: [DAY, DAY, DAY], firstAt: NOW, lastAt: NOW,
    }],
  }
  assert.equal(dueCandidates(oneDay, 1).length, 0, '一天里连说三遍不算')

  const threeDays = {
    ...emptyQueue(),
    candidates: [{
      text: '爱吃糖葫芦', about: 'user', section: '关系', count: 3,
      days: ['2026-11-23', '2026-11-24', DAY], firstAt: NOW, lastAt: NOW,
    }],
  }
  assert.equal(dueCandidates(threeDays, 1).length, 1)
  assert.equal(dueCandidates(threeDays, 0).length, 0)
})

test('队列：久不再提就作废（冷 7 天、热 15 天）', () => {
  const queue = {
    ...emptyQueue(),
    candidates: [
      { text: '冷的一提', about: 'self', section: '关系', count: 1, days: ['2026-11-01'], firstAt: '2026-11-01T10:00:00.000Z', lastAt: '2026-11-01T10:00:00.000Z' },
      { text: '热的提过两次', about: 'self', section: '关系', count: 2, days: ['2026-11-18', '2026-11-19'], firstAt: '2026-11-18T10:00:00.000Z', lastAt: '2026-11-19T10:00:00.000Z' },
    ],
  }
  const after = pruneQueue(queue, '2026-11-25T10:00:00.000Z')
  assert.deepEqual(after.candidates.map((item) => item.text), ['热的提过两次'], '冷的第 8 天就该走')
  assert.equal(pruneQueue(queue, '2026-12-10T10:00:00.000Z').candidates.length, 0, '热候选也会作废')
})

/* ───────────────────────── 解析与机器校验 ───────────────────────── */

test('解析：坏 JSON 不算成功；模型多说的几句被容忍', () => {
  assert.equal(parseGrow('这不是 JSON'), undefined)
  assert.deepEqual(parseGrow('{}'), {
    soul: { sections: [] },
    identity: { sections: [], entries: undefined },
    removed: [],
    candidates: [],
  })

  const parsed = parseGrow(
    '好的，这是今天的整理：{"soul":{"sections":[{"title":"说话风格","items":["话少但句句有落点"]}]},' +
      '"identity":{"sections":[{"title":"注意事项","items":["怕黑"]}],"entries":[{"key":"职业","value":"程序员"}]},' +
      '"removed":["旧的一条"],"candidates":[{"about":"user","section":"注意事项","text":"爱吃糖葫芦"}]} 以上。',
  )
  assert.deepEqual(parsed.soul.sections, [{ title: '说话风格', items: ['话少但句句有落点'] }])
  assert.deepEqual(parsed.identity.entries, [{ key: '职业', value: '程序员' }])
  assert.deepEqual(parsed.removed, ['旧的一条'])
  assert.deepEqual(parsed.candidates, [{ about: 'user', section: '注意事项', text: '爱吃糖葫芦' }])
})

test('解析：entries 缺席与"传了空数组"是两件事（不动 vs 清空）', () => {
  assert.equal(parseGrow('{"identity":{"sections":[]}}').identity.entries, undefined, '缺席 = 不动词条')
  assert.deepEqual(parseGrow('{"identity":{"sections":[],"entries":[]}}').identity.entries, [], '空数组 = 清空')
  // 空键 / 空值 / 非字符串的条目被丢掉（模型偶尔会写坏一条）。
  assert.deepEqual(
    parseGrow('{"identity":{"sections":[],"entries":[{"key":"","value":"x"},{"key":"职业","value":""},{"key":"家人","value":"一个妹妹"}]}}')
      .identity.entries,
    [{ key: '家人', value: '一个妹妹' }],
  )
})

test('机器校验：小节只能落在**已有的**原生小节上（其余名字进不了提示词）', () => {
  assert.equal(cardOfSection('说话风格'), 'soul')
  assert.equal(cardOfSection('行为边界'), 'soul')
  assert.equal(cardOfSection('称呼'), 'identity')
  assert.equal(cardOfSection('关系'), 'identity')
  assert.equal(cardOfSection('注意事项'), 'identity')
  assert.equal(cardOfSection('职业'), undefined, '不是原生小节 ⇒ 不存在')
  assert.equal(cardOfSection('雷区'), undefined, '自定义小节也不在候选目标里（那是灵魂工具的入口）')
})

/* ───────────────────────── 整理一天 ───────────────────────── */

test('整理：模型给的两张卡改动都落地，且写入带 allowLoss（后台没人可问）', async () => {
  const harness = bootGrow({
    payload: JSON.stringify({
      // 追加一条（旧的那条原样保留）：改写既有条目 = 旧条目消失，必须走 removed 或搬家。
      soul: { sections: [{ title: '说话风格', items: ['不使用官腔官话', '不用「我认」「明白了」这类词'] }] },
      identity: { sections: [{ title: '注意事项', items: ['怕黑'] }], entries: [{ key: '职业', value: '程序员' }, { key: '家人', value: '一个妹妹' }] },
      removed: [],
      candidates: [],
    }),
  })

  await growDay(harness.deps, input({ material: { hers: [], talk: ['他说：以后别总说我认了', '他说：我怕黑'] } }))

  assert.equal(harness.soulCard.box.writes.length, 1, '灵魂卡写了一次')
  assert.equal(harness.identityCard.box.writes.length, 1, '身份卡写了一次')
  assert.equal(harness.soulCard.box.writes[0].source, 'agent')
  assert.deepEqual(harness.soulCard.box.writes[0].options, { allowLoss: true })
  assert.deepEqual(harness.identityCard.box.writes[0].options, { allowLoss: true })
  assert.deepEqual(
    harness.soulCard.box.current.sections.find((section) => section.title === '说话风格').items,
    ['不使用官腔官话', '不用「我认」「明白了」这类词'],
  )
  assert.deepEqual(
    harness.identityCard.box.current.sections.find((section) => section.title === '注意事项').items,
    ['怕黑'],
  )
  assert.deepEqual(harness.identityCard.box.current.entries, [
    { key: '职业', value: '程序员' },
    { key: '家人', value: '一个妹妹' },
  ])
})

test('整理：提示词里**两张卡都在**（她自己与面前的人各一段）', async () => {
  const harness = bootGrow({
    payload: JSON.stringify({ soul: { sections: [] }, identity: { sections: [] }, removed: [], candidates: [] }),
  })

  await growDay(harness.deps, input())

  const prompt = harness.llm.seen[0].text
  assert.match(prompt, /【现在的你（灵魂卡）】/)
  assert.match(prompt, /【现在的对方（身份卡）】/)
  assert.match(prompt, /不使用官腔官话/, '灵魂卡的内容要在里面')
  assert.match(prompt, /小明是我的老板/, '身份卡的内容也要在里面')
  assert.match(prompt, /词条 职业：程序员/)
})

test('搬家：旧条目从灵魂卡消失、出现在身份卡里 ⇒ 两张卡都写（这是整理该做的事）', async () => {
  const harness = bootGrow({
    payload: JSON.stringify({
      soul: { sections: [{ title: '行为边界', items: [] }] },
      identity: { sections: [{ title: '注意事项', items: ['不聊工作上的事'] }] },
      removed: [],
      candidates: [],
    }),
  })

  await growDay(harness.deps, input({ material: { hers: [], talk: ['他说：别在晚上跟我聊工作'] } }))

  assert.equal(harness.soulCard.box.writes.length, 1)
  assert.equal(harness.identityCard.box.writes.length, 1)
  assert.deepEqual(
    harness.soulCard.box.current.sections.find((section) => section.title === '行为边界').items,
    [],
    '源那一节确实少了这一条',
  )
  assert.deepEqual(
    harness.identityCard.box.current.sections.find((section) => section.title === '注意事项').items,
    ['不聊工作上的事'],
    '目标那一节确实多了这一条（搬家不是删除）',
  )
  assert.equal(readGrowQueue(harness.documents).lastRun.note, '')
})

test('删要有交代：消失的旧条目写进 removed 才放行', async () => {
  const harness = bootGrow({
    payload: JSON.stringify({
      soul: { sections: [{ title: '说话风格', items: [] }] },
      identity: { sections: [] },
      removed: ['不使用官腔官话'],
      candidates: [],
    }),
  })

  await growDay(harness.deps, input())

  assert.equal(harness.soulCard.box.writes.length, 1, '明确说不要了 ⇒ 可以写')
  assert.deepEqual(harness.soulCard.box.current.sections.find((section) => section.title === '说话风格').items, [])
})

test('凭空消失：没进 removed、也没挪到另一张卡 ⇒ 这一整天两张卡都不写', async () => {
  const harness = bootGrow({
    payload: JSON.stringify({
      // 旧条目「不使用官腔官话」被换成了别的说法，却没有出现在另一张卡、也没进 removed。
      soul: { sections: [{ title: '说话风格', items: ['官腔官话挺好'] }] },
      identity: { sections: [{ title: '注意事项', items: ['怕黑'] }] },
      removed: [],
      candidates: [],
    }),
  })

  await growDay(harness.deps, input())

  assert.equal(harness.soulCard.box.writes.length, 0, '灵魂卡不写')
  assert.equal(harness.identityCard.box.writes.length, 0, '身份卡也不写（两条卡一起停在原地）')
  const note = readGrowQueue(harness.documents).lastRun.note
  assert.match(note, /凭空消失/)
  assert.match(note, /不使用官腔官话/, 'note 要点名消失的是哪一条，方便事后核对')
})

test('凭空消失：说话风格那一条消失、而身份卡里恰好有同样的文字 ⇒ 判为"搬家"，放行', async () => {
  // 反向的误伤检查：搬家规则的方向是"**另一张卡**里有它"，不是"必须写进某个特定小节"。
  const identity = identityDoc()
  identity.sections.find((section) => section.title === '注意事项').items = ['不使用官腔官话']
  const harness = bootGrow({
    identity,
    payload: JSON.stringify({
      soul: { sections: [{ title: '说话风格', items: [] }] },
      identity: { sections: [] },
      removed: [],
      candidates: [],
    }),
  })

  await growDay(harness.deps, input())

  assert.equal(harness.soulCard.box.writes.length, 1, '旧条目已经在另一张卡里 ⇒ 不算丢')
  assert.deepEqual(harness.soulCard.box.current.sections.find((section) => section.title === '说话风格').items, [])
})

test('机器校验：新造小节 / 一次加太多 ⇒ 那一节不写，其余小节照旧', async () => {
  const harness = bootGrow({
    payload: JSON.stringify({
      soul: {
        sections: [
          { title: '喜欢的食物', items: ['糖葫芦'] },
          { title: '说话风格', items: ['不使用官腔官话', 'a', 'b', 'c', 'd'] },
        ],
      },
      identity: { sections: [{ title: '注意事项', items: ['怕黑'] }] },
      removed: [],
      candidates: [],
    }),
  })

  await growDay(harness.deps, input())

  // 两节都被拒 ⇒ 灵魂卡没有可写的改动 ⇒ 不写；身份卡照常写。
  assert.equal(harness.soulCard.box.writes.length, 0)
  assert.equal(harness.identityCard.box.writes.length, 1)
  const note = readGrowQueue(harness.documents).lastRun.note
  assert.match(note, /喜欢的食物/)
  assert.match(note, /说话风格/)
  assert.match(note, /不是已有小节/)
  assert.match(note, /一次加太多/)
})

test('词条：不传 = 不动；传了 = 整表替换（旧词条进 removed 才放行）', async () => {
  const keep = bootGrow({
    payload: JSON.stringify({ soul: { sections: [] }, identity: { sections: [{ title: '注意事项', items: ['怕黑'] }] }, removed: [], candidates: [] }),
  })
  await growDay(keep.deps, input())
  assert.deepEqual(keep.identityCard.box.current.entries, [{ key: '职业', value: '程序员' }], '没提词条 ⇒ 一个字不动')

  const replace = bootGrow({
    payload: JSON.stringify({
      soul: { sections: [] },
      identity: { sections: [], entries: [{ key: '家人', value: '一个妹妹' }] },
      // 词条也有"凭空消失"那条规则：旧词条（`键：值` 形态）要交代。
      removed: ['职业：程序员'],
      candidates: [],
    }),
  })
  await growDay(replace.deps, input())
  assert.deepEqual(replace.identityCard.box.current.entries, [{ key: '家人', value: '一个妹妹' }], '给了就整表替换')

  // 反面：旧词条既没被保留、也没写进 removed ⇒ 这一整天整次不写（两张卡都不动）。
  const dropped = bootGrow({
    payload: JSON.stringify({
      soul: { sections: [] },
      identity: { sections: [], entries: [{ key: '家人', value: '一个妹妹' }] },
      removed: [],
      candidates: [],
    }),
  })
  await growDay(dropped.deps, input())
  assert.equal(dropped.identityCard.box.writes.length, 0)
  assert.deepEqual(dropped.identityCard.box.current.entries, [{ key: '职业', value: '程序员' }])
  assert.match(readGrowQueue(dropped.documents).lastRun.note, /职业：程序员/)
})

test('还没出生就不整理（她连"自己"都还没有），一次模型调用都不发', async () => {
  const soul = emptySoul() // initializedAt/sealedAt 都是空串
  const harness = bootGrow({ soul, payload: '{"soul":{"sections":[]}}' })

  await growDay(harness.deps, input())

  assert.equal(harness.llm.seen.length, 0, '没出生 ⇒ 不调模型')
  assert.equal(harness.soulCard.box.writes.length, 0)
  assert.equal(harness.documents.peek(GROW_DOC_KEY), undefined, '连队列都不写')
})

test('这一天没有任何材料 ⇒ 不整理（不花一次模型调用）', async () => {
  const harness = bootGrow({ payload: '{"soul":{"sections":[]}}' })

  await growDay(harness.deps, input({ material: { hers: [], talk: [] } }))

  assert.equal(harness.llm.seen.length, 0)
})

test('模型坏了只留痕迹，不写、不抛', async () => {
  const harness = bootGrow({ payload: '我今天不想输出 JSON' })

  await growDay(harness.deps, input())

  assert.equal(harness.soulCard.box.writes.length, 0)
  assert.equal(harness.identityCard.box.writes.length, 0)
  assert.match(readGrowQueue(harness.documents).lastRun.note, /没法用/)
})

test('没有可用模型时也只留痕迹（这一次没整理，但队列不丢）', async () => {
  const harness = bootGrow({ payload: '{}' })
  const llm = { route: () => undefined, streamText: async () => { throw new Error('不该被调用') } }
  const deps = { ...harness.deps, llm }

  await growDay(deps, input())

  assert.equal(harness.soulCard.box.writes.length, 0)
  assert.match(readGrowQueue(harness.documents).lastRun.note, /没有可用的模型/)
})

/* ───────────────────────── 候选队列的进出 ───────────────────────── */

test('候选：新观察进队列，已经在卡里的观察不进（不白攒）', async () => {
  const harness = bootGrow({
    payload: JSON.stringify({
      soul: { sections: [] },
      identity: { sections: [] },
      removed: [],
      candidates: [
        { about: 'user', section: '注意事项', text: '爱吃糖葫芦' },
        { about: 'user', section: '注意事项', text: '官腔官话' }, // 卡里已有（说话风格那条）
        { about: 'self', section: '神秘组织', text: '想去看海' }, // 不是原生小节 ⇒ section 记空
      ],
    }),
  })

  await growDay(harness.deps, input())

  const queue = readGrowQueue(harness.documents)
  assert.deepEqual(queue.candidates.map((item) => item.text).sort(), ['想去看海', '爱吃糖葫芦'].sort())
  const withEmptySection = queue.candidates.find((item) => item.text === '想去看海')
  assert.equal(withEmptySection.section, '', '不是原生小节就不写目标（免得写进不存在的地方）')
  assert.deepEqual([...queue.lastRun.queued].sort(), ['想去看海', '爱吃糖葫芦'].sort())
})

test('候选：到期的那条真的写进卡里之后从队列里消失', async () => {
  const documents = fakeDocuments({
    [GROW_DOC_KEY]: {
      candidates: [{
        text: '想去看海', about: 'self', section: '说话风格', count: 3,
        days: ['2026-11-23', '2026-11-24', DAY], firstAt: '2026-11-23T10:00:00.000Z', lastAt: NOW,
      }],
      lastRun: { at: '', wrote: [], queued: [], note: '' },
    },
  })
  const harness = bootGrow({
    documents,
    payload: JSON.stringify({
      soul: { sections: [{ title: '说话风格', items: ['不使用官腔官话', '想去看海'] }] },
      identity: { sections: [] },
      removed: [],
      candidates: [],
    }),
  })

  await growDay(harness.deps, input({ material: { hers: ['她说：想去看海'], talk: [] } }))

  assert.equal(readGrowQueue(documents).candidates.length, 0, '写成了就别再攒着')
  assert.match(
    harness.soulCard.box.current.sections.find((section) => section.title === '说话风格').items.join(''),
    /想去看海/,
  )
  assert.deepEqual(readGrowQueue(documents).lastRun.wrote, ['灵魂'])
})

test('候选：到期但模型没把它写进去 ⇒ 留在队列里，并在 note 里说明', async () => {
  const documents = fakeDocuments({
    [GROW_DOC_KEY]: {
      candidates: [{
        text: '想去看海', about: 'self', section: '说话风格', count: 3,
        days: ['2026-11-23', '2026-11-24', DAY], firstAt: '2026-11-23T10:00:00.000Z', lastAt: NOW,
      }],
      lastRun: { at: '', wrote: [], queued: [], note: '' },
    },
  })
  const harness = bootGrow({
    documents,
    payload: JSON.stringify({ soul: { sections: [] }, identity: { sections: [] }, removed: [], candidates: [] }),
  })

  await growDay(harness.deps, input({ material: { hers: ['她说：想去看海'], talk: [] } }))

  assert.equal(readGrowQueue(documents).candidates.length, 1, '没写成 ⇒ 继续攒着')
  assert.match(readGrowQueue(documents).lastRun.note, /够条件但没写进去/)
})
