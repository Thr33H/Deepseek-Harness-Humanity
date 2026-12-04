/**
 * 自进化页的渲染回归钉。
 *
 * 钉三件事（都是"这一页存在"之外真正会坏的地方）：
 * 1. 她的今天：读不到时**如实说读不到**，不编数字；
 * 2. 日记：没打开的那一天**不出现正文**，只出现日期；
 * 3. 作品：文本给名字与大小。
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'

import { loadClientBundle } from './helpers/client-bundle.mjs'

const nodeRequire = createRequire(import.meta.url)
const render = (element) => nodeRequire('react-dom/server').renderToStaticMarkup(element)

/** 造一个只回一份投影的假通道。 */
function fakeChannel(doc) {
  return {
    async describe() {
      // 与真机一致：describe 返回的是**列表**，不是单个命名空间。
      return { ok: true, value: { writable: true, namespaces: [{ ns: 'humanity-evolution', value: doc, revision: 1 }] } }
    },
    async replace() {
      return { ok: true, value: { revision: 2 } }
    },
  }
}

const BASE = {
  status: {
    enabled: true,
    started: true,
    sleeping: false,
    energy: 34,
    dayCount: 3,
    maxPerDay: 8,
    lastWakeAt: '2026-11-24T04:38:09.667Z',
    nextAt: '2026-11-24T06:29:10.763Z',
    taskReady: true,
    lastError: '',
  },
  diary: [
    { date: '2026-11-23', opened: false, openedAt: '', text: '' },
    { date: '2026-11-22', opened: true, openedAt: '2026-11-23T02:00:00.000Z', text: '今天我去查了潮汐的事。' },
  ],
  works: [{ name: 'note.md', size: 2048, updatedAt: '2026-11-24T05:00:00.000Z', kind: 'text', preview: '查了潮汐' }],
  threads: ['把潮汐那笔账查清楚'],
  transfer: { name: '', mime: '', base64: '' },
  request: { op: '', date: '' },
  notice: '',
}

/** 词典：直接回键名，断言看的是结构不是文案。 */
const t = (key) => String(key)
const settle = () => new Promise((resolve) => setTimeout(resolve, 10))
/** 渲染自主页的某一个子标签（0.10.29 起这一页分成了四个标签，一次只画一块）。 */
const renderTab = async (client, controller, tab) =>
  render(
    nodeRequire('react').createElement(client.AutonomyPage, {
      t,
      controller,
      policy: client.policyOf('standard'),
      initialTab: tab,
    }),
  )

test('自进化页：状态、日记、作品都渲染出来', async () => {
  const client = await loadClientBundle()
  const controller = new client.EvolutionWorkbenchController()
  controller.attach(fakeChannel(BASE))
  await settle()

  const now = await renderTab(client, controller, 'now')
  assert.match(now, /workbench\.evolution\.today/)
  assert.match(now, /workbench\.evolution\.energy\.tired/, '精力 34 ⇒ 有点累那一档')
  assert.match(now, /workbench\.evolution\.wakesValue/, '要显示今天几次与上限')

  const works = await renderTab(client, controller, 'works')
  assert.match(works, /note\.md/, '作品要列出来')

  const todos = await renderTab(client, controller, 'todos')
  assert.match(todos, /把潮汐那笔账查清楚/, '她自己攒的事要看得见')

  // 反面：标签是**分开画**的 —— 在"此刻"这一屏里不该看到作品列表。
  assert.doesNotMatch(now, /note\.md/, '"此刻"这一屏不该混进作品')
})

test('自进化页：子标签把内容分开，一次只画一份（用户要的"点着看"）', async () => {
  const client = await loadClientBundle()
  const controller = new client.EvolutionWorkbenchController()
  controller.attach(fakeChannel(BASE))
  await settle()

  const now = await renderTab(client, controller, 'now')
  const diary = await renderTab(client, controller, 'diary')
  const todos = await renderTab(client, controller, 'todos')
  const works = await renderTab(client, controller, 'works')

  // 三个标签的按钮永远都在（否则用户不知道能切）。
  for (const html of [now, diary, todos, works]) {
    for (const key of ['autonomy.tab.now', 'autonomy.tab.todos', 'autonomy.tab.diary', 'autonomy.tab.works']) {
      assert.match(html, new RegExp(key.replace(/\./g, '\\.')), `缺标签 ${key}`)
    }
  }
  // 各自装的东西不串台。
  assert.match(now, /workbench\.evolution\.today/)
  assert.doesNotMatch(now, /workbench\.evolution\.diary\.title/)
  assert.match(diary, /workbench\.evolution\.diary\.title/)
  assert.doesNotMatch(diary, /workbench\.evolution\.grow\.title/)
  assert.match(todos, /workbench\.evolution\.grow\.title/)
  assert.doesNotMatch(todos, /workbench\.evolution\.works\.title/)
  assert.match(works, /workbench\.evolution\.works\.title/)
  // 2026-11-30（0.10.29）：房间的设置搬到「设置」页 —— "设置是唯一调参处"，自主页只展示她自己的东西。
  // 这条判据跟着搬家：作品栏里**不该**再有房间那一块（老断言是"房间归作品栏"，自那次改版起就是红的）。
  assert.doesNotMatch(works, /workbench\.evolution\.room\.title/, '房间已搬到设置页')
  // 「留言」并进了"此刻"（0.10.31：原来独立的"对你说"标签太单薄，取消了）。
  assert.match(now, /workbench\.evolution\.tell\.title/)
  // 「今天的账」用户看过之后觉得不需要，已删除 —— 这里钉住"别再回来"。
  assert.doesNotMatch(now, /autonomy\.ledger\.title/, '今天的账已经删掉')
})

test('自进化页：没翻开的日记不给正文，翻开过的才给', async () => {
  const client = await loadClientBundle()
  const controller = new client.EvolutionWorkbenchController()
  controller.attach(fakeChannel(BASE))
  await settle()
  const html = render(nodeRequire('react').createElement(client.AutonomyPage, { t, controller, policy: client.policyOf('standard'), initialTab: 'diary' }))

  assert.match(html, /2026-11-23/, '日期要显示（那天还没打开）')
  assert.ok(!html.includes('翻开就收不回去了'), '默认态不该出现确认提示')
  // 0.10.38：正文改成**弹窗**看，页面上不再直接铺开（用户：「查看日记变弹窗、要带格式」）。
  // 所以这里钉两件事：打开过的那篇有「查看」入口，正文本身不出现在列表里。
  assert.match(html, /workbench\.evolution\.diary\.view/, '打开过的那篇要有「查看」入口')
  assert.ok(!html.includes('今天我去查了潮汐的事'), '正文不在列表里直接出现，要看要点开弹窗')
  // 锁：没打开的那篇明说锁着。
  assert.match(html, /workbench\.evolution\.diary\.locked/)
})

test('自进化页：她自己整理的那块要看得见（队列 + 上次写了什么）', async () => {
  const client = await loadClientBundle()
  const controller = new client.EvolutionWorkbenchController()
  controller.attach(fakeChannel({
    ...BASE,
    grow: {
      candidates: [{ text: '爱吃糖葫芦', about: 'user', section: '关系', count: 2, days: 2 }],
      lastRun: { at: '2026-11-24T15:00:00.000Z', wrote: ['说话风格'], queued: ['爱吃糖葫芦'], note: '' },
    },
  }))
  await settle()
  const html = render(nodeRequire('react').createElement(client.AutonomyPage, { t, controller, policy: client.policyOf('standard'), initialTab: 'todos' }))

  assert.match(html, /workbench\.evolution\.grow\.title/)
  assert.match(html, /爱吃糖葫芦/, '攒着的候选要列出来')
  assert.match(html, /workbench\.evolution\.grow\.aboutUser/, '要标出"关于他"')
  assert.match(html, /workbench\.evolution\.grow\.lastRun/, '上次整理的时刻要显示')
  assert.match(html, /workbench\.evolution\.grow\.wrote/, '上次写进了哪一节要显示')
})

test('自进化页：她留给你的那一块要看得见（待送 / 送过 / 看没看）', async () => {
  const client = await loadClientBundle()
  const controller = new client.EvolutionWorkbenchController()
  controller.attach(fakeChannel({
    ...BASE,
    tell: {
      pending: '还有一句想说',
      pendingShow: '',
      lastAt: '2026-11-24T15:00:00.000Z',
      lastText: '昨天我找过你',
      lastShow: 'note.md',
      unread: true,
      lastReason: '',
    },
  }))
  await settle()
  const html = render(nodeRequire('react').createElement(client.AutonomyPage, { t, controller, policy: client.policyOf('standard'), initialTab: 'now' }))

  assert.match(html, /workbench\.evolution\.tell\.title/)
  assert.match(html, /还有一句想说/, '待送的那句要显示')
  assert.match(html, /昨天我找过你/, '上一次说的话要显示')
  // 这一条以前写的是 `/note\.md/` —— 那是**别的块**（作品列表）里的文件名，不是这里渲染出来的东西：
  // 字典是"回键名"，`withWork` 的 `{name}` 占位符从来不会被替换，所以那条断言其实一直靠误中通过。
  // 现在改成检查"附带东西"那条分支确实走了（`withWork` 只在 lastShow/pendingShow 非空时出现）。
  assert.match(html, /workbench\.evolution\.tell\.withWork/, '附带给他看的东西要显示')
  assert.match(html, /workbench\.evolution\.tell\.unread/, '没看过的要标出来')
})

test('自进化页：候选队列每条带一个「删掉」', async () => {
  const client = await loadClientBundle()
  const controller = new client.EvolutionWorkbenchController()
  controller.attach(fakeChannel({
    ...BASE,
    grow: {
      candidates: [{ text: '爱吃糖葫芦', about: 'user', section: '关系', count: 2, days: 2 }],
      lastRun: { at: '', wrote: [], queued: [], note: '' },
    },
  }))
  await settle()
  const html = render(nodeRequire('react').createElement(client.AutonomyPage, { t, controller, policy: client.policyOf('standard'), initialTab: 'todos' }))
  assert.match(html, /workbench\.evolution\.grow\.drop/, '要有一个能删掉这一条的按钮')
})

test('作品栏：搜索与类型筛选（大小写、空格、类型分支都对）', async () => {
  const client = await loadClientBundle()
  const works = [
    { name: 'Alpha.md', kind: 'text', size: 1, updatedAt: '', preview: '' },
    { name: 'beta.md', kind: 'text', size: 1, updatedAt: '', preview: '' },
    { name: 'Picture.PNG', kind: 'image', size: 1, updatedAt: '', preview: '' },
  ]
  // 搜索：不分大小写、忽略两端空格。
  assert.deepEqual(
    client.filterWorks(works, '  alpha ', 'all').map((item) => item.name),
    ['Alpha.md'],
    '搜索要不分大小写、忽略空格',
  )
  assert.deepEqual(
    client.filterWorks(works, '', 'text').map((item) => item.name),
    ['Alpha.md', 'beta.md'],
    '类型筛选：只留文本',
  )
  // 反面：`other` 必须把文本排除干净 —— 写成 `!== 'text'` 而不是"包含 image"，
  // 以后多出别的类型（音频、表格）也不会漏。
  assert.deepEqual(
    client.filterWorks(works, '', 'other').map((item) => item.name),
    ['Picture.PNG'],
  )
  assert.equal(client.filterWorks(works, 'zzz', 'all').length, 0, '搜不到就是空，不要回退成全量')
})

test('作品栏：一页只画 10 条，翻页与总数写在界面上', async () => {
  const client = await loadClientBundle()
  const controller = new client.EvolutionWorkbenchController()
  const many = Array.from({ length: 15 }, (_, index) => ({
    name: `file-${String(index + 1).padStart(2, '0')}.md`,
    kind: 'text',
    size: 1024,
    updatedAt: '2026-11-30T00:00:00.000Z',
    preview: '',
  }))
  controller.attach(fakeChannel({ ...BASE, works: many }))
  await settle()
  const html = render(nodeRequire('react').createElement(client.AutonomyPage, { t, controller, policy: client.policyOf('standard'), initialTab: 'works' }))

  assert.match(html, /file-01\.md/, '第一页要有第 1 个')
  assert.match(html, /file-10\.md/, '第一页要有第 10 个')
  assert.doesNotMatch(html, /file-11\.md/, '第 11 个在第二页，不该出现')
  // 页码：15 条、每页 10 ⇒ 2 页。字典回键名，所以断言键本身。
  assert.match(html, /workbench\.evolution\.works\.page/)
  assert.match(html, /workbench\.evolution\.works\.summary/)
})

test('日记：关键词只搜已翻开的正文，日期范围按天夹取', async () => {
  const client = await loadClientBundle()
  const items = [
    { date: '2026-11-29', opened: true, text: '今天查了潮汐的事', openedAt: '', noticedAt: '' },
    { date: '2026-11-30', opened: false, text: '', openedAt: '', noticedAt: '' },
  ]
  // 关键词命中已翻开的那篇。
  assert.deepEqual(
    client.filterDiaries(items, '潮汐', '', '').map((item) => item.date),
    ['2026-11-29'],
  )
  // 反面：没翻开的那篇正文是空的，任何关键词都不该命中它（否则"命中与否"就泄露了正文）。
  assert.deepEqual(client.filterDiaries(items, '潮汐', '', '').length, 1)
  assert.deepEqual(client.filterDiaries(items, '', '', '').length, 2, '不填条件就是全部')
  // 日期范围：两端都含当天。
  assert.deepEqual(
    client.filterDiaries(items, '', '2026-11-30', '').map((item) => item.date),
    ['2026-11-30'],
  )
  assert.deepEqual(
    client.filterDiaries(items, '', '', '2026-11-29').map((item) => item.date),
    ['2026-11-29'],
  )
  // 排序：默认新的在前。
  assert.deepEqual(
    client.sortDiaries(items, 'newest').map((item) => item.date),
    ['2026-11-30', '2026-11-29'],
  )
  assert.deepEqual(
    client.sortDiaries(items, 'oldest').map((item) => item.date),
    ['2026-11-29', '2026-11-30'],
  )
})

test('情绪页：参数写出来（只读，不当成可调）', async () => {
  const client = await loadClientBundle()
  const emotion = new client.EmotionWorkbenchController()
  emotion.attach({
    async describe() {
      return {
        ok: true,
        value: {
          writable: true,
          namespaces: [{
            ns: 'humanity-emotion',
            revision: 1,
            value: {
              charges: [],
              energy: 60,
              energyLevel: 'fresh',
              warmth: 50,
              warmthCause: '',
              perceived: '',
              settledAt: '2026-11-25T08:00:00.000Z',
              sensitivities: [],
              dominant: '',
            },
          }],
        },
      }
    },
    async replace() {
      return { ok: true, value: { revision: 2 } }
    },
  })
  await settle()
  const html = render(nodeRequire('react').createElement(client.EmotionPage, { t, controller: emotion }))
  // 0.10.17：那块单独的参数说明被收进了「此刻的情绪」标题旁的问号里 —— 参数仍然要写出来，
  // 只是不再占正文版面。判据跟着挪到问号气泡里。
  assert.match(html, /data-tooltip="[^"]*emotion\.params\.floor/, '触发线要在问号里写出来')
  assert.doesNotMatch(html, /<h2[^>]*>emotion\.params\.title/, '参数不再单独占一块（那正是"乱"的来源之一）')
})

test('自进化页：读不到时如实说读不到，不编数字', async () => {
  const client = await loadClientBundle()
  const controller = new client.EvolutionWorkbenchController()
  const html = render(nodeRequire('react').createElement(client.AutonomyPage, { t, controller, policy: client.policyOf('standard') }))
  assert.match(html, /workbench\.metric\.unavailable/)
})
