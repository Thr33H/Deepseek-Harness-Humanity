/**
 * 卡片工具的**返回值**：结果形状、输出 schema、构造与渲染。
 *
 * 为什么单独一个文件：几个工具共用同一套结果契约与同一段渲染，而这段契约的读者是**模型**
 * （P-003 要求"用对话消息展示实际写入内容"）。放在工具定义里会让"契约"和"参数说明"
 * 两份长文本挤在一个文件里，改一处要读三处。
 * @module humanity/persona/tool-result
 */
import type { CardEntry, CardField, CardIssue, CardSection } from './types.js'

/** 工具结果里的问题条目（P-011：结构化，措辞由 Agent 组织）。 */
export interface ResultIssue {
  code: string
  path: string
  severity: string
  message: string
}

/** 工具返回的规范值。字段与下面的 `RESULT_SCHEMA` 一一对应。 */
export interface CardToolValue {
  ok: boolean
  card: 'soul' | 'identity'
  action: string
  message: string
  fields: Array<{ key: string; value: string }>
  sections: Array<{ title: string; items: string[] }>
  entries: Array<{ key: string; value: string }>
  issues: ResultIssue[]
}

/**
 * 工具输出契约。
 *
 * 输出 schema 不是模型可见的参数（只有 `parameters` 进 prompt），所以这里刻意用**宽类型**：
 * 契约的作用是让结果可被机器读取与回放，不是替模型做约束。
 */
export const RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean', required: true, description: '是否真的写入成功' },
    card: { type: 'string', required: true, description: 'soul | identity' },
    action: { type: 'string', required: true, description: 'init | update | profile' },
    message: { type: 'string', required: true, description: '一句话结论；失败时说明为什么没写入' },
    fields: {
      type: 'array',
      required: true,
      description: '写入后生效的固定字段',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: { key: { type: 'string', required: true }, value: { type: 'string', required: true } },
      },
    },
    sections: {
      type: 'array',
      required: true,
      description: '写入后生效的小节',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string', required: true },
          items: { type: 'array', required: true, items: { type: 'string' } },
        },
      },
    },
    entries: {
      type: 'array',
      required: true,
      description: '写入后生效的词条（只有身份卡有）',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: { key: { type: 'string', required: true }, value: { type: 'string', required: true } },
      },
    },
    issues: {
      type: 'array',
      required: true,
      description: '结构化问题清单；`ok:false` 时至少一条 rejected',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          code: { type: 'string', required: true },
          path: { type: 'string', required: true },
          severity: { type: 'string', required: true },
          message: { type: 'string', required: true },
        },
      },
    },
  },
} as const

/** 把校验问题转成结果里的条目。 */
export function toResultIssues(issues: readonly CardIssue[]): ResultIssue[] {
  return issues.map((issue) => ({ code: issue.code, path: issue.path, severity: issue.severity, message: issue.message }))
}

/** 卡片内容的快照（只含可 JSON 化的内容）。 */
export interface CardSnapshot {
  fields: readonly CardField[]
  sections: readonly CardSection[]
  entries: readonly CardEntry[]
}

/** 快照 → 工具结果的那三个数组。 */
function snapshotOf(view: CardSnapshot): Pick<CardToolValue, 'fields' | 'sections' | 'entries'> {
  return {
    fields: view.fields.map((field) => ({ key: field.key, value: field.value })),
    sections: view.sections.map((section) => ({ title: section.title, items: [...section.items] })),
    entries: view.entries.map((entry) => ({ key: entry.key, value: entry.value })),
  }
}

/** 一次成功的写入结果。 */
export function success(
  card: 'soul' | 'identity',
  action: string,
  view: CardSnapshot,
  message: string,
): CardToolValue {
  return { ok: true, card, action, message, ...snapshotOf(view), issues: [] }
}

/**
 * 一次被拒绝的写入结果。
 *
 * 失败**不抛异常**而是返回结构化结果：这条路径的读者是模型，"为什么没写入"必须和成功结果
 * 走同一条渲染通道；否则模型只会看到一句无上下文的工具错误，然后照旧向对方宣布写好了。
 */
export function refusal(
  card: 'soul' | 'identity',
  action: string,
  view: CardSnapshot,
  message: string,
  issues: readonly CardIssue[] = [],
): CardToolValue {
  return { ok: false, card, action, message, ...snapshotOf(view), issues: toResultIssues(issues) }
}

/** 工具结果 → 给模型看的文本。成功时展示实际写入内容（P-003 要求"用对话消息展示"）。 */
export function renderValue(value: CardToolValue): string {
  const head = value.card === 'soul' ? '你自己' : '对方'
  // 成功时也要把调用方写的那句话打出来：生日没记上、对方那三项没写进去这类"部分降级"，
  // 全都放在 message 里；只打"已写入"会让模型以为一切都成了。
  const lines = [value.ok ? value.message : `没有写入（${head}，${value.action}）：${value.message}`]

  if (value.ok) {
    const fields = value.fields.filter((field) => field.value !== '')
    if (fields.length > 0) {
      lines.push('', '固定字段：')
      for (const field of fields) lines.push(`- ${field.key}：${field.value}`)
    }
    const sections = value.sections.filter((section) => section.items.length > 0)
    if (sections.length > 0) {
      lines.push('', '小节：')
      for (const section of sections) lines.push(`- ${section.title}：${section.items.join('；')}`)
    }
    if (value.entries.length > 0) {
      lines.push('', '词条：')
      for (const entry of value.entries) lines.push(`- ${entry.key}：${entry.value}`)
    }
    lines.push('', '被取代的旧内容已进入历史，不再参与提示词。')
  }

  for (const issue of value.issues) {
    lines.push(`- [${issue.severity}] ${issue.code} @ ${issue.path}：${issue.message}`)
  }
  return lines.join('\n')
}

/** 纯文本内容块。 */
export function text(content: string): Array<{ type: 'text'; text: string }> {
  return [{ type: 'text', text: content }]
}
