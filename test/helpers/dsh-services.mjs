/**
 * 测试里挂 DSH 3.x 真实服务时要用的小替身。
 *
 * 3.x 给两个官方服务加了前置依赖，而测试只想测我们自己的接线：
 * - `SystemPrompt` 现在 `static inject = ['sessionProjections']`，并在 `[Service.init]` 里
 *   `await sessionProjections.register(...)` —— 不提供这个服务，`ctx.systemPrompt` 永远不出现。
 * - `settings` 服务（3.x 的 `SettingsForms`）要 `configEditor` + `profileContext` 才激活；
 *   我们的插件只把它当作「该开始挂开关了」的时机信号（真正读写走自有数据面），
 *   所以给一个满足存在性的最小替身即可。
 *
 * `ToolRuntime` 3.x 还 `static inject = ['systemPrompt']`，并且工具执行要有选中的根注册表
 * （`@deepseek-ai/dsh-tool-registry-native`）—— 见 `mountNativeTools()`。
 */
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeRegistry from '@deepseek-ai/dsh-tool-registry-native'

/** `ProjectionHandle` 的最小形状：只够 `await sessionProjections.register()` 通过。 */
const EMPTY_PROJECTION_HANDLE = {
  stateOf: () => undefined,
  readerFor: () => () => undefined,
  dispose: async () => {},
}

/**
 * `sessionProjections` 的替身。
 * @param readPreset - 可选：`(session) => string | null | undefined`，模拟 `agentPreset` 投影的读数。
 *   不传时替身只满足 `SystemPrompt` 的注册（没有可读投影 ⇒ `presetOfAgent` 回退会话头 meta）。
 */
export function sessionProjectionsStub(readPreset) {
  const stub = { register: async () => EMPTY_PROJECTION_HANDLE }
  if (readPreset !== undefined) {
    stub.getProjections = (session) => ({ values: { agentPreset: readPreset(session) ?? null }, meta: {}, asOfSeq: 0 })
  }
  return stub
}

/**
 * 在 ctx 上提供 `sessionProjections` 替身，再挂上真正的 `SystemPrompt`。
 * @param ctx - cordis 上下文。
 * @param readPreset - 见 {@link sessionProjectionsStub}。
 */
export async function mountSystemPrompt(ctx, readPreset) {
  ctx.provide('sessionProjections', sessionProjectionsStub(readPreset))
  await ctx.plugin(SystemPrompt, {})
}

/**
 * 挂上真实的工具运行时 + 原生根注册表（3.x 的执行要有选中的 root）。
 *
 * 顺序：`SystemPrompt`（要先有）→ `ToolRuntime`（inject systemPrompt）→ 原生根（inject tools）。
 * `ctx.tools` 在 `ToolRuntime` 激活后才出现；根注册表一挂上，`execute()` 才有可用的 dispatch 面。
 */
export async function mountNativeTools(ctx) {
  await ctx.plugin(ToolRuntime, {})
  await ctx.plugin(NativeRegistry, {})
  for (let attempt = 0; attempt < 50 && ctx.tools === undefined; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

/**
 * 3.x 的 `settings` 服务最小替身（只为触发 `ctx.inject(['settings'], …)`）。
 * @param documentPath - `documentPath` 字段（部分旧测试会读它，随便给一个合法路径）。
 */
export function settingsStub(documentPath) {
  return {
    writable: true,
    documentPath,
    describe: () => [],
  }
}

/** 一条 `tool-call` 块（3.x `ctx.tools.execute` 吃的是批次）。 */
export function toolCallOf(name, id, args = {}) {
  return { type: 'tool-call', id: `call-${name}`, name, arguments: JSON.stringify(args) }
}

/**
 * 经真实的 3.x 工具管线调一次工具，取回那一条执行结果。
 *
 * @param ctx - 带 `tools` 的上下文。
 * @param name - 工具名。
 * @param args - 参数（对象，这里编成 JSON 字符串——3.x 的 call block 收的是原始 JSON 串）。
 * @param agent - 可选的调用方 agent（进 scope）。
 * @returns `ToolExecutionResult`（`{ isError, content, … }`）。
 */
export async function callTool(ctx, name, args, agent) {
  const batch = await ctx.tools.execute({
    calls: [{ type: 'tool-call', id: `call-${name}`, name, arguments: JSON.stringify(args ?? {}) }],
    signal: new AbortController().signal,
    ...(agent === undefined ? {} : { agent }),
  })
  return batch.results[0].result
}
