/**
 * 客户端 bundle 的加载与注册测试。
 *
 * 这里刻意**不**重新实现一遍注册逻辑，而是把构建产物 `lib/client.js` 当成 DSH 会看到的东西
 * 来用：先按模块加载信封取出 factory，再用平台模块表喂 `require`，最后断言它真的往
 * `sidebar.panellist` 与 `main` 注册了东西、并且能渲染出内容。这样任何一处契约漂移
 * （槽位名、注册选项、包名 id、平台外部依赖）都会在这里变红，而不是等用户点开侧栏才发现。
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { CARD_ISSUE_CODES } from '../lib/persona/constants.js'
import { IDENTITY_NAMESPACE, SOUL_NAMESPACE } from '../lib/persona/document.js'
import { EXPECTED_DEFAULTS } from './helpers/expected-defaults.mjs'
import { SETTINGS_NAMESPACE } from '../lib/settings.js'
import { countHints } from './helpers/markup.mjs'
import { createFakeChannel, emptyIdentity, emptySoul, fillSoulCore, withIdentitySection, withSoulSection } from './helpers/persona-fake.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const nodeRequire = createRequire(import.meta.url)

/** 读出构建产物里的加载信封，并诚实断言它只声明了一个 factory。 */
async function loadBundle() {
  const source = await readFile(path.join(root, 'lib', 'client.js'), 'utf8')
  const calls = []
  const window = {
    __ModuleLoader__: {
      load: (descriptor) => calls.push(descriptor),
    },
  }
  // 用 Function 而不是 eval：信封就是给浏览器执行的普通脚本，这里只提供它用到的那个全局。
  new Function('window', source)(window)
  assert.equal(calls.length, 1, '客户端 bundle 必须且只能注册一个模块')
  return calls[0]
}

/** 造一个记录动作的假上下文，形状与浏览器侧 cordis 上下文一致。 */
function createFakeContext(channel = createFakeChannel().channel) {
  const effects = []
  const localeNamespaces = []
  const registrations = []
  const injected = []

  const ctx = {
    effect: (callback) => {
      const dispose = callback()
      effects.push(dispose)
      return dispose
    },
    inject: (deps, callback) => {
      injected.push(deps)
      // 模拟"服务已经在位"：0.1.7 起工作台走**自有数据面**（客户端 `connection.rpc.call`），
      // 所以替身要提供的是 `connection`，而不是旧的 `remote.settings`。
      // 端点名与参数形状必须与 `src/client/plane-channel.ts` 一致（否则这条测试就失去意义）。
      const connection = {
        rpc: {
          call: (channel_, endpoint, payload) => {
            const args = payload?.args ?? {}
            if (endpoint === 'humanity/describe') return channel.describe()
            if (endpoint === 'humanity/replace') return channel.replace(args.ns, args.section, args.expectedRevision)
            if (endpoint === 'humanity/update') return channel.update(args.ns, args.patch, args.expectedRevision)
            return Promise.resolve({ ok: false, error: { message: `未知端点 ${channel_}/${endpoint}` } })
          },
        },
      }
      const dispose = callback({ connection })
      effects.push(dispose)
      return dispose
    },
    locale: {
      register: (ns, dicts) => {
        localeNamespaces.push({ ns, dicts })
        return () => {}
      },
    },
    slots: {
      inject: (key, callback) => {
        callback()
        return () => {}
      },
      register: (options, component) => {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }

  return { ctx, effects, localeNamespaces, registrations, injected }
}

/**
 * UI 原语的测试替身。
 *
 * 为什么不直接 `require` 真实的 `@deepseek-ai/dsh-client-ui-primitives`：它的构建产物在运行时
 * 会 `import` 一批只声明为 devDependency 的包（clsx、shiki、katex…）。这些依赖在浏览器里由
 * shell 的静态模块表回答，在 Node 里则解析不到，硬加载会拉起一整棵无关的重依赖树。
 *
 * 原语的**接口**正确性由 `pnpm typecheck` 对着官方 .d.ts 保证（JSX 属性会逐个检查）；
 * 这个测试要证的是另一件事：bundle 能装、能注册、能渲染出内容。
 */
function createPrimitivesStub(react) {
  /** 把原语按语义映射成同名 HTML 元素，保留 children 与其余属性。 */
  const passthrough = (tag) =>
    ({ children, ...props }) =>
      react.createElement(tag, props, children)

  return {
    Tag: ({ children }) => react.createElement('span', { 'data-testid': 'tag' }, children),
    // Switch 在替身里映射成一个纯受控 checkbox：测试要证的只是"控件存在且状态正确"。
    Switch: ({ checked, label, disabled }) =>
      react.createElement('input', {
        type: 'checkbox',
        checked,
        disabled,
        readOnly: true,
        'aria-label': label,
      }),
    Pill: passthrough('span'),
    Button: passthrough('button'),
    Input: passthrough('input'),
    // ⚠️ 替身**只提供当前版（0.1.7）的名字**：0.1.5 的 `…14/16` 后缀名这里故意不给。
    // 这样一旦有人在组件里直接 `import { IconQuestionOutline14 }`，替身里就是 `undefined`，
    // 渲染立刻炸（React #130）—— 2026-09-29 真机就是这么挂的，用替身把它钉住。
    // 跨版本由 `src/client/icons.ts` 的候选解析负责（该模块自己有专门的审计测试）。
    IconPersonalizationOutline: ({ size }) => react.createElement('svg', { width: size, height: size }),
    // 「带圆圈的 ?」：真实现只在悬停时挂气泡，提示文案在界面上唯一的静态落点就是锚点的
    // aria-label；替身把它画成 data-tooltip，测试才断言得了"这句话确实挂在那个 ? 上"。
    Tooltip: ({ label, children }) => react.createElement('span', { 'data-tooltip': label }, children),
    // 「点到外面就关」：真实现挂 document 监听，替身不需要——服务端渲染里它什么都不做。
    useDismissOnOutsidePointer: () => {},
    IconQuestionOutline: () => react.createElement('span', { 'data-icon': 'question' }, '?'),
    IconChevronDownOutline: () => react.createElement('span', { 'data-icon': 'chevron-down' }, 'v'),
    IconChevronRightOutline: () => react.createElement('span', { 'data-icon': 'chevron-right' }, '>'),
    // 下拉：默认关闭，只画锚点与当前值；打开时才画候选项（测试据此断言选项表）。
    Menu: ({ open, selectedId, anchor, items }) =>
      react.createElement(
        'div',
        { 'data-menu': open === true ? 'open' : 'closed', 'data-menu-value': selectedId },
        anchor,
        open === true && Array.isArray(items)
          ? react.createElement(
              'div',
              { 'data-menu-items': items.map((item) => item.id).join(',') },
              items.map((item) => react.createElement('span', { key: item.id }, item.label)),
            )
          : null,
      ),
    IconChevronDownOutline14: () => react.createElement('span', { 'data-icon': 'chevron-down' }),
  }
}

/** 平台模块表：真实 React，加上上面那份原语替身。 */
function createPlatformRequire() {
  const react = nodeRequire('react')
  const primitives = createPrimitivesStub(react)
  return (id) => {
    if (id === 'react') return react
    if (id === 'react/jsx-runtime') return nodeRequire('react/jsx-runtime')
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return primitives
    // 类型专用导入在构建期被擦除，运行期绝不应该出现这些请求。
    throw new Error(`客户端 bundle 请求了平台表之外的模块：${id}`)
  }
}

/** 用 react-dom/server 静态渲染（不需要 DOM）。 */
function render(element) {
  return nodeRequire('react-dom/server').renderToStaticMarkup(element)
}

/** 让 apply() 里那次异步读取跑完，再渲染。 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** 造一个字典翻译函数：缺键直接断言失败（字典与代码必须同步）。 */
function translator(localeNamespaces, code = 'zh') {
  const dictionary = localeNamespaces[0].dicts[code]
  return (key, params) => {
    const value = dictionary[key]
    assert.ok(value !== undefined, `字典缺少键：${key}`)
    if (params === undefined) return value
    return Object.entries(params).reduce((text, [name, replacement]) => text.replace(`{${name}}`, replacement), value)
  }
}

/** 造一个只提供快照的控制器（总览只订阅状态，不发命令）。 */
function fakeSnapshotController(snapshot) {
  return { subscribe: () => () => {}, getSnapshot: () => snapshot }
}

/** 取出 main 槽位注册的组件。 */
function mainComponent(registrations) {
  const main = registrations.find((entry) => entry.options.name === 'main')
  assert.ok(main, '缺少 main 面板')
  return main.component
}

test('bundle 的模块 id 必须等于包名', async () => {
  const descriptor = await loadBundle()
  const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
  assert.equal(descriptor.id, packageJson.name)
})

test('bundle 只请求平台模块表里的东西，且没有把宿主那套依赖打进来', async () => {
  const source = await readFile(path.join(root, 'lib', 'client.js'), 'utf8')

  // 平台表之外的 `require` 会让整个 Web UI 的插件加载失败（不是只少个功能），所以这里断言请求集合。
  const requested = [...source.matchAll(/require\("([^"]+)"\)/g)].map((match) => match[1])
  assert.deepEqual(
    [...new Set(requested)].sort(),
    ['@deepseek-ai/dsh-client-ui-primitives', 'react', 'react/jsx-runtime'],
  )

  // 宿主侧的 schema 库不该出现在客户端 bundle 里：规则被抽到无依赖的 `persona/rules.ts`，
  // 就是为了让工作台用同一套校验又不把 schemastery 内联进来。
  assert.equal(source.includes('schemastery'), false, '客户端 bundle 里出现了 schemastery')
})

test('remote 走可选注入，且注入的是命名空间服务 remote.settings（不是父服务 remote）', async () => {
  const descriptor = await loadBundle()
  const plugin = descriptor.factory(createPlatformRequire())

  assert.equal(plugin.name, 'humanity-client')
  assert.deepEqual(plugin.inject, ['slots', 'locale'])

  const { ctx, injected, registrations, localeNamespaces } = createFakeContext()
  plugin.apply(ctx)

  // ⚠️ 这条断言历史上教训很深，改到 0.1.7 之后**依然**要盯住"注入的是不是真正提供调用的那个服务"：
  // 旧写法只注入父服务 `remote` 会抢跑（命名空间 `remote.settings` 由 api-remotes 异步挂载）；
  // 0.1.7 起工作台改走自有数据面，调用面是客户端 `connection` 服务（`rpc.call('/api', …)`），
  // 所以这里必须逐个钉住 `['connection']` —— 写成别的（或写回旧值）就是通道又挂错了侧。
  // 0.10 起是五条：人格 / 情绪 / 记忆 / 自主 / 设置（设置页要读模式，模式决定整块界面能改什么）。
  // 2026-12-01 起人格拆成两张卡（灵魂 / 身份），所以是**六条**。
  assert.deepEqual(injected, [
    ['connection'],
    ['connection'],
    ['connection'],
    ['connection'],
    ['connection'],
    ['connection'],
  ])

  assert.deepEqual(
    localeNamespaces.map((entry) => entry.ns),
    ['humanity'],
  )
  assert.deepEqual(Object.keys(localeNamespaces[0].dicts).sort(), ['en', 'zh'])
  // 中英字典的键集合必须完全一致，否则切换语言会露出原始 key。
  assert.deepEqual(
    Object.keys(localeNamespaces[0].dicts.zh).sort(),
    Object.keys(localeNamespaces[0].dicts.en).sort(),
  )

  const panel = registrations.find((entry) => entry.options.name === 'sidebar.panellist')
  assert.ok(panel, '缺少 sidebar.panellist 入口')
  assert.equal(panel.options.id, 'humanity')
  assert.equal(panel.options.label, 'Humanity')
  assert.equal(typeof panel.options.order, 'number')

  // 这两条是"点击侧栏能切到工作台"的全部前提：入口 id 与面板 key 必须相同，
  // 且 key 不能占用 DSH 自带的 conversation。
  const main = registrations.find((entry) => entry.options.name === 'main')
  assert.equal(main.options.key, panel.options.id)
  assert.notEqual(main.options.key, 'conversation')
  assert.equal(main.options.locale, 'humanity')
})

test('每个校验代码都有中英文案（工作台按代码渲染，不靠宿主中文原句）', async () => {
  const descriptor = await loadBundle()
  const plugin = descriptor.factory(createPlatformRequire())
  const { ctx, localeNamespaces } = createFakeContext()
  plugin.apply(ctx)

  const { zh, en } = localeNamespaces[0].dicts
  for (const code of CARD_ISSUE_CODES) {
    const key = `persona.issue.${code}`
    assert.ok(zh[key] !== undefined, `中文字典缺少 ${key}`)
    assert.ok(en[key] !== undefined, `英文字典缺少 ${key}`)
  }
})

test('代码 ↔ 文案**一一对应**：字典里不许有对不上任何代码的 `persona.issue.*` 键', async () => {
  // 只多不少同样会坏：多出来的键是上一版模型的残留，改代码的人会以为它还在生效。
  const plugin = (await loadBundle()).factory(createPlatformRequire())
  const { ctx, localeNamespaces } = createFakeContext()
  plugin.apply(ctx)
  const dictionary = localeNamespaces[0].dicts.zh
  const documented = Object.keys(dictionary)
    .filter((key) => key.startsWith('persona.issue.'))
    .map((key) => key.slice('persona.issue.'.length))
    .sort()
  assert.deepEqual(documented, [...CARD_ISSUE_CODES].sort(), '文案集合必须与 CARD_ISSUE_CODES 完全一致')
})

test('两张卡的命名空间在宿主与浏览器两侧必须一致（写错了就是读不到数据）', async () => {
  const client = await loadBundle().then((descriptor) => descriptor.factory(createPlatformRequire()))
  assert.equal(client.SOUL_NAMESPACE, SOUL_NAMESPACE)
  assert.equal(client.IDENTITY_NAMESPACE, IDENTITY_NAMESPACE)
  assert.notEqual(client.SOUL_NAMESPACE, client.IDENTITY_NAMESPACE, '两张卡必须住在两个命名空间里')
})

test('侧栏字形只画图标，不包按钮（按钮由侧栏外壳负责）', async () => {
  const descriptor = await loadBundle()
  const plugin = descriptor.factory(createPlatformRequire())
  const { ctx, registrations } = createFakeContext()
  plugin.apply(ctx)

  const panel = registrations.find((entry) => entry.options.name === 'sidebar.panellist')
  const markup = render(nodeRequire('react').createElement(panel.component, { size: 16, active: false }))

  // 要守的两件事：① 图标本体就是 svg，不夹带任何调试标记；② 没有自己包一层 button
  // （旧引擎拆除后，「待确认红点」那张相对定位容器也一起消失了）。
  assert.match(markup, /^<svg/)
  assert.match(markup, /<svg/)
  assert.doesNotMatch(markup, /DEBUG/, '调试标记必须已经清理干净')
  assert.doesNotMatch(markup, /<button/)
})

test('工作台能渲染：七个页面按钮 + 默认落在概览', async () => {
  const descriptor = await loadBundle()
  const plugin = descriptor.factory(createPlatformRequire())
  const { ctx, registrations, localeNamespaces } = createFakeContext()
  plugin.apply(ctx)

  const translate = translator(localeNamespaces)

  await settle()
  const markup = render(nodeRequire('react').createElement(mainComponent(registrations), { t: translate }))

  // 界面是给用户看的：里程碑编号、占位、裁撤这类**开发进度黑话**不该出现。
  for (const jargon of ['M6', 'M5', '占位', '已裁撤', '未接入']) {
    assert.ok(!markup.includes(jargon), `界面里不该出现开发黑话「${jargon}」`)
  }

  // 七个页面按钮（0.10 起：概览 / 灵魂 / 身份卡 / 情绪 / 记忆 / 自主 / 设置）。
  for (const label of ['概览', '灵魂', '身份卡', '情绪', '记忆', '自主', '设置']) {
    assert.ok(markup.includes(label), `导航条缺少页面按钮：${label}`)
  }

  // 默认落在**概览**：四组指标齐。
  for (const label of ['TA是谁', 'TA此刻', 'TA的动向', 'TA的积累']) {
    assert.ok(markup.includes(label), `概览缺少分组：${label}`)
  }
  // 姓名来自底色：测试里没设过 ⇒ 如实说"还没设置"，不编一个名字。
  assert.match(markup, /还没设置/, '没设姓名时不许编')
  // 情绪/自主/记忆没有数据 ⇒ 如实说读不到，不填推定值。
  assert.ok(markup.includes('暂时读不到'), '没有投影时如实说读不到')

  // 七个按钮等宽，当前页只有一张亮着。
  assert.match(markup, /grid-template-columns:repeat\(7, minmax\(0, 1fr\)\)/, '导航条是七张等宽卡片')
  assert.equal(markup.split('aria-current="page"').length - 1, 1, '当前页只能有一个亮着')

  // 说明收进「?」：界面上只留圈问号，解释文字不再铺成灰字段落。
  assert.ok(countHints(markup) >= 4, '标题与分组旁都要有「?」入口')
})

test('总览：接上投影后显示真实记忆条数（真数据优先于空态）', async () => {
  const client = (await loadBundle()).factory(createPlatformRequire())
  const { ctx, localeNamespaces } = createFakeContext()
  client.apply(ctx)
  const translate = translator(localeNamespaces)

  const memory = fakeSnapshotController({ status: 'ready', doc: { entries: [], stats: { total: 9 }, projectedAt: '', storeReady: true } })
  const markup = render(nodeRequire('react').createElement(client.OverviewPage, { t: translate, memory }))

  assert.match(markup, /9 条/, '记忆指标读宿主投影里的条数')
  // 字体口径：左侧指标名小一号，右侧取值大一号并加粗。
  assert.match(markup, /font-size:13px/, '指标名要小一号')
  // 取值 15 / 标签 13 / 卡片标题 16：层级是"标题 > 取值 > 标签"，眼睛先看到分组名（用户 2026-11-30）。
  assert.match(markup, /font-size:15px;font-weight:600/, '取值要大一号且加粗')
})

test('灵魂页与身份卡页在通道就绪时各自渲染出可编辑的内容（两张卡、两个控制器）', async () => {
  const soulDoc = emptySoul()
  soulDoc.foundation.fields[0].value = '小安'
  soulDoc.foundation.fields[2].value = '温和、直接'
  soulDoc.foundation.initializedAt = '2026-12-01T00:00:00.000Z'
  soulDoc.foundation.sealedAt = '2026-12-01T00:00:00.000Z'
  fillSoulCore(soulDoc)
  soulDoc.sections[0].items = ['先给结论，再给依据']
  withSoulSection(soulDoc, '雷区', ['别拿家人开玩笑'])
  soulDoc.character = {
    derivedAt: '2026-12-01T00:00:00.000Z',
    axes: [
      { key: 'stability', min: 0.35, max: 0.62, value: 0.49, reason: '心里会翻' },
      { key: 'extraversion', min: 0.28, max: 0.52, value: 0.4, reason: '' },
      { key: 'agreeableness', min: 0.55, max: 0.8, value: 0.68, reason: '' },
      { key: 'openness', min: 0.72, max: 0.96, value: 0.84, reason: '' },
    ],
  }
  const identityDoc = emptyIdentity()
  identityDoc.fields[0].value = '小明'
  withIdentitySection(identityDoc, '称呼', ['老板'])
  identityDoc.entries.push({ key: '职业', value: '程序员' })

  const client = (await loadBundle()).factory(createPlatformRequire())
  const { ctx, localeNamespaces } = createFakeContext(createFakeChannel({ soul: soulDoc, identity: identityDoc }).channel)
  client.apply(ctx)

  const dictionary = localeNamespaces[0].dicts.zh
  const translate = (key) => {
    const value = dictionary[key]
    assert.ok(value !== undefined, `字典缺少键：${key}`)
    return value
  }

  // 两张卡两个控制器：各自读自己的命名空间，等就绪后再渲染。
  const fake = createFakeChannel({ soul: soulDoc, identity: identityDoc })
  const soul = new client.SoulWorkbenchController()
  const identity = new client.IdentityWorkbenchController()
  soul.attach(fake.channel)
  identity.attach(fake.channel)
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (soul.getSnapshot().status === 'ready' && identity.getSnapshot().status === 'ready') break
    await settle()
  }
  assert.equal(soul.getSnapshot().status, 'ready', '灵魂卡控制器没在预期时间内读到文档')
  assert.equal(identity.getSnapshot().status, 'ready', '身份卡控制器没在预期时间内读到文档')

  const h = nodeRequire('react').createElement
  const policy = client.policyOf('lab')
  const markup = render(
    h(
      'div',
      null,
      h(client.SoulPage, { t: translate, controller: soul, policy, onBirthday: () => {}, independentJudgment: true }),
      h(client.IdentityCardPage, { t: translate, controller: identity, policy }),
    ),
  )

  // 灵魂页：基本信息 / 底色（已封存）/ 小节 / 性格，各有标题。
  assert.match(markup, /基本信息/)
  assert.match(markup, /底色/)
  assert.match(markup, /已封存/)
  assert.match(markup, /说话风格、行为边界与原话/)
  assert.match(markup, /性格/)
  // 底色的值来自灵魂卡；内容一直在可编辑的多行框里。
  assert.match(markup, /value="小安"/, '默认态就把姓名的值放出来')
  assert.match(markup, /温和、直接/)
  assert.match(markup, /先给结论，再给依据/)
  assert.match(markup, /别拿家人开玩笑/)
  // 身份卡页：固定三项 + 三个小节 + 词条。
  assert.match(markup, /TA 是谁/)
  assert.match(markup, /称呼、关系与注意事项/)
  assert.match(markup, /词条/)
  assert.match(markup, /value="小明"/)
  // 词条：名称是纯文字、值在多行框里（点「改名」才出输入框）。
  assert.match(markup, /data-persona-cell="name"[^>]*>职业/, '词条名称以纯文字呈现')
  assert.match(markup, /程序员/, '词条的值在页面里')
  // 没有改动时两张卡的保存按钮都是禁用的：不给出"点了却什么都不发生"的按钮。
  assert.match(markup, /<button[^>]*disabled[^>]*>保存<\/button>/)
  // 独立判断只报一句开/关，控件在设置页。
  assert.match(markup, /独立判断模式：<strong[^>]*>已开启/, '底色卡标题行要有一句开/关')
  assert.equal(markup.includes('type="checkbox"'), false, '灵魂页不该有独立判断的开关')
})

test('两张卡的保存互相独立：改灵魂卡的草稿只点亮灵魂页的保存键', async () => {
  const soulDoc = emptySoul()
  soulDoc.foundation.fields[2].value = '温和'
  soulDoc.foundation.initializedAt = '2026-12-01T00:00:00.000Z'
  soulDoc.foundation.sealedAt = '2026-12-01T00:00:00.000Z'
  fillSoulCore(soulDoc)
  const identityDoc = emptyIdentity()
  identityDoc.fields[0].value = '小明'

  const client = (await loadBundle()).factory(createPlatformRequire())
  const fake = createFakeChannel({ soul: soulDoc, identity: identityDoc })
  const soul = new client.SoulWorkbenchController()
  const identity = new client.IdentityWorkbenchController()
  soul.attach(fake.channel)
  identity.attach(fake.channel)
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (soul.getSnapshot().status === 'ready' && identity.getSnapshot().status === 'ready') break
    await settle()
  }

  const h = nodeRequire('react').createElement
  const t = (key) => String(key)
  const policy = client.policyOf('standard')
  /** 两张页一起渲染，按"身份卡页注记"把它们切开，分别读自己那个保存键。 */
  const renderBoth = () => {
    const markup = render(
      h(
        'div',
        null,
        h(client.SoulPage, { t, controller: soul, policy }),
        h(client.IdentityCardPage, { t, controller: identity, policy }),
      ),
    )
    const splitAt = markup.indexOf('identity.pageNote')
    const saveDisabled = (part) => {
      const from = part.indexOf('data-persona-action="save"')
      assert.ok(from >= 0, '这一页应当有保存键')
      return part.slice(from, from + 200).includes('disabled')
    }
    return { soulPage: markup.slice(0, splitAt), identityPage: markup.slice(splitAt) }
  }

  const before = renderBoth()
  assert.equal(
    before.soulPage.slice(before.soulPage.indexOf('data-persona-action="save"')).includes('disabled'),
    true,
    '起点：灵魂页没有改动 ⇒ 保存禁用',
  )
  assert.equal(
    before.identityPage.slice(before.identityPage.indexOf('data-persona-action="save"')).includes('disabled'),
    true,
    '起点：身份卡页也没有改动',
  )

  soul.setFieldValue(2, '沉稳')
  const after = renderBoth()
  assert.equal(
    after.soulPage.slice(after.soulPage.indexOf('data-persona-action="save"')).includes('disabled'),
    false,
    '灵魂页：有改动 ⇒ 保存可用',
  )
  assert.equal(
    after.identityPage.slice(after.identityPage.indexOf('data-persona-action="save"')).includes('disabled'),
    true,
    '身份卡页：草稿没动 ⇒ 保存仍禁用（两张卡的脏标记互不相干）',
  )
})

test('年龄：填了出生日期就用它，空着按封存时刻；年月算得对', async () => {
  const client = (await loadBundle()).factory(createPlatformRequire())
  const sealed = '2026-09-23T00:00:00.000Z'
  assert.equal(client.birthDateOf('', sealed), sealed, '空着就按封存时刻')
  assert.equal(client.birthDateOf('   ', sealed), sealed, '空白也算空着')
  assert.equal(client.birthDateOf('2025-06-01', sealed), '2025-06-01', '填了就用填的那天')
  const age = client.ageOf('2025-06-01', new Date('2026-09-23T00:00:00.000Z'))
  assert.deepEqual({ years: age.years, months: age.months }, { years: 1, months: 3 })
  assert.equal(client.ageOf('', new Date()), undefined, '没有封存时刻 = 还没出生')
})

test('年龄：概览页也认出生日期（两页必须是同一份口径，不能一个 0 岁一个 1 岁）', async () => {
  const client = (await loadBundle()).factory(createPlatformRequire())
  const { ctx, localeNamespaces } = createFakeContext()
  client.apply(ctx)
  const translate = translator(localeNamespaces)

  // 封存时刻就是"今天"，所以不填出生日期时年龄应当是 0 天。
  const today = new Date()
  const sealedAt = new Date(today.getTime() - 60_000).toISOString()
  // 概览读的是**灵魂卡**的工作台快照（她叫什么、多大全在她那张卡上）。
  const card = {
    foundation: { fields: [], initializedAt: sealedAt, sealedAt },
    sections: [],
    character: { derivedAt: '', axes: [] },
  }
  const soul = fakeSnapshotController({
    status: 'ready',
    writable: false,
    saving: false,
    savedAt: '',
    issues: [],
    stored: card,
    draft: card,
  })

  const withoutBirthday = render(
    nodeRequire('react').createElement(client.OverviewPage, { t: translate, soul }),
  )
  assert.match(withoutBirthday, /0 天/, '没填出生日期就按封存时刻算（今天封存 = 0 天）')

  // 填一个一年前多的生日：概览必须跟着变。这一条能抓住"概览还在自己按封存时刻算"的回归。
  const withBirthday = render(
    nodeRequire('react').createElement(client.OverviewPage, {
      t: translate,
      soul,
      birthday: '2025-06-01',
    }),
  )
  assert.doesNotMatch(withBirthday, /0 天/, '填了出生日期之后不该再显示 0 天')
  assert.match(withBirthday, /1 岁 /, '按填的那天算（2025-06-01 到今天是 1 岁多）')
})

test('崩溃防线：属性兜底、控制器缺失、文档缺数组 —— 三种情形都不抛', async () => {
  // 2026-09-23 真机事故：我们子树里任何一次渲染抛错，React 18 会卸载**整个根**，
  // 用户看到「点一下会话，侧栏所有会话都不见」。下面逐条钉住"不许抛"的三个入口。
  const descriptor = await loadBundle()
  const plugin = descriptor.factory(createPlatformRequire())

  // ① 完全不传 props（宿主在别的视图里可能这么渲染）：`t` 不是函数时用键名兜底。
  const bare = render(
    nodeRequire('react').createElement(
      plugin.createWorkbenchSeat(
        new plugin.SoulWorkbenchController(),
        new plugin.IdentityWorkbenchController(),
        new plugin.EmotionWorkbenchController(),
        new plugin.MemoryWorkbenchController(),
        new plugin.EvolutionWorkbenchController(),
        new plugin.SettingsWorkbenchController(),
      ),
      {},
    ),
  )
  assert.ok(bare.length > 0, '没有 t 也要渲染出东西，而不是白屏')

  // ② 控制器缺失：渲染中性说明，而不是让 `undefined.xxx` 一路炸。
  const missing = render(nodeRequire('react').createElement(plugin.createWorkbenchSeat(undefined), { t: (key) => key }))
  assert.match(missing, /暂时无法显示/)

  // ②b 只缺情绪/记忆/自进化/设置控制器（两张卡的控制器在场）：旧写法只查人格，于是工作台带着
  //     `undefined` 继续渲染到 `controller.subscribe` 上抛错，被错误边界接住后显示"渲染出错"——
  //     原因说错了，用户照那句话去关人格模块只会更糟（2026-09-26 审计 C1）。
  const partial = render(
    nodeRequire('react').createElement(
      plugin.createWorkbenchSeat(new plugin.SoulWorkbenchController(), new plugin.IdentityWorkbenchController()),
      { t: (key) => key },
    ),
  )
  assert.match(partial, /未完全接上/, '缺情绪/记忆/自进化/设置控制器要说"没接上"，不能说"渲染出错"')

  // ③ 错误边界的语义（SSR 渲染器不走错误边界，所以直接验它的两个约定）：
  //    抛错 → 翻标志位；翻了之后渲染 fallback。componentDidCatch 自己也不许抛。
  assert.deepEqual(plugin.PersonaBoundary.getDerivedStateFromError(new Error('boom')), { failed: true })
  const boundary = new plugin.PersonaBoundary({ fallback: 'FB', children: 'KIDS' })
  assert.equal(boundary.render(), 'KIDS')
  boundary.state = { failed: true }
  assert.equal(boundary.render(), 'FB')
  boundary.componentDidCatch(new Error('boom'), { componentStack: '' })
})

test('宿主返回缺数组的文档时，工作台照样渲染（render 期不许读 undefined 的属性）', async () => {
  const descriptor = await loadBundle()
  const plugin = descriptor.factory(createPlatformRequire())

  // 故意造一份"形状残缺"的命名空间值：灵魂卡没有 sections / character，身份卡没有 entries。
  const channel = {
    describe: async () => ({
      ok: true,
      value: {
        writable: true,
        namespaces: [
          { ns: 'humanity-soul', value: { foundation: { fields: [] }, schemaVersion: 1 }, revision: 1 },
          { ns: 'humanity-identity', value: { fields: [] }, revision: 1 },
        ],
      },
    }),
    replace: async () => ({ ok: false, error: { message: 'unused' } }),
    update: async () => ({ ok: false, error: { message: 'unused' } }),
  }

  const soul = new plugin.SoulWorkbenchController()
  const identity = new plugin.IdentityWorkbenchController()
  soul.attach(channel)
  identity.attach(channel)
  await settle()
  await settle()

  assert.equal(soul.getSnapshot().status, 'ready', '缺数组不该被判成失败')
  assert.equal(identity.getSnapshot().status, 'ready')
  const markup = render(
    nodeRequire('react').createElement(
      plugin.createWorkbenchSeat(
        soul,
        identity,
        new plugin.EmotionWorkbenchController(),
        new plugin.MemoryWorkbenchController(),
        new plugin.EvolutionWorkbenchController(),
        new plugin.SettingsWorkbenchController(),
      ),
      { t: (key) => key },
    ),
  )
  assert.ok(markup.length > 0, '残缺文档也要能渲染出界面，而不是把外壳带崩')
})

test('顶层配置命名空间在宿主与浏览器两侧必须一致（独立判断开关就写在它上面）', async () => {
  const client = await loadBundle().then((descriptor) => descriptor.factory(createPlatformRequire()))
  assert.equal(client.HUMANITY_NAMESPACE, SETTINGS_NAMESPACE, '写错命名空间等于开关点了没反应')
})
/* ---------------------------------------------------------------------------
 * 两张卡的页面：每页一个保存目标、各自底部的添加入口、锁定的项没有动作
 *
 * 判据都在**渲染标记**与真实字典上取证；更细的字段级行为（改名边界、删除二次确认、
 * 只读不画控件）在 `test/client-persona-ui.test.mjs` 与 `test/client-persona.test.mjs` 里。
 * ------------------------------------------------------------------------- */

/** 一份"她已出生 + 有自定义字段和小节"的灵魂卡。 */
function bundleSoul() {
  const soul = emptySoul()
  soul.foundation.fields[0].value = '小安'
  soul.foundation.fields[2].value = '温和、直接'
  soul.foundation.fields.push({ key: '归属地', value: '示例城市', custom: true })
  soul.foundation.initializedAt = '2026-12-01T00:00:00.000Z'
  soul.foundation.sealedAt = '2026-12-01T00:00:00.000Z'
  fillSoulCore(soul)
  soul.sections[0].items = ['先给结论，再给依据']
  withSoulSection(soul, '决定权', ['技术判断我说了算'])
  return soul
}

/** 一份"对方已经填过、带一条词条"的身份卡。 */
function bundleIdentity() {
  const identity = emptyIdentity()
  identity.fields[0].value = '小明'
  withIdentitySection(identity, '称呼', ['老板'])
  identity.entries.push({ key: '职业', value: '程序员' })
  return identity
}

/** 起一对接好假通道、已就绪的控制器，并返回真实字典。 */
async function bootUiCards(options = {}) {
  const client = (await loadBundle()).factory(createPlatformRequire())
  const { ctx, localeNamespaces } = createFakeContext()
  client.apply(ctx)
  const dictionary = localeNamespaces[0].dicts.zh

  const fake = createFakeChannel({
    soul: options.soul ?? bundleSoul(),
    identity: options.identity ?? bundleIdentity(),
  })
  const soul = new client.SoulWorkbenchController()
  const identity = new client.IdentityWorkbenchController()
  soul.attach(fake.channel)
  identity.attach(fake.channel)
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (soul.getSnapshot().status === 'ready' && identity.getSnapshot().status === 'ready') break
    await settle()
  }
  assert.equal(soul.getSnapshot().status, 'ready')
  assert.equal(identity.getSnapshot().status, 'ready')

  /** 真实字典：缺键直接断言失败（字典与代码必须同步）。 */
  const translate = (key, params) => {
    const value = dictionary[key]
    assert.ok(value !== undefined, `字典缺少键：${key}`)
    if (params === undefined) return value
    return Object.entries(params).reduce((text, [name, replacement]) => text.replace(`{${name}}`, replacement), value)
  }
  const h = nodeRequire('react').createElement
  return {
    client,
    soul,
    identity,
    translate,
    renderSoul: (extra = {}) =>
      render(h(client.SoulPage, { t: translate, controller: soul, policy: client.policyOf('standard'), ...extra })),
    renderIdentity: (extra = {}) =>
      render(h(client.IdentityCardPage, { t: translate, controller: identity, policy: client.policyOf('standard'), ...extra })),
  }
}

test('两张卡各有且只有一个保存目标：两页各一个保存键 + 重新加载', async () => {
  const ui = await bootUiCards()

  for (const markup of [ui.renderSoul(), ui.renderIdentity()]) {
    assert.equal(markup.split('data-persona-action="save"').length - 1, 1, '一页只有一个保存目标（一张卡一份数据）')
    assert.match(markup, />保存/, '保存按钮的文案来自字典')
    assert.match(markup, />重新加载/)
  }
  // 底栏只有一个保存按钮：标题行再放一个会让人以为"只保存这一段"。
  assert.equal(ui.renderSoul().split('>保存<').length - 1, 1)
})

test('底部添加入口：灵魂页两个（加字段 / 加小节），身份卡页一个（加词条）', async () => {
  const ui = await bootUiCards()

  const soul = ui.renderSoul()
  assert.equal(soul.split('data-persona-add-open="field"').length - 1, 1)
  assert.equal(soul.split('data-persona-add-open="section"').length - 1, 1)
  assert.match(soul, />添加字段/)
  assert.match(soul, />添加小节/)

  const identity = ui.renderIdentity()
  assert.equal(identity.split('data-persona-add-open="entry"').length - 1, 1)
  assert.match(identity, />添加词条/)
  assert.equal(identity.includes('data-persona-add-open="section"'), false, '身份卡不许新增小节')
})

test('删除的确认带用真实文案点名「删的是哪一项」（不可逆操作要看清楚）', async () => {
  const ui = await bootUiCards()
  ui.soul.requestDelete('section:决定权')
  ui.identity.requestDelete('entry:0')

  assert.match(ui.renderSoul(), /删除「决定权」整项？/, '先问一句再删')
  assert.match(ui.renderIdentity(), /删除「职业」整项？/)
})

test('锁定项没有删除/改名入口，自定义项有（同一份渲染里正反两面同时成立）', async () => {
  const ui = await bootUiCards()
  const soul = ui.renderSoul()
  const identity = ui.renderIdentity()

  // 灵魂侧：两个原生小节锁定；自定义小节两样都有。
  for (const title of ['说话风格', '行为边界', '原话']) {
    assert.equal(soul.includes(`data-persona-action="delete" data-persona-item="section:${title}"`), false)
    assert.equal(soul.includes(`data-persona-action="rename" data-persona-item="section:${title}"`), false)
  }
  assert.match(soul, /data-persona-action="delete" data-persona-item="section:决定权"/)
  assert.match(soul, /data-persona-action="rename" data-persona-item="section:决定权"/)

  // 身份侧：三个小节锁定（连动作格里的动作都没有）；词条可删。
  for (const title of ['称呼', '关系', '注意事项']) {
    assert.equal(identity.includes(`data-persona-action="delete" data-persona-item="section:${title}"`), false)
  }
  assert.match(identity, /data-persona-action="delete" data-persona-item="entry:0"/)
})

test('只读（沉浸）模式：两页都不画输入控件，值以纯文字呈现', async () => {
  const ui = await bootUiCards()
  const immersive = ui.client.policyOf('immersive')
  const h = nodeRequire('react').createElement

  const soul = render(h(ui.client.SoulPage, { t: ui.translate, controller: ui.soul, policy: immersive }))
  const identity = render(h(ui.client.IdentityCardPage, { t: ui.translate, controller: ui.identity, policy: immersive }))

  for (const markup of [soul, identity]) {
    assert.equal(markup.includes('<input'), false)
    assert.equal(markup.includes('<textarea'), false)
  }
  assert.match(soul, />小安</, '名字以纯文字呈现')
  assert.match(identity, />小明</)
})
/* ---------------------------------------------------------------------------
 * 情绪页：磨出来的敏感必须**看得见**
 *
 * 敏感化只在"同一处被反复刺痛"时起作用，单看情绪数值几乎看不出来（最多放大一半）。
 * 值只藏在存储里就等于静默失效：出了问题没人分得清"没被磨到"和"记账坏了"。
 * ------------------------------------------------------------------------- */

/** 装一个情绪文档进控制器，渲染情绪页，返回静态标记。 */
/**
 * 渲染情绪页。
 * @param value - 投影文档。
 * @param mode - 用哪种模式的权限渲染（实验模式会把"敏感倍率"变成可填的输入框）。
 */
async function renderEmotionPage(value, mode = 'standard') {
  const client = (await loadBundle()).factory(createPlatformRequire())
  const { ctx, localeNamespaces } = createFakeContext()
  client.apply(ctx)
  const controller = new client.EmotionWorkbenchController()
  controller.attach({
    describe: async () => ({
      ok: true,
      value: { writable: false, namespaces: [{ ns: 'humanity-emotion', value, revision: 1 }] },
    }),
  })
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (controller.getSnapshot().status === 'ready') break
    await settle()
  }
  assert.equal(controller.getSnapshot().status, 'ready', '情绪页没在预期时间内读到文档')
  return render(
    nodeRequire('react').createElement(client.EmotionPage, {
      t: translator(localeNamespaces),
      controller,
      policy: client.policyOf(mode),
    }),
  )
}

test('情绪页：敏感倍率在标准模式只读、在实验模式变成可填的输入框', async () => {
  const document = {
    charges: [
      {
        kind: 'anger',
        label: '愤怒',
        target: 'user',
        targetLabel: '对对方',
        intensity: 40,
        tier: 'clear',
        cause: '被否定',
        since: '2026-11-29T00:00:00.000Z',
      },
    ],
    sensitivities: [{ kind: 'anger', label: '愤怒', target: 'user', targetLabel: '对对方', level: 0.6, cause: '被否定' }],
    warmth: 40,
    warmthCause: '',
    compositeLabel: '',
    compositeParts: [],
    perceived: '',
    perceivedAt: '',
    energy: 70,
    energyLevel: 'fresh',
    settledAt: '2026-11-29T00:00:00.000Z',
    updatedAt: '2026-11-29T00:00:00.000Z',
    notice: '',
  }

  // 标准模式：只有文字倍率（1 + 0.5×0.6 = 1.30），没有控件。
  const readonly = await renderEmotionPage(document, 'standard')
  assert.match(readonly, /×1\.30/, '倍率要直接写出来')
  assert.equal(readonly.includes('step="0.01"'), false, '标准模式不该给改倍率的输入框')

  // 实验模式：同一处变成输入框（步进 0.01、范围 1–1.5）。
  const editable = await renderEmotionPage(document, 'lab')
  assert.match(editable, /step="0\.01"/, '实验模式下倍率要能直接填')
  assert.match(editable, /min="1"/)
  assert.match(editable, /max="1\.5"/)
})

test('情绪页：八种情绪各一个图，每个图里有三条线（对对方 / 对自己 / 对事）', async () => {
  // 历史点是 24 槽：种类 × 对象。这里只给两个点，够画出线。
  const slot = (kindIndex, targetIndex) => kindIndex * 3 + targetIndex
  const zero = () => new Array(24).fill(0)
  const first = zero()
  const second = zero()
  // joy(0) 对对方：0 → 70（该图应有明显上升）；trust(1) 对事：0 → 49。
  second[slot(0, 0)] = 70
  second[slot(1, 2)] = 49
  const point = (at, values) => ({ at, values })
  const markup = await renderEmotionPage({
    charges: [
      { kind: 'joy', label: '喜悦', target: 'user', targetLabel: '对对方', intensity: 70, tier: 'clear', cause: '', since: '2026-11-29T00:00:00.000Z' },
      { kind: 'trust', label: '信任', target: 'world', targetLabel: '', intensity: 49, tier: 'clear', cause: '', since: '2026-11-29T00:00:00.000Z' },
    ],
    history: {
      points: [
        point('2026-11-29T00:00:00.000Z', first),
        point('2026-11-29T00:30:00.000Z', second),
      ],
    },
    warmth: 50,
    warmthCause: '',
    compositeLabel: '',
    compositeParts: [],
    perceived: '',
    perceivedAt: '',
    energy: 80,
    energyLevel: 'fresh',
    settledAt: '2026-11-29T01:00:00.000Z',
    updatedAt: '2026-11-29T01:00:00.000Z',
    notice: '',
  })

  // 八格 × 三条线 = 24 条折线（同一种情绪冲谁不同，各画各的）。
  const curves = [...markup.matchAll(/<polyline points="([^"]+)"/g)].map((match) => match[1])
  assert.equal(curves.length, 24, `八种 × 三种对象，实际 ${curves.length} 条`)
  // 三种对象三种颜色（图例与线条共用同一套色）。
  for (const color of ['#4a9eff', '#3fb950', '#d29922']) {
    assert.ok(markup.includes(color), `缺少对象的颜色 ${color}`)
  }
  // 反面：八条一模一样的线说明又退回"只按种类记"了。这里只有两条线带值（70 和 49），
  // 其余都是 0，所以不能按"线型数量"判，只能要求"至少出现两种不同的形状"。
  assert.ok(new Set(curves).size >= 2, '不同对象的线不能全一样（那意味着共用了一份数据）')
})

test('情绪页：敏感不再是独立小节，而是每条情绪问号里的倍数与原因', async () => {
  const markup = await renderEmotionPage({
    charges: [
      {
        kind: 'anger',
        label: '愤怒',
        target: 'user',
        targetLabel: '对对方',
        intensity: 62,
        tier: 'clear',
        cause: '被否定',
        since: '2026-11-18T00:00:00.000Z',
      },
    ],
    sensitivities: [
      { kind: 'anger', label: '愤怒', target: 'user', targetLabel: '对对方', level: 0.6, cause: '被否定' },
    ],
    warmth: 40,
    warmthCause: '',
    compositeLabel: '',
    compositeParts: [],
    perceived: '',
    perceivedAt: '',
    energy: 70,
    energyLevel: 'fresh',
    settledAt: '2026-11-18T00:00:00.000Z',
    updatedAt: '2026-11-18T00:00:00.000Z',
    notice: '',
  })

  // 倍率 = 1 + 0.5 × 0.6 = 1.30（与宿主 `sensitivity.ts` 同一个算式）。
  assert.match(markup, /×1\.30/, '问号里要写出放大倍数')
  assert.match(markup, /被否定/, '还要写出是被什么磨出来的')
  // 独立的那一节已经删掉：这条信息只有问号一个出口（理由见页面里 `sensitivityHintOf` 的注释）。
  // 判据用"没有二级以内的内嵌小标题"，而不是搜那几个字 —— 「磨出来的敏感」在算法说明的
  // 问号气泡里仍然会出现（那是口径描述，两回事）。
  assert.doesNotMatch(markup, /<h3/, '敏感不再单独占一节（页面里不应再有内嵌小标题）')
})

test('情绪页：宿主投影里没有 sensitivities 时，问号明说"还没磨出来"（×1.00）', async () => {
  // 加这个字段**之前**的投影里只有 charges / warmth / energy 这些字段。
  const markup = await renderEmotionPage({
    charges: [
      {
        kind: 'anger',
        label: '愤怒',
        target: 'user',
        targetLabel: '对对方',
        intensity: 10,
        tier: 'faint',
        cause: '',
        since: '2026-11-18T00:00:00.000Z',
      },
    ],
    warmth: 50,
    warmthCause: '',
    energy: 80,
    energyLevel: 'fresh',
    settledAt: '2026-11-18T00:00:00.000Z',
    updatedAt: '2026-11-18T00:00:00.000Z',
    notice: '',
  })
  // 没有敏感记录时倍率就是 1.00，界面如实写出来，不装作"有过磨痕"。
  assert.match(markup, /×1\.00/)
})

/* ---------------------------------------------------------------------------
 * 设置页：六栏 + 标题上的开关
 *
 * 用户 2026-11-30 定的分工：前面的页面只查，**设置页只改**；六栏从上到下是
 * 全局 / 人格 / 身份 / 情绪 / 记忆 / 自主，每栏标题自带开关，关掉就收起可设置项。
 * ------------------------------------------------------------------------- */

/** 装一份配置进设置控制器，渲染设置页。 */
async function renderSettingsPage(overrides = {}) {
  const client = (await loadBundle()).factory(createPlatformRequire())
  const { ctx, localeNamespaces } = createFakeContext()
  client.apply(ctx)
  const translate = translator(localeNamespaces)
  const config = {
    ...structuredClone(EXPECTED_DEFAULTS),
    ...overrides,
  }
  const controller = new client.SettingsWorkbenchController()
  controller.attach({
    describe: async () => ({
      ok: true,
      value: { writable: true, namespaces: [{ ns: 'humanity', revision: 1, value: config }] },
    }),
    replace: async () => ({ ok: true, value: { revision: 2 } }),
  })
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (controller.getSnapshot().status === 'ready') break
    await settle()
  }
  assert.equal(controller.getSnapshot().status, 'ready', '设置页没在预期时间内读到配置')
  const react = nodeRequire('react')
  return render(
    react.createElement(client.SettingsPage, {
      t: translate,
      controller,
      policy: client.policyOf('lab'),
    }),
  )
}

test('设置页：五栏从上到下，顺序固定（身份没有单独设置栏，内容在身份卡页）', async () => {
  const markup = await renderSettingsPage()
  const titles = ['全局', '人格', '情绪', '记忆', '自主']
  const positions = titles.map((title) => markup.indexOf(`>${title}`))
  assert.ok(positions.every((at) => at >= 0), `五栏标题都要在：${titles.join(' / ')}`)
  assert.equal(markup.includes('身份相关的东西'), false, '旧的「身份」占位栏已经删掉')
  for (let index = 1; index < positions.length; index += 1) {
    assert.ok(
      positions[index - 1] < positions[index],
      `「${titles[index - 1]}」要排在「${titles[index]}」上面`,
    )
  }
})

test('设置页：参数都收在这里（独立判断从灵魂页搬来，醒来次数/房间从自主页搬来）', async () => {
  const markup = await renderSettingsPage()
  for (const label of ['🧠 独立判断模式', '一天最多醒几次', '房间', '每轮带进对话']) {
    assert.ok(markup.includes(label), `设置页要有「${label}」`)
  }
})

test('设置页：模块开关关掉时，那一栏只留标题（收起可设置项）', async () => {
  const markup = await renderSettingsPage({
    modules: {
      ...structuredClone(EXPECTED_DEFAULTS.modules),
      memory: { ...structuredClone(EXPECTED_DEFAULTS.modules.memory), enabled: false },
    },
  })
  assert.ok(markup.includes('>记忆'), '标题要留着')
  assert.equal(markup.includes('每轮带进对话'), false, '关掉之后不该再渲染它的设置项')
  assert.equal(markup.includes('记忆随时间变淡'), false, '同一栏的其它项也一起收起')
  // 反面：别的栏不受影响（证明收起是"按栏"的，不是整页塌掉）。
  assert.ok(markup.includes('一天最多醒几次'), '自主栏的设置项照旧在')
})

/* ---------------------------------------------------------------------------
 * 记忆页：删得掉
 *
 * 遗忘不等于删除（淡掉的记录还在），所以"删"这件事只能由用户在门口明确要求。
 * 这里钉两件事：① 每条都有入口，秘密那条同时还有"我要看"；
 * ② 点"删掉"之后**只写命令**，真正动手的是宿主（客户端没有删除权）。
 * ------------------------------------------------------------------------- */

/** 装一份记忆文档进控制器，渲染记忆页；同时记下所有写回，供"只写命令"的断言使用。 */
async function renderMemoryPage(value) {
  const client = (await loadBundle()).factory(createPlatformRequire())
  const { ctx, localeNamespaces } = createFakeContext()
  client.apply(ctx)
  const controller = new client.MemoryWorkbenchController()
  const written = []
  controller.attach({
    describe: async () => ({
      ok: true,
      value: { writable: true, namespaces: [{ ns: 'humanity-memory', value, revision: 1 }] },
    }),
    replace: async (ns, section, revision) => {
      written.push({ ns, section, revision })
      return { ok: true, value: { revision: 2 } }
    },
  })
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (controller.getSnapshot().status === 'ready') break
    await settle()
  }
  assert.equal(controller.getSnapshot().status, 'ready', '记忆页没在预期时间内读到文档')
  return {
    // 标准模式：删除与解锁入口都在（沉浸模式下它们根本不渲染，见 client-mode.test.mjs）。
    markup: render(
      nodeRequire('react').createElement(client.MemoryPage, {
        t: translator(localeNamespaces),
        controller,
        policy: client.policyOf('standard'),
      }),
    ),
    controller,
    written,
  }
}

/** 两条记忆：一条普通的、一条秘密（代价高于门槛）。 */
function memoryDocumentWith(entries) {
  return {
    entries,
    stats: { total: entries.length, episode: entries.length, period: 0, chapter: 0, recalled: 0 },
    projectedAt: '2026-11-22T00:00:00.000Z',
    storeReady: true,
    request: { op: '', id: '' },
    notice: '',
  }
}

test('记忆页：每条都带「删掉」，秘密那条同时带「我要看」', async () => {
  const { markup } = await renderMemoryPage(
    memoryDocumentWith([
      {
        id: 'a',
        what: '一件普通的事',
        when: '2026-11-21T00:00:00.000Z',
        about: 'user',
        certain: 'told',
        feltKind: '',
        feltIntensity: 0,
        strength: 0.6,
        recalled: 1,
        cost: 0.1,
        costWhy: '',
        tier: 'episode',
        createdAt: '2026-11-21T00:00:00.000Z',
      },
      {
        id: 'b',
        what: '不想说的事',
        when: '2026-11-21T00:00:00.000Z',
        about: 'self',
        certain: 'witnessed',
        feltKind: 'fear',
        feltIntensity: 45,
        strength: 0.5,
        recalled: 0,
        cost: 0.9,
        costWhy: '',
        tier: 'episode',
        createdAt: '2026-11-21T00:00:00.000Z',
      },
    ]),
  )
  assert.equal((markup.match(/删掉/g) ?? []).length >= 2, true, '两条各有一个删除入口')
  assert.match(markup, /我要看/, '秘密那条还有解锁入口')
})

test('记忆页：点「删掉」只写命令，不在这里动手（执行权在宿主）', async () => {
  const { controller, written } = await renderMemoryPage(
    memoryDocumentWith([
      {
        id: 'a',
        what: '一件普通的事',
        when: '2026-11-21T00:00:00.000Z',
        about: 'user',
        certain: 'told',
        feltKind: '',
        feltIntensity: 0,
        strength: 0.6,
        recalled: 0,
        cost: 0.1,
        costWhy: '',
        tier: 'episode',
        createdAt: '2026-11-21T00:00:00.000Z',
      },
    ]),
  )

  assert.equal(await controller.remove('a'), true)
  assert.equal(written.length, 1, '只写一次')
  assert.equal(written[0].ns, 'humanity-memory')
  // `value` 是命令载荷：删除与解锁用不到它（空串），实验模式写强度时才用。
  assert.deepEqual(written[0].section.request, { op: 'delete', id: 'a', value: '' })
  assert.equal(controller.getSnapshot().doc.entries.length, 1, '命令送出去了，界面上的条目还在（等宿主真删完再重读）')
})

test('记忆页：显示「上一次TA想起的」，秘密那条只说不想说', async () => {
  const document = memoryDocumentWith([
    {
      id: 'a',
      what: '一件普通的事',
      when: '2026-11-21T00:00:00.000Z',
      about: 'user',
      certain: 'told',
      feltKind: '',
      feltIntensity: 0,
      strength: 0.6,
      recalled: 1,
      cost: 0.1,
      costWhy: '',
      tier: 'episode',
      covers: 0,
      createdAt: '2026-11-21T00:00:00.000Z',
    },
  ])
  document.lastRecall = {
    at: '2026-11-22T04:00:00.000Z',
    cue: '你还记得那天吗',
    items: [
      { what: '一件普通的事', match: 'high', withheld: false },
      { what: '', match: 'mid', withheld: true },
    ],
  }

  const { markup } = await renderMemoryPage(document)
  assert.match(markup, /上一次TA想起的/)
  assert.match(markup, /你还记得那天吗/)
  assert.match(markup, /很相关/)
  assert.match(markup, /（有一条TA不想说）/)
  assert.equal(markup.includes('那件我一直没说的事'), false, '秘密的正文不许从这块窗里出去')
})

test('记忆页：每条显示「当时的感受」，用人话而不是种类代码', async () => {
  const { markup } = await renderMemoryPage(
    memoryDocumentWith([
      {
        id: 'a',
        what: '那件事',
        when: '2026-11-21T00:00:00.000Z',
        about: 'self',
        certain: 'witnessed',
        feltKind: 'fear',
        feltLabel: '害怕',
        feltIntensity: 45,
        strength: 0.7,
        recalled: 0,
        cost: 0.1,
        costWhy: '',
        tier: 'episode',
        covers: 0,
        createdAt: '2026-11-21T00:00:00.000Z',
      },
    ]),
  )
  assert.match(markup, /当时：害怕/)
  assert.equal(markup.includes('fear'), false, '种类代码不该出现在界面上')
})


test('记忆页：休眠时说"人格未封存"，不说"还没有记下什么"', async () => {
  const document = memoryDocumentWith([])
  document.dormant = true
  const { markup } = await renderMemoryPage(document)
  assert.match(markup, /人格未封存/)
  assert.equal(markup.includes('还没有记下什么'), false, '休眠不是"没记"，是"还没开始"')
})

test('记忆命令：版本号撞车时自己重读再写，不把整页打成"读不到"', async () => {
  // 2026-11-23 真机：用户点"我要看"时页面里的版本号已经旧了（对话在中间更新过投影），
  // 宿主拒绝写入，整页变成「修订号对不上」。命令是"此刻的意图"，应该重读再试，而不是让用户重开。
  const client = await loadBundle().then((descriptor) => descriptor.factory(createPlatformRequire()))
  const namespace = 'humanity-memory'
  let revision = 1
  let document = {
    entries: [],
    stats: { total: 0, episode: 0, period: 0, chapter: 0, recalled: 0 },
    projectedAt: '',
    storeReady: true,
    dormant: false,
    request: { op: '', id: '' },
    notice: '',
    lastRecall: { at: '', cue: '', items: [] },
  }
  let race = true
  const channel = {
    async describe() {
      return { ok: true, value: { writable: true, namespaces: [{ ns: namespace, value: document, revision }] } }
    },
    async replace(ns, section, expected) {
      // 模拟"点下去的同一刻，对话又更新了一次投影"。
      if (race) {
        race = false
        revision += 1
      }
      if (expected !== revision) {
        return { ok: false, error: { message: `humanity-memory 的修订号对不上（读到 ${expected}，当前 ${revision}），请重读后再写` } }
      }
      document = section
      revision += 1
      return { ok: true, value: { ns, value: document, revision } }
    },
  }

  const controller = new client.MemoryWorkbenchController()
  controller.attach(channel)
  await settle()

  const ok = await controller.reveal('mem-1')
  assert.equal(ok, true, '撞一次版本号之后要能自己写进去')
  assert.notEqual(controller.getSnapshot().status, 'failed', '一次点击不该把整页打成失败')
  assert.deepEqual(document.request, { op: 'reveal', id: 'mem-1', value: '' })
})
