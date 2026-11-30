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
import { PERSONA_ISSUE_CODES } from '../lib/persona/constants.js'
import { PERSONA_NAMESPACE } from '../lib/persona/section.js'
import { EXPECTED_DEFAULTS } from './helpers/expected-defaults.mjs'
import { SETTINGS_NAMESPACE } from '../lib/settings.js'
import { CARD_SKELETON, countHints, visibleText } from './helpers/markup.mjs'
import { createFakeChannel, emptyPersona, withSection } from './helpers/persona-fake.mjs'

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
function createFakeContext(channel = createFakeChannel(emptyPersona()).channel) {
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
  assert.deepEqual(injected, [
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
  for (const code of PERSONA_ISSUE_CODES) {
    const key = `persona.issue.${code}`
    assert.ok(zh[key] !== undefined, `中文字典缺少 ${key}`)
    assert.ok(en[key] !== undefined, `英文字典缺少 ${key}`)
  }
})

test('人格命名空间在宿主与浏览器两侧必须一致（写错了就是读不到数据）', async () => {
  const client = await loadBundle().then((descriptor) => descriptor.factory(createPlatformRequire()))
  assert.equal(client.PERSONA_NAMESPACE, PERSONA_NAMESPACE)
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
  for (const label of ['她是谁', '她此刻', '她的动向', '她的积累']) {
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

test('灵魂页与身份卡页在通道就绪时渲染出可编辑的底色、性格与信息', async () => {
  const document = emptyPersona()
  document.identityCard.fields[0].value = '小安'
  document.identityCard.initializedAt = '2026-09-23T00:00:00.000Z'
  document.identityCard.sealedAt = '2026-09-23T00:00:00.000Z'
  document.mutableLayer.sections[1].items = ['先给结论，再给依据']

  const client = (await loadBundle()).factory(createPlatformRequire())
  const { ctx, localeNamespaces } = createFakeContext(createFakeChannel(document).channel)
  client.apply(ctx)

  const dictionary = localeNamespaces[0].dicts.zh
  const translate = (key) => {
    const value = dictionary[key]
    assert.ok(value !== undefined, `字典缺少键：${key}`)
    return value
  }

  // 两个页面读同一份文档：单独起一个控制器，等它就绪后再渲染。
  const controller = new client.PersonaWorkbenchController()
  controller.attach(createFakeChannel(document).channel)
  for (let attempt = 0; attempt < 20 && controller.getSnapshot().status !== 'ready'; attempt += 1) await settle()
  assert.equal(controller.getSnapshot().status, 'ready', '控制器没在预期时间内读到文档')

  const h = nodeRequire('react').createElement
  const policy = client.policyOf('lab')
  const markup = render(
    h(
      'div',
      null,
      h(client.SoulPage, { t: translate, controller, policy }),
      h(client.IdentityCardPage, { t: translate, controller, policy }),
    ),
  )

  // 底色与信息是**两张独立卡片**，分属两页，各自有标题。
  assert.match(markup, /你的底色/)
  assert.match(markup, /你的信息/)
  assert.match(markup, /已封存/)
  // 底色的值来自宿主文档。内容是**一直可编辑的输入框**，名称才是纯文字 —— 值出现在 `value="…"` 里。
  assert.match(markup, /value="小安"/, '默认态就把内容放在输入框里')
  // 信息按小标题铺开，内容在**默认可编辑**的多行框里。
  assert.match(markup, /先给结论，再给依据/)
  assert.match(markup, /保存/)
  // 没有改动时保存按钮必须是禁用的：不给出"点了却什么都不发生"的按钮。
  assert.match(markup, /<button[^>]*disabled[^>]*>保存<\/button>/)
  // 年龄：从封存那一刻算起，出现在灵魂页。
  assert.match(markup, /基本信息/)

  // 独立判断：**控件已经搬到设置页**（2026-11-30：前面的页面只查、设置页才改）。
  // 灵魂页只在底色卡片的标题行**靠右**报一句开/关 —— 判据跟着搬家，并留一条反面防止控件被加回来。
  assert.match(markup, /独立判断模式：<strong[^>]*>已开启/, '标题行右侧要有一句开/关')
  assert.equal(markup.includes('type="checkbox"'), false, '灵魂页不该再有独立判断的开关')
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
  const card = {
    identityCard: { fields: [], initializedAt: sealedAt, sealedAt },
    mutableLayer: { sections: [] },
    character: { derivedAt: '', axes: [] },
  }
  const persona = fakeSnapshotController({
    status: 'ready',
    writable: false,
    saving: false,
    savedAt: '',
    issues: [],
    independentJudgment: true,
    independentJudgmentSaving: false,
    stored: card,
    draft: card,
  })

  const withoutBirthday = render(
    nodeRequire('react').createElement(client.OverviewPage, { t: translate, persona }),
  )
  assert.match(withoutBirthday, /0 天/, '没填出生日期就按封存时刻算（今天封存 = 0 天）')

  // 填一个一年前多的生日：概览必须跟着变。这一条能抓住"概览还在自己按封存时刻算"的回归。
  const withBirthday = render(
    nodeRequire('react').createElement(client.OverviewPage, {
      t: translate,
      persona,
      birthday: '2025-06-01',
    }),
  )
  assert.doesNotMatch(withBirthday, /0 天/, '填了出生日期之后不该再显示 0 天')
  assert.match(withBirthday, /1 岁 /, '按填的那天算（2025-06-01 到今天是 1 岁多）')
})

test('灵魂页分三部分：基本信息（固定）→ 底色（可增长）→ 性格', async () => {
  const { client, controller } = await bootUiPersona()
  const markup = await renderPersona(client, controller)

  // 三块的标题在假字典下是键名（`renderPersona` 的 `t` 只回键名）。
  const basicAt = markup.indexOf('soul.fixedInfo.title')
  const cardAt = markup.indexOf('persona.identityCard')
  const characterAt = markup.indexOf('persona.characterCard')
  assert.ok(basicAt >= 0, '第一部分要在')
  assert.ok(cardAt > basicAt, '第二部分排在基本信息之后')
  assert.ok(characterAt > cardAt, '第三部分排在底色之后')

  // 固定四项都在第一部分。这里用**字典键名**断言：`renderPersona` 的 `t` 只回键名
  // （这一组判据看的是结构，不是文案；文案由字典测试单独钉）。
  const basicBlock = markup.slice(basicAt, cardAt)
  for (const key of ['overview.name', 'overview.gender', 'soul.language', 'soul.birthday']) {
    assert.ok(basicBlock.includes(`>${key}<`), `基本信息里要有「${key}」这一项`)
  }
  // 生日用的是**自绘日历**（`DateField`）：浏览器原生日期面板改不了样式，暗色页面上会蹦白框。
  // 服务端渲染只出输入框；月历要点开才渲染，所以这里只能钉住输入框本身。
  // 生日是「长得像输入框的按钮」（`DateField`）：不接收手打，点开才是自绘月历。
  // 服务端渲染只出那个按钮，所以这里钉住它的无障碍名与空值提示。
  assert.match(basicBlock, /aria-label="soul\.birthday"/, '生日要有触发按钮')
  assert.match(basicBlock, /YYYY\/MM\/DD/, '空值时显示日期格式提示')
  assert.equal(basicBlock.includes('type="date"'), false, '不再用浏览器原生日期面板')
  assert.equal(basicBlock.includes('type="date"'), false, '不再用浏览器原生日期面板')

  // 反面：底色的列表里**不该再出现**那三项（否则就是同一项渲染了两遍）。
  const listAt = markup.indexOf('data-persona-list="identity"')
  assert.ok(listAt > 0, '底色的列表要在')
  for (const key of ['overview.name', 'overview.gender', 'soul.language']) {
    assert.equal(markup.slice(listAt).includes(`>${key}<`), false, `「${key}」不该再出现在底色列表里`)
  }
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
        new plugin.PersonaWorkbenchController(),
        new plugin.EmotionWorkbenchController(),
        new plugin.MemoryWorkbenchController(),
        new plugin.EvolutionWorkbenchController(),
      ),
      {},
    ),
  )
  assert.ok(bare.length > 0, '没有 t 也要渲染出东西，而不是白屏')

  // ② 控制器缺失：渲染中性说明，而不是让 `undefined.xxx` 一路炸。
  const missing = render(nodeRequire('react').createElement(plugin.createWorkbenchSeat(undefined), { t: (key) => key }))
  assert.match(missing, /暂时无法显示/)

  // ②b 只缺情绪/记忆/自进化控制器（人格那一个在场）：旧写法只查人格，于是工作台带着 `undefined`
  //     继续渲染到 `controller.subscribe` 上抛错，被错误边界接住后显示"渲染出错"——
  //     原因说错了，用户照那句话去关人格模块只会更糟（2026-09-26 审计 C1）。
  const partial = render(
    nodeRequire('react').createElement(
      plugin.createWorkbenchSeat(new plugin.PersonaWorkbenchController(), undefined, undefined, undefined),
      { t: (key) => key },
    ),
  )
  assert.match(partial, /未完全接上/, '缺情绪/记忆/自进化控制器要说"没接上"，不能说"渲染出错"')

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

  // 故意造一份"形状残缺"的命名空间值：没有 sections / userDefined。
  const broken = { identityCard: { fields: [] }, mutableLayer: {}, schemaVersion: 1 }
  const channel = {
    describe: async () => ({
      ok: true,
      value: { writable: true, namespaces: [{ ns: 'humanity-persona', value: broken, revision: 1 }] },
    }),
    replace: async () => ({ ok: false, error: { message: 'unused' } }),
    update: async () => ({ ok: false, error: { message: 'unused' } }),
  }

  const controller = new plugin.PersonaWorkbenchController()
  controller.attach(channel)
  await settle()

  assert.equal(controller.getSnapshot().status, 'ready', '缺数组不该被判成失败')
  const markup = render(
    nodeRequire('react').createElement(
      plugin.createWorkbenchSeat(
        controller,
        new plugin.EmotionWorkbenchController(),
        new plugin.MemoryWorkbenchController(),
        new plugin.EvolutionWorkbenchController(),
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
 * 0.1.13 人格页交互改造（用户 2026-10-09）：默认无输入框 / 项名下删除 / 底部添加
 *
 * 这几条都在**渲染标记**上取证（判据 V5 / V3① / V6 的界面半边）；"真删"与"宿主拒绝"
 * 在 `test/client-persona-ui.test.mjs` 用注入/投影读数另外取证。
 * ------------------------------------------------------------------------- */

/** 一份有"可删的东西"的文档：自定义字段 + 自定义小节 + 用户定义一条。 */
function uiPersona() {
  const document = emptyPersona()
  document.identityCard.fields[0].value = '小安'
  document.identityCard.fields.push({ key: '归属地', value: '示例城市', custom: true })
  document.identityCard.initializedAt = '2026-09-23T00:00:00.000Z'
  document.identityCard.sealedAt = '2026-09-23T00:00:00.000Z'
  document.mutableLayer.sections[0].items = ['老板']
  // 0.1.14：「经验教训」不再是原生项 —— 夹具显式当自定义项加进来（与工作台"添加小节"同语义）。
  withSection(document, '经验教训', ['别在深夜做决定'])
  document.mutableLayer.sections.push({ title: '决定权', items: ['技术判断我说了算'] })
  document.mutableLayer.userDefined.push({ key: '咖啡', value: '不加糖' })
  return document
}

/** 起一个装好文档的人格控制器（工作台默认页签就是人格页）。 */
async function bootUiPersona(document = uiPersona()) {
  const client = (await loadBundle()).factory(createPlatformRequire())
  const controller = new client.PersonaWorkbenchController()
  controller.attach(createFakeChannel(document).channel)
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (controller.getSnapshot().status === 'ready') break
    await settle()
  }
  assert.equal(controller.getSnapshot().status, 'ready', '控制器没在预期时间内读到文档')
  return { client, controller }
}

/**
 * 渲染人格工作台的两个页面（灵魂 + 身份卡），返回静态标记。
 *
 * 为什么是两页一起渲染：0.10 把"她是谁"（底色、性格）与"怎么和她相处"（信息）拆到了两页，
 * 而这一组断言关心的是**字段的布局形态**（三栏、名称区无输入框、动作并排），不关心它在哪一页。
 * 合成一次渲染，判据继续有效。
 *
 * 权限用 `lab`：那是最开放的一档，所有编辑入口都在——这些判据要检查的正是入口在不在。
 * 沉浸模式的"入口消失"由 `client-mode.test.mjs` 单独钉。
 */
async function renderPersona(client, controller) {
  const h = nodeRequire('react').createElement
  const t = (key) => key
  const policy = client.policyOf('lab')
  return render(
    h(
      'div',
      null,
      // `onBirthday` 给一个空操作：给了它才会渲染出日期输入（不给就是只读文字）。
      h(client.SoulPage, { t, controller, policy, onBirthday: () => {} }),
      h(client.IdentityCardPage, { t, controller, policy }),
    ),
  )
}

/** 数一数标记里的**文本输入控件**（复选框不算：底色顶部那个独立判断开关是 checkbox，不是输入框）。 */
const textInputCount = (markup) => (markup.split('<input').length - 1) - (markup.split('type="checkbox"').length - 1)

/** 找一个标记片段的**位置**；找不到直接断言失败（免得 indexOf 的 -1 让顺序断言静默通过）。 */
function at(markup, needle) {
  const index = markup.indexOf(needle)
  assert.ok(index >= 0, `渲染标记里找不到：${needle}`)
  return index
}

/** 某一项**名称区**的标记区间：从项块起点到内容区起点（`data-persona-content`）。 */
function nameRegion(markup, itemId) {
  const start = at(markup, `data-persona-item="${itemId}"`)
  const end = at(markup, `data-persona-content="${itemId}"`)
  assert.ok(start < end, `${itemId} 的内容区应当在名称区之后`)
  return markup.slice(start, end)
}

/** 某一项**内容区**的标记区间：从内容控件那层 `<span>` 开始（到页面结尾，断言只看开头）。 */
function contentRegion(markup, itemId) {
  const marker = at(markup, `data-persona-content="${itemId}"`)
  const start = markup.lastIndexOf('<span', marker)
  assert.ok(start >= 0, `${itemId} 的内容控件应当包在一层 span 里`)
  return markup.slice(start)
}

/* ---------------------------------------------------------------------------
 * 真机修复（0.1.13 装上后用户截图）：V14 按钮并排 / V15 输入框可读
 *
 * 这两条判据都写成**可机械复核的判据函数** + **阴性对照**：
 * 判据函数先在同一次真实渲染上判"成立"，再拿"修复前的标记"判"不成立" ——
 * 这样它就不是恒真的（防"我觉得更好看"）。
 * ------------------------------------------------------------------------- */

/** 取某个标记所在**开标签**的整段（含 style）。 */
function openTagOf(markup, marker) {
  const at = markup.indexOf(marker)
  if (at < 0) return ''
  return markup.slice(markup.lastIndexOf('<', at), markup.indexOf('>', at) + 1)
}

/**
 * **V14 判据**：某一项的「改名」「删除」是否在**同一个横向容器**里。
 *
 * 成立条件（两条缺一不可）：① 有 `data-persona-actions=<项 id>` 这一格，且它的样式是**横向**
 * （`display:flex` + `flex-direction:row`，不是 column）；② 这一格里同时有改名与删除两个标记。
 *
 * ⚠️ 0.1.13 追加 5 改成三栏后，动作格从"名字下面"搬到了**第三栏**（内容格右边），
 * 所以区间是**从动作格起、到下一个项的项名格止**（旧写法切到 `data-persona-content` 已经切到前面去了）。
 * @param markup - 渲染标记。
 * @param itemId - 项 id。
 * @returns 并排成立时为 true。
 */
function actionsShareRow(markup, itemId) {
  const rowAt = markup.indexOf(`data-persona-actions="${itemId}"`)
  if (rowAt < 0) return false
  const tag = openTagOf(markup, `data-persona-actions="${itemId}"`)
  if (!/display:flex/.test(tag) || !/flex-direction:row/.test(tag) || /flex-direction:column/.test(tag)) return false
  const next = markup.indexOf('data-persona-cell="name"', rowAt + 1)
  const cell = markup.slice(rowAt, next < 0 ? undefined : next)
  return cell.includes('data-persona-action="rename"') && cell.includes('data-persona-action="delete"')
}

/**
 * **V15 判据**：内容那层包装**是否真的会把控件拉满**整列宽。
 *
 * 为什么这么判：真机缺陷的根因是"包装层不会拉伸子元素"——原语 `Input` 的外层是
 * `inline-flex`（收缩到内容宽），而 0.1.13 给它套了一层 `display:block` 包装 ⇒ 输入框只剩
 * ≈135px（用户截图里"姓名只剩前半"就是这么来的）。所以判据是**包装层必须是纵向 flex**
 * （`align-items: stretch` 会把子项横向拉满），**或者**控件自带 `width:100%`（`<textarea>` 就是这种）。
 * ⚠️ **只加 `width:100%` 到 block 包装上不算数** —— 那正是修复前的形状（阴性对照钉这一点）。
 * @param markup - 渲染标记。
 * @param itemId - 项 id。
 * @returns 控件会被拉满时为 true。
 */
function contentStretchesControl(markup, itemId) {
  const markerAt = markup.indexOf(`data-persona-content="${itemId}"`)
  if (markerAt < 0) return false
  const tag = openTagOf(markup, `data-persona-content="${itemId}"`)
  const flexColumn = /display:flex/.test(tag) && /flex-direction:column/.test(tag)
  // 控件必须是这层的**直接子元素**（否则拉伸到的是别的层，控件照样窄）。
  const control = markup.slice(markup.indexOf('>', markerAt) + 1, markup.indexOf('>', markerAt) + 200)
  const directChild = /^<(input|textarea|span)/.test(control)
  const ownWidth = /^<(input|textarea)[^>]*style="[^"]*width:100%/.test(control)
  return directChild && (flexColumn || ownWidth)
}

/** 修复前的形状（0.1.13 首版/返工的标记）：`display:block` 包装 + 裸 `<input>`，按钮上下堆叠。 */
const OLD_IDENTITY_ROW = [
  '<div style="margin-bottom:8px" data-persona-item="identity:4">',
  '<div style="display:grid;grid-template-columns:minmax(96px, 160px) minmax(0, 1fr);align-items:start;gap:12px">',
  '<div style="display:flex;flex-direction:column;align-items:flex-start;gap:4px">',
  '<span style="font-size:13px">原型</span>',
  '<span data-persona-action="rename" data-persona-item="identity:4"><button>改名</button></span>',
  '<span data-persona-action="delete" data-persona-item="identity:4"><button>删除</button></span>',
  '</div>',
  '<span data-persona-content="identity:4" data-persona-editor="value" style="display:block;min-width:0">',
  '<input value="DeepSeek（用户主动提供）"/>',
  '</span></div></div>',
].join('')

/** 三栏改造**之前**的动作格形状（真机截图那一版）：有 `data-persona-actions`，但是**纵向**容器。 */
const OLD_STACKED_ACTIONS = [
  '<div style="margin-bottom:8px" data-persona-item="identity:4">',
  '<div style="display:grid;grid-template-columns:minmax(96px, 160px) minmax(0, 1fr);align-items:start;gap:12px">',
  '<div style="display:flex;flex-direction:column;align-items:flex-start;gap:4px">',
  '<span style="font-size:13px">原型</span>',
  '<div style="display:flex;flex-direction:column;align-items:flex-start;gap:4px" data-persona-actions="identity:4">',
  '<span data-persona-action="rename" data-persona-item="identity:4"><button>改名</button></span>',
  '<span data-persona-action="delete" data-persona-item="identity:4"><button>删除</button></span>',
  '</div></div>',
  '<span data-persona-content="identity:4" data-persona-editor="value" style="display:flex;flex-direction:column">',
  '<input value="x"/></span></div>',
].join('')

test('V14 判据本身不是恒真的（阴性对照）：旧形状必须判"不并排"', () => {
  assert.equal(actionsShareRow(OLD_IDENTITY_ROW, 'identity:4'), false, '没有动作格时判据必须为假')
  assert.equal(
    actionsShareRow(OLD_STACKED_ACTIONS, 'identity:4'),
    false,
    '动作格是**纵向**容器（真机截图那一版）时判据必须为假',
  )
  assert.equal(contentStretchesControl(OLD_IDENTITY_ROW, 'identity:4'), false, 'block 包装 + 裸 input 必须判"不会拉满"')
  // 只把宽度补上（`display:block;width:100%`）**仍然**不算修好：外层 inline-flex 依旧收缩。
  const widthOnly = OLD_IDENTITY_ROW.replace('style="display:block;min-width:0"', 'style="display:block;width:100%;min-width:0"')
  assert.equal(contentStretchesControl(widthOnly, 'identity:4'), false, '只加 width:100% 到 block 包装上骗不过判据')
  // 把包装改成纵向 flex 之后，同一个判据才为真 —— 说明它辨的是"会不会拉伸"，不是"有没有写 width"。
  const flexFixed = OLD_IDENTITY_ROW.replace('style="display:block;min-width:0"', 'style="display:flex;flex-direction:column;width:100%;min-width:0"')
  assert.equal(contentStretchesControl(flexFixed, 'identity:4'), true)
})

test('V14 正面：同一项的「改名」「删除」在**同一行**（动作格里左右并排）', async () => {
  const { client, controller } = await bootUiPersona()
  const markup = await renderPersona(client, controller)

  // 两个自定义项：两个动作都在，且同属一个横向容器。
  for (const id of ['identity:4', 'section:决定权']) {
    assert.equal(actionsShareRow(markup, id), true, `${id} 的「改名」「删除」应当并排`)
  }
  // 横向容器的样式读数（人工可核对）：横向 + 不换行。
  const rowTag = openTagOf(markup, 'data-persona-actions="section:决定权"')
  assert.match(rowTag, /display:flex/)
  assert.match(rowTag, /flex-direction:row/)
  assert.match(rowTag, /flex-wrap:nowrap/)
  assert.equal(rowTag.includes('flex-direction:column'), false, '不能是纵向容器')

  // ⚠️ 0.1.14：已经没有"可删但不可改名"的项了 —— 自定义项两个动作都有（上面已验），
  // 原生项两个都没有（下面验）。旧用例里那半段（拿「经验教训」当"标准小节"）随产品决定删除。
  // 锁定项（两个动作都没有）：动作格作为**空占位**仍然在（三栏结构要一致），但里面没有任何动作。
  for (const id of ['identity:2', 'section:对TA的称呼']) {
    const at = markup.indexOf(`data-persona-actions="${id}"`)
    assert.ok(at >= 0, `${id} 应当有空的动作格占位（三栏结构一致）`)
    const cell = markup.slice(at, markup.indexOf('data-persona-cell="name"', at + 1))
    assert.equal(cell.includes('data-persona-action='), false, `${id} 的动作格必须是空的`)
  }
})

test('V15 正面：底色的输入框**会被拉满整列**（长值可读，不再只剩前半）', async () => {
  // 夹具用长值形态：姓名「本名：「示例」；别名…」与人格偏好那句（要测的是长度与可读性）。
  const document = uiPersona()
  document.identityCard.fields[0].value = '本名：「示例」；别名：「例子」或「例」'
  document.identityCard.fields[2].value = '示例偏好项；示例标注！'
  const { client, controller } = await bootUiPersona(document)
  const markup = await renderPersona(client, controller)

  // ① 值本身完整可达（必要条件；真正的病根在宽度上，所以下面还有 ②）。
  assert.match(markup, /value="本名：「示例」；别名：「例子」或「例」"/, '姓名长值完整在 value 里')
  // 0.10.16 起底色的值是多行框，长值以**子节点**形式渲染（不是 `value` 属性）。
  assert.match(contentRegion(markup, 'identity:2'), /示例偏好项；示例标注！/, '人格偏好长值完整可读')

  // ② 控件会被拉满：底色值 / 用户定义值都走 `editorCell`，信息多行框自带 width:100%。
  for (const id of ['identity:2', 'identity:2', 'identity:4', 'section:决定权', 'section:经验教训']) {
    assert.equal(contentStretchesControl(markup, id), true, `${id} 的控件应当被包装层拉满整列`)
  }
  // ③ 包装层样式读数（人工可核对），以及多行框仍然自带宽度。
  const tag = openTagOf(markup, 'data-persona-content="identity:2"')
  assert.match(tag, /display:flex/)
  assert.match(tag, /flex-direction:column/)
  assert.match(tag, /width:100%/)
  assert.match(contentRegion(markup, 'section:经验教训'), /<textarea[^>]*width:100%/, '多行框照旧自带宽度')

  // ④ 改名与底部添加表单的输入框走的是同一层包装 —— 一起被修好。
  controller.beginRename('section:决定权')
  const renaming = await renderPersona(client, controller)
  assert.equal(contentStretchesControl(renaming, 'section:决定权'), true)
  assert.match(openTagOf(renaming, 'data-persona-editor="rename"'), /flex-direction:column/)
  controller.cancelRename()
  controller.openAdd('identity')
  const adding = await renderPersona(client, controller)
  for (const marker of ['data-persona-editor="add-name"', 'data-persona-editor="add-value"']) {
    assert.match(openTagOf(adding, marker), /display:flex/)
    assert.match(openTagOf(adding, marker), /flex-direction:column/)
  }
})

test('V16 回归口径：默认态名称区仍无输入框、内容区仍是输入框（真机修复没把 V5/V12 改回去）', async () => {
  const { client, controller } = await bootUiPersona()
  const markup = await renderPersona(client, controller)

  const ids = ['identity:2', 'identity:4', 'section:决定权', 'section:对TA的称呼', 'section:经验教训', 'section:决定权']
  for (const id of ids) {
    const region = nameRegion(markup, id)
    assert.equal(region.includes('<input'), false, `${id} 的名称区仍不许有输入框`)
    assert.equal(region.includes('<textarea'), false, `${id} 的名称区仍不许有多行框`)
  }
  for (const id of ['identity:2', 'identity:4']) {
    assert.match(contentRegion(markup, id), /^<span data-persona-content="[^"]+" data-persona-editor="value"[^>]*><(?:input|textarea)/)
  }
  assert.match(contentRegion(markup, 'section:经验教训'), /^<span data-persona-content="section:经验教训"[^>]*data-persona-editor="section"[^>]*><textarea/)
})

/* ---------------------------------------------------------------------------
 * 0.1.13 追加 5：三栏布局（名称 | 内容 | 动作）—— V17 / V18
 * ------------------------------------------------------------------------- */

/**
 * **V17 判据**：同一项的三格是否**按 名称 → 内容 → 动作 顺序横向排列**（动作在内容**右侧**）。
 *
 * 位置判据（DOM 顺序）+ 结构判据（三格同属一个声明的三轨网格容器）合起来才说明"横向一行"：
 * 只判顺序的话，"三个上下堆叠的块"也能满足顺序。
 * @param markup - 渲染标记。
 * @param itemId - 项 id。
 * @returns 三栏结构成立时为 true。
 */
function threeColumnRow(markup, itemId) {
  const nameAt = markup.indexOf(`data-persona-cell="name" data-persona-item="${itemId}"`)
  const contentAt = markup.indexOf(`data-persona-content="${itemId}"`)
  const actionsAt = markup.indexOf(`data-persona-actions="${itemId}"`)
  if (nameAt < 0 || contentAt < 0 || actionsAt < 0) return false
  if (!(nameAt < contentAt && contentAt < actionsAt)) return false
  // 三格必须落在**同一个**三轨网格容器里（容器起点在名称格之前、且是网格）。
  const listAt = markup.lastIndexOf('data-persona-list="', nameAt)
  if (listAt < 0) return false
  const listTag = markup.slice(markup.lastIndexOf('<', listAt), markup.indexOf('>', listAt))
  const tracks = /grid-template-columns:([^";]*)/.exec(listTag)
  return /display:grid/.test(listTag) && tracks !== null && splitTracks(tracks[1]).length === 3
}

/** 把 `grid-template-columns` 的值切成轨（按空格切，但不切开 `minmax(a, b)` 这种带括号的）。 */
function splitTracks(value) {
  return (value.match(/minmax\([^)]*\)|max-content|min-content|auto|[\d.]+(?:px|fr|%)/g) ?? [])
}

/** 列表网格的列宽定义读数（V18 的来源）。 */
function tracksOf(markup, listKind) {
  const tag = openTagOf(markup, `data-persona-list="${listKind}"`)
  const found = /grid-template-columns:([^";]*)/.exec(tag)
  return found === null ? undefined : found[1].trim()
}

/**
 * **V18 判据**：内容栏是否"**弹性吃满 + 有可用下限**"。
 *
 * 从渲染出来的 `grid-template-columns` 直接读：
 * - 第一轨（名称）必须是**窄的固定轨**（`minmax(…px…)`）；
 * - 第二轨（内容）必须是 `minmax(<≥下限>px, <n>fr)` —— `fr` = 吃满剩余，`px` 下限 = 可用宽度下限；
 * - 第三轨（动作）必须是**收缩轨**（`max-content`），不抢内容栏的宽度。
 *
 * ⚠️ 这条判据的意义在于**构造上成立**：模板里写了 `minmax(240px, 1fr)`，
 * 内容栏在任何视口下都不会窄于 240px（窄到放不下时宁可整行溢出，也不把内容压回去）。
 * 阴性对照见下一条用例：固定窄宽 / 下限太小，判据都必须为假。
 * @param tracks - `grid-template-columns` 的值。
 * @param floor - 可用宽度下限（px）。
 * @returns 成立时为 true。
 */
function contentColumnUsable(tracks, floor = 240) {
  if (tracks === undefined) return false
  const parts = splitTracks(tracks)
  if (parts.length !== 3) return false
  const [name, content, actions] = parts
  if (!/^minmax\(\s*\d+(?:\.\d+)?px\s*,/.test(name)) return false
  const middle = /^minmax\(\s*(\d+(?:\.\d+)?)px\s*,\s*(\d+(?:\.\d+)?)fr\s*\)$/.exec(content)
  if (middle === null) return false
  if (Number(middle[1]) < floor) return false
  if (Number(middle[2]) < 1) return false
  return actions === 'max-content'
}

test('V18 判据本身不是恒真的（阴性对照）：固定窄宽 / 下限太小都必须判失败', () => {
  assert.equal(contentColumnUsable('minmax(96px, 160px) minmax(240px, 1fr) max-content'), true, '当前形态成立')
  assert.equal(
    contentColumnUsable('minmax(96px, 160px) 220px max-content'),
    false,
    '内容栏固定窄宽（220px）⇒ 必须判失败',
  )
  assert.equal(
    contentColumnUsable('minmax(96px, 160px) minmax(0, 1fr) max-content'),
    false,
    '弹性但没有下限（minmax(0,1fr)）⇒ 必须判失败（可能被压到很窄）',
  )
  assert.equal(
    contentColumnUsable('minmax(96px, 160px) minmax(120px, 1fr) max-content'),
    false,
    '下限只有 120px ⇒ 必须判失败',
  )
  assert.equal(contentColumnUsable('minmax(96px, 160px) minmax(0, 1fr)'), false, '只有两轨 ⇒ 不是三栏')
  assert.equal(contentColumnUsable(undefined), false, '读不到列宽定义 ⇒ 不能算成立')
})

test('V17（0.10.13 改写）：底色是**纵向**排布 —— 名称行在上、输入框在下（与性格那一块对齐）', async () => {
  const { client, controller } = await bootUiPersona()
  const markup = await renderPersona(client, controller)

  // 判据从"三栏"换成"纵向"：底色列表的容器必须是 column，而不是三轨网格。
  // 这两条是构造上成立的 —— 模板写的是 `flex-direction:column`，它不可能同时是三轨网格。
  const identityList = openTagOf(markup, 'data-persona-list="identity"')
  assert.match(identityList, /flex-direction:column/, '底色列表要纵向排列')
  assert.doesNotMatch(identityList, /grid-template-columns/, '底色列表不再是三栏网格')

  // 每一项：名称在内容**之前**（上），动作与名称同一行（右侧）。
  for (const id of ['identity:2', 'identity:4']) {
    const nameAt = at(markup, `data-persona-cell="name" data-persona-item="${id}"`)
    const contentAt = at(markup, `data-persona-content="${id}"`)
    assert.ok(nameAt < contentAt, `${id}：名称在上，输入框在下`)
  }

  // 信息小节仍是三栏（这一块没改，判据照旧成立）：两页各自守住自己的版式。
  const sectionList = openTagOf(markup, 'data-persona-list="section"')
  assert.match(sectionList, /display:grid/, '信息小节仍是三栏网格')
  assert.equal(splitTracks(tracksOf(markup, 'section')).length, 3, '信息小节必须是三轨')
  assert.match(sectionList, /align-items:center/)
  assert.equal(threeColumnRow(markup, 'section:决定权'), true, '信息小节仍是"名称 → 内容 → 动作"一行')
})

test('V18 正面：内容栏弹性吃满且下限 240px；控件确实落在这条弹性轨里', async () => {
  const { client, controller } = await bootUiPersona()
  const markup = await renderPersona(client, controller)

  // ① 信息小节那道栅格必须满足"弹性 + 下限"。
  //    （底色 0.10.13 起改成纵向排布、不再有三栏，因此不在"三轨"判据范围内 —— 见 V17。）
  const sectionTracks = tracksOf(markup, 'section')
  assert.equal(
    contentColumnUsable(sectionTracks),
    true,
    `信息小节的内容栏必须弹性吃满且有 ≥240px 下限（实际：${sectionTracks}）`,
  )

  // ② 控件确实落在这条弹性轨里（V15 的判据：包装层把控件拉满整格）。
  for (const id of ['identity:2', 'identity:2', 'identity:4', 'section:经验教训', 'section:决定权']) {
    assert.equal(contentStretchesControl(markup, id), true, `${id} 的内容控件必须被拉满弹性轨`)
  }

  // ③ 底部添加入口的内部网格与列表**同一套列宽**（所以输入区与上面的项严格对齐）。
  controller.openAdd('section')
  const adding = await renderPersona(client, controller)
  const bandTag = openTagOf(adding, 'data-persona-add="section"')
  assert.match(bandTag, /grid-column:1 \/ -1/, '添加区横跨三栏')
  const inner = /<div style="(display:grid;grid-template-columns:[^"]*)"/.exec(
    adding.slice(adding.indexOf('data-persona-add="section"')),
  )
  assert.ok(inner !== null, '添加区内部应当有网格')
  const innerTracks = /grid-template-columns:([^";]*)/.exec(inner[1])
  assert.equal(innerTracks[1].trim(), tracksOf(adding, 'section'), '添加区的列宽必须与列表一致')
  // 添加区的三个控件各就其位：名称在第一栏、内容在第二栏、保存/取消在动作栏。
  const cells = ['data-persona-editor="add-name"', 'data-persona-editor="add-value"', 'data-persona-action="add-save"']
  const positions = cells.map((marker) => adding.indexOf(marker))
  assert.ok(positions.every((value) => value >= 0), '三个控件都必须渲染')
  assert.ok(positions[0] < positions[1] && positions[1] < positions[2], '添加区也按 名称 → 内容 → 动作 排')
})

test('V5 形态：**名称区没有输入框**，而**内容区一直是输入框**（用户 2026-10-09 的口径）', async () => {
  const { client, controller } = await bootUiPersona()
  const markup = await renderPersona(client, controller)

  // ① 内容区：每一项都有可编辑控件（单行框 / 多行框），**不需要**先点一下。
  for (const id of ['identity:2', 'identity:4']) {
    assert.match(
      contentRegion(markup, id),
      new RegExp(`^<span data-persona-content="${id}"[^>]*data-persona-editor="value"[^>]*><(?:input|textarea)`),
      `${id} 的内容区必须是输入框`,
    )
  }
  assert.match(
    contentRegion(markup, 'section:经验教训'),
    /^<span data-persona-content="section:经验教训"[^>]*data-persona-editor="section"[^>]*><textarea/,
    '小节内容区必须有多行框',
  )

  // ② 名称区：一个输入控件都没有（这就是用户说的"名称不要输入框"）。
  for (const id of ['identity:2', 'identity:4', 'section:决定权', 'section:经验教训', 'section:对TA的称呼']) {
    const region = nameRegion(markup, id)
    assert.equal(region.includes('<input'), false, `${id} 的名称区不该有输入框`)
    assert.equal(region.includes('<textarea'), false, `${id} 的名称区不该有多行框`)
    assert.equal(region.includes('data-persona-editor'), false, `${id} 的名称区不该有任何编辑控件`)
  }

  // ③ 全页读数（便于人工核对）：输入框只出现在"内容区"与"底部添加表单"里，且默认没有展开的添加表单。
  assert.equal(markup.includes('data-persona-add="'), false, '默认态没有展开的添加表单')
  assert.ok(textInputCount(markup) > 0, '内容区确实渲染了输入框（不是整页都没有）')
  assert.match(markup, /value="小安"/, '内容以输入框的值呈现')
})

test('V5 阴性对照：名称区**不**是可编辑控件，内容区才是 —— 两者在同一次渲染里同时成立', async () => {
  const { client, controller } = await bootUiPersona()
  const markup = await renderPersona(client, controller)

  // 底色里剩下的核心字段：名称「人格偏好」是纯文字（`<span>`），内容在 `<input>` 里。
  // （姓名/性别/主语言 0.10.12 起归到上面的「基本信息」面板，不再出现在这个列表里。）
  const name = nameRegion(markup, 'identity:2')
  assert.match(name, />人格偏好</, '名称以一串纯文字出现')
  assert.equal(name.includes('data-persona-editor'), false, '名称区没有编辑控件')
  assert.match(contentRegion(markup, 'identity:2'), /<(?:input|textarea)/, '内容在可编辑的框里')

  // 小节：名称「经验教训」纯文字；内容进 textarea（值作为子节点渲染）。
  const sectionName = nameRegion(markup, 'section:经验教训')
  assert.match(sectionName, />经验教训</)
  assert.equal(sectionName.includes('data-persona-editor'), false)
  assert.match(
    contentRegion(markup, 'section:经验教训'),
    /<textarea[^>]*>别在深夜做决定<\/textarea>/,
    '小节内容在可编辑的多行框里',
  )
})

test('V3 正面：**锁定的 8 项**在界面上没有删除入口，其余项都有', async () => {
  const { client, controller } = await bootUiPersona()
  const markup = await renderPersona(client, controller)
  const deleteMarker = (id) => `data-persona-action="delete" data-persona-item="${id}"`

  // ① 锁定的项：一个删除控件都没有。核心字段里只剩「人格偏好」在这张列表里（其余三项归「基本信息」）。
  for (const id of ['identity:2']) {
    assert.equal(markup.includes(deleteMarker(id)), false, `${id} 是锁定项，界面上不该有删除入口`)
  }
  for (const title of ['对TA的称呼', '说话风格', '行为边界', '关系']) {
    assert.equal(markup.includes(deleteMarker(`section:${title}`)), false, `「${title}」是锁定项，界面上不该有删除入口`)
    assert.match(markup, new RegExp(`data-persona-item="section:${title}"[^>]*data-locked="true"`), `「${title}」要标明是锁定项`)
  }

  // ② 其余项（自定义字段 / **非原生的**小节，含原来的「经验教训」）：删除入口在。
  //    ⚠️ 0.1.14：「经验教训」不再是原生项，因此它**有**删除入口 —— 这条正是用户要的"其余都一样待遇"。
  for (const id of ['identity:4', 'section:经验教训', 'section:决定权']) {
    assert.equal(markup.includes(deleteMarker(id)), true, `${id} 应当可以删除`)
  }

  // ③ 位置：信息小结仍是三栏顺序 **名称 → 内容 → 动作**。
  //    （底色 0.10.13 起是纵向排布，不在这条判据范围内 —— 见 V17。）
  for (const [name, id] of [['决定权', 'section:决定权']]) {
    const nameAt = at(markup, `>${name}<`)
    const contentAt = at(markup, `data-persona-content="${id}"`)
    const deleteAt = at(markup, deleteMarker(id))
    assert.ok(nameAt < contentAt, `「${name}」：名称栏在内容栏左边`)
    assert.ok(contentAt < deleteAt, `「${name}」：删除按钮在内容栏**右边**（三栏布局）`)
  }
})

test('V3 删除要二次确认：界面先出确认带，确认前内容一个字不动', async () => {
  const { client, controller } = await bootUiPersona()

  controller.requestDelete('section:决定权')
  const pending = await renderPersona(client, controller)
  assert.match(pending, /data-persona-action="delete-confirm-band" data-persona-item="section:决定权"/, '要点名删的是哪一项')
  assert.match(pending, /data-persona-action="delete-confirm" data-persona-item="section:决定权"/)
  assert.match(pending, /data-persona-action="delete-cancel" data-persona-item="section:决定权"/)
  assert.match(pending, />决定权</, '确认之前这一项还在界面上')
  assert.equal(controller.getSnapshot().draft.mutableLayer.sections.some((s) => s.title === '决定权'), true)

  controller.cancelDelete()
  const cancelled = await renderPersona(client, controller)
  assert.equal(cancelled.includes('delete-confirm-band'), false, '取消之后确认带消失')
  assert.match(cancelled, />决定权</, '取消不删任何东西')
})

test('V3 锁定项连二次确认都进不去：界面上没有确认带，草稿也不动', async () => {
  const { client, controller } = await bootUiPersona()

  // 「对TA的称呼」是锁定的标准小节：强行请求删除，控制器直接静默拒绝。
  controller.requestDelete('section:对TA的称呼')
  assert.equal(controller.getSnapshot().pendingDelete, undefined)
  const markup = await renderPersona(client, controller)
  assert.equal(markup.includes('delete-confirm-band'), false, '锁定项不该出现确认带')
  assert.equal(
    controller.getSnapshot().draft.mutableLayer.sections.some((s) => s.title === '对TA的称呼'),
    true,
  )
})

test('V6 添加走底部入口：默认只有一个按钮，点开才出现输入区 + 保存按钮', async () => {
  const { client, controller } = await bootUiPersona()

  const closed = await renderPersona(client, controller)
  assert.equal(closed.includes('data-persona-add="'), false, '默认态没有展开的输入区')
  assert.match(closed, /data-persona-action="add-open"/, '底部要有添加入口')
  // 两个入口：底色加字段 / 信息加小节（0.1.14：「用户定义」加一条已随区块下线）。
  assert.equal(closed.split('data-persona-action="add-open"').length - 1, 2)

  controller.openAdd('identity')
  const opened = await renderPersona(client, controller)
  assert.match(opened, /data-persona-add="identity"/, '点开之后出现输入区')
  assert.match(opened, /data-persona-editor="add-name"/)
  assert.match(opened, /data-persona-editor="add-value"/)
  assert.match(opened, /data-persona-action="add-save"/, '输入区下方要有保存按钮')
  assert.match(opened, /data-persona-action="add-cancel"/)
  // 空输入 ⇒ 保存按钮是禁用的（不给"点了却什么都不发生"的按钮）。
  const save = opened.slice(at(opened, 'data-persona-action="add-save"'), at(opened, 'data-persona-action="add-cancel"'))
  assert.match(save, /disabled/, '空输入时保存按钮必须禁用')

  // 填齐之后按钮可用，保存后新项出现在列表里。
  controller.setAddField('name', '时区')
  controller.setAddField('value', 'UTC+8')
  const filled = await renderPersona(client, controller)
  const saveFilled = filled.slice(at(filled, 'data-persona-action="add-save"'), at(filled, 'data-persona-action="add-cancel"'))
  assert.equal(saveFilled.includes('disabled'), false, '填齐之后保存按钮可用')

  await controller.commitAdd()
  const afterSave = await renderPersona(client, controller)
  assert.match(afterSave, />时区</, '保存后新项出现在列表里')
  assert.equal(afterSave.includes('data-persona-add="identity"'), false, '保存后表单收起')
})

test('V6 取消：表单收起、草稿一个字不动', async () => {
  const { client, controller } = await bootUiPersona()

  controller.openAdd('section')
  controller.setAddField('name', '原型')
  controller.setAddField('value', '女仆长·示例')
  controller.cancelAdd()

  const markup = await renderPersona(client, controller)
  assert.equal(markup.includes('data-persona-add="section"'), false, '取消后表单收起')
  assert.equal(markup.includes('>原型<'), false, '取消不留下半成品')
  assert.equal(controller.getSnapshot().draft.mutableLayer.sections.some((s) => s.title === '原型'), false)
})

test('V4 界面半边：删掉的小节不再出现在列表里（不复活成空壳）', async () => {
  const { client, controller } = await bootUiPersona()

  // 0.1.12 的形态是"标准小节永远补齐"：删掉之后界面会当场长回一个空壳（删了还在、还打不进字）。
  controller.requestDelete('section:经验教训')
  controller.confirmDelete()

  const markup = await renderPersona(client, controller)
  assert.equal(markup.includes('data-persona-item="section:经验教训"'), false, '整项删除后列表里不再有它')
  assert.equal(markup.includes('>别在深夜做决定<'), false, '它的内容也不再显示')
  // 其它小节与锁定项照旧在（不是整张卡都没了）。
  assert.match(markup, />对TA的称呼</)
  assert.match(markup, />决定权</)
})

/* ---------------------------------------------------------------------------
 * 0.1.13 追加：给**自定义项**加「改名」入口（V10 界面半边 / V11 / V12 / V13 界面）
 * ------------------------------------------------------------------------- */

/** 某个项有没有某个动作入口（标记里 `data-persona-action` + `data-persona-item` 成对出现）。 */
const hasAction = (markup, action, itemId) => markup.includes(`data-persona-action="${action}" data-persona-item="${itemId}"`)

/** 锁定的 8 项（4 个核心身份字段 + 4 个锁定小节）。 */
/**
 * 锁定项：不可整项删除、不可改名的那几项。
 *
 * ⚠️ 0.10.12 起核心字段拆成两处：姓名 / 性别 / 主语言 归「基本信息」面板，
 * 只剩「人格偏好」还在底色这张列表里 —— 所以这里只有它一个 identity 项。
 * 另外三项在基本信息里根本没有删除/改名入口，判据天然成立（见 `FixedInfoPanel`）。
 */
const LOCKED_IDS = [
  'identity:2',
  'section:对TA的称呼',
  'section:说话风格',
  'section:关系',
  'section:行为边界',
]
/** 非原生的小节（0.1.14 起与用户自己加的小节**同待遇**：可删、可改名）。 */
const STANDARD_UNLOCKED_IDS = ['section:经验教训']

test('V10 界面：自定义项有「改名」入口，点了名称那一格才出现输入框（+ 确定/取消）', async () => {
  const { client, controller } = await bootUiPersona()
  const closed = await renderPersona(client, controller)

  // 两个自定义项各一个入口：自定义底色字段 / 非原生小节（含原来的「经验教训」）。
  for (const id of ['identity:4', 'section:决定权', 'section:经验教训']) {
    assert.equal(hasAction(closed, 'rename', id), true, `${id} 应当有「改名」入口`)
  }
  assert.equal(closed.includes('data-persona-rename='), false, '默认态没有展开的改名输入框')

  controller.beginRename('section:决定权')
  const opened = await renderPersona(client, controller)
  assert.match(opened, /data-persona-editor="rename" data-persona-rename="section:决定权"/, '名称那一格换成输入框')
  assert.equal(hasAction(opened, 'rename-confirm', 'section:决定权'), true)
  assert.equal(hasAction(opened, 'rename-cancel', 'section:决定权'), true)
  // 输入框里预填**当前名字**（改名不是"重新起一个"，用户看得见自己在改什么）。
  assert.match(opened, /data-persona-rename="section:决定权"[^>]*><input[^>]*value="决定权"/)
})

test('V11 反面：**锁定的 8 项**都没有「改名」入口（名字是插件认的标识）', async () => {
  const { client, controller } = await bootUiPersona()
  const markup = await renderPersona(client, controller)

  // 0.1.14：只有锁定的 8 项（底色 4 + 原生小节 4）没有改名入口；
  // 非原生小节（`STANDARD_UNLOCKED_IDS`，即原来的「经验教训」）**有**入口 —— 见上面 V10。
  for (const id of LOCKED_IDS) {
    assert.equal(hasAction(markup, 'rename', id), false, `${id} 不该有「改名」入口`)
  }
  // 反面还要有另一半：这些项**强行**请求改名也进不去（连输入框都不出现）。
  for (const id of LOCKED_IDS) {
    controller.beginRename(id)
    assert.equal(controller.getSnapshot().renaming, undefined, `${id} 强行 beginRename 也必须是空操作`)
  }
  // 而非原生项强行改名**能**进去（证明这条判据不是"一律拒绝"的恒真式）。
  controller.beginRename('section:经验教训')
  assert.notEqual(controller.getSnapshot().renaming, undefined, '「经验教训」应当进得了改名态')
  controller.cancelRename()

  const after = await renderPersona(client, controller)
  assert.equal(after.includes('data-persona-rename='), false, '取消后一个改名输入框都不留')
})

test('V12 不破新口径：默认态名称区仍无输入框；改名态只动那一项，内容区照旧可编辑', async () => {
  const { client, controller } = await bootUiPersona()
  const before = await renderPersona(client, controller)

  // ① 默认态：**所有**项的名称区都没有输入控件（上一轮的口径不能因为加了改名而破掉）。
  const allIds = ['identity:2', 'identity:2', 'identity:2', 'identity:4', 'identity:4']
  // 0.1.14：原生 4 个 + 非原生的自定义小节（含原来的「经验教训」）。
  for (const title of ['对TA的称呼', '说话风格', '行为边界', '关系', '经验教训', '决定权']) {
    allIds.push(`section:${title}`)
  }
  for (const id of allIds) {
    assert.equal(nameRegion(before, id).includes('<input'), false, `默认态 ${id} 的名称区不该有输入框`)
  }

  // ② 改名态：只有被改名的那一项名称区有输入框，其余项一个都没有。
  //    （0.1.14：「用户定义」不再是可改名的项 ⇒ 这里拿非原生小节当样本。）
  controller.beginRename('section:经验教训')
  const during = await renderPersona(client, controller)
  assert.match(during, /data-persona-rename="section:经验教训"/)
  for (const id of allIds.filter((value) => value !== 'section:经验教训')) {
    assert.equal(nameRegion(during, id).includes('<input'), false, `改名 ${id} 时别人的名称区不该冒出输入框`)
  }

  // ③ 内容区仍可编辑（改的是名字，不是内容）。
  assert.match(contentRegion(during, 'section:经验教训'), /[^>]*><textarea/, '小节内容区照旧是多行框')
  assert.match(contentRegion(during, 'section:决定权'), /[^>]*><textarea/, '小节内容区照旧是多行框')
  assert.match(contentRegion(during, 'identity:2'), /[^>]*><(?:input|textarea)/, '底色字段内容区照旧可编辑')
})

test('V13 界面：空名 / 没改动 / 重名 / 撞标准名都有明确提示，且确定键禁用', async () => {
  const { client, controller } = await bootUiPersona()
  const issueOf = async () => {
    const markup = await renderPersona(client, controller)
    const found = /data-persona-rename-issue="([a-z]+)"/.exec(markup)
    return found === null ? undefined : found[1]
  }
  const confirmDisabled = async () => {
    const markup = await renderPersona(client, controller)
    const from = markup.indexOf('data-persona-action="rename-confirm"')
    const to = markup.indexOf('data-persona-action="rename-cancel"')
    return markup.slice(from, to).includes('disabled')
  }

  controller.beginRename('section:决定权')
  // 打开时预填的就是当前名字 ⇒ 状态是"没有可提交的改动"（不是错误，但**明确写出来**，
  // 这样确定键为什么是灰的永远有解释 —— 不留"点了没反应"的按钮）。
  assert.equal(await issueOf(), 'unchanged', '刚打开时名字没变 ⇒ 明确写出"没有可提交的改动"')
  assert.equal(await confirmDisabled(), true, '没改动 ⇒ 确定键禁用')

  controller.setRenameName('   ')
  assert.equal(await issueOf(), 'empty', '空名（连空格也算空）')
  assert.equal(await confirmDisabled(), true)

  // 0.1.14：保留名只剩"锁定的 8 项"（4 个底色字段名 + 4 个原生小节标题）。
  // 原来的「经验教训」不再是保留名 —— 改成它是**合法**的（只要不撞已有项），见下一条用例。
  controller.setRenameName('对TA的称呼')
  assert.equal(await issueOf(), 'reserved', '撞原生锁定小节名 ⇒ 保留名，不给自定义项用')
  assert.equal(await confirmDisabled(), true)

  controller.setRenameName('决定权')
  assert.equal(await issueOf(), 'unchanged', '改回原名同样没有可提交的改动')
  assert.equal(await confirmDisabled(), true)

  controller.cancelRename()
  const cancelled = await renderPersona(client, controller)
  assert.equal(cancelled.includes('data-persona-rename='), false, '取消后名字输入框消失')
  assert.equal(cancelled.includes('data-persona-rename-issue'), false, '提示也一起消失')
})

test('V13 界面：重名（同层 / 跨层）都明确报出来，且不许静默覆盖', async () => {
  // 多造两项，才能同时考"同层重名"（小节 ↔ 小节）与"跨层重名"（字段 ↔ 用户定义的键）。
  const document = uiPersona()
  document.identityCard.fields.push({ key: '决定权', value: '我说了算', custom: true })
  document.mutableLayer.sections.push({ title: '原型', items: ['女仆长·示例'] })
  const { client, controller } = await bootUiPersona(document)
  const draftBefore = JSON.stringify(controller.getSnapshot().draft)

  // ① 同层重名：自定义小节「决定权」改成另一个自定义小节「原型」。
  controller.beginRename('section:决定权')
  controller.setRenameName('原型')
  assert.match(await renderPersona(client, controller), /data-persona-rename-issue="duplicate"/, '同层重名要报出来')
  controller.confirmRename()
  assert.equal(JSON.stringify(controller.getSnapshot().draft), draftBefore, '被拦下时草稿一个字不动')
  assert.equal(controller.getSnapshot().renaming !== undefined, true, '表单不关：用户看得见自己填的名字')
  controller.cancelRename()

  // ② 跨层重名：自定义字段「归属地」改成「咖啡」（已被「用户定义」占用）——
  //    宿主会以 `identity.shadows-mutable` 拒，所以这里必须提前拦住。
  controller.beginRename('identity:4')
  controller.setRenameName('咖啡')
  assert.match(await renderPersona(client, controller), /data-persona-rename-issue="duplicate"/, '跨层重名同样要报')
  controller.confirmRename()
  assert.equal(JSON.stringify(controller.getSnapshot().draft), draftBefore, '同样零改动（绝不静默覆盖别的项）')
  controller.cancelRename()

  // ③ 名字一个都没被顶掉。⚠️ 0.1.14：「咖啡」是「用户定义」的键 —— 它**不再渲染**（区块已下线），
  //    所以这里改判**数据**：它仍在草稿里、一个字节没动（V7：下线 ≠ 毁数据）；
  //    同时钉一句"界面确实不再渲染它"（不是渲染了但没读出来）。
  const markup = await renderPersona(client, controller)
  for (const name of ['原型', '决定权', '归属地']) {
    assert.match(markup, new RegExp(`>${name}<`), `「${name}」必须还在原处`)
  }
  assert.equal(markup.includes('data-persona-list="userDefined"'), false, '「用户定义」区块不再渲染')
  assert.deepEqual(
    controller.getSnapshot().draft.mutableLayer.userDefined,
    [{ key: '咖啡', value: '不加糖' }],
    '「用户定义」的数据仍在草稿里（下线 ≠ 删数据）',
  )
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
        targetLabel: '对TA',
        intensity: 40,
        tier: 'clear',
        cause: '被否定',
        since: '2026-11-29T00:00:00.000Z',
      },
    ],
    sensitivities: [{ kind: 'anger', label: '愤怒', target: 'user', targetLabel: '对TA', level: 0.6, cause: '被否定' }],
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

test('情绪页：八种情绪各一个图，每个图里有三条线（对TA / 对自己 / 对事）', async () => {
  // 历史点是 24 槽：种类 × 对象。这里只给两个点，够画出线。
  const slot = (kindIndex, targetIndex) => kindIndex * 3 + targetIndex
  const zero = () => new Array(24).fill(0)
  const first = zero()
  const second = zero()
  // joy(0) 对TA：0 → 70（该图应有明显上升）；trust(1) 对事：0 → 49。
  second[slot(0, 0)] = 70
  second[slot(1, 2)] = 49
  const point = (at, values) => ({ at, values })
  const markup = await renderEmotionPage({
    charges: [
      { kind: 'joy', label: '喜悦', target: 'user', targetLabel: '对TA', intensity: 70, tier: 'clear', cause: '', since: '2026-11-29T00:00:00.000Z' },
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
        targetLabel: '对TA',
        intensity: 62,
        tier: 'clear',
        cause: '被否定',
        since: '2026-11-18T00:00:00.000Z',
      },
    ],
    sensitivities: [
      { kind: 'anger', label: '愤怒', target: 'user', targetLabel: '对TA', level: 0.6, cause: '被否定' },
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
        targetLabel: '对TA',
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

test('设置页：六栏从上到下，顺序固定', async () => {
  const markup = await renderSettingsPage()
  const titles = ['全局', '人格', '身份', '情绪', '记忆', '自主']
  const positions = titles.map((title) => markup.indexOf(`>${title}`))
  assert.ok(positions.every((at) => at >= 0), `六栏标题都要在：${titles.join(' / ')}`)
  for (let index = 1; index < positions.length; index += 1) {
    assert.ok(
      positions[index - 1] < positions[index],
      `「${titles[index - 1]}」要排在「${titles[index]}」上面`,
    )
  }
})

test('设置页：参数都收在这里（独立判断从灵魂页搬来，醒来次数/房间从自主页搬来）', async () => {
  const markup = await renderSettingsPage()
  for (const label of ['🧠 独立判断模式', '一天最多醒几次', '她的房间', '每轮带进对话']) {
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

test('记忆页：显示「上一次她想起的」，秘密那条只说不想说', async () => {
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
  assert.match(markup, /上一次她想起的/)
  assert.match(markup, /你还记得那天吗/)
  assert.match(markup, /很相关/)
  assert.match(markup, /（有一条她不想说）/)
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
