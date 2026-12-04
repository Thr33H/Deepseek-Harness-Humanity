/**
 * `humanity_init`：第一次见面时把两张卡的固定字段交出去，**由封存流程统一写完整**。
 *
 * 为什么工具只交草稿、不再自己给性格：封存 2026-12-03 起是一条**唯一通道**
 * （见 `seal.ts`）—— 工作台、对话、以后任何入口都走同一条：交草稿 → 宿主调一次模型
 * 补全TA那一侧并推导性格 → 一次性写完并封存。工具再自己给一份性格，就又是两个来源了。
 *
 * 日常的写入仍然是两个独立工具（`humanity_soul_update` / `humanity_identity_update`）。
 * @module humanity/persona/init
 */
import type { defineTool as defineToolType } from '@deepseek-ai/dsh-tools'

import { IDENTITY_CORE_KEYS, SOUL_CORE_KEYS } from './constants.js'
import type { PersonaSealer } from './seal.js'
import { RESULT_SCHEMA, refusal, renderValue, success, text, type CardToolValue } from './tool-result.js'
import type { CardField } from './types.js'

/** 初始化工具名。带前缀，避免与其它插件的工具撞名。 */
export const INIT_TOOL = 'humanity_init'

/**
 * 工具描述（模型可见）：说清**什么时候交、交什么、封存由谁完成**。
 *
 * ⚠️ 这里必须逐条写明"哪些信息不属于你"：真机反馈（2026-09-24）—— AI 在首次初始化里
 * 把「对TA的称呼」当成了自己的属性写进底色。根因就是描述没划清"你是什么"与
 * "怎么和对方相处"的界线。工具描述是模型唯一能看到的规则来源，含糊一句它就按语义最近的方式归类。
 *
 * ⚠️ 措辞纪律（2026-11-15 真机）：这里**不许**出现"这个 AI""AI 助手"之类的第三人称说法。
 * 模型会照抄工具描述里的词，一律用"你/你自己"。
 */
export const INIT_DESCRIPTION =
  '第一次见面时，把"你是谁"的四项固定字段和"对方是谁"的三项交出去；写与封存由同一个封存流程完成。' +
  `【你自己】soul.fields 只放"你是谁"的稳定事实：${SOUL_CORE_KEYS.join(' / ')}。` +
  '【对方】identity.fields 只放对方的三项：' +
  `${IDENTITY_CORE_KEYS.join(' / ')}。` +
  '以下**不属于**这两处，不要放进去：怎么称呼对方、说话风格、行为边界、原话、关系、注意事项、词条 —— ' +
  '那些在出生之后用 humanity_soul_update / humanity_identity_update 写。' +
  '**性格不用你给**：封存流程会读你交的这份资料，自己给你定出四根轴的范围。' +
  '对方问起你生日、而你也答得出来的话，用顶层参数 birthday（年-月-日）；不知道就别传 —— 不填就按出生那一刻算。' +
  '用法：先在对话里问清对方希望**你**是什么样的人（姓名、性别、风格偏好、常用语言），' +
  '同时问清对方自己的名字、性别、生日；收集齐了一次性交上来，不要为此再等一次确认。' +
  '封存之后本工具永远拒绝再次调用；之后固定字段只能由对方改 —— 你自己的那一侧要用 humanity_soul_profile 先问对方。' +
  '若当前会话的系统提示词里没有任何 Humanity 人格段落（例如极简模式），不要主动发起初始化。'

/** 初始化参数。 */
interface InitArgs {
  soul: { fields: Array<{ key: string; value: string }> }
  identity: { fields: Array<{ key: string; value: string }> }
  /** TA的生日（`YYYY-MM-DD`，可选）：只用来算年龄，不填就按封存时刻算。 */
  birthday?: string
}

/**
 * 定义初始化工具。
 * @param defineTool - 官方工具定义助手（经 `loadOptional` 取得）。
 * @param sealer - 封存流程（唯一通道）。
 * @param setBirthday - 写顶层配置里的生日（可选）。
 * @returns 可交给 `tools.register` 的工具定义。
 */
export function defineInitTool(
  defineTool: typeof defineToolType,
  sealer: PersonaSealer,
  setBirthday?: (value: string) => Promise<void>,
) {
  return defineTool({
    name: INIT_TOOL,
    description: INIT_DESCRIPTION,
    parameters: {
      soul: {
        type: 'object',
        required: true,
        additionalProperties: false,
        description: '你自己：固定字段（姓名 / 性别 / 人格偏好 / 主语言）。',
        properties: {
          fields: {
            type: 'array',
            required: true,
            description: '固定字段的**完整**列表。',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                key: { type: 'string', required: true, description: `字段名：${SOUL_CORE_KEYS.join(' / ')}` },
                value: { type: 'string', required: true, description: '自然语言短文本' },
              },
            },
          },
        },
      },
      identity: {
        type: 'object',
        required: true,
        additionalProperties: false,
        description: '对方：名字 / 性别 / 生日。',
        properties: {
          fields: {
            type: 'array',
            required: true,
            description: '对方固定字段的**完整**列表。',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                key: { type: 'string', required: true, description: `字段名：${IDENTITY_CORE_KEYS.join(' / ')}` },
                value: { type: 'string', required: true, description: '自然语言短文本' },
              },
            },
          },
        },
      },
      birthday: {
        type: 'string',
        description: 'TA自己报的生日（YYYY-MM-DD，不知道就别传）。只用来算"TA多大"，不填就按出生那一刻算。',
      },
    },
    output: {
      schema: RESULT_SCHEMA,
      render: (_args, value) => text(renderValue(value as CardToolValue)),
    },
    execute(args: InitArgs): Promise<CardToolValue> {
      return initialize(sealer, args, setBirthday)
    },
  })
}

/**
 * 一次初始化：把草稿交给封存流程，等它写完再回话。
 *
 * 为什么等（而不是"后台慢慢写"）：这是TA出生那一刻，同一轮下一步的提示词就要读到完整的TA；
 * 而且失败必须当场知道（一辈子只有一次，不能悄悄烂在后台）。
 * @param sealer - 封存流程。
 * @param args - 模型给的参数。
 * @param setBirthday - 写顶层配置里的生日（可选）。
 * @returns 工具结果。
 */
async function initialize(
  sealer: PersonaSealer,
  args: InitArgs,
  setBirthday?: (value: string) => Promise<void>,
): Promise<CardToolValue> {
  const outcome = await sealer.seal({
    fields: sanitizeFields(args.soul?.fields),
    identityFields: sanitizeFields(args.identity?.fields),
  })
  if (!outcome.ok) {
    return refusal('soul', 'init', { fields: [], sections: [], entries: [] }, outcome.reason)
  }

  let birthdayMessage = ''
  const reported = (args.birthday ?? '').trim()
  /**
   * 把"她多大"落成一个**具体日期**（2026-12-04 起）。
   *
   * 为什么她没报也要写：她自己常说的是"那就把今天算作我的生日"——那已经是一个真实的日子。
   * 留空串的话，界面上是一个空格子（只显示占位符"YYYY/MM/DD"和一句"按封存时倒算"），
   * 谁都以为"没记上"（真机 ZhaoHan 就这样误会了一次）。
   * 而且顶层配置本来就是为"迁移、重装之后校准回真实那一天"存在的——写死比每次现算可靠。
   *
   * 认不出的写法（"2001.11.11"、"2001年11月11日"）同样落到出生那天，但要告诉她去改。
   */
  if (setBirthday !== undefined) {
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(reported) ? reported : ''
    const bornDay = outcome.soul.foundation.sealedAt.slice(0, 10)
    const value = iso === '' ? bornDay : iso
    if (value !== '') {
      try {
        await setBirthday(value)
        if (reported !== '' && iso === '') {
          birthdayMessage = `你报的生日「${reported}」不是 年-月-日 的写法，先按你出生的那天（${value}）算；不对的话去工作台改。`
        }
      } catch (error) {
        birthdayMessage = `TA的生日没记上（${error instanceof Error ? error.message : String(error)}），可以去工作台补。`
      }
    }
  }

  const message = [outcome.note, birthdayMessage].filter((line) => line !== '').join(' ')
  return success('soul', 'init', viewOfSoul(outcome.soul), message)
}

/** 只留 `{key, value}` 且都非空的项 —— 模型的参数是外来的，形状先收窄。 */
function sanitizeFields(fields: ReadonlyArray<{ key?: unknown; value?: unknown }> | undefined): Array<{ key: string; value: string }> {
  const out: Array<{ key: string; value: string }> = []
  for (const field of fields ?? []) {
    if (typeof field?.key !== 'string' || typeof field.value !== 'string') continue
    const key = field.key.trim()
    if (key === '') continue
    out.push({ key, value: field.value })
  }
  return out
}

/** 灵魂卡 → 结果快照。 */
export function viewOfSoul(doc: { foundation: { fields: CardField[] }; sections: Array<{ title: string; items: string[] }> }) {
  return { fields: doc.foundation.fields, sections: doc.sections, entries: [] }
}

/** 身份卡 → 结果快照。 */
export function viewOfIdentity(doc: { fields: CardField[]; sections: Array<{ title: string; items: string[] }>; entries: Array<{ key: string; value: string }> }) {
  return { fields: doc.fields, sections: doc.sections, entries: doc.entries }
}
