/**
 * 自主页（原「自进化」）：**她的今天** + **她的日记** + **她自己攒起来的东西**。
 *
 * 三件事必须一眼看得出来：
 * 1. 她今天醒了几次、还剩多少力气、下一次什么时候醒（这是"她有自己的日子"唯一的证据）；
 * 2. 日记是**合着的** —— 只显示日期。翻开要走两步（先问、再确认），因为翻开就不可撤销；
 * 3. 她给你留的话、自己攒的候选、手上的待办、留下的东西，都在这一页。
 *
 * 模式控制"能不能动"：醒来次数与房间在任何模式下都能改（白名单）；
 * 翻日记、丢候选只在标准与实验里出现。
 * @module deepseek-harness-humanity/client/pages/Autonomy
 */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { useState, useSyncExternalStore } from 'react'

import { InfoHint } from '../InfoHint.js'
import type { DiaryItemView } from '../evolution-channel.js'
import type { EvolutionWorkbenchController } from '../evolution-controller.js'
import { NS } from '../locales.js'
import { policyOf, type ModePolicy } from '../mode.js'
import { headingWithHint, panel, panelTitle } from '../styles.js'
import { stamp } from '../time-text.js'

type Translate = PropsLocale<typeof NS>['t']

/** 精力的一句话描述（不显示小数点：她不是仪表盘）。 */
function energyText(t: Translate, energy: number): string {
  const value = Math.max(0, Math.min(100, Math.round(energy)))
  const level = value >= 70 ? 'fresh' : value >= 40 ? 'ok' : value >= 25 ? 'tired' : 'spent'
  return t(`workbench.evolution.energy.${level}` as never).replace('{value}', String(value))
}

/**
 * 自评结果 → 人话。
 *
 * 形如 `applied:2:world,self` / `no-feeling:0:` / `skipped:0:`。
 * 区分"没感觉"与"没跑"很重要：前者是正常结果，后者说明这条路没接上。
 */
function appraiseText(t: Translate, raw: string): string {
  const [kind, count, targets] = raw.split(':')
  if (kind === 'applied') {
    return t('workbench.evolution.appraise.applied')
      .replace('{count}', count ?? '0')
      .replace('{targets}', targets ?? '')
  }
  if (kind === 'no-feeling') return t('workbench.evolution.appraise.none')
  return t('workbench.evolution.appraise.skipped')
}

/** 一条日记。 */
function DiaryRow({
  t,
  item,
  onOpen,
  canOpen,
}: {
  t: Translate
  item: DiaryItemView
  onOpen(date: string): Promise<boolean>
  canOpen: boolean
}) {
  const [confirming, setConfirming] = useState(false)
  return (
    <div style={{ padding: '10px 0', borderBottom: '1px solid var(--dsw-alias-border-l2)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{item.date}</span>
        {item.opened ? (
          <span style={{ color: 'var(--dsw-alias-label-secondary)', fontSize: 12 }}>
            {t('workbench.evolution.diary.openedAt').replace('{time}', stamp(item.openedAt))}
            {' · '}
            {item.noticedAt === ''
              ? t('workbench.evolution.diary.unnoticed')
              : t('workbench.evolution.diary.noticed').replace('{time}', stamp(item.noticedAt))}
          </span>
        ) : !canOpen ? null : confirming ? (
          <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
              {t('workbench.evolution.diary.confirm')}
            </span>
            <button
              type="button"
              onClick={() => {
                setConfirming(false)
                void onOpen(item.date)
              }}
            >
              {t('workbench.evolution.diary.confirmYes')}
            </button>
            <button type="button" onClick={() => setConfirming(false)}>
              {t('workbench.evolution.diary.confirmNo')}
            </button>
          </span>
        ) : (
          <button type="button" onClick={() => setConfirming(true)}>
            {t('workbench.evolution.diary.open')}
          </button>
        )}
      </div>
      {item.opened && item.text !== '' ? (
        <p style={{ margin: '8px 0 0', whiteSpace: 'pre-wrap', lineHeight: 1.75 }}>{item.text}</p>
      ) : null}
    </div>
  )
}

/** 属性。 */
export interface AutonomyPageProps extends PropsLocale<typeof NS> {
  controller: EvolutionWorkbenchController
  /** 当前模式允许的动作；缺省（测试直接渲染）时按最保守的只读处理。 */
  policy?: ModePolicy
}

/**
 * 渲染自主页（只返回内容块；容器与标题由外壳提供）。
 * @param props - 字典座位、控制器与当前模式权限。
 */
export function AutonomyPage({ t, controller, policy = policyOf('immersive') }: AutonomyPageProps) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const status = state.doc.status
  /**
   * 三件事都算"暂时读不到"，绝不能说成"人格还没封存"：
   * 1. 还没读到（idle）；2. 通道不可用；3. **读到了但是空的** —— 撞上重启窗口时会拿到
   * 一份空投影，旧逻辑据此显示"她还没有开始过日子"，而她其实已经在过了（真机）。
   */
  const lookedEmpty =
    status.maxPerDay === 0 && status.dayCount === 0 && status.lastWakeAt === '' && status.nextAt === ''
  const unavailable = state.status !== 'ready' || lookedEmpty

  return (
    <>
      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('workbench.evolution.today')}
          <InfoHint label={t('workbench.evolution.todayHint')} />
        </h2>
        {unavailable ? (
          <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>
            {t('workbench.metric.unavailable')}
          </p>
        ) : !status.started ? (
          <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>
            {t('workbench.evolution.notStarted')}
          </p>
        ) : (
          <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '8px 16px' }}>
            <dt style={{ color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.field.state')}</dt>
            <dd style={{ margin: 0 }}>
              {status.sleeping ? t('workbench.evolution.state.sleeping') : t('workbench.evolution.state.awake')}
            </dd>
            <dt style={{ color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.field.energy')}</dt>
            <dd style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <span>{energyText(t, status.energy)}</span>
              {policy.stateValues ? (
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  style={{ width: 64 }}
                  defaultValue={Math.round(status.energy)}
                  aria-label={t('workbench.evolution.field.energy')}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return
                    ;(event.target as HTMLInputElement).blur()
                  }}
                  onBlur={(event) => {
                    const raw = Number(event.target.value)
                    if (!Number.isFinite(raw)) return
                    const next = Math.round(Math.min(100, Math.max(0, raw)))
                    if (next !== Math.round(status.energy)) void controller.setEnergy(next)
                  }}
                />
              ) : null}
            </dd>
            <dt style={{ color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.field.wakes')}</dt>
            <dd style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <span>
                {t('workbench.evolution.wakesValue')
                  .replace('{count}', String(status.dayCount))
                  .replace('{max}', String(status.maxPerDay))}
              </span>
              {policy.wakes ? (
                <input
                  type="number"
                  min={0}
                  max={24}
                  defaultValue={status.maxPerDay}
                  aria-label={t('workbench.evolution.cap.aria')}
                  style={{ width: 64 }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return
                    const value = Number((event.target as HTMLInputElement).value)
                    if (Number.isInteger(value) && value >= 0 && value <= 24) void controller.setWakeCap(value)
                  }}
                />
              ) : null}
            </dd>
            <dt style={{ color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.field.lastWake')}</dt>
            <dd style={{ margin: 0, fontVariantNumeric: 'tabular-nums' }}>{stamp(status.lastWakeAt)}</dd>
            <dt style={{ color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.field.lastTurn')}</dt>
            <dd style={{ margin: 0 }}>
              {status.lastTurnTools > 0
                ? t('workbench.evolution.lastTurn.tools').replace('{count}', String(status.lastTurnTools))
                : t('workbench.evolution.lastTurn.talk')}
              {status.lastAppraise !== '' ? ` · ${appraiseText(t, status.lastAppraise)}` : ''}
            </dd>
            <dt style={{ color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.field.nextWake')}</dt>
            <dd style={{ margin: 0, fontVariantNumeric: 'tabular-nums' }}>
              {stamp(status.nextAt)}
              {status.busy ? (
                <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
                  {t('workbench.evolution.busy')}
                  {status.busySince !== ''
                    ? ` ${t('workbench.evolution.busySince').replace('{time}', stamp(status.busySince))}`
                    : ''}
                </span>
              ) : null}
            </dd>
          </dl>
        )}
        {status.lastError !== '' ? (
          <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
            {t('workbench.evolution.error').replace('{reason}', status.lastError)}
          </p>
        ) : null}
      </section>

      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('workbench.evolution.room.title')}
          <InfoHint label={t('workbench.evolution.room.hint')} />
        </h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {policy.room ? (
            <input
              type="text"
              defaultValue={status.roomText}
              placeholder={t('workbench.evolution.room.placeholder')}
              aria-label={t('workbench.evolution.room.aria')}
              style={{ flex: '1 1 260px', minWidth: 200 }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                void controller.setRoom((event.target as HTMLInputElement).value.trim())
              }}
            />
          ) : (
            <span>{status.roomText === '' ? t('workbench.evolution.room.legacyName') : status.roomText}</span>
          )}
        </div>
        <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
          {status.roomPath !== ''
            ? t('workbench.evolution.room.nowAt').replace('{path}', status.roomPath)
            : t('workbench.evolution.room.legacy')}
        </p>
        {status.roomTarget !== '' && status.roomTarget !== status.roomPath ? (
          <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
            {t('workbench.evolution.room.pending').replace('{path}', status.roomTarget)}
          </p>
        ) : null}
      </section>

      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('workbench.evolution.tell.title')}
          <InfoHint label={t('workbench.evolution.tell.hint')} />
        </h2>
        {state.doc.tell.pending !== '' ? (
          <p style={{ margin: '0 0 8px', whiteSpace: 'pre-wrap', lineHeight: 1.75 }}>
            {t('workbench.evolution.tell.pending')}：{state.doc.tell.pending}
            {state.doc.tell.pendingShow !== ''
              ? ` · ${t('workbench.evolution.tell.withWork').replace('{name}', state.doc.tell.pendingShow)}`
              : ''}
          </p>
        ) : null}
        {state.doc.tell.lastAt !== '' ? (
          <p style={{ margin: '0 0 4px', whiteSpace: 'pre-wrap', lineHeight: 1.75 }}>
            {t('workbench.evolution.tell.lastAt').replace('{time}', stamp(state.doc.tell.lastAt))}
            {'：'}
            {state.doc.tell.lastText === '' ? t('workbench.evolution.tell.onlyWork') : state.doc.tell.lastText}
            {state.doc.tell.lastShow !== ''
              ? ` · ${t('workbench.evolution.tell.withWork').replace('{name}', state.doc.tell.lastShow)}`
              : ''}
          </p>
        ) : null}
        {state.doc.tell.lastAt !== '' ? (
          <p style={{ margin: 0, fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
            {state.doc.tell.unread ? t('workbench.evolution.tell.unread') : t('workbench.evolution.tell.seen')}
          </p>
        ) : null}
        {state.doc.tell.lastReason !== '' ? (
          <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
            {t('workbench.evolution.tell.reason').replace('{reason}', state.doc.tell.lastReason)}
          </p>
        ) : null}
        {state.doc.tell.lastAt === '' && state.doc.tell.pending === '' ? (
          <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.tell.empty')}</p>
        ) : null}
      </section>

      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('autonomy.reminders.title')}
          <InfoHint label={t('autonomy.reminders.hint')} />
        </h2>
        {state.doc.reminders.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>{t('autonomy.reminders.empty')}</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
            {state.doc.reminders.map((item, index) => (
              <li key={`${item.title}-${String(index)}`}>
                {item.title}
                <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
                  {item.at === '' ? t('autonomy.reminders.repeating') : stamp(item.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('workbench.evolution.diary.title')}
          <InfoHint label={t('workbench.evolution.diary.hint')} />
        </h2>
        {state.doc.notice !== '' ? (
          <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>{state.doc.notice}</p>
        ) : null}
        {status.lastSettleError !== '' ? (
          <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
            {t('workbench.evolution.diary.settleFailed').replace('{reason}', status.lastSettleError)}
          </p>
        ) : null}
        {state.doc.diary.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.diary.empty')}</p>
        ) : (
          state.doc.diary.map((item) => (
            <DiaryRow
              key={item.date}
              t={t}
              item={item}
              onOpen={(date) => controller.open(date)}
              canOpen={policy.diaryOpen}
            />
          ))
        )}
      </section>

      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('workbench.evolution.grow.title')}
          <InfoHint label={t('workbench.evolution.grow.hint')} />
        </h2>
        {state.doc.grow.lastRun.at !== '' ? (
          <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
            {t('workbench.evolution.grow.lastRun').replace('{time}', stamp(state.doc.grow.lastRun.at))}
            {state.doc.grow.lastRun.wrote.length > 0
              ? ` · ${t('workbench.evolution.grow.wrote').replace('{list}', state.doc.grow.lastRun.wrote.join('、'))}`
              : ''}
            {state.doc.grow.lastRun.note !== '' ? ` · ${state.doc.grow.lastRun.note}` : ''}
          </p>
        ) : null}
        {state.doc.grow.candidates.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.grow.empty')}</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
            {state.doc.grow.candidates.map((item, index) => (
              <li key={`${item.text}-${String(index)}`}>
                {item.text}
                <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
                  {item.about === 'user' ? t('workbench.evolution.grow.aboutUser') : t('workbench.evolution.grow.aboutSelf')}
                  {' · '}
                  {t('workbench.evolution.grow.count').replace('{count}', String(item.count))}
                  {' · '}
                  {t('workbench.evolution.grow.days').replace('{days}', String(item.days))}
                </span>
                {policy.growDrop ? (
                  <button
                    type="button"
                    style={{ marginLeft: 8, fontSize: 12 }}
                    onClick={() => void controller.dropCandidate(item.text)}
                  >
                    {t('workbench.evolution.grow.drop')}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('workbench.evolution.threads.title')}
          <InfoHint label={t('workbench.evolution.threads.hint')} />
        </h2>
        {state.doc.threads.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.threads.empty')}</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
            {state.doc.threads.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </section>

      <section style={panel}>
        <h2 style={{ ...panelTitle, ...headingWithHint }}>
          {t('workbench.evolution.works.title')}
          <InfoHint label={t('workbench.evolution.works.hint')} />
        </h2>
        {state.doc.works.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--dsw-alias-label-secondary)' }}>{t('workbench.evolution.works.empty')}</p>
        ) : (
          state.doc.works.map((item) => (
            /**
             * ⚠️ 下载按钮**必须常显**，不能藏在折叠区里。
             * 真机：它原来在 `<details>` 展开后才出现，用户「点哪里啊，我没看到」——
             * 一个功能看不见，等于没有。
             */
            <div key={item.name} style={{ padding: '8px 0', borderBottom: '1px solid var(--dsw-alias-border-l2)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span>{item.name}</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ color: 'var(--dsw-alias-label-secondary)', fontSize: 12 }}>
                    {Math.max(1, Math.round(item.size / 1024))} KB · {stamp(item.updatedAt)}
                  </span>
                  <button type="button" onClick={() => void controller.download(item.name)}>
                    {t('workbench.evolution.works.download')}
                  </button>
                </span>
              </div>
              {item.kind === 'text' && item.preview !== '' ? (
                <details style={{ marginTop: 6 }}>
                  <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
                    {t('workbench.evolution.works.previewToggle')}
                  </summary>
                  <pre style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.7 }}>
                    {item.preview}
                  </pre>
                </details>
              ) : (
                <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
                  {t('workbench.evolution.works.noPreview')}
                </p>
              )}
            </div>
          ))
        )}
      </section>
    </>
  )
}
