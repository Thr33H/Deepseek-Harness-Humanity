/**
 * 看内容的弹窗（日记正文、作品预览都走这一个）。
 *
 * ### 为什么要抽出来
 *
 * 日记和作品栏都需要"点开看一段 markdown"，而且都需要**宽度可拖、拖完记住**。
 * 两处各写一套的话，拖拽和本地存储的逻辑必定很快长得不一样（这在这个项目里已经发生过）。
 *
 * ### 宽度为什么记在浏览器里
 *
 * "这台设备上我习惯看多宽"是设备偏好，跟她的状态无关；存进配置会跟着数据走到别的机器上。
 * 存本地存储拿不到时（隐私模式、服务端渲染）静默回到默认值，不影响使用。
 * @module deepseek-harness-humanity/client/ContentViewer
 */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { MarkdownText, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { useState } from 'react'

import { NS } from './locales.js'

/** 这一块用的字典形状。 */
type Translate = PropsLocale<typeof NS>['t']

/** 弹窗最窄能拖到多少（再窄正文会折成一条竖线）。 */
const MIN_WIDTH = 420

/** 默认宽度。 */
const DEFAULT_WIDTH = 860

/** 宽度存在浏览器的本地存储里（日记与作品共用同一个宽度）。 */
const WIDTH_KEY = 'humanity.content.modalWidth'

/**
 * 读上次拖到的宽度。
 * @returns 可用的宽度；没存过或读不到时给默认值。
 */
function readSavedWidth(): number {
  try {
    const raw = window.localStorage.getItem(WIDTH_KEY)
    const saved = raw === null ? Number.NaN : Number(raw)
    return Number.isFinite(saved) && saved >= MIN_WIDTH ? saved : DEFAULT_WIDTH
  } catch {
    return DEFAULT_WIDTH
  }
}

/**
 * 把宽度记下来（存不进去也无所谓）。
 * @param width - 松手时的宽度。
 */
function saveWidth(width: number): void {
  try {
    window.localStorage.setItem(WIDTH_KEY, String(width))
  } catch {
    // 隐私模式下写不进去：这次能用就行。
  }
}

/**
 * 内容弹窗。
 * @param props - 是否打开、标题、正文、关闭回调与标题栏两侧的文案。
 */
export function ContentViewer({
  t,
  open,
  title,
  text,
  onClose,
}: {
  t: Translate
  open: boolean
  title: string
  text: string
  onClose(): void
}) {
  const [width, setWidth] = useState<number>(readSavedWidth)
  return (
    <>
      {/* DSH 的弹窗把宽度写死在样式里（380px），只能用一段样式覆盖；宽度跟着 state 走。 */}
      <style>{`
.humanity-content-modal { width: ${width}px !important; max-width: 92vw !important; }
.humanity-content-modal-content { max-height: 80vh; overflow: auto; }
`}</style>
      <Modal
        open={open}
        onClose={onClose}
        title={title}
        closeLabel={t('workbench.evolution.diary.close')}
        className="humanity-content-modal"
        contentClassName="humanity-content-modal-content"
        /*
          把手放进 `footer`，不是放进正文里。
          Modal 的正文区是会滚动的（长日记），把手跟在里面就会被滚走 ——
          用户 2026-11-30：「滚动到最底下才能拖动」。footer 在滚动区之外，永远在。
        */
        footer={
          <div
            role="separator"
            aria-label={t('workbench.evolution.diary.resize')}
            title={t('workbench.evolution.diary.resize')}
            style={resizeGrip}
            onMouseDown={(event) => {
              event.preventDefault()
              const startX = event.clientX
              const startWidth = width
              /** 松手时的宽度：state 在闭包里是旧值，所以单独记一个。 */
              let settled = startWidth
              const onMove = (move: MouseEvent): void => {
                const next = startWidth + (move.clientX - startX) * 2
                const limit = Math.max(MIN_WIDTH, window.innerWidth * 0.92)
                settled = Math.round(Math.min(limit, Math.max(MIN_WIDTH, next)))
                setWidth(settled)
              }
              const onUp = (): void => {
                window.removeEventListener('mousemove', onMove)
                window.removeEventListener('mouseup', onUp)
                // 松手才写：拖动过程中每帧都写会把本地存储当成草稿纸。
                saveWidth(settled)
              }
              window.addEventListener('mousemove', onMove)
              window.addEventListener('mouseup', onUp)
            }}
          />
        }
      >
        {open ? (
          <MarkdownText
            text={text}
            labels={{
              code: {
                copyLabel: t('workbench.evolution.diary.copy'),
                copiedLabel: t('workbench.evolution.diary.copied'),
              },
              footnotes: t('workbench.evolution.diary.footnotes'),
            }}
          />
        ) : null}
      </Modal>
    </>
  )
}

/**
 * 右下角的拖动把手（在弹窗底栏里，不随正文滚动）。
 *
 * 只画三条斜纹、把光标换成左右箭头 —— 必须看起来"能拖"，但不能抢走正文的注意力。
 */
const resizeGrip = {
  width: 18,
  height: 18,
  cursor: 'ew-resize',
  opacity: 0.5,
  backgroundImage:
    'repeating-linear-gradient(135deg, var(--dsw-alias-label-tertiary) 0 1px, transparent 1px 5px)',
} as const
