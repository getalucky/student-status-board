<template>
  <el-drawer
    v-if="!isMobile"
    v-model="visible"
    :with-header="false"
    size="620px"
    class="student-detail-drawer"
    destroy-on-close
    append-to-body
  >
    <StudentDetailPanel
      v-if="student"
      :student="student"
      @close="close"
      @deleted="(id) => emit('deleted', id)"
    />
  </el-drawer>

  <Teleport to="body">
    <transition name="mobile-detail-slide">
      <section
        v-if="isMobile && visible && student"
        class="mobile-detail-page"
        role="dialog"
        aria-modal="true"
        :aria-label="`${student.name} 的学生详情`"
      >
        <StudentDetailPanel
          :student="student"
          mobile
          @close="close"
          @deleted="(id) => emit('deleted', id)"
        />
      </section>
    </transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import StudentDetailPanel from '@/components/StudentDetailPanel.vue'
import { useMediaQuery } from '@/composables/useMediaQuery'
import type { Student } from '@/types'

const props = defineProps<{
  modelValue: boolean
  student: Student | null
  /** 与看板布局模式保持一致；不传时退回按视口判断 */
  mobile?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  deleted: [id: number]
}>()

const mediaIsMobile = useMediaQuery('(max-width: 767px)')
const isMobile = computed(() => props.mobile ?? mediaIsMobile.value)

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

function close() {
  visible.value = false
}

/**
 * 手机原生返回键：详情页是纯前端覆盖层，历史里没有条目，按返回会直接退出程序/离开看板。
 *
 * 做法：打开时压一条同 URL 的哨兵历史条目（只加一个标记字段，保留 vue-router 自己的 state），
 * 返回键先退掉它 → popstate → 只关详情；页面里的「返回」按钮、桌面 X、删除学生这些关闭路径
 * 统一走 history.back() 把哨兵消费掉，历史里不会越积越多。
 */
const DETAIL_HISTORY_KEY = '__ssbDetail'
const canUseHistory =
  typeof window !== 'undefined' && typeof window.history?.pushState === 'function'

/** 当前历史条目是不是我们自己压的那条哨兵 */
function isGuardEntry(state: unknown): boolean {
  return Boolean(
    state && typeof state === 'object' && (state as Record<string, unknown>)[DETAIL_HISTORY_KEY],
  )
}

/** 压哨兵时记住 URL：中途路由跳走了就不再回退，免得把页面拽回看板 */
let guardHref = ''

function pushGuardEntry() {
  if (!canUseHistory || isGuardEntry(window.history.state)) return
  const current =
    window.history.state && typeof window.history.state === 'object'
      ? (window.history.state as Record<string, unknown>)
      : {}
  window.history.pushState({ ...current, [DETAIL_HISTORY_KEY]: true }, '', window.location.href)
  guardHref = window.location.href
}

function dropGuardEntry() {
  if (!canUseHistory || !isGuardEntry(window.history.state)) return
  if (guardHref && window.location.href !== guardHref) return
  guardHref = ''
  window.history.back()
}

function handlePopState() {
  // 只在详情还开着的时候响应：退掉哨兵 → 关详情，不再继续往外退
  if (!props.modelValue) return
  close()
}

/** 只剥标记不动历史：路由切走、或页面重载后残留标记时用 */
function stripGuardMarker() {
  if (!canUseHistory || !isGuardEntry(window.history.state)) return
  const next = { ...(window.history.state as Record<string, unknown>) }
  delete next[DETAIL_HISTORY_KEY]
  window.history.replaceState(next, '')
}

watch(
  () => props.modelValue,
  (open) => {
    document.body.style.overflow = open && isMobile.value ? 'hidden' : ''
    if (open) pushGuardEntry()
    else dropGuardEntry()
  },
)

watch(isMobile, (mobile) => {
  if (!props.modelValue) return
  document.body.style.overflow = mobile ? 'hidden' : ''
})

onMounted(() => {
  window.addEventListener('popstate', handlePopState)
  // 页面刷新后可能留着上一次的标记，先清掉，否则这次打开压不进新的哨兵
  stripGuardMarker()
})

onBeforeUnmount(() => {
  window.removeEventListener('popstate', handlePopState)
  document.body.style.overflow = ''
  // 被路由切走时还挂着哨兵：只剥标记，不动历史（回退会把路由带回看板）
  stripGuardMarker()
  guardHref = ''
})
</script>

<style scoped>
.mobile-detail-page {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: var(--color-surface);
  overflow-y: auto;
  /* 外层挡住整页回弹/下拉刷新；内层（历史反馈等）到边后照样能带动这层，别在这里加限制给内层 */
  overscroll-behavior: contain;
}

.mobile-detail-slide-enter-active,
.mobile-detail-slide-leave-active {
  transition: transform 0.24s cubic-bezier(0.22, 0.61, 0.36, 1);
}

.mobile-detail-slide-enter-from,
.mobile-detail-slide-leave-to {
  transform: translateX(100%);
}
</style>

<style>
.student-detail-drawer .el-drawer__body {
  padding: 0;
  overflow-y: auto;
}

@media (max-width: 900px) {
  .student-detail-drawer {
    width: min(620px, 92vw) !important;
  }
}
</style>
