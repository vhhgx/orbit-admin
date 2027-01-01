<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { Crop } from 'lucide-vue-next'
import { Button, Dialog } from '@/components/ui'

const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ file: File | null }>()
const emit = defineEmits<{ confirm: [blob: Blob]; cancel: [] }>()

const VIEW = 280 // 画布 CSS 尺寸(px)
const OUTPUT = 360 // 输出头像边长(px)
const canvasRef = ref<HTMLCanvasElement>()
const previewRef = ref<HTMLCanvasElement>()
const zoom = ref(1)
const offsetX = ref(0)
const offsetY = ref(0)
const ready = ref(false)
const confirming = ref(false)

let img: HTMLImageElement | null = null
let objectUrl = ''
let baseScale = 1
let dragging = false
let lastX = 0
let lastY = 0
let confirmed = false

const dpr = () => window.devicePixelRatio || 1
const radius = () => VIEW / 2 - 4
const scale = () => baseScale * zoom.value

function draw() {
  const canvas = canvasRef.value
  if (!canvas || !img) return
  const d = dpr()
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const r = radius()
  ctx.setTransform(d, 0, 0, d, 0, 0)
  ctx.clearRect(0, 0, VIEW, VIEW)
  ctx.save()
  ctx.beginPath()
  ctx.arc(VIEW / 2, VIEW / 2, r, 0, Math.PI * 2)
  ctx.clip()
  ctx.translate(VIEW / 2 + offsetX.value, VIEW / 2 + offsetY.value)
  ctx.scale(scale(), scale())
  ctx.drawImage(img, -img.width / 2, -img.height / 2)
  ctx.restore()
  // 圆形之外的遮罩
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, VIEW, VIEW)
  ctx.arc(VIEW / 2, VIEW / 2, r, 0, Math.PI * 2, true)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)'
  ctx.fill()
  ctx.restore()
  // 圆形参考线
  ctx.beginPath()
  ctx.arc(VIEW / 2, VIEW / 2, r, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)'
  ctx.lineWidth = 1.5
  ctx.stroke()
  drawPreview()
}

function drawPreview() {
  const preview = previewRef.value
  if (!preview || !img) return
  const d = dpr()
  const size = 180 * d
  const ctx = preview.getContext('2d')
  if (!ctx) return
  const r = radius()
  const s = scale()
  const sx = img.width / 2 + (-r - offsetX.value) / s
  const sy = img.height / 2 + (-r - offsetY.value) / s
  const sSize = (2 * r) / s
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, size, size)
  ctx.save()
  ctx.beginPath()
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
  ctx.clip()
  ctx.drawImage(img, sx, sy, sSize, sSize, 0, 0, size, size)
  ctx.restore()
}

function cropBlob(): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (!img) { resolve(null); return }
    const out = document.createElement('canvas')
    out.width = OUTPUT
    out.height = OUTPUT
    const ctx = out.getContext('2d')
    if (!ctx) { resolve(null); return }
    const r = radius()
    const s = scale()
    const sx = img.width / 2 + (-r - offsetX.value) / s
    const sy = img.height / 2 + (-r - offsetY.value) / s
    const sSize = (2 * r) / s
    ctx.beginPath()
    ctx.arc(OUTPUT / 2, OUTPUT / 2, OUTPUT / 2, 0, Math.PI * 2)
    ctx.clip()
    ctx.drawImage(img, sx, sy, sSize, sSize, 0, 0, OUTPUT, OUTPUT)
    out.toBlob((blob) => resolve(blob), 'image/png')
  })
}

async function loadImage() {
  if (!props.file) return
  objectUrl = URL.createObjectURL(props.file)
  const image = new Image()
  image.onload = async () => {
    img = image
    baseScale = Math.max((2 * radius()) / image.width, (2 * radius()) / image.height)
    ready.value = true
    await nextTick()
    draw()
  }
  image.onerror = () => { open.value = false }
  image.src = objectUrl
}

function reset() {
  if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = '' }
  img = null
  zoom.value = 1
  offsetX.value = 0
  offsetY.value = 0
  ready.value = false
  dragging = false
  confirmed = false
}

function onPointerDown(event: PointerEvent) {
  if (!ready.value) return
  dragging = true
  lastX = event.clientX
  lastY = event.clientY
  ;(event.target as HTMLElement).setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent) {
  if (!dragging) return
  offsetX.value += event.clientX - lastX
  offsetY.value += event.clientY - lastY
  lastX = event.clientX
  lastY = event.clientY
  draw()
}

function onPointerUp() { dragging = false }

async function confirm() {
  confirming.value = true
  const blob = await cropBlob()
  confirming.value = false
  if (!blob) return
  confirmed = true
  emit('confirm', blob)
  open.value = false
}

watch(open, async (value, previous) => {
  if (value && props.file) { reset(); await loadImage() }
  if (!value && previous) {
    if (!confirmed) emit('cancel')
    reset()
  }
})
watch(zoom, () => draw())
</script>

<template>
  <Dialog v-model:open="open" title="裁剪头像" description="拖拽调整位置，滑动缩放，确认后生成圆形头像。" width="26rem">
    <div class="flex flex-col items-center gap-5 sm:flex-row sm:items-start">
      <div class="shrink-0 overflow-hidden rounded-md border border-border bg-muted/40">
        <canvas
          ref="canvasRef"
          :width="VIEW * dpr()"
          :height="VIEW * dpr()"
          :style="{ width: `${VIEW}px`, height: `${VIEW}px` }"
          class="block max-w-full cursor-grab touch-none active:cursor-grabbing"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
        />
      </div>
      <div class="flex w-full flex-col items-center gap-3 sm:w-auto sm:flex-1 sm:pt-2">
        <canvas ref="previewRef" :width="180 * dpr()" :height="180 * dpr()" class="size-24 rounded-full border border-border bg-muted/40" />
        <p class="text-xs text-muted-foreground">头像预览</p>
        <label class="w-full">
          <span class="mb-1.5 flex items-center justify-between text-xs font-semibold"><span>缩放</span><span class="text-muted-foreground">{{ zoom.toFixed(2) }}x</span></span>
          <input v-model.number="zoom" type="range" min="0.5" max="3" step="0.01" class="focus-ring w-full accent-foreground" :disabled="!ready" />
        </label>
      </div>
    </div>
    <div class="mt-5 flex justify-end gap-2 border-t border-border pt-4">
      <Button variant="outline" @click="open = false">取消</Button>
      <Button :disabled="!ready || confirming" @click="confirm"><Crop />{{ confirming ? '生成中…' : '确认裁剪' }}</Button>
    </div>
  </Dialog>
</template>
