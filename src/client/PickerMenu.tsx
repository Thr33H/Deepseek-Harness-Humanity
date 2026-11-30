import { Button, Menu } from '@deepseek-ai/dsh-client-ui-primitives'
import { useState } from 'react'

/** 一个选项。 */
export interface PickerOption<T extends string> {
  id: T
  label: string
}

/**
 * 下拉选择（全站唯一实现）。
 *
 * ### 为什么不用 `<select>`
 *
 * 浏览器原生的 `<select>` 在暗色主题下是白底黑字，得像贴膏药一样给它配一圈颜色；
 * 而 DSH 自己那套下拉（侧边栏「视图选项」那种）是 `Menu` 组件，带勾选、点外面自动关、
 * 支持键盘。同一个界面里两种下拉长得不一样，一眼就看出来（用户 2026-11-30：
 * 「记忆页和作品栏的下拉应该只有一种样子」）。
 *
 * 这里把「按钮 + 菜单 + 开合状态」封装一次，各页传选项即可 —— 不再各写一遍。
 * @param props - 当前值、选项、回调和无障碍标签。
 */
export function PickerMenu<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T
  options: readonly PickerOption<T>[]
  onChange(next: T): void
  ariaLabel?: string
}) {
  const [open, setOpen] = useState(false)
  // 锚点上显示**当前选中项**的名字：不展开也能看出筛的是什么。
  const current = options.find((option) => option.id === value)
  return (
    <Menu
      open={open}
      anchor={
        <Button
          size="sm"
          variant="outline"
          {...(ariaLabel === undefined ? {} : { 'aria-label': ariaLabel })}
          onClick={() => setOpen((state) => !state)}
        >
          {current?.label ?? ''}
        </Button>
      }
      items={options.map((option) => ({ id: option.id, label: option.label }))}
      selectedId={value}
      onSelect={(id) => {
        onChange(id as T)
        setOpen(false)
      }}
      onClose={() => setOpen(false)}
    />
  )
}
