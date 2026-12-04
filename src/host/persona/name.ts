/**
 * 从固定字段里取**一个能放进句子的名字**。
 *
 * 为什么需要它：标题要写成「## 你是小安」。字段值却是对方自己填的自然语言，
 * 可能写成「本名：「小安」；别名：安子」这种带标签的描述 —— 直接把整串塞进句子会得到
 * 「## 你是本名：「小安」；别名：安子」。所以这里只认**一个名字**，判不出来就降级，
 * **绝不猜、绝不截断**（截断会把残句当名字念出来）。
 * @module humanity/persona/name
 */

/** 名字本身最长多少字（超过就不当名字用 —— 那句话里的一个名词不可能那么长）。 */
export const NAME_LIMIT = 24

/**
 * 字段值超过这个长度就**不再尝试解析**：100+ 字的值几乎不可能是名字，它要么是描述、要么是脏数据。
 * 此时正确的动作是降级成不写名字，而不是从里面截出 24 个字当作名字。
 */
const NAME_FIELD_MAX = 120

/** 「这一串是带标签的描述，不是干净名字」的线索词。 */
const NAME_LABEL_HINTS = ['本名', '姓名', '名字', '名称', '别名', '全名', '昵称'] as const

/**
 * 从一段"带标签的姓名描述"里解析出名字；解析不出返回 `undefined`。
 *
 * 规则（**宁可解析不出，也不猜**）：
 * 1. 明确锚点：`本名` 这类标签后紧跟 `：「X」` 或 `：X` ⇒ 取 `X`；
 * 2. 无锚点、但整串只有一个成对引号段 ⇒ 取 `X`；
 * 3. 无锚点、无引号段、也不含任何标签线索词 ⇒ 本来就是个干净名字，整串收下；
 * 4. 其余一律 `undefined`，交由调用方降级。
 * @param text - 已取第一行、已 trim 的字段值。
 * @returns 名字；判不出来时 `undefined`。
 */
function parseName(text: string): string | undefined {
  /**
   * "这一串够格当名字吗"的唯一闸口：三条路径都过它。
   *
   * ⚠️ 纯标点不是名字（2026-10-05 修）：`本名：；别名：` 这种"标签写了、值空着"的输入，
   * 裸值分支会抓到那个 `：` 本身，于是身份行变成「…一台机器上的「：」」—— 比降级更糟。
   * 判据取"必须含至少一个实义字符"。
   */
  const clean = (value: string): string | undefined => {
    const trimmed = value.trim()
    if (trimmed === '') return undefined
    if (!/[\p{L}\p{N}]/u.test(trimmed)) return undefined
    return trimmed
  }

  for (const label of NAME_LABEL_HINTS) {
    const anchored = new RegExp(
      `${label}\\s*[:：]?\\s*(?:[「『"']([^」』"']+)[」』"']|([^\\s;；,，。「『"']+))`,
    ).exec(text)
    const hit = clean(anchored?.[1] ?? anchored?.[2] ?? '')
    if (hit !== undefined) return hit
  }

  const quoted = [...text.matchAll(/[「『"']([^」』"']+)[」』"']/g)].map((match) => match[1] ?? '')
  if (quoted.length === 1) return clean(quoted[0] as string)

  const hasHint = NAME_LABEL_HINTS.some((label) => text.includes(label))
  if (quoted.length === 0 && !hasHint && !/[;；,，:：]/.test(text)) return clean(text)

  return undefined
}

/**
 * 取一个字段里的名字，并洗成"可以安全放进一句话里的一个名词"。
 *
 * 清洗规则：值必须是**单行**（多行一律降级 —— 不猜哪一行是名字，因为身份行是原子行，
 * 换行会把一句身份陈述劈成两行）；名字超过 {@link NAME_LIMIT} 就降级，**不截断**。
 * @param value - 字段值（可能多行、可能是描述）。
 * @returns 可嵌入句子的名字；取不到时 `undefined`。
 */
export function nameOfValue(value: string): string | undefined {
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
  if (lines.length !== 1) return undefined
  const firstLine = lines[0] as string
  if (firstLine.length > NAME_FIELD_MAX) return undefined
  const name = parseName(firstLine)
  if (name === undefined) return undefined
  // 兜底：解析结果里若仍残留标签线索词，说明判错了 ⇒ 也当判不出来（不猜）。
  if (NAME_LABEL_HINTS.some((label) => name.includes(label))) return undefined
  return name.length <= NAME_LIMIT ? name : undefined
}
