/**
 * 投影的空态：**一份字面量，两侧共用**。
 *
 * ### 为什么要单独一个文件
 *
 * 「宿主还没把投影推过来时，界面显示什么」这件事，客户端和宿主以前各写了一遍
 * —— 逐字节相同的 40 行。两边类型各自演化之后，函数体一致这件事只是巧合：
 * 宿主多加一个字段、客户端忘了跟，界面就会读到 `undefined`，而这种错不会在编译期出现。
 *
 * 现在字面量只在这里一份，两边各自用**自己的**类型去接（`host/evolution/section.ts`
 * 的 `EvolutionDocument` 与 `client/evolution-channel.ts` 的那份）。哪边字段对不上，
 * 那边就编译不过 —— 这正是我们要的保护。
 *
 * 刻意不 import 任何东西：客户端会把它打进浏览器包，不能牵出宿主代码。
 * @module humanity/evolution/empty-document
 */

/** 投影空态的原始值（两侧各自用它给自己的类型赋值）。 */
export function emptyEvolutionDocumentValues() {
  return {
    status: {
      enabled: false,
      started: false,
      sleeping: false,
      energy: 0,
      dayCount: 0,
      maxPerDay: 0,
      lastWakeAt: '',
      nextAt: '',
      taskReady: false,
      busy: false,
      lastError: '',
      lastSettleError: '',
      lastTurnTools: 0,
      busySince: '',
      lastAppraise: '',
      roomText: '',
      roomPath: '',
      roomTarget: '',
    },
    diary: [],
    works: [],
    threads: [],
    grow: { candidates: [], lastRun: { at: '', wrote: [], queued: [], note: '' } },
    tell: { pending: '', pendingShow: '', lastAt: '', lastText: '', lastShow: '', unread: false, lastReason: '' },
    transfer: { name: '', mime: '', base64: '' },
    request: { op: '', value: '' },
    timeBase: { effective: '', source: '' },
    diaryStats: { total: 0, opened: 0 },
    reminders: [],
    notice: '',
  }
}
