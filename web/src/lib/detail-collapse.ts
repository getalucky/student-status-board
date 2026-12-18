/**
 * 详情页三处折叠（历史反馈 / 生成结果 / 最近生成）的纯逻辑：常量 + 纯函数。
 *
 * 约束（别破坏）：
 * - 不 import 任何模块、不用 `@/` 别名，Node 24 能直接 import 这个 .ts 做单测；
 * - 不用 enum / namespace / 参数属性等不可擦除语法。
 */

/** 折叠态固定渲染的反馈条数（桌面 / 移动同口径） */
export const COLLAPSED_COUNT = 2

/** 初始露出上限：任何适配都不得超过 4 条（守卫常量，由单测锁住） */
export const MAX_INITIAL_VISIBLE = 4

/** 单条反馈超过这个字数就折叠 */
export const LONG_TEXT_THRESHOLD = 160

/** 单条反馈折叠时最多显示的行数 */
export const LONG_TEXT_LINES = 4

/** 整块折叠状态（生成结果 / 最近生成）的 localStorage key */
export const COLLAPSE_STORAGE_KEY = 'ssb.detail.collapse.v1'

/**
 * 历史反馈当前该渲染哪些条。
 * 折叠态恒为前 COLLAPSED_COUNT 条；展开态渲染全部（限高内滚由样式负责）。
 * 永远返回新数组，不改入参。
 */
export function visibleFeedbacks<T>(all: readonly T[], expanded: boolean): T[] {
  const list = Array.isArray(all) ? all : []
  if (expanded) return list.slice()
  return list.slice(0, Math.min(COLLAPSED_COUNT, MAX_INITIAL_VISIBLE))
}

/**
 * 单条反馈要不要折叠：超过 160 字 或 超过 4 行（按换行符数）。
 * 刚好 160 字、刚好 4 行都算不折叠。
 */
export function needsClamp(content: string): boolean {
  if (typeof content !== 'string' || content.length === 0) return false
  if (content.length > LONG_TEXT_THRESHOLD) return true
  return content.split('\n').length > LONG_TEXT_LINES
}

/**
 * 最近生成折叠态的一行摘要：取首行（开头是空行就顺延到第一行有字的），去掉首尾空白，
 * 超过 max 个字符就截断并补一个省略号。max 按码点计，不会把 emoji 劈成两半。
 */
export function firstLineSummary(text: string, max = 60): string {
  if (typeof text !== 'string') return ''
  const limit = Number.isFinite(max) && max > 0 ? Math.floor(max) : 60
  const first = text.split('\n').find((line) => line.trim().length > 0)?.trim() ?? ''
  const chars = Array.from(first)
  return chars.length > limit ? `${chars.slice(0, limit).join('')}…` : first
}
