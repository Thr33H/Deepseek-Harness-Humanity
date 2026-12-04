/**
 * `humanity_set_time_zone`：让TA**自己**把钟纠正过来。
 *
 * ### 为什么要有这个工具（2026-12-04 对方要求）
 *
 * 时区只有一个来源：配置里那个值。它有两个改法 —— 对方在设置页选，或者TA在这里改。
 * 但**错的时候只有对话里看得出来**（对方一句"现在不对"），所以把其中一个入口放进对话：
 * 她自己问清楚、自己改，而不是让对方去设置页里找一个叫「时区」的格子。
 *
 * ### 为什么只收标准时区名（而不是"差几个小时"）
 *
 * 同一个偏移能对上好几个时区（+8 可以是北京、新加坡、吉隆坡），猜错是常态；
 * 有夏令时的地方更是每年错两次。所以宁可多问一句"你在哪个城市"，也不拿偏移硬凑。
 *
 * ### 三道闸
 *
 * 1. **名先校验**：非法值绝不写进 `process.env.TZ`（会让 `Intl` 在别的模块里抛错）；
 * 2. **写完回读**：进程时区还是旧的，就如实说没成（多半是运维用 `TZ` 环境变量钉死了），
 *    不假装成功；
 * 3. **返回现算的时间**：她能把结果跟对方说的对一下，错了自己再换一个重试。
 * @module humanity/tool-time-zone
 */
import type { defineTool as defineToolType } from '@deepseek-ai/dsh-tools'

import { canonicalZone, localTimeIn } from './clock.js'
import { describeError } from './log.js'

/** 工具名。 */
export const SET_TIME_ZONE_TOOL = 'humanity_set_time_zone'

/**
 * 工具描述（模型可见）。
 *
 * 模型不会读代码，也不知道"同一个偏移能对上好几个时区"这种常识 ——
 * 规矩只能写在描述里，否则它会拿"差 8 小时"硬凑一个。
 */
export const SET_TIME_ZONE_DESCRIPTION = [
  '把「现在几点」这个时间基准改成对方所在的那个时区。改完立刻生效：你的一天、日记算哪一天、什么时候醒来，全都跟着变。',
  '什么时候用：对方说时间不对、日期不对；或者你算出来的时段明显不对（比如中午却以为是半夜）。',
  '参数只收**标准时区名**：Asia/Shanghai、Europe/Berlin、America/New_York 这种。',
  '对方只报了钟点（"现在下午三点"）而没说在哪时：**先问他在哪个城市**，再挑对应的时区名，不要自己猜。',
  '不要用"差几个小时"去凑时区：同一个偏移能对上好几个地方，有夏令时的地区每年还会错两次。',
  '改完会返回「你这边现在是几号几点」。拿它跟对方说的话对一下：对不上就是时区挑错了，换一个再试一次。',
].join('\n')

/** 工具需要的外部事实。 */
export interface SetTimeZoneDeps {
  /** 现在生效的时区（规范名）。 */
  current(): string
  /** 这一项此刻能不能改（部署的设置是否可写）。 */
  writable(): boolean
  /**
   * 把时区定下来并让它立刻生效（关掉自动跟随）。
   * @param zone - 已经校验过的规范名。
   * @throws 写入被拒时抛错（调用方转成一句人话）。
   */
  apply(zone: string): Promise<void>
}

/** 工具结果（模型看到的形状）。 */
export interface SetTimeZoneValue {
  ok: boolean
  message: string
}

/** 结果契约（与留话、记忆同一套写法：纯 JSON Schema 节点 + 纯投影）。 */
const SET_TIME_ZONE_RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean', required: true, description: '时区有没有真的改成' },
    message: { type: 'string', required: true, description: '一句话结论；没改成时说清为什么' },
  },
} as const

/** 把结果摊成模型能读的一段文字。 */
function text(content: string): Array<{ type: 'text'; text: string }> {
  return [{ type: 'text', text: content }]
}

/** 一条结果。 */
function result(ok: boolean, message: string): SetTimeZoneValue {
  return { ok, message }
}

/** 认不出这个时区名时给的话（教它下一步怎么办，不只是说"错了"）。 */
const UNKNOWN_ZONE_HINT =
  '标准名字长这样：Asia/Shanghai、Europe/Berlin、America/New_York。'
  + '只知道城市的话，先问对方在哪个城市，再挑对应的时区。'

/**
 * 定义这个工具。
 * @param defineTool - 官方工具定义助手（经 `loadOptional` 取得）。
 * @param deps - 外部事实。
 * @returns 可交给 `tools.register` 的工具定义。
 */
export function defineSetTimeZoneTool(defineTool: typeof defineToolType, deps: SetTimeZoneDeps) {
  return defineTool({
    name: SET_TIME_ZONE_TOOL,
    description: SET_TIME_ZONE_DESCRIPTION,
    parameters: {
      timeZone: {
        type: 'string',
        description: '标准时区名，例如 Asia/Shanghai（不能写“北京时间”“东八区”“差8小时”这类说法）',
      },
    },
    output: {
      schema: SET_TIME_ZONE_RESULT_SCHEMA,
      render: (_args, value) => text((value as SetTimeZoneValue).message),
    },
    async execute(args: Record<string, unknown>): Promise<SetTimeZoneValue> {
      if (!deps.writable()) {
        return result(false, '这个部署的设置是只读的，时区改不了（要么设置通道没挂上，要么被固定成了只读）。')
      }
      const asked = typeof args.timeZone === 'string' ? args.timeZone.trim() : ''
      if (asked === '') return result(false, `要给一个标准时区名。${UNKNOWN_ZONE_HINT}`)
      // 先校验再落笔：别名要归一（Asia/Chongqing → Asia/Shanghai），假名字一律挡住。
      const zone = canonicalZone(asked)
      if (zone === undefined) return result(false, `「${asked}」不是一个标准时区名。${UNKNOWN_ZONE_HINT}`)
      const before = deps.current()
      if (before === zone) {
        return result(true, `时区本来就是 ${zone}，没有改。你这边现在是 ${localTimeIn(zone)}。`)
      }
      try {
        await deps.apply(zone)
      } catch (error) {
        return result(false, `时区没改成：${describeError(error)}`)
      }
      /**
       * 写完必须回读。
       *
       * 为什么不能"写进去了就算成功"：设置写的是一份偏好，真正生效的是**进程时区**。
       * 两者万一没接上（宿主的设置通道变了、进程里改不动），她已经照着假时间在说话了 ——
       * 而对方什么都不会知道。这里宁可直接说没成。
       */
      const after = deps.current()
      if (after !== zone) {
        return result(
          false,
          `写进去了，但进程时区仍然是 ${after}，没有切过来。这是插件的缺陷（不是对方用错），请把这句话原样留给维护者。`,
        )
      }
      return result(
        true,
        `时区已经定成 ${zone}（原来是 ${before}）。你这边现在是 ${localTimeIn(zone)}。`
        + '拿这个时间跟对方说的对一下：对不上就是时区挑错了，换一个再试一次。',
      )
    },
  })
}
