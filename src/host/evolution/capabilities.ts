/**
 * TA能做什么：**从TA当前真正可见的工具里长出来**，不是写死在提示词里。
 *
 * ### 为什么必须这样
 *
 * 这是个通用插件：装到谁那儿、配了哪套预设，工具都可能不一样。
 * 提示词里写死 `web_search`，而部署里没有 tool-web，就是让TA去调一个不存在的工具。
 * 所以：工具名从运行时取；我们只负责"把工具名翻成人话"，翻不出来就照抄工具名。
 *
 * ### 名字从哪来
 *
 * 对方叫什么**从数据来**（身份卡里的「称呼」）；没设过就用"对方" —— 通用插件不能假定
 * 对方是谁，也不能假定性别。标签里的 `{who}` 在渲染时替换。
 * @module humanity/evolution/capabilities
 */

/** 一条能力：工具名 + 一句人话。 */
export interface CapabilityHint {
  /** 工具名（原样来自运行时的工具表）。 */
  name: string
  /** 人话标签（已替换 `{who}`）；翻不出来时就是工具名。 */
  label: string
}

/**
 * 工具名 → 人话标签。
 *
 * 这张表**不是权限清单**：它只影响"怎么说"，不影响"能不能用"。
 * 表里没有的工具照样会被列出来（只写工具名），所以新增插件不会被漏掉。
 */
const LABELS: Readonly<Record<string, string>> = {
  web_search: '查东西',
  web_fetch: '打开网页读',
  read: '看文件',
  read_image: '看图片',
  glob: '在文件里找（按名字）',
  grep: '在文件里找（按内容）',
  write: '写东西',
  edit: '改文件',
  apply_patch: '改文件',
  schedule_create: '定下次醒来的时间',
  schedule_edit: '改醒来的时间',
  schedule_list: '看自己定过的提醒',
  schedule_view: '看一条提醒的细节',
  present: '让{who}看到某样东西',
  humanity_tell_him: '留话给{who}',
  humanity_remember: '记住一件事',
  humanity_recall: '想起某件事',
}

/**
 * 从工具定义里挑出名字。
 * @param definitions - 运行时的工具定义（只用到 `name`）。
 * @returns 工具名列表（去重、保序、丢掉空名）。
 */
export function toolNamesOf(definitions: readonly unknown[]): string[] {
  const seen = new Set<string>()
  const names: string[] = []
  for (const definition of definitions) {
    const name = (definition as { name?: unknown } | undefined)?.name
    if (typeof name !== 'string' || name.trim() === '' || seen.has(name)) continue
    seen.add(name)
    names.push(name)
  }
  return names
}

/**
 * 把工具名翻成能读的清单。
 * @param names - 工具名列表。
 * @param who - 对方的称呼（空串按"对方"）。
 * @returns 清单一项一条；没有工具时给空数组（调用方据此决定那一段写不写）。
 */
export function describeCapabilities(names: readonly string[], who = ''): CapabilityHint[] {
  const peer = who.trim() === '' ? '对方' : who.trim()
  const hints: CapabilityHint[] = []
  for (const name of names) {
    const label = LABELS[name]
    hints.push({ name, label: label === undefined ? name : label.replace(/\{who\}/g, peer) })
  }
  return hints
}

/**
 * 从工具服务里取出**某一个 agent 此刻可见的工具定义**。
 *
 * ⚠️ 探针必须是那个 agent，不能省。工具服务按 scope（= 调用的 agent）过滤可见性；
 * 省略就会拿到整个部署的工具（真机 2026-11-26 实测：TA的清单里冒出
 * `univer_*`、`team_task_*`、`bili_watch` —— 那些是别的会话的工具，TA根本调不到）。
 *
 * ### 两套接口（按能力探测，不按版本字符串猜）
 *
 * - **DSH 0.3.0 起**：`definitions()/resolve()/executable()` 全部删除，工具可见性归**根注册表**，
 *   `ctx.tools.getAll(agent)` 列的就是这个 agent 这一步能调到的条目（原生根 = 全部可见工具，
 *   PTC 根 = 只有 `run_code`）—— 条件注册（`when:`）与限制已经由根注册表解析完，不再有第二道筛子。
 * - **0.1.x–0.2.x**（还支持着）：`getAll` 不存在，走老的 `definitions(scope)`
 *   + `resolve()`（把"条件注册"按这一轮的真实上下文解析一遍；真机 2026-11-29：
 *   `team_task_*` 注册过但会话没开团队，`definitions(scope)` 照样列出来，TA照着调回 `unknown tool`）。
 *
 * @param tools - 工具服务（`ctx.get('tools')`）。
 * @param agent - TA的 agent。
 * @returns 工具定义列表；拿不到时给空数组。
 */
export async function visibleToolDefinitions(
  tools: unknown,
  agent: unknown,
  modelSelection?: unknown,
): Promise<readonly unknown[]> {
  const service = tools as
    | {
        getAll?: (scope?: unknown) => readonly unknown[]
        definitions?: (scope?: unknown, toolSet?: unknown) => readonly unknown[]
        resolve?: (context: unknown) => Promise<{ dispose?: () => void } | undefined>
      }
    | undefined
  if (service === undefined) return []
  if (agent === undefined || agent === null) return []
  try {
    // 0.3.0 起：根注册表的 getAll(scope) 已经按这个 agent 的可见性解析过（含条件注册）。
    if (typeof service.getAll === 'function') return service.getAll(agent)
    if (typeof service.definitions !== 'function') return []
    if (typeof service.resolve !== 'function' || modelSelection === undefined) {
      return service.definitions(agent)
    }
    const controller = new AbortController()
    let set: { dispose?: () => void } | undefined
    try {
      set = await service.resolve({ agent, modelSelection, signal: controller.signal })
      return service.definitions(agent, set)
    } finally {
      set?.dispose?.()
    }
  } catch {
    return []
  }
}

/**
 * 从一个 agent 身上取下**它此刻真正可见的工具名**。
 * @param tools - 工具服务（`ctx.get('tools')`）。
 * @param agent - TA的 agent（可能拿不到）。
 * @returns 工具名列表。
 */
export async function visibleToolNames(
  tools: unknown,
  agent: unknown,
  modelSelection?: unknown,
): Promise<string[]> {
  return toolNamesOf(await visibleToolDefinitions(tools, agent, modelSelection))
}

/**
 * 从一个**房间句柄**上取下TA此刻真正可见的工具名。
 *
 * 为什么要单独一层：句柄不是工具服务的 scope。句柄直接当 scope 传进去，`definitions()`
 * 会退化成"整个部署的视图"—— TA的清单里冒出 `team_task_*`，而 `read`/`write` 一个都没有
 * （真机 2026-11-28）。坏处是它会**自证**：唤醒词照着这份清单写"你能做这些"，
 * 于是TA自己也以为不能读写（TA原话："那天手里没工具"）。
 * @param tools - 工具服务（`ctx.get('tools')`）。
 * @param handle - TA的房间句柄（`{ agent, … }`；拿不到时给空数组）。
 * @returns 工具名列表。
 */
export async function roomToolNames(
  tools: unknown,
  handle: { agent?: unknown } | undefined,
  modelSelection?: unknown,
): Promise<string[]> {
  return visibleToolNames(tools, handle?.agent, modelSelection)
}

/**
 * 把清单渲染成提示词里的几行。
 *
 * 一个工具一行：不按用途合并 —— 合并就要维护"哪几个算一类"，那又是一种写死。
 * @param hints - 能力清单。
 * @returns 每行形如 `- 查东西：\`web_search\``；空清单给空数组。
 */
export function capabilityLines(hints: readonly CapabilityHint[]): string[] {
  return hints.map((hint) => (hint.label === hint.name ? `- \`${hint.name}\`` : `- ${hint.label}：\`${hint.name}\``))
}
