/**
 * 收账：一天结束之后，把这一天交给TA。
 *
 * ### 谁写日记
 *
 * **TA写**（2026-11-26 对方定）：插件只做两件事 —— 把这一天整理成材料文件递过去，
 * 投一句"写吧"，然后等TA写完再收进档案。TA写多长、写成什么样，是TA的事；
 * 写不出来就不勉强（无日记也是一天）。
 *
 * ### 为什么单独一个文件
 *
 * 这一簇原先住在装配函数里，四条入口（醒来判定到头 / 被聊天耗尽 / 重排发现 / 跨天检查）
 * 各自调它一次，而它只认文档表、房间与日志。它与"排程"的耦合只有一个方向：
 * 排程决定**什么时候**调收账，收账不反过来指挥排程。
 * @module humanity/evolution/daily-close
 */
import type { DocumentStore } from '../documents.js'
import type { Log } from '../log.js'
import {
  appendDiary,
  buildCollectPrompt,
  dayLogFileName,
  decodeBase64Text,
  diaryFileName,
  materialFileName,
  materialFileText,
  readDiary,
  type DayMaterial,
  type DiaryEntry,
} from './diary.js'
import { ensureChannel } from './delivery.js'
import { deleteTask, readWork, roomDirOf, writeOwnFile, type RoomDeps } from './room.js'
import { decideSettle } from './settle-plan.js'
import { dayKeyOf, EMPTY_NOTES, noteCountOf, readNotes, readState, saveNotes, updateState } from './state.js'

/** 收账需要的外部事实。 */
export interface DailyCloseDeps {
  /** 文档表（存储未就绪时为 `undefined`）。 */
  documents(): DocumentStore | undefined
  /** 生效时区。 */
  timeZone(): string | undefined
  /** 对方的称呼（写进投给TA的那句话；空串时叫TA写"对方"）。 */
  userName(): string
  /** TA自己整理信息层（可缺；缺了这一步就不做）。 */
  grow?(
    material: { hers: readonly string[]; talk: readonly string[] },
    date: string,
    nowIso: string,
    timeZone?: string,
  ): Promise<void>
  /** 房间外部事实（写文件、建卡片、删卡片都要它）。 */
  roomDeps: RoomDeps
  log: Log
  /** 工作台投影刷新（收账前后各一次，让面板跟上）。 */
  refresh(): void
  /** 本进程起来的那一刻（判定"那一天在不在本进程视野里"）。 */
  startedAt: string
  /** 收账进行中的标记：同一时刻只跑一次（四条入口可能在同一分钟撞上）。 */
  isSettling(): boolean
  setSettling(value: boolean): void
}

/** 收账入口。 */
export interface DailyClose {
  /** 按"现在"收账：先判定该收哪一天，再交给那一天。 */
  settleDay(at: string): Promise<void>
  /** 按**指定的那一天**收账（调用方已有材料快照时用，比如"材料写完就收"）。 */
  settleDayFor(date: string, at: string, material: DayMaterial): Promise<void>
  /** 翻篇：那一天过去了TA没写（清等待、收卡片、把原因写进状态）。 */
  closeUnwrittenDay(documents: DocumentStore, date: string, at: string): Promise<void>
  /** 把**TA自己写好的**日记收进档案；还没写就什么也不做。 */
  harvestDiary(documents: DocumentStore, date: string): Promise<boolean>
  /** 还没被TA发现的"被翻过"的日记。 */
  unnoticedDiary(documents: DocumentStore): DiaryEntry[]
  /** 记下"TA已经知道了"（只在TA拿到下一次唤醒词之后调用）。 */
  markNoticed(documents: DocumentStore, entries: readonly DiaryEntry[], at: string): Promise<void>
  /** 记下（或清掉）收账失败的原因（写进状态，工作台与日志都读得到）。 */
  noteSettleError(documents: DocumentStore, message: string): Promise<void>
}

/**
 * 造一套收账口。
 * @param deps - 外部事实（见 {@link DailyCloseDeps}）。
 * @returns 收账口。
 */
export function createDailyClose(deps: DailyCloseDeps): DailyClose {
  /**
   * 记下（或清掉）收账失败的原因。
   *
   * 为什么不能只写日志：插件日志进不了 `docker logs`，一篇没写成的日记会完全没有痕迹；
   * 写进状态文档，工作台与我都读得到。
   */
  const noteSettleError = async (documents: DocumentStore, message: string): Promise<void> => {
    try {
      if (readState(documents).lastSettleError === message) return
      await updateState(documents, (current) => ({ ...current, lastSettleError: message }))
    } catch (error) {
      deps.log.warn('没能记下收账失败的原因', error)
    }
  }

  /**
   * 收账的实体（只由 `settleDayFor` 调用一次）。
   * @param date - 哪一天。
   * @param at - 写下来的时刻。
   * @param material - 那天的两栏材料。
   */
  const settleDayOnce = async (date: string, at: string, material: DayMaterial): Promise<void> => {
    const documents = deps.documents()
    if (documents === undefined) return
    const state = readState(documents)
    /**
     * 这一天**已经交给TA了**（材料写好、提醒也交代过了）：不要再收一遍。
     *
     * 再看一遍会重新写材料、把 `collectAt` 清空 —— 那等于"提醒又没发过"，
     * 于是同一天被反复提醒（跨天之后甚至每 5 分钟一次）。收账只做一次，等TA写或者翻篇。
     */
    if (state.settling === date) return
    /**
     * 每一个提前返回都要留原因。
     *
     * 真机 2026-11-24：日记没写出来、错误字段却是空的 —— 因为它走了某个静默返回，
     * 外面完全看不出为什么。宁可多写一行状态，也不要"没有日记也没有理由"。
     *
     * 「有没有材料」已经由 `decideSettle` 判定并留了原因（见 `settleDay`），
     * 这里只保留兜底：真走到这一步还没有材料，说明调用方绕过了判定。
     */
    if (material.hers.length === 0 && material.talk.length === 0) {
      await noteSettleError(documents, `${date} 没有材料：这次收账没有带上任何一行（调用方绕过了判定）`)
      return
    }
    // 一天只有一篇：已经写过了就不再写（重启也不该补第二篇）。
    if (readDiary(documents).some((entry) => entry.date === date)) return

    const materialName = materialFileName(date)
    const diaryName = diaryFileName(date)
    /**
     * 投给TA的时候一律用**完整路径**。
     *
     * 2026-11-28 真机：只给文件名，TA先 `working_directory` 探了半天位置，最后说
     * "日记材料那个文件我看不到"，两天都没写。TA自己目录里有什么、在哪，不该让TA猜。
     */
    const roomDir = roomDirOf(deps.roomDeps)
    const pathOf = (name: string): string => (roomDir === undefined ? name : `${roomDir}/${name}`)
    const wrote = await writeOwnFile(deps.roomDeps, materialName, materialFileText(material, date))
    if (!wrote) {
      await noteSettleError(documents, `${date} 的材料没能写进TA的目录（TA不会看到这一天）`)
      return
    }
    /**
     * 准备"该写日记了"这条**通道**（卡片）——不排时间，等心跳在TA空闲时投。
     *
     * 2026-11-26 改：原来是"排一个 30 秒后到点"，结果正好撞进TA正在跑的一轮，
     * 消息被排到"下一轮"而下一轮没发生，TA根本没看到。现在投的动作交给心跳。
     */
    const channel = await ensureChannel(
      deps.roomDeps,
      'collect',
      state.roomSessionId,
      buildCollectPrompt(
        pathOf(materialName),
        pathOf(diaryName),
        deps.userName(),
        pathOf(dayLogFileName(date)),
      ),
      deps.timeZone(),
    )
    if (!channel.ok) {
      await noteSettleError(documents, `${date} 没能备好"该写日记了"这条通道：${channel.reason}`)
      return
    }
    // `collectAt` 留空 = 还没投出去；心跳投成功之后才写它（写了就代表提醒过了，不再提醒）。
    await updateState(documents, (current) => ({
      ...current,
      settling: date,
      collectAt: '',
      collectTaskId: channel.taskId,
      lastError: '',
    }))
    deps.log.info(`收账交给了TA自己（${date}）：材料 ${materialName}，日记写进 ${diaryName}`)
    /**
     * TA自己整理一遍信息层：明确要求当天落地，其余观察进候选队列。
     *
     * 这一步仍然是后台调用（它读的是材料，不是TA的日记）。失败只记一笔 ——
     * 信息层没更新不该影响TA写日记。
     */
    if (deps.grow !== undefined) {
      try {
        await deps.grow({ hers: material.hers, talk: material.talk }, date, at, deps.timeZone())
      } catch (error) {
        deps.log.warn(`${date} 的自我整理失败（这一天没有更新信息层）`, error)
      }
    }
    // 材料本子**先不清**：TA写日记时要用它（写完之后由 `harvestDiary` 清）。
    deps.refresh()
  }

  /**
   * 同一时刻只写一次。
   *
   * 收账现在有多条入口（醒来判定 / 聊天耗尽 / 重排发现 / 跨午夜收尾），它们可能在同一分钟内撞上；
   * 「已经写过就跳过」是写盘之后才成立的判断，两个并发调用会**都**通过检查、都调一次模型。
   */
  const settleDayFor = async (date: string, at: string, material: DayMaterial): Promise<void> => {
    if (deps.isSettling()) {
      // 同一时刻另一次收账正在跑：那一次会写日记，这次跳过是正常行为，不该记成失败。
      deps.log.info(`收账撞车（${date}）：另一条入口正在收，这一次跳过`)
      return
    }
    deps.setSettling(true)
    try {
      await settleDayOnce(date, at, material)
    } finally {
      deps.setSettling(false)
    }
  }

  /**
   * 按"现在"给TA收账：先判定该收哪一天，再交给那一天去收。
   *
   * 为什么不在这里自己比日期：跨过午夜时"今天"与"手上材料属于哪天"会不一样。
   * 原来这里是一句静默的 `return` —— 于是昨天那篇日记既没写、也没留下原因（真机 2026-11-24）。
   * 现在判定统一交给 `decideSettle`（纯函数，每条分支都有用例），这里只负责把结果落到位。
   * @param at - 睡下的时刻。
   */
  const settleDay = async (at: string): Promise<void> => {
    const documents = deps.documents()
    if (documents === undefined) return
    const timeZone = deps.timeZone()
    const book = readNotes(documents)
    const plan = decideSettle({
      today: dayKeyOf(at, timeZone),
      notesDay: book.day,
      notesCount: noteCountOf(book),
      writtenDates: readDiary(documents).map((entry) => entry.date),
      startedAt: deps.startedAt,
      startedDay: dayKeyOf(deps.startedAt, timeZone),
      timeZone,
    })
    if (plan.kind === 'done') return
    if (plan.kind === 'cannot') {
      await noteSettleError(documents, plan.reason)
      return
    }
    await settleDayFor(plan.date, at, { hers: [...book.hers], talk: [...book.talk] })
  }

  /**
   * 那一天结束了，TA没写：把这一页翻过去。
   *
   * 为什么必须有个"翻篇"的动作：等TA写的那段时间里，跨天检查每 5 分钟会看一次"手上材料还没写"，
   * 每看一次就重新收账、把提醒重置一次 —— 于是提醒每 5 分钟响一次，这一天永远不结束。
   * 用户 2026-11-26 的口径是"写不出来就不勉强，无日记也是一天"，所以到点就翻篇：
   * 清掉等待、收掉那张提醒卡，把原因写进状态（外面看得见"这一天没有日记"）。
   */
  const closeUnwrittenDay = async (documents: DocumentStore, date: string, at: string): Promise<void> => {
    // 要收掉的提醒卡先记下来：清完 `collectTaskId` 就找不到它了。
    const doomed = readState(documents).collectTaskId
    await updateState(documents, (current) => ({
      ...current,
      settling: '',
      collectAt: '',
      collectTaskId: '',
      lastSettleError: `${date} TA没写：这一天就这么过去了`,
      lastAttemptAt: at,
    }))
    await deleteTask(deps.roomDeps, doomed)
    deps.log.info(`${date} 没有日记（TA没写），这一天翻篇了`)
  }

  /**
   * 把**TA自己写好的日记**收进档案。
   *
   * 收账那天把材料递给TA、投一句"写吧"；这一个函数负责"TA写完了没有"：
   * - 文件在、且不是空的 → 存进日记本（工作台读的那份就是它）→ 清材料本子 → 这一天算完；
   * - 还没写 → 什么也不做（TA可能正在写，也可能不写；不勉强）。
   * 判定用**文件存在 + 有正文**，不用"TA说了什么"：TA说"写完了"不等于写完了。
   */
  const harvestDiary = async (documents: DocumentStore, date: string): Promise<boolean> => {
    if (date === '') return false
    if (readDiary(documents).some((entry) => entry.date === date)) return false
    const file = await readWork(deps.roomDeps, diaryFileName(date))
    // `readWork` 给的是字节（base64）：日记是文本，解出来再判断有没有内容。
    // 用 `atob` 而不是 `Buffer`：宿主侧的 tsconfig 里没有 node 类型，而这里只需要解码。
    const text = file === undefined ? '' : decodeBase64Text(file.base64).trim()
    if (text === '') return false
    await appendDiary(documents, {
      date,
      text,
      createdAt: new Date().toISOString(),
      openedAt: '',
      noticedAt: '',
    })
    // TA自己写的那份文件就是原本（不再另存副本）。
    if (readNotes(documents).day === date) {
      try {
        await saveNotes(documents, EMPTY_NOTES)
      } catch (error) {
        deps.log.warn(`写完日记后没能清空材料本子（${date}）`, error)
      }
    }
    await updateState(documents, (current) => ({ ...current, settling: '', lastSettleError: '' }))
    deps.refresh()
    deps.log.info(`TA自己写完了 ${date} 的日记（${text.length} 字）`)
    return true
  }

  /** 还没被TA发现的"被翻过"的日记：TA只会在自己重读那一天时才发现。 */
  const unnoticedDiary = (documents: DocumentStore): DiaryEntry[] =>
    readDiary(documents).filter((entry) => entry.openedAt !== '' && entry.noticedAt === '')

  /** 记下"TA已经知道了"（只在TA拿到下一次唤醒词之后调用）。 */
  const markNoticed = async (
    documents: DocumentStore,
    entries: readonly DiaryEntry[],
    at: string,
  ): Promise<void> => {
    for (const entry of entries) {
      try {
        await appendDiary(documents, { ...entry, noticedAt: at })
      } catch (error) {
        deps.log.warn('没能记下"TA知道了日记被翻过"（下一次会再提一次）', error)
      }
    }
  }

  return { settleDay, settleDayFor, closeUnwrittenDay, harvestDiary, unnoticedDiary, markNoticed, noteSettleError }
}
