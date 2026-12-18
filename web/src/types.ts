export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7

export interface Student {
  id: number
  name: string
  school: string | null
  weekday: Weekday
  sort: number
  tags: string[]
  tags_at: number | null
  /** 标签来源：auto＝模型按反馈自动算的，manual＝手动设置 / 采纳候选 */
  tags_source: 'auto' | 'manual'
  created_at: number
  updated_at: number
}

export interface Feedback {
  id: number
  student_id: number
  content: string
  happened_at: number
}

export interface Generation {
  id: number
  student_id: number
  content: string
  weeks: number
  created_at: number
}

export interface StudentPayload {
  name: string
  school?: string | null
  weekday: Weekday
  sort?: number
}

export interface LlmModel {
  id: string
  label?: string
}

export type TagCategory = 'positive' | 'attention' | 'status' | 'learning' | 'social' | 'unknown'

export interface TagMeta {
  label: string
  category: TagCategory
}
