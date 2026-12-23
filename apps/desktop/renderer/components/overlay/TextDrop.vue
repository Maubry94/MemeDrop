<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'
import type { CSSProperties } from 'vue'
import type { Drop, DropCompletionReason } from '../../../shared/types'
import { IMAGE_DISPLAY_TIMEOUT_MS } from './nativeMediaPolicy'

const props = defineProps<{
  drop: Drop
  frameStyle: CSSProperties
}>()

const emit = defineEmits<{
  advance: [dropId: string, reason: DropCompletionReason]
  loading: [dropId: string]
  ready: [dropId: string]
}>()

let displayTimer: number | undefined

const clearDisplayTimer = () => {
  window.clearTimeout(displayTimer)
  displayTimer = undefined
}

const startDisplay = (dropId: string) => {
  clearDisplayTimer()
  emit('loading', dropId)
  emit('ready', dropId)
  displayTimer = window.setTimeout(() => {
    displayTimer = undefined
    emit('advance', dropId, 'ended')
  }, IMAGE_DISPLAY_TIMEOUT_MS)
}

watch(
  () => props.drop.id,
  (dropId) => {
    startDisplay(dropId)
  },
  { immediate: true },
)

onBeforeUnmount(clearDisplayTimer)
</script>

<template>
  <div
    class="mx-auto w-full min-w-0 rounded-xl border border-white/5 bg-slate-950/90 px-4 py-3"
    :style="frameStyle"
  >
    <p class="drop-text whitespace-pre-wrap break-words text-left text-base font-semibold leading-snug text-slate-100">
      {{ drop.caption }}
    </p>
  </div>
</template>

<style scoped>
.drop-text {
  display: -webkit-box;
  overflow: hidden;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 8;
}
</style>
