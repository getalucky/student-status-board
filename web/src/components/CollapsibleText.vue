<template>
  <div class="collapsible-text" :class="{ 'is-expanded': expanded }">
    <div
      :id="bodyId"
      ref="bodyRef"
      class="collapsible-text__body"
      :class="{ 'is-clamped': !expanded }"
      :style="bodyStyle"
    >{{ text }}</div>
    <div v-if="showFooter" class="collapsible-text__footer">
      <span
        v-if="showToggle"
        class="collapsible-text__toggle"
        role="button"
        tabindex="0"
        :aria-expanded="expanded"
        :aria-controls="bodyId"
        @click="toggle"
        @keydown.enter.prevent="toggle"
        @keydown.space.prevent="toggle"
        >{{ expanded ? collapseLabel : expandLabel }}</span
      >
      <span v-if="$slots.actions" class="collapsible-text__actions"><slot name="actions" /></span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, useSlots, watch } from 'vue'

/**
 * 折叠长文本：折叠态 line-clamp + max-height 双保险，展开态放开。
 * 没被截断时（量出来没溢出）不显示「展开全文」；量不到（容器隐藏着）时先显示，露出来再量。
 */
const props = withDefaults(
  defineProps<{
    text: string
    collapsedLines?: number
    /** 折叠态高度上限，字符串原样交给 CSS（如 '160px'），数字按 px；不传就按行数算 */
    collapsedMaxHeight?: string | number
    expandLabel?: string
    collapseLabel?: string
  }>(),
  {
    collapsedLines: 6,
    collapsedMaxHeight: '',
    expandLabel: '展开全文',
    collapseLabel: '收起',
  },
)

const slots = useSlots()
const bodyId = useId()
const bodyRef = ref<HTMLElement | null>(null)
const expanded = ref(false)
const measured = ref(false)
const overflow = ref(false)

const lines = computed(() => {
  const value = Number(props.collapsedLines)
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : 6
})

const bodyStyle = computed(() => {
  const custom =
    typeof props.collapsedMaxHeight === 'number'
      ? `${props.collapsedMaxHeight}px`
      : props.collapsedMaxHeight.trim()
  return {
    '--ct-lines': String(lines.value),
    '--ct-max-height': custom || `calc(${lines.value} * var(--ct-line-height, 1.75) * 1em)`,
  }
})

const showToggle = computed(
  () => props.text.length > 0 && (expanded.value || overflow.value || !measured.value),
)
const showFooter = computed(() => showToggle.value || !!slots.actions)

function measure() {
  const element = bodyRef.value
  if (!element || expanded.value) return
  if (element.clientHeight === 0) {
    // 容器是隐藏的（整块折叠 / 标签页没激活），量不出真假
    measured.value = false
    return
  }
  overflow.value = element.scrollHeight > element.clientHeight + 1
  measured.value = true
}

function toggle() {
  expanded.value = !expanded.value
}

watch(expanded, () => {
  void nextTick(measure)
})

watch(
  () => [props.text, lines.value, props.collapsedMaxHeight] as const,
  () => {
    expanded.value = false
    overflow.value = false
    measured.value = false
    void nextTick(measure)
  },
)

let observer: ResizeObserver | null = null

onMounted(() => {
  measure()
  if (typeof ResizeObserver !== 'undefined' && bodyRef.value) {
    observer = new ResizeObserver(() => measure())
    observer.observe(bodyRef.value)
  }
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
})
</script>

<style scoped>
.collapsible-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.collapsible-text__body {
  min-width: 0;
  white-space: pre-wrap;
  word-break: break-word;
}

.collapsible-text__body.is-clamped {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: var(--ct-lines, 6);
  line-clamp: var(--ct-lines, 6);
  overflow: hidden;
  max-height: var(--ct-max-height);
}

.collapsible-text__footer {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: 4px;
}

.collapsible-text__toggle {
  display: inline-flex;
  align-items: center;
  padding: 2px 0;
  font-size: var(--text-xs);
  line-height: 1.6;
  color: var(--color-primary-700);
  cursor: pointer;
  user-select: none;
  border-radius: var(--radius-xs);
}

.collapsible-text__toggle:hover {
  color: var(--color-primary-900);
}

.collapsible-text__toggle:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: 2px;
}

.collapsible-text__actions {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  margin-left: auto;
}
</style>
