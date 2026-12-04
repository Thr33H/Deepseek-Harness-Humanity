/**
 * 两张卡工作台**控制器**的测试（2026-12-01：一份实现、两个实例）。
 *
 * 测的是 `lib/client.js` 这个**构建产物**里导出的控制器，不是源码副本：这样"客户端 bundle 到底
 * 装了什么"与"它到底怎么行为"是同一个被测对象，源码改了但没重建会立刻在这里暴露。
 *
 * 覆盖面 = 这一层的全部对外行为：读取、编辑、保存前拦截、修订号回传、宿主拒绝、只读 provider、
 * 命名空间缺失、服务摘除，以及两张卡**各存各的**（两个命名空间、两个修订号、两份草稿）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { loadClientBundle } from './helpers/client-bundle.mjs'
import {
  createFakeChannel,
  emptyIdentity,
  emptySoul,
  withIdentitySection,
  withSoulSection,
} from './helpers/persona-fake.mjs'
import { fillSoulCore } from './helpers/persona-fake.mjs'

/** 等控制器把异步读写跑完（状态机每步只做一次 await，几轮宏任务足够）。 */
async function settle(controller) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const status = controller.getSnapshot().status
    if (status === 'ready' || status === 'failed' || status === 'unavailable') return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('控制器没有在预期时间内进入稳定状态')
}

/** 一份"她已出生、有两处可编辑内容"的灵魂卡。 */
function seededSoul() {
  const soul = emptySoul()
  soul.foundation.fields[0].value = '小安'
  soul.foundation.fields[1].value = '女'
  soul.foundation.fields[2].value = '温和、直接'
  soul.foundation.fields.push({ key: '癖好', value: '被打屁股', custom: true })
  soul.foundation.initializedAt = '2026-12-01T00:00:00.000Z'
  soul.foundation.sealedAt = '2026-12-01T00:00:00.000Z'
  fillSoulCore(soul)
  soul.sections[0].items = ['先给结论，再给依据']
  withSoulSection(soul, '雷区', ['别拿家人开玩笑'])
  soul.character = {
    derivedAt: '2026-12-01T00:00:00.000Z',
    axes: [
      { key: 'stability', min: 0.35, max: 0.62, value: 0.49, reason: '心里会翻' },
      { key: 'extraversion', min: 0.28, max: 0.52, value: 0.4, reason: '熟了话多' },
      { key: 'agreeableness', min: 0.55, max: 0.8, value: 0.68, reason: '不爱起冲突' },
      { key: 'openness', min: 0.72, max: 0.96, value: 0.84, reason: '想凑近' },
    ],
  }
  return soul
}

/** 一份"对方已经填过"的身份卡。 */
function seededIdentity() {
  const identity = emptyIdentity()
  identity.fields[0].value = '小明'
  identity.fields[1].value = '男'
  identity.fields[2].value = '5 月 20'
  withIdentitySection(identity, '称呼', ['老板'])
  identity.entries.push({ key: '职业', value: '程序员' })
  return identity
}

/** 起一对接好假通道、已经读完一次的控制器。 */
async function boot(options = {}) {
  const client = await loadClientBundle()
  const fake = createFakeChannel({
    soul: options.soul ?? seededSoul(),
    identity: options.identity ?? seededIdentity(),
    ...options.channel,
  })
  const soul = new client.SoulWorkbenchController()
  const identity = new client.IdentityWorkbenchController()
  soul.attach(fake.channel)
  identity.attach(fake.channel)
  await settle(soul)
  await settle(identity)
  return { client, soul, identity, ...fake }
}

/* ───────────────────────── 读取与编辑 ───────────────────────── */

test('读取：两个控制器各自接上自己的命名空间，记录各自的修订号', async () => {
  const { soul, identity, state } = await boot()

  const soulState = soul.getSnapshot()
  assert.equal(soulState.status, 'ready')
  assert.equal(soulState.writable, true)
  assert.equal(soulState.revision, 1)
  assert.equal(soulState.stored.foundation.fields[0].value, '小安')
  assert.equal(soulState.draft.foundation.fields[0].value, '小安')

  const identityState = identity.getSnapshot()
  assert.equal(identityState.status, 'ready')
  assert.equal(identityState.revision, 1, '身份卡有自己的修订号（同一个假通道初始值相同是巧合）')
  assert.equal(identityState.stored.fields[0].value, '小明')
  assert.equal(state.docs['humanity-soul'].foundation.fields[0].value, '小安', '读的是灵魂卡那个命名空间')
  assert.equal(state.docs['humanity-identity'].fields[0].value, '小明', '身份卡也是。')
})

test('编辑：改草稿不动基线；重新加载会丢弃草稿（本步不做撤销栈）', async () => {
  const { soul, identity } = await boot()

  soul.setFieldValue(2, '沉稳、克制')
  soul.setSectionText('说话风格', '先给结论\n再给依据')
  identity.setFieldValue(0, '小明明')
  identity.setSectionText('称呼', '老板\n先生')

  assert.equal(soul.getSnapshot().stored.foundation.fields[2].value, '温和、直接', '基线没动')
  assert.deepEqual(soul.getSnapshot().draft.sections[0].items, ['先给结论', '再给依据'])
  assert.equal(identity.getSnapshot().draft.fields[0].value, '小明明')
  assert.deepEqual(identity.getSnapshot().draft.sections[0].items, ['老板', '先生'])

  await soul.load()
  assert.equal(soul.getSnapshot().draft.foundation.fields[2].value, '温和、直接', '重新加载丢弃草稿')
  assert.equal(identity.getSnapshot().draft.fields[0].value, '小明明', '另一个控制器不受影响')
})

test('保存：规范化的整份快照发回**自己的**命名空间，带上修订号，成功后基线换成宿主返回的值', async () => {
  const { soul, identity, calls } = await boot()

  soul.setFieldValue(0, '  小安二号  ') // 前后空白应由规范化去掉
  await soul.save()

  assert.equal(calls.replace.length, 1)
  assert.equal(calls.replace[0].ns, 'humanity-soul')
  assert.equal(calls.replace[0].expectedRevision, 1, '必须把读到的修订号带回去')
  assert.equal(calls.replace[0].section.foundation.fields[0].value, '小安二号')

  const after = soul.getSnapshot()
  assert.equal(after.stored.foundation.fields[0].value, '小安二号')
  assert.equal(after.revision, 2)
  assert.notEqual(after.savedAt, '')
  assert.equal(identity.getSnapshot().revision, 1, '身份卡的修订号不受影响')

  identity.setFieldValue(0, '小明明')
  await identity.save()
  assert.equal(calls.replace.length, 2)
  assert.equal(calls.replace[1].ns, 'humanity-identity')
  assert.equal(calls.replace[1].expectedRevision, 1)
  assert.equal(calls.replace[1].section.fields[0].value, '小明明')
})

test('脏标记：两张卡的草稿互不相干（改灵魂卡不该点亮身份卡的保存）', async () => {
  const { soul, identity } = await boot()

  assert.equal(soul.dirty(), false)
  assert.equal(identity.dirty(), false)

  soul.setFieldValue(0, '小安二号')
  assert.equal(soul.dirty(), true)
  assert.equal(identity.dirty(), false, '另一张卡还是干净的')

  identity.setFieldValue(0, '小明明')
  assert.equal(identity.dirty(), true)

  await soul.load()
  assert.equal(soul.dirty(), false, '重新加载后草稿 = 基线')
  assert.equal(identity.dirty(), true)
})

/* ───────────────────────── 保存前拦截与宿主拒绝 ───────────────────────── */

test('保存前拦截：本机就能判定重复字段名，一次网络往返都不打', async () => {
  const { soul, calls } = await boot()
  assert.equal(calls.replace.length, 0, '起点：还没保存过')

  // 造一条重复的自定义字段（模拟旧数据里本来就有的自相矛盾）：直接改草稿的键。
  soul.getSnapshot().draft.foundation.fields.push({ key: '癖好', value: '第三条', custom: true })

  await soul.save()

  assert.equal(calls.replace.length, 0, '本机就能判定的问题不该打网络往返')
  const state = soul.getSnapshot()
  assert.ok(state.issues.some((issue) => issue.code === 'card.field-duplicate'))
  assert.equal(state.issues.some((issue) => issue.severity === 'rejected'), true)
  // 草稿原样保留（被拒的东西一个字都不能吞）：两条「癖好」都还在。
  assert.equal(state.draft.foundation.fields.filter((field) => field.key === '癖好').length, 2)
})

test('宿主拒绝：原样呈现宿主的说法，草稿保留（用户的改动不丢）', async () => {
  const { soul } = await boot({ channel: { failReplace: 'settings/rejected: 灵魂卡已对 Agent 封存' } })

  soul.setFieldValue(0, '小安二号')
  await soul.save()

  const state = soul.getSnapshot()
  assert.match(state.error ?? '', /settings\/rejected/)
  assert.equal(state.draft.foundation.fields[0].value, '小安二号', '被拒后草稿必须还在')
})

test('修订号冲突：宿主拒绝后留下原因，草稿不丢（乐观并发真的用上了）', async () => {
  const { soul, state } = await boot()

  soul.setFieldValue(0, '小安二号')
  state.revisions['humanity-soul'] = 99 // 模拟"别的写入方改过"

  await soul.save()

  assert.match(soul.getSnapshot().error ?? '', /conflict/)
  assert.equal(soul.getSnapshot().draft.foundation.fields[0].value, '小安二号')
})

test('两个窗口同时保存同一张卡：后保存的被修订号挡住，不覆盖先写的', async () => {
  const client = await loadClientBundle()
  const fake = createFakeChannel({ soul: seededSoul(), identity: seededIdentity() })
  const windowA = new client.SoulWorkbenchController()
  const windowB = new client.SoulWorkbenchController()
  windowA.attach(fake.channel)
  windowB.attach(fake.channel)
  await settle(windowA)
  await settle(windowB)

  // 两个窗口读到的都是同一版（同一条修订号）。
  assert.equal(windowA.getSnapshot().revision, windowB.getSnapshot().revision)

  windowA.setFieldValue(2, 'A 改的')
  await windowA.save()
  assert.equal(windowA.getSnapshot().error, undefined, '先写的那个成功')

  windowB.setFieldValue(2, 'B 改的')
  await windowB.save()

  const after = windowB.getSnapshot()
  assert.match(after.error ?? '', /conflict/, '后写的那个收到修订号冲突')
  assert.equal(after.draft.foundation.fields[2].value, 'B 改的', 'B 的改动不丢，留在草稿里')
  assert.equal(after.stored.foundation.fields[2].value, '温和、直接', 'B 的基线还是旧版')
  assert.equal(
    fake.state.docs['humanity-soul'].foundation.fields[2].value,
    'A 改的',
    '宿主里留下的是先写的那份（没有被静默覆盖）',
  )

  await windowB.load()
  assert.equal(windowB.getSnapshot().stored.foundation.fields[2].value, 'A 改的', 'B 重读后看到 A 的版本')
  assert.equal(windowB.getSnapshot().error, undefined, '重读把上一次的错误清掉')
})

test('传输层直接抛（断线 / 宿主重启）：忙碌标记必须清掉，原因必须显示', async () => {
  const client = await loadClientBundle()
  const fake = createFakeChannel({ soul: seededSoul(), identity: seededIdentity() })
  const throwing = {
    ...fake.channel,
    replace: async () => {
      throw new Error('settings 通道已断开')
    },
  }
  const soul = new client.SoulWorkbenchController()
  soul.attach(throwing)
  await settle(soul)

  soul.setFieldValue(0, '小安二号')
  await soul.save()

  const snapshot = soul.getSnapshot()
  assert.equal(snapshot.saving, false, '不许卡在"保存中…"')
  assert.equal(snapshot.status, 'ready', '一次写失败不该把整页判成失败')
  assert.match(snapshot.error ?? '', /断开/)
  assert.equal(snapshot.draft.foundation.fields[0].value, '小安二号', '草稿保留')
})

test('命名空间缺席 / 只读 provider / 读取失败：三种降级都明确，不假装 ready', async () => {
  const missing = await boot({ channel: { present: ['humanity-soul'] } })
  assert.equal(missing.identity.getSnapshot().status, 'unavailable', '身份卡命名空间不在')
  missing.identity.setFieldValue(0, '小明明')
  await missing.identity.save()
  assert.equal(missing.calls.replace.length, 0, '不可写时不发请求（不编造可编辑的默认值）')

  const readonly = await boot({ channel: { writable: false } })
  assert.equal(readonly.soul.getSnapshot().writable, false)
  readonly.soul.setFieldValue(0, '小安二号')
  await readonly.soul.save()
  assert.equal(readonly.calls.replace.length, 0)

  const failed = await boot({ channel: { failDescribe: 'boom' } })
  assert.equal(failed.soul.getSnapshot().status, 'failed')
  assert.equal(failed.soul.getSnapshot().error, 'boom')
  failed.soul.detach()
  assert.equal(failed.soul.getSnapshot().status, 'unavailable')
})

/* ───────────────────────── 项级操作 ───────────────────────── */

test('自定义字段：可加、可改名、可删；原生四项两样都没有', async () => {
  const { soul, calls } = await boot()

  // 加：底部添加表单 → 落草稿 → 顺带保存。
  soul.openAdd('field')
  soul.setAddField('name', '归属地')
  soul.setAddField('value', '示例城市')
  await soul.commitAdd()
  assert.deepEqual(calls.replace[0].section.foundation.fields.at(-1), {
    key: '归属地',
    value: '示例城市',
    custom: true,
  })

  // 改名：只给自定义项；原生四项连改名态都进不去。
  for (const index of [0, 1, 2, 3]) {
    soul.beginRename(`field:${index}`)
    assert.equal(soul.getSnapshot().renaming, undefined, `原生字段 field:${index} 不该进入改名态`)
  }
  const added = soul.getSnapshot().draft.foundation.fields.findIndex((field) => field.key === '归属地')
  assert.ok(added >= 4, '新字段排在原生四项之后')
  soul.beginRename(`field:${added}`)
  assert.notEqual(soul.getSnapshot().renaming, undefined)
  soul.setRenameName('常驻地')
  soul.confirmRename()
  await soul.save()
  assert.equal(soul.getSnapshot().stored.foundation.fields.at(-1).key, '常驻地')

  // 删：原生字段请求删除被静默拒绝；自定义字段可以删。
  soul.requestDelete('field:0')
  assert.equal(soul.getSnapshot().pendingDelete, undefined, '原生字段删不掉')
  soul.requestDelete(`field:${added}`)
  assert.notEqual(soul.getSnapshot().pendingDelete, undefined, '自定义字段先进入二次确认')
  soul.confirmDelete()
  await soul.save()
  assert.equal(soul.getSnapshot().stored.foundation.fields.length, 5, '四个原生字段 + 原有的自定义字段「癖好」')
  assert.equal(soul.getSnapshot().stored.foundation.fields.some((field) => field.key === '常驻地'), false)
})

test('自定义小节：可加、可改名、可删；两个原生小节锁定', async () => {
  const { soul, calls } = await boot()

  soul.openAdd('section')
  soul.setAddField('name', '原型')
  soul.setAddField('value', '女仆长·示例')
  await soul.commitAdd()
  assert.deepEqual(calls.replace[0].section.sections.at(-1), { title: '原型', items: ['女仆长·示例'] })

  // 同名小节再"添加"= 往那一节追加一条（不造重复标题）。
  soul.openAdd('section')
  soul.setAddField('name', '原型')
  soul.setAddField('value', '喜欢甜食')
  await soul.commitAdd()
  assert.deepEqual(
    soul.getSnapshot().stored.sections.find((section) => section.title === '原型').items,
    ['女仆长·示例', '喜欢甜食'],
  )

  for (const title of ['说话风格', '行为边界', '原话']) {
    soul.beginRename(`section:${title}`)
    assert.equal(soul.getSnapshot().renaming, undefined, `原生小节「${title}」不可改名`)
    soul.requestDelete(`section:${title}`)
    assert.equal(soul.getSnapshot().pendingDelete, undefined, `原生小节「${title}」不可删`)
  }

  soul.beginRename('section:原型')
  soul.setRenameName('代号')
  soul.confirmRename()
  await soul.save()
  assert.equal(soul.getSnapshot().stored.sections.some((section) => section.title === '代号'), true)
  assert.equal(soul.getSnapshot().stored.sections.some((section) => section.title === '原型'), false)

  soul.requestDelete('section:代号')
  soul.confirmDelete()
  await soul.save()
  assert.equal(soul.getSnapshot().stored.sections.some((section) => section.title === '代号'), false)
  assert.deepEqual(
    soul.getSnapshot().stored.sections.map((section) => section.title),
    ['说话风格', '行为边界', '原话', '雷区'],
    '原生小节即使空着也保留；夹具里那节有内容的自定义小节也还在',
  )
})

test('改名边界：空名 / 重名 / 撞原生名一律不落草稿，且不关表单（用户看得见自己填的名字）', async () => {
  const { soul } = await boot()
  const before = JSON.stringify(soul.getSnapshot().draft)

  const attempts = [
    ['section:雷区', '   ', '空名'],
    ['section:雷区', '说话风格', '撞原生小节名'],
    ['field:4', '姓名', '撞原生字段名'],
    ['field:4', '癖好', '和现在的名字一样（没有可提交的改动）'],
  ]
  for (const [itemId, name, why] of attempts) {
    soul.beginRename(itemId)
    soul.setRenameName(name)
    soul.confirmRename()
    assert.equal(JSON.stringify(soul.getSnapshot().draft), before, `${why}：草稿必须一个字不动`)
    assert.notEqual(soul.getSnapshot().renaming, undefined, `${why}：表单不关`)
    soul.cancelRename()
  }
})

test('身份卡词条：可加、可改值、可改名、可删；三个固定字段与三个小节都锁定', async () => {
  const { identity, calls } = await boot()

  identity.openAdd('entry')
  identity.setAddField('name', '家人')
  identity.setAddField('value', '一个妹妹')
  await identity.commitAdd()
  assert.deepEqual(calls.replace[0].section.entries.at(-1), { key: '家人', value: '一个妹妹' })

  identity.setEntryValue(1, '一个姐姐')
  identity.beginRename('entry:1')
  identity.setRenameName('家里人')
  identity.confirmRename()
  await identity.save()
  assert.deepEqual(calls.replace[1].section.entries[1], { key: '家里人', value: '一个姐姐' })

  // 改名有与宿主一致的判据：空名 / 撞固定字段名 / 重名，都不落草稿。
  identity.beginRename('entry:1')
  identity.setRenameName('名字')
  identity.confirmRename()
  assert.equal(identity.getSnapshot().draft.entries[1].key, '家里人', '撞固定字段名不改')
  identity.setRenameName('')
  identity.confirmRename()
  assert.equal(identity.getSnapshot().draft.entries[1].key, '家里人', '空名不改')
  identity.cancelRename()

  // 固定字段与锁定小节没有删除入口；锁定项也没有改名入口。
  identity.requestDelete('field:0')
  assert.equal(identity.getSnapshot().pendingDelete, undefined, '固定字段删不掉')
  identity.requestDelete('section:称呼')
  assert.equal(identity.getSnapshot().pendingDelete, undefined, '锁定小节删不掉')
  identity.beginRename('field:0')
  assert.equal(identity.getSnapshot().renaming, undefined, '固定字段没有改名')

  identity.requestDelete('entry:1')
  assert.notEqual(identity.getSnapshot().pendingDelete, undefined)
  identity.confirmDelete()
  await identity.save()
  assert.deepEqual(identity.getSnapshot().stored.entries, [{ key: '职业', value: '程序员' }])
})

/* ───────────────────────── 出生 / 封存标记 ───────────────────────── */

test('保存不再自己盖封存标记：封存是一个独立动作（入口只有一个）', async () => {
  const { soul, calls } = await boot({ soul: emptySoul(), identity: emptyIdentity() })

  soul.setFieldValue(0, '小安')
  soul.setFieldValue(1, '女')
  soul.setFieldValue(2, '温和、直接')
  soul.setFieldValue(3, '中文')
  await soul.save()

  const written = calls.replace[0].section.foundation
  assert.equal(written.initializedAt, '', '保存不做出生')
  assert.equal(written.sealedAt, '', '保存不做封存：标记只由宿主那条封存通道落')
})

test('四项没填齐就保存：内容照存，但**不出生**（封存内容字段必须齐全）', async () => {
  const { soul, calls } = await boot({ soul: emptySoul(), identity: emptyIdentity() })

  soul.setFieldValue(0, '小安')
  await soul.save()

  const written = calls.replace[0].section.foundation
  assert.equal(written.initializedAt, '', '只填了姓名，不许自动封存')
  assert.equal(written.sealedAt, '')
  assert.equal(written.fields[0].value, '小安', '填进去的内容照常保存')
})

test('已经有标记时不重复打标记（第二次保存不动 initializedAt）', async () => {
  const { soul, calls } = await boot()

  soul.setFieldValue(2, '沉稳')
  await soul.save()

  assert.equal(calls.replace[0].section.foundation.initializedAt, '2026-12-01T00:00:00.000Z')
  assert.equal(calls.replace[0].section.foundation.sealedAt, '2026-12-01T00:00:00.000Z')
})

test('封存：点「封存」会请求宿主跑封存流程，并用返回的投影重建基线', async () => {
  const soul = seededSoul()
  soul.foundation.sealedAt = ''
  soul.character = { derivedAt: '', axes: [] }
  const { soul: controller, calls } = await boot({ soul })

  assert.equal(controller.getSnapshot().stored.foundation.sealedAt, '', '起点：未封存')
  await controller.seal()

  assert.equal(calls.seal, 1, '封存请求必须交给宿主那条唯一通道')
  assert.equal(calls.replace.length, 0, '未改草稿时不必先存一次')
  const stored = controller.getSnapshot().stored
  assert.notEqual(stored.foundation.sealedAt, '', '封存后读到就是已封存')
  assert.equal(stored.foundation.initializedAt, '2026-12-01T00:00:00.000Z', '初始化时刻不被覆盖')
  assert.notEqual(stored.character.derivedAt, '', '性格跟着封存一起回来')
})

test('封存失败：宿主的原因原样显示，界面不会假装已封存', async () => {
  const soul = seededSoul()
  soul.foundation.sealedAt = ''
  const { soul: controller } = await boot({ soul, channel: { failSeal: '没有可用的默认模型' } })

  await controller.seal()

  assert.equal(controller.getSnapshot().stored.foundation.sealedAt, '', '没封成就是没封成')
  assert.match(controller.getSnapshot().error ?? '', /没有可用的默认模型/)
})

/* ───────────────────────── 性格 ───────────────────────── */

test('性格：理由可改；实验模式的两格数值也能改，并落进草稿', async () => {
  const { soul, calls } = await boot()

  soul.setCharacterReason('stability', '表面稳，心里在翻')
  soul.setCharacterNumber('agreeableness', 'max', 0.9)
  soul.setCharacterNumber('openness', 'value', 0.8)

  const draft = soul.getSnapshot().draft
  assert.equal(draft.character.axes.find((axis) => axis.key === 'stability').reason, '表面稳，心里在翻')
  assert.equal(draft.character.axes.find((axis) => axis.key === 'agreeableness').max, 0.9)
  assert.equal(draft.character.axes.find((axis) => axis.key === 'openness').value, 0.8)

  await soul.save()
  const written = calls.replace[0].section.character
  assert.equal(written.axes.find((axis) => axis.key === 'stability').reason, '表面稳，心里在翻')
  assert.equal(soul.dirty(), false)
})

test('性格：未知的轴是空操作（不抛、不改草稿）', async () => {
  const { soul } = await boot()
  const before = JSON.stringify(soul.getSnapshot().draft.character)

  soul.setCharacterReason('尽责性', '不在四根之内')
  soul.setCharacterNumber('尽责性', 'max', 0.5)

  assert.equal(JSON.stringify(soul.getSnapshot().draft.character), before)
})
