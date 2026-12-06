/**
 * P-048 默认值快照的**唯一测试真源**。
 *
 * 此前 `host-config.test.mjs` 与 `host-apply.test.mjs` 各钉一份，加字段时两边都要改
 * （漏一边就是假红）。默认值本身仍是产品决策（改它 = 改 DECISIONS），这里只是把
 * "同一份快照"收敛到一个文件。
 *
 * 出处：DECISIONS P-048（模块默认）+ 2026-09-23 independentJudgment（用户定）
 * + 2026-11-23 自进化重做（她自己的时间：四个模块，醒来的节奏是上限 + 随机间隔）。
 */
export const EXPECTED_DEFAULTS = {
  enabled: true,
  // 2026-11-29：工作台模式。默认 `standard` —— 装上 0.10 的人不该在不知情时
  // 发现自己的人格编辑入口突然变成只读（沉浸）或多出一堆数值输入框（实验）。
  workbenchMode: 'standard',
  independentJudgment: true,
  // 2026-12-03：去 AI 味（用户定：一个开关，打开就启用）。默认开；
  // 它只加一段"别写成 AI 的样子"的纪律，不碰人格内容。
  deAi: true,
  // 2026-12-04：时区只剩一个值（IANA 名，空 = 还没选）。
  // "自动跟随浏览器"那条路删掉了：它只在网页端发消息时才学得到，而且会悄悄改掉刚选好的值；
  // 现在由她自己问、自己改（`humanity_set_time_zone`），或者对方在设置页选。
  timeZone: '',
  // 2026-11-29：出生日期（空 = 按人格封存那一刻算）。手工校准用，迁移后不会把年龄打回零。
  birthday: '',
  modules: {
    // 0.1.13（用户 2026-10-09）：「删除的进历史，要有个保留天数，而不是永久保留」⇒ 新增这一项，
    // 默认 30 天（值取自 `persona/constants.ts` 的 HISTORY_RETENTION_DAYS，不漂移）。
    persona: { enabled: true, historyRetentionDays: 30 },
    // 0.1.18（用户 2026-11-17）：「让它有情感」——默认开，只在沉浸模式生效。
    emotion: { enabled: true },
    // 2026-11-20（记忆重构）：旧的 mode / 高级覆盖 / 三层作用域 / 向量检索整组删除 ——
    // 新的记忆只有"记不记、带几条、忘不忘"三件事。
    memory: {
      enabled: true,
      maxInject: 3,
      decay: true,
    },
    // 2026-11-23（自进化重做）：调度模式 / 扫描 / 预算随旧引擎一起删除。
    // 现在只有"一天最多醒几次 + 两次之间随机多久"。
    evolution: {
      enabled: true,
      maxWakesPerDay: 8,
      minGapMinutes: 40,
      maxGapMinutes: 150,
      // 2026-12-06（用户要求）：多久没人说话算"聊完了"。这段时间里她不自己醒 ——
      // 原来写死 10 分钟，实测太短：用户说话间隔二十分钟就以为聊完了，她会在中间插进来。
      busyQuietMinutes: 30,
      // 2026-11-26：她的房间放在哪。空串 = 老位置（升级后不搬家）。
      room: '',
    },
  },
}
