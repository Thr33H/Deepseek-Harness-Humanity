/**
 * 真实组合测试：在真实的 cordis 上下文里挂真实的 DSH 服务，再把本插件挂上去。
 *
 * 为什么不用假 ctx：设置命名空间与存储领域最容易写错的恰恰是语义——base 层怎么解析、
 * effect 归属哪个 fiber、领域单元怎么落盘。mock 会把错误一起 mock 掉。这里用的是与
 * Web profile 同一批官方包（dsh-storage / dsh-storage-json / dsh-storage-domain /
 * dsh-settings-file），因此这条路径与线上是同一条。
 *
 * 断言边界：M1 刻意没有对外暴露状态服务（那是 M2 随 Remote API 一起定的对外契约），
 * 所以这里只断言从**公开 seam** 能观察到的事实：插件挂载成功、设置命名空间注册且默认值正确、
 * 用户写入被接受并持久化、存储领域真的建立了首次安装标记。模块开关的挂载与隔离语义由
 * `host-modules.test.mjs` 覆盖。缺少可选服务时的降级同样在这里验证。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import SettingsFile from '@deepseek-ai/dsh-settings-file'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as Humanity from '../lib/index.js'
import { emptyIdentity, emptySoul } from './helpers/persona-fake.mjs'
import { fillSoulCore } from './helpers/persona-fake.mjs'
import { IDENTITY_NAMESPACE, SOUL_NAMESPACE } from '../lib/persona/document.js'
import { MEMORY_RECALL_TOOL, MEMORY_REMEMBER_TOOL } from '../lib/memory/index.js'
import { SETTINGS_NAMESPACE } from '../lib/settings.js'
import { DATA_PLANE_NAMESPACE } from '../lib/data-plane.js'
import { EXPECTED_DEFAULTS } from './helpers/expected-defaults.mjs'

// 默认值快照的说明与出处见 helpers/expected-defaults.mjs（与 host-config.test.mjs 共用一份）。

/**
 * 原子写的**临时产物**名 —— 不是存储产物，列出时必须排除。
 *
 * 依据（两份官方源码，别凭印象）：
 * - `dsh-storage-json/lib/index.js:26`：`const tmp = join(dirname(path), \`.${randomUUID()}.tmp\`)`
 *   ⇒ **点开头**（本障实测到的 `ENOENT …/storages/.<uuid>.tmp` 就是它）；
 * - `dsh-atomic-write/lib/index.js:66`：`` const temp = `${filename}.${randomBytes(6).toString("hex")}.tmp` ``
 *   ⇒ **`.tmp` 结尾**。
 * 两种都排除，覆盖"将来换用另一个原子写实现"的情形。
 */
function isAtomicTempName(name) {
  return name.startsWith('.') || name.endsWith('.tmp')
}

/**
 * 递归列出目录下的**存储产物**（相对路径）；原子写过程中的临时文件不算产物。
 *
 * ⚠️ 2026-10-12 修（qa-evolve 定位的**测试侧**竞态，非插件缺陷）：存储后端是**原子写**
 * （先写临时文件、再 `rename` 到目标），于是"先 `readdir` 拍快照、再逐个 `readFile`"有一个
 * 中间态窗口 —— 快照里可能包含**正在被改名走的临时文件**，随后 `readFile` 抛
 * `ENOENT: …/storages/.<uuid>.tmp`。qa 在**未改动的 0.1.11 基线树**上 1:1 复现过同一用例、
 * 同一行、同一错误。
 *
 * 为什么"排除临时产物"是**结构上**消除竞态（而不是"少跑几次没复现"）：
 * 正式产物走的是 `rename(tmp, path)`，`rename` 在 POSIX 上是**原子替换** ⇒ 一个被列出的
 * **正式产物名**在读取时不可能"恰好不存在"；会消失的**只有临时名**。把临时名从集合里去掉，
 * 这个窗口就不存在了。
 *
 * 反过来说：**单次 `ENOENT` 重试并不能修好它** —— 那个临时文件是被 `rename` **永久**移走的，
 * 重试读同一个名字只会再失败一次。所以修法必须是"别把它当产物"。
 */
async function listFiles(root, prefix = '') {
  const found = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (isAtomicTempName(entry.name)) continue
    const relative = path.join(prefix, entry.name)
    if (entry.isDirectory()) found.push(...(await listFiles(path.join(root, entry.name), relative)))
    else found.push(relative)
  }
  return found
}

/** 该错误是不是"名字还在列表里、但读之前已经没了"（竞态窗口的形态）。 */
function isVanished(error) {
  return typeof error === 'object' && error !== null && error.code === 'ENOENT'
}

/**
 * 逐个读回列出的产物，拼成一段文本。
 *
 * 第二层兜底（窄口子）：万一将来后端改成**非原子**的发布序列（例如"先把目标改名走、再放新的"，
 * 官方 `backupRecord` 就是这种形态），正式产物名也可能在读取前消失。此时**跳过它**而不是让整条
 * 断言失败 —— 这条用例要证的是"存储领域真的打开了、写了首次安装标记"，不是"每一刻每个名字都可读"。
 * 别的错误照旧抛（不许把权限/IO 故障当成竞态吞掉）。
 * @param root - 目录。
 * @param files - 相对路径列表（可为 `listFiles` 的产物，也可由用例直接给定）。
 * @returns 可读产物的正文拼接；一个都读不出来时为空串（调用方据此断言）。
 */
async function readFilesBestEffort(root, files) {
  const contents = await Promise.all(
    files.map(async (file) => {
      try {
        return await readFile(path.join(root, file), 'utf8')
      } catch (error) {
        if (isVanished(error)) return ''
        throw error
      }
    }),
  )
  return contents.filter((text) => text !== '').join('\n')
}

/** 拍一次"存储领域产物"的快照：列出产物（排除原子写临时件）→ 读回 → 拼接（可能为空串）。 */
async function readStoragePayload(root) {
  return readFilesBestEffort(root, await listFiles(root))
}

/** "首次安装标记"的判据（`installedAt` 是 ISO 时刻）。 */
const INSTALL_MARKER = /"installedAt"\s*:\s*"20\d\d-/

/**
 * 等到存储领域**真的把产物写出来**为止（返回那一刻的快照）。
 *
 * ⚠️ 为什么不能只等"目录出现"（`existsSync(storages)`）就拍快照 —— 这是本障的**第二层**竞态，
 * 2026-10-12 由"改动后跑 10 轮"抓到（第一层是临时件被读 ⇒ ENOENT）：
 * 后端是"先建目录 / 先落临时件、再 rename 提交"，于是"目录刚出现"那一刻，快照里可能
 * **只有在飞的临时件**（过滤后为空），或者**还没有任何产物**。旧断言 `files.length > 0`
 * 在那种时刻本就会假红，只是当年临时件也算"一个文件"而侥幸躲过。
 * ⇒ 正确的等法是等**内容**（产物已提交、正文里有安装标记），而不是等目录或等文件名。
 * @param root - storages 目录。
 * @param timeoutMs - 上限；超时抛错并带上最后一次快照，便于定位。
 */
async function waitForStoragePayload(root, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const payload = await readStoragePayload(root).catch(() => '')
    if (INSTALL_MARKER.test(payload)) return payload
    if (Date.now() > deadline) {
      throw new Error(`等待超时：存储领域未写出首次安装标记（最后一次快照：${payload === '' ? '空' : JSON.stringify(payload.slice(0, 200))}）`)
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/**
 * 等一个异步副作用出现。
 *
 * 为什么需要它：存储领域是通过 `ctx.inject` 的 attach 回调**异步**打开的（`facility.open` 是 Promise），
 * 所以 `ctx.plugin()` 返回时领域可能还没落盘。测试必须等真实时序，而不是假设它已经完成——
 * 用固定 sleep 是不稳的，这里带超时地轮询，超时即失败并说明原因。
 */
async function waitFor(check, description, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await check()) return
    if (Date.now() > deadline) throw new Error(`等待超时：${description}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/** 起一套真实服务并把 Humanity 挂上去。 */
async function boot(config) {
  const dir = await mkdtemp(path.join(tmpdir(), 'humanity-test-'))
  const ctx = new Context()
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: path.join(dir, 'storages') })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  await ctx.plugin(SettingsFile, { path: path.join(dir, 'settings.yml') })
  // 系统提示 + 工具管线也挂上：人格与记忆的工具注册是"数据可读之后才发生"的，
  // 判据（封存读灵魂卡）只有真的跑一遍才验得出来。
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, {})
  for (let attempt = 0; attempt < 50 && ctx.tools === undefined; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  await ctx.plugin(Humanity, config)
  /**
   * 等命名空间真的注册上再交出去。
   *
   * 命名空间挂在插件**自有数据面**上（`POST /api/humanity/*`）。数据面在装配时就建好、
   * 命名空间随之注册，但仍是异步落位：不等就开始读写，撞的是"命名空间不在"——
   * 那不是插件坏了，是测试抢在真实时序前面。与 `waitForStoragePayload` 同一条纪律：等**内容**。
   */
  await waitFor(
    () => {
      try {
        const plane = ctx.get(DATA_PLANE_NAMESPACE)
        return plane !== undefined && plane.mounted().includes(SETTINGS_NAMESPACE)
      } catch {
        return false
      }
    },
    `${SETTINGS_NAMESPACE} 命名空间注册`,
  )
  // 命名空间挂上 ≠ 存储可用：写入要落到文档表，存储没就绪时数据面会明确拒绝。
  await waitForStoragePayload(path.join(dir, 'storages'))
  /**
   * 看到安装标记 ≠ 文档句柄已就绪。
   *
   * `waitForStoragePayload` 认的是磁盘上的标记，而落盘链在 `rename` 之后还有一次目录 fsync，
   * 之后 `onReady` 才把 `state.store` 交给各模块。全量并行跑 `node --test` 时轮询会先读到标记，
   * 紧接着的第一次写入就被"存储未就绪"拒绝（2026-12-21 多次复现：`plane.update` / `replace`
   * 偶发 `DataPlaneRejected`）。所以再等一次真实写入成功——探针写的是空覆盖层 `{}`，
   * 不改变任何字段的解析结果（base 层照旧生效），只确认写路径可用。
   */
  const plane = ctx.get(DATA_PLANE_NAMESPACE)
  await waitFor(
    async () => {
      try {
        await plane.update(SETTINGS_NAMESPACE, {}, undefined)
        return true
      } catch (error) {
        if (error instanceof Error && error.message.includes('存储未就绪')) return false
        throw error
      }
    },
    '存储就绪（首次写入可落盘）',
  )
  return {
    ctx,
    dir,
    dispose: async () => {
      await ctx.fiber.dispose()
      await rm(dir, { recursive: true, force: true })
    },
  }
}

/** 取本插件的开关命名空间视图（数据面）。 */
async function descriptorOf(ctx) {
  const described = await ctx.get(DATA_PLANE_NAMESPACE).describe()
  const view = described.namespaces.find((entry) => entry.ns === SETTINGS_NAMESPACE)
  assert.ok(view, `数据面里没有 ${SETTINGS_NAMESPACE} 命名空间`)
  return view
}

test('真实服务下挂载成功，命名空间按 P-048 默认值解析', async () => {
  const { ctx, dispose } = await boot(Humanity.Config({}))
  try {
    assert.deepEqual((await descriptorOf(ctx)).value, EXPECTED_DEFAULTS)
  } finally {
    await dispose()
  }
})

test('整插件路径下，三个设置命名空间都注册进 describe()（开关 + 灵魂卡 + 身份卡）', async () => {
  // 这条钉的是 C7 实测暴露的那类集成缺陷：单元测试里单独调 `installSoulStore` 是绿的，
  // 但"经真实 apply() 走一遍"才是线上路径。三个命名空间缺任何一个，工作台就有页面不可用。
  const { ctx, dispose } = await boot(Humanity.Config({}))
  try {
    const namespaces = (await ctx.get(DATA_PLANE_NAMESPACE).describe()).namespaces.map((entry) => entry.ns)
    assert.ok(namespaces.includes(SETTINGS_NAMESPACE), `缺少 ${SETTINGS_NAMESPACE}：${namespaces.join(', ')}`)
    assert.ok(namespaces.includes(SOUL_NAMESPACE), `缺少 ${SOUL_NAMESPACE}：${namespaces.join(', ')}`)
    assert.ok(namespaces.includes(IDENTITY_NAMESPACE), `缺少 ${IDENTITY_NAMESPACE}：${namespaces.join(', ')}`)
  } finally {
    await dispose()
  }
})

test('两张卡的默认值各自解析（它们存档在两个命名空间里，互不共享一份数据）', async () => {
  const { ctx, dispose } = await boot(Humanity.Config({}))
  try {
    const described = await ctx.get(DATA_PLANE_NAMESPACE).describe()
    const soul = described.namespaces.find((entry) => entry.ns === SOUL_NAMESPACE)
    const identity = described.namespaces.find((entry) => entry.ns === IDENTITY_NAMESPACE)
    assert.deepEqual(soul.value, emptySoul(), '灵魂卡默认值（四个固定字段 + 两个小节 + 空性格）')
    assert.deepEqual(identity.value, emptyIdentity(), '身份卡默认值（三个固定字段 + 三个小节 + 空词条）')
  } finally {
    await dispose()
  }
})

test('组合配置作为 base 层：用户只覆盖自己写过的字段', async () => {
  const { ctx, dir, dispose } = await boot(Humanity.Config({ enabled: true }))
  try {
    const plane = ctx.get(DATA_PLANE_NAMESPACE)
    await plane.update(SETTINGS_NAMESPACE, { modules: { memory: { maxInject: 1 } } }, undefined)

    const descriptor = await descriptorOf(ctx)
    assert.equal(descriptor.value.modules.memory.maxInject, 1)
    // 没被用户写过的字段仍然继承默认值 —— 这是"升级零迁移"的关键：老配置不需要补齐新字段。
    assert.equal(descriptor.value.modules.persona.enabled, true)

    // 写入必须真的落盘（存储领域），而不只是改了内存。
    const payload = await waitForStoragePayload(path.join(dir, 'storages'))
    assert.match(payload, /maxInject/)
  } finally {
    await dispose()
  }
})

test('总开关关闭后写入依然合法，不会把插件写成异常状态', async () => {
  const { ctx, dispose } = await boot(Humanity.Config({}))
  try {
    await ctx.get(DATA_PLANE_NAMESPACE).update(SETTINGS_NAMESPACE, { enabled: false }, undefined)
    assert.equal((await descriptorOf(ctx)).value.enabled, false)
  } finally {
    await dispose()
  }
})

test('存储领域被真正打开并写下首次安装标记', async () => {
  const { ctx, dir, dispose } = await boot(Humanity.Config({}))
  try {
    assert.notEqual(ctx.get('storageDomain'), undefined)
    // 等**内容**而不是等目录：见 `waitForStoragePayload` 的说明（目录先于产物出现是常态）。
    const payload = await waitForStoragePayload(path.join(dir, 'storages'))
    assert.match(payload, INSTALL_MARKER)
  } finally {
    await dispose()
  }
})

test('回归钉（第一层）：原子写的临时产物不进存储快照 —— qa 定位的那条 ENOENT 竞态', async () => {
  // 确定性复现"readdir 拍到了临时文件"那一刻：手工造出两种官方临时名（此刻它们真的存在），
  // 断言快照既不会读到它们的内容、也不会因为它们而失败。
  const { dir, dispose } = await boot(Humanity.Config({}))
  try {
    const root = path.join(dir, 'storages')
    await waitForStoragePayload(root) // 先等真实产物落出来
    // `dsh-storage-json` 的形态（本障实测到的那个）与 `dsh-atomic-write` 的形态。
    await writeFile(path.join(root, '.00000000-0000-4000-8000-000000000000.tmp'), 'HALF-WRITTEN-A', 'utf8')
    await writeFile(path.join(root, 'humanity.json.deadbeef.tmp'), 'HALF-WRITTEN-B', 'utf8')

    const payload = await readStoragePayload(root)

    assert.doesNotMatch(payload, /HALF-WRITTEN/, '半截的临时文件内容绝不许进快照')
    assert.match(payload, INSTALL_MARKER, '真实产物照常读到（临时件不该让快照变空）')
  } finally {
    await dispose()
  }
})

test('回归钉（第二层）：列表里的名字在读取前已消失 ⇒ 跳过它，其余照读、不整条失败', async () => {
  // 直接喂一份"包含一个已经不存在的名字"的列表 = 竞态窗口的最终形态（ENOENT）。
  // 不依赖时序，因此这条用例是**确定**的。
  const root = await mkdtemp(path.join(tmpdir(), 'humanity-vanish-'))
  try {
    await writeFile(path.join(root, 'keep.json'), '{"installedAt":"2026-10-09T00:00:00.000Z"}', 'utf8')
    const payload = await readFilesBestEffort(root, ['keep.json', 'gone-before-read.json'])
    assert.match(payload, /"installedAt"/, '还在的那个产物必须照常读到')
    assert.doesNotMatch(payload, /gone-before-read/, '消失的名字不该出现在正文里')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('缺少设置与存储服务时仍然挂载成功，只降级不抛错（G-002）', async () => {
  const ctx = new Context()
  assert.equal(ctx.get('settings'), undefined)
  assert.equal(ctx.get('storageDomain'), undefined)

  // 关键断言：不抛。DSH 升级后某个 seam 消失时，插件必须自己关掉子功能，
  // 而不是把整个 DSH 带崩。
  await ctx.plugin(Humanity, Humanity.Config({}))

  assert.equal(ctx.get('settings'), undefined)
  await ctx.fiber.dispose()
})

test('插件挂上之后的写入同样即时生效（走的不是加载期快照）', async () => {
  const { ctx, dispose } = await boot(Humanity.Config({}))
  try {
    await ctx.get(DATA_PLANE_NAMESPACE).update(SETTINGS_NAMESPACE, { modules: { evolution: { maxWakesPerDay: 3 } } }, undefined)
    const descriptor = await descriptorOf(ctx)
    assert.equal(descriptor.value.modules.evolution.maxWakesPerDay, 3)
  } finally {
    await dispose()
  }
})

test('DSH 0.1.7 的 settings（没有 installSection）⇒ 降级不抛，DSH 主体照常（G-002 / P7）', async () => {
  // 0.1.7 重构了 settings 服务：`installSection` 已被删除。旧代码直接调用会抛 TypeError，
  // 而抛在 `ctx.inject` 回调里会连带打挂插件组合 —— 那正是 G-002 禁止的"把 DSH 带崩"。
  const ctx = new Context()
  // 结构上像设置服务，但没有动态命名空间 API。
  ctx.provide('settings', {
    writable: true,
    documentPath: '/tmp/does-not-matter.yml',
    describe: () => [],
  })
  try {
    await ctx.plugin(Humanity, Humanity.Config({}))
    // 关键断言：挂载完成、没有抛；服务仍在（插件没被摘掉）。
    assert.notEqual(ctx.get('settings'), undefined)
    // 工作台也不再依赖设置服务的动态命名空间 API：它挂在自己的数据面上。
    const plane = ctx.get(DATA_PLANE_NAMESPACE)
    assert.ok(plane.mounted().includes(SETTINGS_NAMESPACE), '开关命名空间应挂到数据面')
    assert.ok(plane.mounted().includes(SOUL_NAMESPACE), '灵魂卡命名空间应挂到数据面')
    assert.ok(plane.mounted().includes(IDENTITY_NAMESPACE), '身份卡命名空间应挂到数据面')
  } finally {
    await ctx.fiber.dispose()
  }
})

/* ---------------------------------------------------------------------------
 * 2026-12-01：两张卡各自一块数据；启动判据读灵魂卡
 * ------------------------------------------------------------------------- */

/** 一张已封存的灵魂卡（写进数据面用）。 */
function sealedSoul() {
  const soul = emptySoul()
  soul.foundation.fields[0].value = '小安'
  soul.foundation.fields[2].value = '温和、直接'
  soul.foundation.initializedAt = '2026-12-01T00:00:00.000Z'
  soul.foundation.sealedAt = '2026-12-01T00:00:00.000Z'
  fillSoulCore(soul)
  soul.sections[0].items = ['先给结论，再给依据']
  return soul
}

/** 一张填过对方三项的身份卡。 */
function filledIdentity() {
  const identity = emptyIdentity()
  identity.fields[0].value = '小明'
  identity.fields[1].value = '男'
  identity.fields[2].value = '5 月 20'
  identity.sections[0].items = ['老板']
  return identity
}

/** 卡片命名空间当前的值（从 describe 里取）。 */
async function cardValue(ctx, ns) {
  const described = await ctx.get(DATA_PLANE_NAMESPACE).describe()
  return described.namespaces.find((entry) => entry.ns === ns)?.value
}

/** 记忆工具此刻在不在工具表里（它们只在"已启动"之后注册）。 */
const memoryToolsOf = (ctx) =>
  ctx.tools
    .schemas()
    .map((schema) => schema.name)
    .filter((name) => name === MEMORY_REMEMBER_TOOL || name === MEMORY_RECALL_TOOL)

test('两张卡各自一条数据面：写灵魂卡不会碰到身份卡（各自修订号）', async () => {
  const { ctx, dispose } = await boot(Humanity.Config({}))
  try {
    const plane = ctx.get(DATA_PLANE_NAMESPACE)
    const before = await plane.describe()
    const identityBefore = before.namespaces.find((entry) => entry.ns === IDENTITY_NAMESPACE)
    assert.deepEqual(identityBefore.value, emptyIdentity(), '起点：身份卡是默认值')

    await plane.replace(SOUL_NAMESPACE, sealedSoul(), identityBefore.revision === 0 ? 0 : undefined)

    assert.deepEqual(await cardValue(ctx, SOUL_NAMESPACE), sealedSoul(), '灵魂卡写进去了')
    const after = await plane.describe()
    const identityAfter = after.namespaces.find((entry) => entry.ns === IDENTITY_NAMESPACE)
    assert.deepEqual(identityAfter.value, emptyIdentity(), '身份卡一个字节都没动')
    assert.equal(identityAfter.revision, identityBefore.revision, '身份卡的修订号也没变（两页各存各的）')

    await plane.replace(IDENTITY_NAMESPACE, filledIdentity(), identityAfter.revision)
    assert.deepEqual(await cardValue(ctx, IDENTITY_NAMESPACE), filledIdentity())
    assert.deepEqual(await cardValue(ctx, SOUL_NAMESPACE), sealedSoul(), '写身份卡同样不碰灵魂卡')
  } finally {
    await dispose()
  }
})

test('启动判据读**灵魂卡**：只写身份卡不唤醒记忆，封存灵魂卡那一刻才唤醒', async () => {
  // 用户 2026-11-22 的规则：人格封存之前情绪/记忆/自进化一律休眠。
  // 封存标记只住在灵魂卡上 —— 身份卡有内容不代表她出生了。
  const { ctx, dispose } = await boot(Humanity.Config({}))
  try {
    const plane = ctx.get(DATA_PLANE_NAMESPACE)
    assert.deepEqual(memoryToolsOf(ctx), [], '起点：还没出生 ⇒ 记忆工具不注册')

    const identityView = (await plane.describe()).namespaces.find((entry) => entry.ns === IDENTITY_NAMESPACE)
    await plane.replace(IDENTITY_NAMESPACE, filledIdentity(), identityView.revision)
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.deepEqual(memoryToolsOf(ctx), [], '只认识对方 ≠ 她出生了（记忆仍然休眠）')

    const soulView = (await plane.describe()).namespaces.find((entry) => entry.ns === SOUL_NAMESPACE)
    await plane.replace(SOUL_NAMESPACE, sealedSoul(), soulView.revision)

    await waitFor(
      () => memoryToolsOf(ctx).length === 2,
      '封存灵魂卡之后记忆工具应当注册（这说明启动判据读的是她那张卡）',
    )
  } finally {
    await dispose()
  }
})
