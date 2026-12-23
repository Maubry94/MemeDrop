<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { CSSProperties } from 'vue'
import type { Drop, DropCompletionReason } from '../../../shared/types'
import { IMAGE_DISPLAY_TIMEOUT_MS } from './nativeMediaPolicy'

const MIN_FONT_PX = 9
const MAX_FONT_PX = 42

const props = defineProps<{
  drop: Drop
  frameStyle: CSSProperties
}>()

const emit = defineEmits<{
  advance: [dropId: string, reason: DropCompletionReason]
  loading: [dropId: string]
  ready: [dropId: string]
}>()

const signRef = ref<HTMLElement | null>(null)
const copyRef = ref<HTMLElement | null>(null)
const fittedFontSize = ref(`${MAX_FONT_PX}px`)

let displayTimer: number | undefined
let resizeObserver: ResizeObserver | undefined
let fitFrame = 0

const text = computed(() => props.drop.caption?.trim() ?? '')

const clearDisplayTimer = () => {
  window.clearTimeout(displayTimer)
  displayTimer = undefined
}

const cancelFitFrame = () => {
  window.cancelAnimationFrame(fitFrame)
  fitFrame = 0
}

const textFits = (sign: HTMLElement, copy: HTMLElement) => {
  const style = getComputedStyle(sign)
  const innerHeight =
    sign.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom)
  const innerWidth =
    sign.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight)

  return copy.scrollHeight <= innerHeight + 1 && copy.scrollWidth <= innerWidth + 1
}

const fitText = () => {
  const sign = signRef.value
  const copy = copyRef.value
  if (!sign || !copy) return

  let low = MIN_FONT_PX
  let high = MAX_FONT_PX
  let best = MIN_FONT_PX

  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    copy.style.fontSize = `${mid}px`
    if (textFits(sign, copy)) {
      best = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  fittedFontSize.value = `${best}px`
  copy.style.fontSize = fittedFontSize.value
}

const scheduleFit = () => {
  cancelFitFrame()
  fitFrame = window.requestAnimationFrame(() => {
    fitFrame = 0
    fitText()
  })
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

watch(
  [text, () => props.frameStyle],
  async () => {
    await nextTick()
    scheduleFit()
  },
  { immediate: true, deep: true },
)

watch(signRef, (sign, _previous, onCleanup) => {
  resizeObserver?.disconnect()
  resizeObserver = undefined
  if (!sign) return

  resizeObserver = new ResizeObserver(() => {
    scheduleFit()
  })
  resizeObserver.observe(sign)
  onCleanup(() => {
    resizeObserver?.disconnect()
    resizeObserver = undefined
  })
})

onBeforeUnmount(() => {
  clearDisplayTimer()
  cancelFitFrame()
  resizeObserver?.disconnect()
})
</script>

<template>
  <div
    ref="signRef"
    class="text-sign mx-auto flex w-full items-center justify-center overflow-hidden rounded-xl"
    :style="frameStyle"
  >
    <p
      ref="copyRef"
      class="text-sign-copy whitespace-pre-wrap break-words text-center font-black leading-tight text-slate-50"
      :style="{ fontSize: fittedFontSize }"
    >
      {{ text }}
    </p>
  </div>
</template>

<style scoped>
.text-sign {
  border: 3px solid rgba(248, 250, 252, 0.88);
  background:
    linear-gradient(180deg, rgba(30, 41, 59, 0.96), rgba(2, 6, 23, 0.96));
  box-shadow:
    inset 0 0 0 1px rgba(15, 23, 42, 0.9),
    0 10px 28px rgba(0, 0, 0, 0.35);
  padding: 0.85rem 1.1rem;
}

.text-sign-copy {
  overflow: hidden;
  overflow-wrap: anywhere;
  max-width: 100%;
}
</style>
