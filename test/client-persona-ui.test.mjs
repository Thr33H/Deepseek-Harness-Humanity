/**
 * 两张卡**页面**的渲染证据测试（2026-12-01：一页回答一个问题）。
 *
 * 灵魂页 = 她是谁（基本信息与底色字段合成一张卡 / 说话风格与行为边界 / 性格）；
 * 身份卡页 = 面前的人是谁（固定三项 / 三个锁定小节 / 词条）。
 *
 * 纪律（写这份文件的理由）：
 * 1. **渲染标记取证**：断言落在 `data-persona-*` 标记与控件类型上，而不是"看起来对"；
 * 2. **正反两面**：锁定项「没有删除/改名入口」必须与自定义项「有」在同一次渲染里同时成立；
 * 3. **两张卡各认自己的控制器**：把灵魂页渲染成身份卡的数据是做不到的（控制器类型不同），
 *    但"同一份 page 不读另一张卡"仍然要靠数据来源断言（值来自哪个命名空间）。
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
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

const nodeRequire = createRequire(import.meta.url)
const render = (element) => nodeRequire('react-dom/server').renderToStaticMarkup(element)
const h = nodeRequire('react').createElement

/** 字典：回键名（这一组判据看的是结构与标记；文案由 client-bundle 的字典用例单独钉）。 */
const t = (key) => String(key)

/** 等控制器把异步读取跑完。 */
async function settle(controller) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const status = controller.getSnapshot().status
    if (status === 'ready' || status === 'failed' || status === 'unavailable') return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('控制器没有在预期时间内进入稳定状态')
}

/** 一份"她已出生、有可编辑也有锁定内容"的灵魂卡。 */
function seededSoul() {
  const soul = emptySoul()
  soul.foundation.fields[0].value = '小安'
  soul.foundation.fields[1].value = '女'
  soul.foundation.fields[2].value = '温和、直接'
  soul.foundation.fields[3].value = '中文'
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

/** 起一对接好假通道的控制器。 */
async function bootControllers(options = {}) {
  const client = await loadClientBundle()
  const fake = createFakeChannel({
    soul: options.soul ?? seededSoul(),
    identity: options.identity ?? seededIdentity(),
  })
  const soul = new client.SoulWorkbenchController()
  const identity = new client.IdentityWorkbenchController()
  soul.attach(fake.channel)
  identity.attach(fake.channel)
  await settle(soul)
  await settle(identity)
  return { client, soul, identity, ...fake }
}

/** 渲染灵魂页。 */
function renderSoul(client, controller, extra = {}) {
  return render(
    h(client.SoulPage, {
      t,
      controller,
      policy: client.policyOf('standard'),
      onBirthday: () => {},
      ...extra,
    }),
  )
}

/** 渲染身份卡页。 */
function renderIdentity(client, controller, extra = {}) {
  return render(h(client.IdentityCardPage, { t, controller, policy: client.policyOf('standard'), ...extra }))
}

/** 找一个标记片段的**位置**；找不到直接断言失败。 */
function at(markup, needle) {
  const index = markup.indexOf(needle)
  assert.ok(index >= 0, `渲染标记里找不到：${needle}`)
  return index
}

/** 某一项的名称区区间（从项块起点到内容区起点）。 */
function nameRegion(markup, itemId) {
  const start = at(markup, `data-persona-item="${itemId}"`)
  const end = at(markup, `data-persona-content="${itemId}"`)
  assert.ok(start < end, `${itemId} 的名称区应当在内容区之前`)
  return markup.slice(start, end)
}

/** 数文本输入控件（不含日期那个按钮）。 */
const textInputCount = (markup) => markup.split('<input').length - 1

/* ───────────────────────── 灵魂页 ───────────────────────── */

test('灵魂页：三块按「基本信息（含底色字段）→ 小节 → 性格」排，基本信息与底色是同一张卡', async () => {
  const { client, soul } = await bootControllers()
  const markup = renderSoul(client, soul)

  const basicAt = at(markup, 'soul.fixedInfo.title')
  const fieldsAt = at(markup, 'data-persona-list="soul-fields"')
  const sectionsAt = at(markup, 'data-persona-list="soul-sections"')
  const characterAt = at(markup, 'persona.characterCard')
  assert.ok(basicAt < fieldsAt, '基本信息在最前')
  assert.ok(fieldsAt < sectionsAt, '基本信息（含底色字段）在小节之前')
  assert.ok(sectionsAt < characterAt, '性格在最后')
  // 2026-12-01 用户："基础信息跟底色合并吧，占一个卡片就行" —— 两者之间不许再起一张卡。
  assert.equal(markup.slice(basicAt, fieldsAt).includes('<section'), false, '基本信息与底色字段必须在同一张 <section> 里')
})

test('灵魂页：基本信息里是姓名 / 性别 / 语言 + 生日校准；人格偏好紧接在后半张卡', async () => {
  const { client, soul } = await bootControllers()
  const markup = renderSoul(client, soul)
  const basic = markup.slice(at(markup, 'soul.fixedInfo.title'), at(markup, 'data-persona-list="soul-fields"'))

  for (const key of ['overview.name', 'overview.gender', 'soul.language']) {
    assert.ok(basic.includes(`aria-label="${key}"`), `基本信息里要有「${key}」这一格`)
  }
  assert.match(basic, /value="小安"/, '名字来自灵魂卡的固定字段')
  assert.match(basic, /aria-label="soul\.birthday"/, '生日是可校准的（自绘日期按钮）')
  assert.match(basic, /YYYY\/MM\/DD/, '空值时显示日期格式提示')
  assert.equal(basic.includes('type="date"'), false, '不用浏览器原生日期面板')
  // 底色的列表里不该再出现这三项（同一项不许渲染两遍）。
  const fieldsList = markup.slice(at(markup, 'data-persona-list="soul-fields"'))
  for (const key of ['overview.name', 'overview.gender', 'soul.language']) {
    assert.equal(fieldsList.includes(`aria-label="${key}"`), false, '基本信息里的字段不该在底色里再来一遍')
  }
})

test('灵魂页：底色卡带封存标记与独立判断读数；未封存时有「封存」入口', async () => {
  const { client, soul } = await bootControllers()

  const sealed = renderSoul(client, soul, { independentJudgment: true })
  assert.match(sealed, /persona\.sealed/)
  assert.equal(sealed.includes('persona.sealAction'), false, '已封存 ⇒ 不再显示封存按钮')
  assert.match(sealed, /data-persona-independent="on"/)
  assert.match(sealed, /persona\.independentJudgmentOn/)

  const unsealedDoc = seededSoul()
  unsealedDoc.foundation.sealedAt = ''
  const unsealedBoot = await bootControllers({ soul: unsealedDoc })
  const unsealed = renderSoul(unsealedBoot.client, unsealedBoot.soul, { independentJudgment: true })
  assert.match(unsealed, /persona\.unsealed/)
  assert.match(unsealed, /persona\.sealAction/, '未封存 ⇒ 有封存入口')
  assert.match(unsealed, /persona\.independentJudgmentOff/, '未封存时独立判断不算开着')
})

test('灵魂页：底色可加字段、自定义字段可改名可删，原生四项两样都没有', async () => {
  const { client, soul } = await bootControllers()
  const markup = renderSoul(client, soul)

  assert.match(markup, /data-persona-add-open="field"/, '底部要有「添加字段」入口')
  // 姓名 / 性别 / 主语言在「基本信息」里，底色列表里剩下的原生项只有「人格偏好」。
  const nativeActions = markup.slice(
    at(markup, 'data-persona-actions="field:2"'),
    at(markup, 'data-persona-content="field:2"'),
  )
  assert.equal(nativeActions.includes('data-persona-action='), false, '原生字段不该有改名/删除')
  const custom = markup.slice(at(markup, 'data-persona-actions="field:4"'))
  assert.match(custom, /data-persona-action="rename" data-persona-item="field:4"/)
  assert.match(custom, /data-persona-action="delete" data-persona-item="field:4"/)
  // 名称区是纯文字，内容区才是输入框（内容一直可编辑，名称要改名才变成输入框）。
  assert.equal(nameRegion(markup, 'field:4').includes('<textarea'), false)
  assert.match(markup.slice(at(markup, 'data-persona-content="field:4"')), /<textarea/)
})

test('灵魂页：两个原生小节锁定（没有改名/删除），自定义小节两样都有', async () => {
  const { client, soul } = await bootControllers()
  const markup = renderSoul(client, soul)

  for (const title of ['说话风格', '行为边界']) {
    const actions = markup.slice(
      at(markup, `data-persona-actions="section:${title}"`),
      at(markup, `data-persona-content="section:${title}"`),
    )
    assert.equal(actions.includes('data-persona-action='), false, `原生小节「${title}」不该有改名/删除`)
  }
  const customAt = at(markup, 'data-persona-actions="section:雷区"')
  const custom = markup.slice(customAt, customAt + 400)
  assert.match(custom, /data-persona-action="rename"/)
  assert.match(custom, /data-persona-action="delete"/)
  assert.match(markup, /data-persona-add-open="section"/)
})

test('灵魂页：改名态把名称那一格换成输入框，确定键有问题时是禁用的，并给出原因', async () => {
  const { client, soul } = await bootControllers()

  soul.beginRename('section:雷区')
  const editing = renderSoul(client, soul)
  assert.match(editing, /data-persona-rename="section:雷区"/)
  assert.match(editing, /data-persona-editor="rename"/)
  assert.match(editing, /data-persona-action="rename-confirm" data-persona-item="section:雷区"/)
  assert.match(editing, /data-persona-action="rename-cancel" data-persona-item="section:雷区"/)

  soul.setRenameName('说话风格')
  const invalid = renderSoul(client, soul)
  assert.match(invalid, /data-persona-rename-issue="reserved"/, '撞原生名要说明原因')
  const confirm = invalid.slice(at(invalid, 'data-persona-action="rename-confirm"'), at(invalid, 'data-persona-action="rename-cancel"'))
  assert.match(confirm, /disabled/, '有问题时确定键禁用（与控制器里的空操作是同一件事）')
  soul.cancelRename()
})

test('灵魂页：删除要二次确认，确认前内容一个字不动', async () => {
  const { client, soul } = await bootControllers()

  soul.requestDelete('section:雷区')
  const pending = renderSoul(client, soul)
  assert.match(pending, /data-persona-action="delete-confirm-band" data-persona-item="section:雷区"/)
  assert.match(pending, /data-persona-action="delete-confirm" data-persona-item="section:雷区"/)
  assert.match(pending, /data-persona-action="delete-cancel" data-persona-item="section:雷区"/)
  assert.match(pending, />雷区</, '确认之前这一项还在')

  soul.cancelDelete()
  const cancelled = renderSoul(client, soul)
  assert.equal(cancelled.includes('delete-confirm-band'), false)
  assert.match(cancelled, />雷区</)
})

test('灵魂页：性格卡四根都画出来；标准模式只改理由，范围是只读读数', async () => {
  const { client, soul } = await bootControllers()
  const markup = renderSoul(client, soul)
  const character = markup.slice(at(markup, 'persona.characterCard'))

  for (const name of ['情绪稳定性', '外向性', '宜人性', '开放性']) {
    assert.ok(character.includes(`>${name}<`), `性格卡里缺少「${name}」`)
  }
  assert.match(character, /persona\.characterRange 0\.35 – 0\.62/, '范围以读数呈现（标准模式不可改）')
  assert.match(character, /aria-label="情绪稳定性 persona\.characterReason"/, '理由是可编辑的多行框')
  assert.match(character, /心里会翻/, '理由的值在里面')
  assert.equal(character.includes('type="number"'), false, '标准模式没有数值输入框')
})

test('灵魂页：实验模式下范围与当前值都变成可填的数字框', async () => {
  const { client, soul } = await bootControllers()
  const markup = render(
    h(client.SoulPage, { t, controller: soul, policy: client.policyOf('lab'), onBirthday: () => {} }),
  )

  assert.match(markup, /type="number"/, '实验模式放开数值')
  assert.match(markup, /aria-label="情绪稳定性 persona\.characterRange 下限"/)
  assert.match(markup, /aria-label="情绪稳定性 persona\.characterRange 上限"/)
  assert.match(markup, /aria-label="情绪稳定性 soul\.characterValue"/)
})

test('灵魂页：没有性格时给一句说明，不画四条空轴', async () => {
  const soulDoc = seededSoul()
  soulDoc.character = { derivedAt: '', axes: [] }
  const { client, soul } = await bootControllers({ soul: soulDoc })
  const markup = renderSoul(client, soul)

  assert.match(markup, /persona\.characterPending/)
  assert.equal(markup.includes('情绪稳定性'), false)
})

test('灵魂页：只读模式下没有任何输入控件，保存键禁用', async () => {
  const { client, soul } = await bootControllers()
  const markup = render(h(client.SoulPage, { t, controller: soul, policy: client.policyOf('immersive') }))

  assert.equal(textInputCount(markup), 0, '沉浸模式：连名称/内容都不出现输入框')
  assert.equal(markup.includes('<textarea'), false)
  const save = markup.slice(at(markup, 'data-persona-action="save"'))
  assert.match(save.slice(0, 200), /disabled/, '只读 ⇒ 保存键禁用')
  assert.match(markup, /persona\.sealed/, '数据本身照常展示')
})

test('灵魂页：保存按钮只在有改动时可用；编辑之后变可用', async () => {
  const { client, soul } = await bootControllers()
  const clean = renderSoul(client, soul)
  assert.match(clean.slice(at(clean, 'data-persona-action="save"'), at(clean, 'data-persona-action="save"') + 200), /disabled/)

  soul.setFieldValue(2, '沉稳、克制')
  const dirty = renderSoul(client, soul)
  assert.equal(
    dirty.slice(at(dirty, 'data-persona-action="save"'), at(dirty, 'data-persona-action="save"') + 200).includes('disabled'),
    false,
  )
})

test('灵魂页：通道不可用 / 读取失败时给一句明确说明，而不是假的空卡', async () => {
  const client = await loadClientBundle()
  const fake = createFakeChannel({ soul: seededSoul(), identity: seededIdentity(), present: [] })
  const controller = new client.SoulWorkbenchController()
  controller.attach(fake.channel)
  await settle(controller)
  const markup = renderSoul(client, controller)
  assert.match(markup, /persona\.unavailable/)
  assert.equal(markup.includes('soul.foundation'), false, '读不到就不画一张可编辑的空卡')
})

/* ───────────────────────── 身份卡页 ───────────────────────── */

test('身份卡页：固定三项是可编辑输入框，标签就是宿主认的键名', async () => {
  const { client, identity } = await bootControllers()
  const markup = renderIdentity(client, identity)

  for (const key of ['名字', '性别', '生日']) {
    assert.ok(markup.includes(`aria-label="${key}"`), `固定字段「${key}」要有一格`)
  }
  assert.match(markup, /value="小明"/, '值来自身份卡')
  // 生日与灵魂页同一个日历选择器（2026-12-02 用户指出"身份页的生日不是选择器"）。
  const birthday = markup.slice(at(markup, 'aria-label="生日"') - 260, at(markup, 'aria-label="生日"') + 60)
  assert.match(birthday, /aria-haspopup="dialog"/, '生日是日期选择器')
  assert.match(birthday, /YYYY\/MM\/DD/, '占位符与灵魂页一致')
  assert.match(markup, /identity\.pageNote/)
})

test('身份卡页：三个小节锁定（没有增删改名入口），内容是可编辑多行框', async () => {
  const { client, identity } = await bootControllers()
  const markup = renderIdentity(client, identity)

  assert.match(markup, /data-persona-list="identity-sections"/)
  for (const title of ['称呼', '关系', '注意事项']) {
    assert.match(markup, new RegExp(`data-persona-item="section:${title}"`), `缺少小节「${title}」`)
    assert.equal(markup.includes(`data-persona-action="delete" data-persona-item="section:${title}"`), false)
    assert.equal(markup.includes(`data-persona-action="rename" data-persona-item="section:${title}"`), false)
  }
  assert.equal(markup.includes('data-persona-add-open="section"'), false, '身份卡不许新增小节')
  assert.match(markup, /aria-label="称呼">老板</)
})

test('身份卡页：词条是"名称一行 + 内容一整行"，平时是纯文字，点改名才出输入框，删除要二次确认', async () => {
  const { client, identity } = await bootControllers()

  const markup = renderIdentity(client, identity)
  assert.match(markup, /data-persona-list="identity-entries"/)
  assert.match(markup, /data-persona-item="entry:0"/)
  // 平时名称是纯文字（与灵魂卡一致），不是一列输入框。
  assert.equal(markup.includes('aria-label="identity.entryKey"'), false, '平时不画名称输入框')
  assert.match(markup, /data-persona-cell="name"[^>]*>职业/, '名称以纯文字呈现')
  assert.match(markup, /data-persona-action="rename" data-persona-item="entry:0"/, '有改名按钮')
  assert.match(markup, /<textarea[^>]*aria-label="identity\.entryValue"[^>]*>程序员<\/textarea>/, '值是可编辑的多行框（可往下拖）')
  assert.match(markup, /data-persona-action="delete" data-persona-item="entry:0"/)
  assert.match(markup, /data-persona-add-open="entry"/)

  // 点改名：名称那一格换成输入框，带确定/取消。
  identity.beginRename('entry:0')
  const renaming = renderIdentity(client, identity)
  assert.match(renaming, /data-persona-rename="entry:0"/)
  assert.match(renaming, /aria-label="persona\.rename"/)
  assert.match(renaming, /data-persona-action="rename-confirm" data-persona-item="entry:0"/)
  identity.cancelRename()

  identity.requestDelete('entry:0')
  const pending = renderIdentity(client, identity)
  assert.match(pending, /data-persona-action="delete-confirm-band" data-persona-item="entry:0"/)
  assert.match(pending, /职业/, '确认之前这一行还在')

  identity.cancelDelete()
  const cancelled = renderIdentity(client, identity)
  assert.equal(cancelled.includes('delete-confirm-band'), false)
})

test('身份卡页：只有**锁定**三项时没有任何动作格；加了词条才有', async () => {
  const identityDoc = emptyIdentity()
  const { client, identity } = await bootControllers({ identity: identityDoc })
  const markup = renderIdentity(client, identity)

  assert.equal(markup.includes('data-persona-action="delete"'), false, '一条词条都没有时没有删除入口')
  assert.match(markup, /data-persona-add-open="entry"/)

  identity.openAdd('entry')
  const adding = renderIdentity(client, identity)
  assert.match(adding, /data-persona-add="entry"/, '点开之后出现输入区')
  assert.match(adding, /data-persona-editor="add-name"/)
  assert.match(adding, /data-persona-editor="add-value"/)
  assert.match(adding, /data-persona-action="add-save"/)
  assert.match(adding, /data-persona-action="add-cancel"/)
  // 空输入 ⇒ 保存键禁用。
  const save = adding.slice(at(adding, 'data-persona-action="add-save"'), at(adding, 'data-persona-action="add-cancel"'))
  assert.match(save, /disabled/)
})

test('身份卡页：只读模式没有任何输入控件（连输入框都不画）', async () => {
  const { client, identity } = await bootControllers()
  const markup = render(h(client.IdentityCardPage, { t, controller: identity, policy: client.policyOf('immersive') }))

  assert.equal(textInputCount(markup), 0)
  assert.equal(markup.includes('<textarea'), false)
  assert.match(markup, />小明</, '值以纯文字呈现（只读不是"禁用输入框"）')
  const save = markup.slice(at(markup, 'data-persona-action="save"'))
  assert.match(save.slice(0, 200), /disabled/, '只读 ⇒ 保存键禁用')
})

test('两张页互不串味：灵魂页不出现对方的字段，身份卡页不出现她的小节', async () => {
  const { client, soul, identity } = await bootControllers()
  const soulMarkup = renderSoul(client, soul)
  const identityMarkup = renderIdentity(client, identity)

  assert.equal(soulMarkup.includes('identity.sections'), false, '「称呼/关系/注意事项」在身份卡页')
  assert.equal(soulMarkup.includes('名字：小明'), false)
  assert.equal(identityMarkup.includes('soul.foundation'), false, '底色在灵魂页')
  assert.equal(identityMarkup.includes('说话风格'), false, '她的说话风格不在身份卡页')
})
