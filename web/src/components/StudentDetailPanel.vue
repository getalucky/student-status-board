<template>
  <div class="detail-panel" :class="{ 'is-mobile': mobile }">
    <header class="detail-header">
      <div v-if="mobile" class="mobile-topbar">
        <el-button text :icon="ArrowLeft" class="back-btn" @click="emit('close')">返回</el-button>
        <el-button text :icon="EditPen" @click="editVisible = true">编辑</el-button>
      </div>
      <div class="detail-heading">
        <div class="detail-title-block">
          <span class="detail-eyebrow">学生详情</span>
          <h2 class="detail-name">{{ current.name }}</h2>
          <p class="detail-sub">
            <span>{{ current.school || '未填写学校' }}</span>
            <span class="dot-sep" aria-hidden="true">·</span>
            <span>{{ weekdayLabel(current.weekday) }}</span>
          </p>
        </div>
        <div v-if="!mobile" class="detail-actions">
          <el-button :icon="EditPen" @click="editVisible = true">编辑</el-button>
          <el-button text circle :icon="Close" aria-label="关闭详情" @click="emit('close')" />
        </div>
      </div>
    </header>

    <div class="detail-body">
      <section class="summary-card" aria-labelledby="tag-section-title">
        <div class="summary-row">
          <div class="summary-label" id="tag-section-title">表现标签</div>
          <div class="summary-tags">
            <TagChips :tags="current.tags" size="md" empty-text="暂无标签 · 可手动设置" />
            <span v-if="current.tags_source === 'manual' && current.tags.length" class="tag-source"
              >手动设置</span
            >
          </div>
          <div class="summary-actions">
            <el-button text class="set-tags" :icon="EditPen" @click="openTagDialog"
              >设置标签</el-button
            >
            <el-button
              text
              class="refresh-tags"
              :icon="Refresh"
              :loading="refreshingTags"
              title="按最新反馈重新计算标签"
              @click="refreshTags"
              >刷新标签</el-button
            >
          </div>
        </div>
        <p v-if="visibleSuggestions.length" class="tag-suggestion">
          <span class="tag-suggestion-text">候选标签：{{ visibleSuggestions.join('、') }}</span>
          <el-button
            text
            size="small"
            class="adopt-suggestion"
            :loading="adoptingSuggestions"
            @click="adoptSuggestions"
            >一键采纳</el-button
          >
        </p>
        <p v-if="current.tags_at" class="tag-updated">更新于 {{ formatDateTime(current.tags_at) }}</p>
        <p v-else class="tag-updated">录入反馈后，系统会从固定词表中自动更新标签</p>
      </section>

      <el-tabs v-model="activeTab" class="detail-tabs">
        <el-tab-pane label="反馈记录" name="feedback">
          <section class="compose-card" aria-labelledby="feedback-compose-title">
            <label id="feedback-compose-title" class="field-label" for="feedback-input">新增反馈</label>
            <el-input
              id="feedback-input"
              v-model="feedbackContent"
              type="textarea"
              :rows="4"
              maxlength="2000"
              show-word-limit
              resize="vertical"
              placeholder="记录这节课的表现，例如：作业完成认真，计算题正确率明显提升，但审题还有些粗心…"
              @keydown.ctrl.enter.prevent="submitFeedback"
            />
            <div class="compose-actions">
              <span class="compose-hint">Ctrl + Enter 快速保存</span>
              <el-button
                type="primary"
                :loading="submittingFeedback"
                :disabled="!feedbackContent.trim()"
                @click="submitFeedback"
                >保存反馈</el-button
              >
            </div>
          </section>

          <div class="section-head">
            <span>历史反馈</span>
            <span class="section-tools">
              <span class="section-count">{{ feedbacks.length }} 条</span>
              <el-button
                v-if="feedbacks.length > COLLAPSED_COUNT"
                text
                size="small"
                class="feedback-toggle"
                :aria-expanded="feedbacksExpanded"
                aria-controls="feedback-timeline"
                @click="feedbacksExpanded = !feedbacksExpanded"
                >{{ feedbacksExpanded ? '收起' : `展开全部（${feedbacks.length}）` }}</el-button
              >
            </span>
          </div>

          <div v-if="loadingFeedbacks" class="detail-loading">
            <el-skeleton :rows="3" animated />
          </div>
          <div v-else-if="!feedbacks.length" class="empty-state">
            <span class="empty-state__title">还没有反馈记录</span>
            <span class="empty-state__hint">每次课后记一条，生成家长反馈时就能直接用</span>
          </div>
          <ol
            v-else
            id="feedback-timeline"
            class="feedback-timeline"
            :class="{ 'is-expanded': feedbacksExpanded }"
          >
            <li v-for="item in visibleFeedbacks" :key="item.id" class="timeline-item">
              <span class="timeline-dot" aria-hidden="true" />
              <div class="timeline-card">
                <div class="timeline-head">
                  <div class="timeline-meta">{{ formatDateTime(item.happened_at) }}</div>
                  <el-button
                    text
                    :icon="Delete"
                    class="feedback-delete"
                    :loading="deletingFeedbackId === item.id"
                    aria-label="删除这条反馈"
                    title="删除这条反馈"
                    @click.stop="deleteFeedback(item)"
                    >删除</el-button
                  >
                </div>
                <p
                  class="timeline-content"
                  :class="{ 'is-clamped': needsClamp(item.content) && !isFeedbackExpanded(item.id) }"
                >{{ item.content }}</p>
                <button
                  v-if="needsClamp(item.content)"
                  type="button"
                  class="feedback-more"
                  :aria-expanded="isFeedbackExpanded(item.id)"
                  @click="toggleFeedback(item.id)"
                  >{{ isFeedbackExpanded(item.id) ? '收起' : '展开全文' }}</button
                >
              </div>
            </li>
          </ol>
        </el-tab-pane>

        <el-tab-pane label="生成家长反馈" name="generate">
          <section class="generate-config">
            <div class="config-row">
              <div class="config-field">
                <label class="field-label" for="weeks-select">参考时间范围</label>
                <el-select id="weeks-select" v-model="weeks" class="weeks-select">
                  <el-option v-for="n in 20" :key="n" :label="`近 ${n} 周`" :value="n" />
                </el-select>
              </div>
              <el-button
                type="primary"
                class="generate-btn"
                :icon="MagicStick"
                :loading="generating"
                :disabled="!llm.configured"
                @click="startGenerate"
                >{{ generating ? '生成中…' : '生成反馈' }}</el-button
              >
            </div>
            <p class="field-hint">按周一至周日切分，只依据所选范围内录入的反馈生成，可直接复制发给家长。</p>
            <el-alert
              v-if="!llm.configured"
              type="info"
              :closable="false"
              show-icon
              title="尚未配置大模型 API"
              description="请先到设置页填写接口地址、API Key 并选择模型。"
            />
          </section>

          <section ref="outputCardRef" class="output-card" :class="{ 'is-collapsed': outputHidden }">
            <div class="output-head">
              <button
                type="button"
                class="output-toggle"
                :disabled="generating"
                :aria-expanded="!outputHidden"
                aria-controls="output-body"
                @click="toggleOutput"
              >
                <ChevronDown class="output-chevron" :class="{ 'is-collapsed': outputHidden }" />
                <span class="output-title">生成结果</span>
                <span v-if="outputHidden" class="output-sub">已折叠 · 点击展开</span>
              </button>
              <div class="output-actions">
                <el-button v-if="generating" text type="danger" @click="stopGenerate">停止</el-button>
                <el-button
                  :icon="CopyDocument"
                  :disabled="!output || generating"
                  @click="copyText(output)"
                  >复制</el-button
                >
              </div>
            </div>
            <div v-show="!outputHidden" id="output-body" class="output-body">
              <div v-if="noRecords" class="no-records">
                <el-icon class="no-records-icon"><Warning /></el-icon>
                <p class="no-records-title">本周无记录，建议调整参考时间范围</p>
                <p class="no-records-hint">把周数调大一些，或先补充这周的反馈再生成。</p>
              </div>
              <div v-else-if="errorText" class="generate-error">{{ errorText }}</div>
              <pre v-else-if="generating" ref="streamRef" class="output-text">{{ output }}<span class="stream-caret" /></pre>
              <CollapsibleText
                v-else-if="output"
                class="output-result"
                :text="output"
                :collapsed-lines="8"
              />
              <div v-else class="output-placeholder">
                选择参考范围后点「生成反馈」，内容会在这里逐字出现
              </div>
            </div>
          </section>

          <div class="section-head">
            <button
              type="button"
              class="generations-toggle"
              :aria-expanded="!generationsCollapsed"
              aria-controls="generations-body"
              @click="toggleGenerations"
            >
              <ChevronDown class="generations-chevron" :class="{ 'is-collapsed': generationsCollapsed }" />
              <span>最近生成</span>
            </button>
            <span class="section-count"
              >{{ generations.length }} 条<template v-if="!generationsCollapsed"> · 最多保留 5 条</template></span
            >
          </div>
          <div v-show="!generationsCollapsed" id="generations-body" class="generations-body">
            <div v-if="loadingGenerations" class="detail-loading">
              <el-skeleton :rows="2" animated />
            </div>
            <div v-else-if="!generations.length" class="empty-state">
              <span class="empty-state__title">暂无生成记录</span>
              <span class="empty-state__hint">生成后的反馈会自动保存在这里</span>
            </div>
            <ul v-else class="generation-list">
              <li
                v-for="item in generations"
                :key="item.id"
                class="generation-item"
                :class="{ 'is-expanded': isGenerationExpanded(item.id) }"
              >
                <div class="generation-meta">
                  <button
                    type="button"
                    class="generation-trigger"
                    :aria-expanded="isGenerationExpanded(item.id)"
                    :aria-controls="`generation-body-${item.id}`"
                    @click="toggleGeneration(item.id)"
                  >
                    <ChevronDown
                      class="generation-chevron"
                      :class="{ 'is-collapsed': !isGenerationExpanded(item.id) }"
                    />
                    <span class="generation-time">{{ formatDateTime(item.created_at) }}</span>
                    <span class="generation-weeks">近 {{ item.weeks }} 周</span>
                  </button>
                  <el-button
                    text
                    :icon="mobile ? undefined : CopyDocument"
                    class="history-copy"
                    @click.stop="copyText(item.content)"
                    >复制</el-button
                  >
                  <el-button
                    text
                    :icon="mobile ? undefined : Delete"
                    class="history-delete"
                    :loading="deletingGenerationId === item.id"
                    aria-label="删除这条生成记录"
                    title="删除这条生成记录"
                    @click.stop="deleteGeneration(item)"
                    >删除</el-button
                  >
                </div>
                <p
                  :id="`generation-body-${item.id}`"
                  class="generation-content"
                  :class="{ 'is-summary': !isGenerationExpanded(item.id) }"
                  @click="toggleGeneration(item.id)"
                  >{{ isGenerationExpanded(item.id) ? item.content : firstLineSummary(item.content) }}</p
                >
              </li>
            </ul>
          </div>
        </el-tab-pane>
      </el-tabs>

      <footer class="detail-danger">
        <el-button :icon="Download" :loading="exportingStudent" @click="exportStudent"
          >导出该学生</el-button
        >
        <el-button type="danger" plain :icon="Delete" @click="confirmDelete">删除学生</el-button>
        <span class="danger-hint">反馈记录与生成历史将一并删除，请谨慎操作</span>
      </footer>
    </div>

    <el-dialog
      v-model="tagDialogVisible"
      title="设置标签"
      width="460px"
      align-center
      class="tag-dialog"
      :close-on-click-modal="!savingTags"
      :close-on-press-escape="!savingTags"
    >
      <p class="tag-dialog-hint">
        从词表里勾选，最多 {{ MAX_TAGS }} 个（已选 {{ draftTags.length }} / {{ MAX_TAGS }}）。保存后标签来源记为「手动设置」；之后点「刷新标签」会按最新反馈重算并覆盖。
      </p>
      <div v-for="group in TAG_GROUPS" :key="group.category" class="tag-group">
        <div class="tag-group-title">{{ group.title }}</div>
        <el-checkbox-group v-model="draftTags" :max="MAX_TAGS">
          <el-checkbox
            v-for="label in group.tags"
            :key="label"
            :value="label"
            :disabled="draftTags.length >= MAX_TAGS && !draftTags.includes(label)"
            >{{ label }}</el-checkbox
          >
        </el-checkbox-group>
      </div>
      <template #footer>
        <div class="dialog-footer">
          <el-button :disabled="savingTags" @click="tagDialogVisible = false">取消</el-button>
          <el-button type="primary" :loading="savingTags" @click="saveTags">保存</el-button>
        </div>
      </template>
    </el-dialog>

    <StudentFormDialog v-model="editVisible" :student="current" @saved="onSaved" />
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  defineComponent,
  h,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type Ref,
} from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  ArrowLeft,
  Close,
  CopyDocument,
  Delete,
  Download,
  EditPen,
  MagicStick,
  Refresh,
  Warning,
} from '@element-plus/icons-vue'
import CollapsibleText from '@/components/CollapsibleText.vue'
import TagChips from '@/components/TagChips.vue'
import StudentFormDialog from '@/components/StudentFormDialog.vue'
import { api, errorMessage, ApiError } from '@/lib/api'
import { downloadBackup } from '@/lib/backup'
import {
  COLLAPSED_COUNT,
  COLLAPSE_STORAGE_KEY,
  firstLineSummary,
  needsClamp,
  visibleFeedbacks as pickVisibleFeedbacks,
} from '@/lib/detail-collapse'
import { formatDateTime } from '@/lib/format'
import { streamGenerate } from '@/lib/sse'
import { ALL_TAGS, MAX_TAGS, TAG_GROUPS, weekdayLabel } from '@/lib/tags'
import { useLlmSettingsStore } from '@/stores/llm'
import { normalizeStudent, useStudentsStore } from '@/stores/students'
import type { Feedback, Generation, Student } from '@/types'

/** Element Plus 图标库里没有 ChevronDown，补一个本地小图标：描边跟随 currentColor */
const ChevronDown = defineComponent({
  name: 'ChevronDown',
  setup() {
    return () =>
      h(
        'svg',
        {
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': 2,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          'aria-hidden': 'true',
        },
        [h('path', { d: 'M6 9l6 6 6-6' })],
      )
  },
})

const props = withDefaults(
  defineProps<{
    student: Student
    mobile?: boolean
  }>(),
  { mobile: false },
)

const emit = defineEmits<{
  close: []
  deleted: [id: number]
}>()

const store = useStudentsStore()
const llm = useLlmSettingsStore()

const current = computed(() => store.findById(props.student.id) ?? props.student)
const activeTab = ref<'feedback' | 'generate'>('feedback')
const editVisible = ref(false)

// ---------- 手动标签 / 候选采纳 ----------
const tagDialogVisible = ref(false)
const draftTags = ref<string[]>([])
const savingTags = ref(false)
const adoptingSuggestions = ref(false)
const suggestions = ref<string[]>([])

/** 候选里去掉学生已经有的标签；全被去掉就不显示候选行 */
const visibleSuggestions = computed(() =>
  suggestions.value.filter((tag) => !current.value.tags.includes(tag)),
)

const feedbacks = ref<Feedback[]>([])
const loadingFeedbacks = ref(false)
const feedbackContent = ref('')
const submittingFeedback = ref(false)
const refreshingTags = ref(false)
const deletingFeedbackId = ref<number | null>(null)

const generations = ref<Generation[]>([])
const loadingGenerations = ref(false)
const deletingGenerationId = ref<number | null>(null)
const exportingStudent = ref(false)
const weeks = ref(1)
const generating = ref(false)
const output = ref('')
const errorText = ref('')
const noRecords = ref(false)
let controller: AbortController | null = null

// ---------- 折叠状态（纯本地，展开 / 收起都不发请求） ----------
const feedbacksExpanded = ref(false)
const expandedIds = ref<Set<number>>(new Set())
const expandedGenerationIds = ref<Set<number>>(new Set())

function loadCollapsePrefs(): { outputCollapsed: boolean; generationsCollapsed: boolean } {
  const defaults = { outputCollapsed: false, generationsCollapsed: true }
  try {
    const raw = window.localStorage.getItem(COLLAPSE_STORAGE_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Record<string, unknown>
    return {
      outputCollapsed:
        typeof parsed.outputCollapsed === 'boolean'
          ? parsed.outputCollapsed
          : defaults.outputCollapsed,
      generationsCollapsed:
        typeof parsed.generationsCollapsed === 'boolean'
          ? parsed.generationsCollapsed
          : defaults.generationsCollapsed,
    }
  } catch {
    return defaults
  }
}

const collapsePrefs = loadCollapsePrefs()
const outputCollapsed = ref(collapsePrefs.outputCollapsed)
const generationsCollapsed = ref(collapsePrefs.generationsCollapsed)
// 生成中强制展开（折叠开关同时禁用）
const outputHidden = computed(() => outputCollapsed.value && !generating.value)
const outputCardRef = ref<HTMLElement | null>(null)
const streamRef = ref<HTMLElement | null>(null)

// 只有两个整块折叠态进 localStorage；单条展开态不持久化
watch([outputCollapsed, generationsCollapsed], ([output, generations]) => {
  try {
    window.localStorage.setItem(
      COLLAPSE_STORAGE_KEY,
      JSON.stringify({ outputCollapsed: output, generationsCollapsed: generations }),
    )
  } catch {
    // 存不了（隐私模式 / 配额满）就算了，本次会话内仍然生效
  }
})

const visibleFeedbacks = computed(() =>
  pickVisibleFeedbacks(feedbacks.value, feedbacksExpanded.value),
)

function toggleOutput() {
  if (generating.value) return
  outputCollapsed.value = !outputCollapsed.value
}

function toggleGenerations() {
  generationsCollapsed.value = !generationsCollapsed.value
}

function toggleId(setRef: Ref<Set<number>>, id: number) {
  const next = new Set(setRef.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  setRef.value = next
}

function toggleFeedback(id: number) {
  toggleId(expandedIds, id)
}

function toggleGeneration(id: number) {
  toggleId(expandedGenerationIds, id)
}

function isFeedbackExpanded(id: number) {
  return expandedIds.value.has(id)
}

function isGenerationExpanded(id: number) {
  return expandedGenerationIds.value.has(id)
}

// 流式过程中不做 clamp：原始 pre 自动滚到最新一行
watch(
  output,
  () => {
    if (!generating.value) return
    const element = streamRef.value
    if (element) element.scrollTop = element.scrollHeight
  },
  { flush: 'post' },
)

function extractArray(payload: unknown, keys: string[]): unknown[] {
  if (Array.isArray(payload)) return payload
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>
    for (const key of keys) {
      if (Array.isArray(record[key])) return record[key] as unknown[]
    }
    if (Array.isArray(record.data)) return record.data
  }
  return []
}

function normalizeFeedback(raw: unknown): Feedback {
  const record = (raw ?? {}) as Record<string, unknown>
  return {
    id: Number(record.id) || 0,
    student_id: Number(record.student_id) || props.student.id,
    content: typeof record.content === 'string' ? record.content : '',
    happened_at: Number(record.happened_at) || 0,
  }
}

function normalizeGeneration(raw: unknown): Generation {
  const record = (raw ?? {}) as Record<string, unknown>
  return {
    id: Number(record.id) || 0,
    student_id: Number(record.student_id) || props.student.id,
    content: typeof record.content === 'string' ? record.content : '',
    weeks: Number(record.weeks) || 0,
    created_at: Number(record.created_at) || 0,
  }
}

async function loadFeedbacks() {
  loadingFeedbacks.value = true
  try {
    const data = await api.get<unknown>(`/students/${props.student.id}/feedbacks`)
    feedbacks.value = extractArray(data, ['feedbacks'])
      .map(normalizeFeedback)
      .filter((item) => item.id > 0)
      .sort((a, b) => b.happened_at - a.happened_at)
  } catch (error) {
    ElMessage.error(`反馈记录加载失败：${errorMessage(error)}`)
  } finally {
    loadingFeedbacks.value = false
  }
}

async function loadGenerations() {
  loadingGenerations.value = true
  try {
    const data = await api.get<unknown>(`/students/${props.student.id}/generations`)
    generations.value = extractArray(data, ['generations'])
      .map(normalizeGeneration)
      .filter((item) => item.id > 0)
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, 5)
  } catch (error) {
    ElMessage.error(`生成历史加载失败：${errorMessage(error)}`)
  } finally {
    loadingGenerations.value = false
  }
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function studentFromPayload(payload: unknown): Student | null {
  if (!payload || typeof payload !== 'object') return null
  const record = payload as Record<string, unknown>
  const raw = record.student && typeof record.student === 'object' ? record.student : record
  const student = normalizeStudent(raw)
  return student.id > 0 ? student : null
}

/** 手动设标签与采纳候选都走 PATCH /students/:id/tags，用返回的 DTO 更新 store（看板与详情即时更新） */
async function patchTags(tags: string[]): Promise<Student | null> {
  const data = await api.patch<unknown>(`/students/${props.student.id}/tags`, { tags })
  const student = studentFromPayload(data)
  if (student) store.mergeLocal(student)
  else await store.fetchAll()
  return student ?? store.findById(props.student.id) ?? null
}

function openTagDialog() {
  const known = new Set(ALL_TAGS.map((meta) => meta.label))
  draftTags.value = current.value.tags.filter((tag) => known.has(tag))
  tagDialogVisible.value = true
}

async function saveTags() {
  if (savingTags.value) return
  savingTags.value = true
  try {
    const student = await patchTags([...draftTags.value])
    suggestions.value = []
    tagDialogVisible.value = false
    ElMessage.success(student?.tags.length ? '标签已保存（手动设置）' : '标签已清空')
  } catch (error) {
    ElMessage.error(`标签保存失败：${errorMessage(error)}`)
  } finally {
    savingTags.value = false
  }
}

async function adoptSuggestions() {
  if (adoptingSuggestions.value) return
  const before = new Set(current.value.tags)
  const merged = [...current.value.tags, ...visibleSuggestions.value]
  const next = merged.slice(0, MAX_TAGS)
  const skipped = merged.length - next.length
  adoptingSuggestions.value = true
  try {
    const student = await patchTags(next)
    suggestions.value = []
    const adopted = (student?.tags ?? next).filter((tag) => !before.has(tag))
    if (adopted.length) ElMessage.success(`已采纳候选标签：${adopted.join('、')}`)
    if (skipped > 0) ElMessage.warning(`标签最多 ${MAX_TAGS} 个，还有 ${skipped} 个候选没采纳`)
  } catch (error) {
    ElMessage.error(`采纳候选失败：${errorMessage(error)}`)
  } finally {
    adoptingSuggestions.value = false
  }
}

async function submitFeedback() {
  const content = feedbackContent.value.trim()
  if (!content || submittingFeedback.value) return
  submittingFeedback.value = true
  try {
    const response = await api.post<Record<string, unknown>>(
      `/students/${props.student.id}/feedbacks`,
      { content, ...llm.credentialPayload() },
      { headers: llm.headers() },
    )
    feedbackContent.value = ''
    ElMessage.success('反馈已保存')
    await Promise.all([loadFeedbacks(), store.fetchAll()])
    const ungrounded = stringList(response?.ungrounded)
    if (ungrounded.length) {
      ElMessage.warning(`反馈里没有对应描述，已丢弃标签：${ungrounded.join('、')}`)
    }
    if (response && response.tags_updated === false) {
      const reasonText =
        typeof response.message === 'string' && response.message.trim()
          ? response.message
          : typeof response.reason === 'string' && response.reason.trim()
            ? response.reason
            : ''
      ElMessage.warning(
        reasonText
          ? `反馈已保存，但标签更新失败：${reasonText}`
          : '反馈已保存，但标签更新失败，可点「刷新标签」重试',
      )
    }
    // 模型没给出有效标签时，服务端会捞一批候选；标签更新成功就清掉旧候选
    suggestions.value = response?.tags_updated === true ? [] : stringList(response?.suggestion)
  } catch (error) {
    ElMessage.error(`反馈保存失败：${errorMessage(error)}`)
  } finally {
    submittingFeedback.value = false
  }
}

async function deleteFeedback(item: Feedback) {
  if (deletingFeedbackId.value !== null) return
  try {
    await ElMessageBox.confirm(
      '删除后不可恢复，确定删除这条反馈记录吗？',
      '删除反馈',
      {
        type: 'warning',
        confirmButtonText: '删除',
        cancelButtonText: '取消',
        confirmButtonClass: 'el-button--danger',
      },
    )
  } catch {
    return
  }

  deletingFeedbackId.value = item.id
  try {
    const response = await api.delete<Record<string, unknown>>(
      `/students/${props.student.id}/feedbacks/${item.id}`,
      { confirm: true },
    )
    feedbacks.value = feedbacks.value.filter((row) => row.id !== item.id)
    await store.fetchAll()
    if (response?.tags_cleared === true) {
      ElMessage.success('已删除，最后一条反馈删完后标签也一并清空')
    } else {
      ElMessage.success('反馈已删除')
    }
  } catch (error) {
    ElMessage.error(`删除失败：${errorMessage(error)}`)
  } finally {
    deletingFeedbackId.value = null
  }
}

async function refreshTags() {
  if (refreshingTags.value) return
  if (feedbacks.value.length === 0) {
    ElMessage.warning('该学生还没有反馈记录，先添加反馈再刷新标签')
    return
  }
  if (!llm.configured) {
    ElMessage.warning('请先在设置页配置大模型 API')
    return
  }
  const hadManual = current.value.tags_source === 'manual'
  refreshingTags.value = true
  try {
    const response = await api.post<Record<string, unknown>>(
      `/students/${props.student.id}/tags/refresh`,
      { ...llm.credentialPayload() },
      { headers: llm.headers() },
    )
    const tags = stringList(response?.tags)
    const ungrounded = stringList(response?.ungrounded)
    // 先按响应就地更新（详情与看板即时变），最后再整体拉一次对齐
    const patch: Partial<Student> = {
      tags,
      tags_source: response?.tags_source === 'manual' ? 'manual' : 'auto',
    }
    if (typeof response?.tags_at === 'number') patch.tags_at = response.tags_at
    store.patchLocal(props.student.id, patch)

    if (response?.tags_updated === true) {
      ElMessage.success(hadManual ? '标签已刷新，已按最新反馈重算' : '标签已刷新')
    } else if (response?.tags_updated === false) {
      const reason =
        typeof response.message === 'string' && response.message
          ? response.message
          : '没有生成新的有效标签，已保留原有标签'
      ElMessage.warning(reason)
    } else {
      ElMessage.success('标签已刷新')
    }
    if (ungrounded.length) {
      ElMessage.warning(`反馈里没有对应描述，已丢弃标签：${ungrounded.join('、')}`)
    }
    suggestions.value = response?.tags_updated === true ? [] : stringList(response?.suggestion)
    await store.fetchAll()
  } catch (error) {
    ElMessage.error(`标签刷新失败：${errorMessage(error)}`)
  } finally {
    refreshingTags.value = false
  }
}

async function startGenerate() {
  if (generating.value) return
  if (!llm.configured) {
    ElMessage.warning('请先在设置页配置大模型 API')
    return
  }
  if (!Number.isInteger(weeks.value) || weeks.value < 1 || weeks.value > 20) {
    ElMessage.warning('参考周数需在 1 到 20 之间')
    return
  }

  output.value = ''
  errorText.value = ''
  noRecords.value = false
  outputCollapsed.value = false
  generating.value = true
  controller = new AbortController()
  let doneReceived = false

  try {
    await streamGenerate(
      props.student.id,
      weeks.value,
      {
        onDelta: (text) => {
          output.value += text
        },
        onDone: () => {
          doneReceived = true
        },
        onError: (error) => {
          errorText.value = error.message
        },
      },
      { signal: controller.signal, headers: llm.headers(), credentials: llm.credentialPayload() },
    )
    if (doneReceived && !errorText.value && output.value.trim()) {
      ElMessage.success('生成完成')
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      if (output.value.trim()) ElMessage.info('已停止生成，已生成的内容仍可复制')
    } else if (error instanceof ApiError && (error.code === 'NO_RECORDS' || error.status === 409)) {
      noRecords.value = true
    } else {
      errorText.value = errorMessage(error)
    }
  } finally {
    generating.value = false
    controller = null
    if (!errorText.value && !noRecords.value && !output.value.trim()) {
      errorText.value = '生成结果为空，请调整范围后重试'
    }
    void loadGenerations()
    // 流式结束后把生成区带回视野一次（结果已从流式 pre 切成折叠组件）
    void nextTick(() => {
      outputCardRef.value?.scrollIntoView({ block: 'nearest' })
    })
  }
}

function stopGenerate() {
  controller?.abort()
  generating.value = false
}

async function copyText(text: string) {
  if (!text) return
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      throw new Error('clipboard unavailable')
    }
    ElMessage.success('已复制，可直接发给家长')
  } catch {
    try {
      const textarea = document.createElement('textarea')
      textarea.value = text
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      document.body.removeChild(textarea)
      ElMessage.success('已复制，可直接发给家长')
    } catch {
      ElMessage.error('复制失败，请手动选择文本复制')
    }
  }
}

async function deleteGeneration(item: Generation) {
  if (deletingGenerationId.value !== null) return
  try {
    await ElMessageBox.confirm('删除后不可恢复，确定删除这条生成记录吗？', '删除生成记录', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    })
  } catch {
    return
  }

  deletingGenerationId.value = item.id
  try {
    await api.delete(`/students/${props.student.id}/generations/${item.id}`, { confirm: true })
    generations.value = generations.value.filter((generation) => generation.id !== item.id)
    ElMessage.success('已删除')
  } catch (error) {
    ElMessage.error(`删除失败：${errorMessage(error)}`)
  } finally {
    deletingGenerationId.value = null
  }
}

async function exportStudent() {
  if (exportingStudent.value) return
  exportingStudent.value = true
  try {
    await downloadBackup({ studentId: props.student.id })
    ElMessage.success('已开始下载学生备份')
  } catch (error) {
    ElMessage.error(`导出失败：${errorMessage(error)}`)
  } finally {
    exportingStudent.value = false
  }
}

async function confirmDelete() {
  try {
    await ElMessageBox.confirm(
      `删除后，该学生的全部反馈记录与生成历史将一并删除，且无法恢复。确定删除「${current.value.name}」吗？`,
      '删除学生',
      {
        type: 'warning',
        confirmButtonText: '确认删除',
        cancelButtonText: '取消',
        confirmButtonClass: 'el-button--danger',
      },
    )
  } catch {
    return
  }
  try {
    await store.remove(current.value.id)
    ElMessage.success('学生已删除')
    emit('deleted', current.value.id)
    emit('close')
  } catch (error) {
    ElMessage.error(`删除失败：${errorMessage(error)}`)
  }
}

function onSaved() {
  activeTab.value = 'feedback'
}

function loadAll() {
  void loadFeedbacks()
  void loadGenerations()
}

onMounted(loadAll)
watch(
  () => props.student.id,
  () => {
    // 换学生：区块折叠与单条展开全部复位，候选与标签弹层也清掉
    feedbacksExpanded.value = false
    expandedIds.value = new Set()
    expandedGenerationIds.value = new Set()
    suggestions.value = []
    tagDialogVisible.value = false
    loadAll()
  },
)

onBeforeUnmount(() => {
  controller?.abort()
})
</script>

<style scoped>
.detail-panel {
  display: flex;
  flex-direction: column;
  min-height: 100%;
  background: var(--color-surface);
}

.detail-header {
  position: sticky;
  top: 0;
  z-index: 5;
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-border);
  padding: var(--space-4) var(--space-6) var(--space-4);
}

.mobile-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: calc(var(--space-1) * -1) calc(var(--space-2) * -1) var(--space-2);
}

.back-btn {
  margin-left: -10px;
}

.detail-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
}

.detail-eyebrow {
  display: block;
  font-size: var(--text-xs);
  letter-spacing: 0.08em;
  color: var(--color-text-tertiary);
  margin-bottom: 2px;
}

.detail-name {
  font-size: var(--text-xl);
  font-weight: 600;
  line-height: 1.3;
  color: var(--color-text);
}

.detail-sub {
  margin-top: 3px;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.dot-sep {
  color: var(--color-text-tertiary);
}

.detail-actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-shrink: 0;
}

.detail-body {
  padding: var(--space-6);
  padding-bottom: var(--space-10);
}

.summary-card {
  background: linear-gradient(180deg, var(--color-primary-50), var(--color-surface-soft));
  border: 1px solid var(--color-primary-100);
  border-radius: var(--radius-lg);
  padding: var(--space-4) var(--space-5);
}

.summary-row {
  display: flex;
  align-items: flex-start;
  /* 窄抽屉（≤900px 时 92vw）放不下「设置标签 + 刷新标签」时，让按钮整体换到下一行 */
  flex-wrap: wrap;
  gap: var(--space-4);
}

.summary-label {
  flex-shrink: 0;
  width: 64px;
  padding-top: 3px;
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--color-text-secondary);
}

.summary-tags {
  flex: 1;
  min-width: 0;
  padding-top: 2px;
}

.summary-actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-1);
  flex-shrink: 0;
  max-width: 100%;
}

.set-tags,
.refresh-tags {
  color: var(--color-primary-700);
}

.tag-source {
  display: inline-flex;
  align-items: center;
  margin-left: 6px;
  padding: 1px 8px;
  border: 1px dashed var(--color-border-strong);
  border-radius: var(--radius-pill);
  font-size: 11px;
  line-height: 1.5;
  color: var(--color-text-tertiary);
  vertical-align: middle;
}

.tag-suggestion {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: var(--space-2);
  padding-left: 80px;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.tag-suggestion .adopt-suggestion {
  min-height: 28px;
  padding: 0 4px;
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--color-primary-700);
}

.tag-updated {
  margin-top: var(--space-2);
  padding-left: 80px;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

.detail-tabs {
  margin-top: var(--space-4);
}

.detail-tabs :deep(.el-tabs__header) {
  margin-bottom: var(--space-4);
}

.detail-tabs :deep(.el-tabs__nav-wrap::after) {
  height: 1px;
  background: var(--color-border);
}

.field-label {
  display: block;
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--color-text);
  margin-bottom: var(--space-2);
}

.compose-card {
  background: var(--color-surface-soft);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  padding: var(--space-4);
}

.compose-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  margin-top: var(--space-3);
}

.compose-hint {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin: var(--space-6) 0 var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-text);
}

.section-tools {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.section-count {
  font-weight: 400;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
  white-space: nowrap;
}

.section-head .feedback-toggle {
  min-height: 28px;
  padding: 0 4px;
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--color-primary-700);
}

.detail-loading {
  padding: var(--space-3) 0;
}

.feedback-timeline {
  position: relative;
  padding-left: 22px;
}

.feedback-timeline::before {
  content: '';
  position: absolute;
  left: 5px;
  top: 10px;
  bottom: 10px;
  width: 1px;
  background: var(--color-border);
}

.timeline-item {
  position: relative;
  padding-bottom: var(--space-3);
}

.timeline-item:last-child {
  padding-bottom: 0;
}

.timeline-dot {
  position: absolute;
  left: -22px;
  top: 9px;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: var(--color-surface);
  border: 2px solid var(--color-primary-300);
}

.timeline-item:first-child .timeline-dot {
  border-color: var(--color-primary-500);
  background: var(--color-primary-100);
}

.timeline-card {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  padding: var(--space-3) var(--space-4);
  box-shadow: var(--shadow-xs);
}

.timeline-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: 4px;
}

.timeline-meta {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

.feedback-delete {
  flex-shrink: 0;
  font-size: var(--text-xs);
  color: var(--color-danger);
}

.timeline-content {
  font-size: var(--text-base);
  color: var(--color-text);
  line-height: var(--leading-relaxed);
  white-space: pre-wrap;
  word-break: break-word;
}

/* 展开后限高内滚；overscroll-behavior 防止滚到外层 */
.feedback-timeline.is-expanded {
  max-height: 60vh;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: var(--space-2);
}

/* 单条长文：4 行 clamp + max-height 双保险 */
.timeline-content.is-clamped {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  line-clamp: 4;
  overflow: hidden;
  max-height: calc(4 * var(--leading-relaxed) * 1em);
}

.feedback-more {
  margin-top: 4px;
  padding: 0;
  border: none;
  background: none;
  font-size: var(--text-xs);
  line-height: 1.6;
  color: var(--color-primary-700);
  cursor: pointer;
}

.feedback-more:hover {
  color: var(--color-primary-900);
}

.generate-config {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  padding: var(--space-4);
  background: var(--color-surface-soft);
}

.config-row {
  display: flex;
  align-items: flex-end;
  gap: var(--space-3);
  flex-wrap: wrap;
}

.config-field {
  flex: 1;
  min-width: 160px;
}

.weeks-select {
  width: 140px;
}

.generate-btn {
  flex-shrink: 0;
}

.field-hint {
  margin-top: var(--space-3);
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
  line-height: 1.6;
}

.generate-config .el-alert {
  margin-top: var(--space-3);
}

.output-card {
  margin-top: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  overflow: hidden;
  background: var(--color-surface);
}

.output-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3) var(--space-2) var(--space-4);
  background: var(--color-surface-soft);
  border-bottom: 1px solid var(--color-border);
  font-size: var(--text-sm);
  font-weight: 500;
}

.output-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin-left: -6px;
  padding: 4px 6px;
  border: none;
  border-radius: var(--radius-sm);
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.output-toggle:disabled {
  cursor: not-allowed;
}

.output-title {
  flex-shrink: 0;
  white-space: nowrap;
}

.output-sub {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-xs);
  font-weight: 400;
  color: var(--color-text-tertiary);
}

.output-chevron,
.generations-chevron,
.generation-chevron {
  display: block;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  transition: transform 0.18s ease;
}

/* 折叠态：箭头转到朝右 */
.output-chevron.is-collapsed,
.generations-chevron.is-collapsed,
.generation-chevron.is-collapsed {
  transform: rotate(-90deg);
}

.output-actions {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  flex-shrink: 0;
}

/* 流式中的原始 pre：不做 clamp，自动滚到底 */
.output-text {
  margin: 0;
  padding: var(--space-4);
  min-height: 160px;
  max-height: 420px;
  overflow-y: auto;
  font-family: var(--font-sans);
  font-size: var(--text-base);
  line-height: var(--leading-relaxed);
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--color-text);
}

/* 流式结束后的折叠组件：默认 8 行，展开后 70vh 内滚 */
.output-result {
  padding: var(--space-4);
  font-size: var(--text-base);
  line-height: var(--leading-relaxed);
  color: var(--color-text);
}

.output-body :deep(.collapsible-text.is-expanded .collapsible-text__body) {
  max-height: 70vh;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.output-placeholder {
  min-height: 160px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-6);
  color: var(--color-text-tertiary);
  font-size: var(--text-sm);
  text-align: center;
}

.stream-caret {
  display: inline-block;
  width: 2px;
  height: 1.1em;
  margin-left: 2px;
  vertical-align: text-bottom;
  background: var(--color-primary-500);
  animation: caret-blink 1s step-end infinite;
}

@keyframes caret-blink {
  50% {
    opacity: 0;
  }
}

.no-records {
  min-height: 160px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: var(--space-6);
  text-align: center;
  background: var(--color-warning-bg);
}

.no-records-icon {
  font-size: 22px;
  color: var(--color-warning);
}

.no-records-title {
  font-size: var(--text-base);
  font-weight: 600;
  color: var(--color-warning);
}

.no-records-hint {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.generate-error {
  min-height: 160px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-6);
  color: var(--color-danger);
  background: var(--color-danger-bg);
  font-size: var(--text-sm);
  text-align: center;
}

.generations-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin-left: -6px;
  padding: 4px 6px;
  border: none;
  border-radius: var(--radius-sm);
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.generation-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.generation-item {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
}

.generation-meta {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

/* 条目头部：点它展开 / 收起全文 */
.generation-trigger {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  flex: 1;
  min-width: 0;
  padding: 4px 0;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.generation-time {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.generation-weeks {
  flex-shrink: 0;
  padding: 0 8px;
  border-radius: var(--radius-pill);
  background: var(--color-primary-50);
  color: var(--color-primary-700);
}

.generation-meta .history-copy,
.generation-meta .history-delete {
  flex-shrink: 0;
  min-height: 32px;
  padding: 4px 6px;
  font-size: var(--text-xs);
}

.history-delete {
  color: var(--color-danger);
}

/* 展开态：完整内容，不 clamp 不限高 */
.generation-content {
  margin-top: 4px;
  font-size: var(--text-sm);
  line-height: var(--leading-relaxed);
  color: var(--color-text-secondary);
  white-space: pre-wrap;
  word-break: break-word;
}

/* 折叠态：只留一行首行摘要 */
.generation-content.is-summary {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

.detail-danger {
  margin-top: var(--space-8);
  padding-top: var(--space-4);
  border-top: 1px solid var(--color-border);
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex-wrap: wrap;
}

.danger-hint {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

/* 设置标签弹层 */
.tag-dialog-hint {
  font-size: var(--text-xs);
  line-height: 1.6;
  color: var(--color-text-tertiary);
}

.tag-group {
  margin-top: var(--space-3);
}

.tag-group-title {
  margin-bottom: 6px;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-text-secondary);
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}

/* 手机整页 */
.detail-panel.is-mobile {
  min-height: 100vh;
  min-height: 100dvh;
}

.detail-panel.is-mobile .detail-header {
  padding: calc(var(--space-2) + env(safe-area-inset-top)) var(--space-4) var(--space-3);
}

.detail-panel.is-mobile .detail-body {
  padding: var(--space-4);
  padding-bottom: calc(var(--space-10) + env(safe-area-inset-bottom));
}

.detail-panel.is-mobile .summary-row {
  flex-wrap: wrap;
  gap: var(--space-2);
}

.detail-panel.is-mobile .summary-label {
  width: 100%;
  padding-top: 0;
}

.detail-panel.is-mobile .summary-tags {
  flex: 1;
  padding-top: 0;
}

/* 手机整页：两个按钮独占一行，标签行留给标签和「手动设置」小标 */
.detail-panel.is-mobile .summary-actions {
  width: 100%;
}

.detail-panel.is-mobile .tag-updated,
.detail-panel.is-mobile .tag-suggestion {
  padding-left: 0;
}

.detail-panel.is-mobile .detail-name {
  font-size: var(--text-lg);
}

.detail-panel.is-mobile .config-row {
  flex-direction: column;
  align-items: stretch;
}

.detail-panel.is-mobile .weeks-select {
  width: 100%;
}

.detail-panel.is-mobile .generate-btn {
  width: 100%;
}

@media (max-width: 767px) {
  .compose-actions {
    flex-direction: column-reverse;
    align-items: stretch;
  }

  .compose-hint {
    text-align: right;
  }
}
</style>

<style>
/* el-dialog 的根节点拿不到本组件的 scoped 属性，单独放一份 */
.tag-dialog {
  max-width: calc(100vw - 32px);
}
</style>
