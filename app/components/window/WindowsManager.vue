<script setup lang="ts">
import { ref, watch } from 'vue'
import MoloWindow from './MoloWindow.vue'
import WindowsContent from './WindowsContent.vue'
import SnapGhostOverlay from './SnapGhostOverlay.vue'
import SnapAssist from './SnapAssist.vue'
import type { WindowItem, WindowSnapState } from '~/types/window'

defineOptions({
  inheritAttrs: false
})

const props = defineProps<{
  windows?: WindowItem[]
}>()

const emit = defineEmits<{
  close: [id: string]
  focus: [id: string]
  minimize: [id: string]
  move: [id: string, newPosition: { x: number; y: number }]
  resize: [id: string, newSize: { width: number; height: number }]
  maximize: [id: string]
  snap: [id: string, snapState: WindowSnapState]
  'update-title': [id: string, title: string]
}>()

const activeSnapPreview = ref<{ windowId: string; zone: WindowSnapState } | null>(null)
const snapAssistState = ref<{ zone: 'left' | 'right'; sourceWindowId: string } | null>(null)

const onSnapPreview = (id: string, zone: WindowSnapState) => {
  if (zone) {
    activeSnapPreview.value = { windowId: id, zone }
  } else if (activeSnapPreview.value?.windowId === id) {
    activeSnapPreview.value = null
  }
}

const onWindowSnap = (id: string, zone: WindowSnapState) => {
  activeSnapPreview.value = null
  emit('snap', id, zone)

  if (zone === 'left' || zone === 'right') {
    const oppositeZone: 'left' | 'right' = zone === 'left' ? 'right' : 'left'
    const otherCandidates = props.windows?.filter(w => w.id !== id && w.snapState !== oppositeZone) || []
    if (otherCandidates.length > 0) {
      snapAssistState.value = {
        zone: oppositeZone,
        sourceWindowId: id
      }
    } else {
      snapAssistState.value = null
    }
  } else {
    snapAssistState.value = null
  }
}

const handleSnapAssistSelect = (selectedWindowId: string) => {
  if (!snapAssistState.value) return
  const targetZone = snapAssistState.value.zone
  emit('focus', selectedWindowId)
  emit('snap', selectedWindowId, targetZone)
  snapAssistState.value = null
}

watch(
  () => props.windows?.map(w => w.id),
  () => {
    if (snapAssistState.value && !props.windows?.some(w => w.id === snapAssistState.value?.sourceWindowId)) {
      snapAssistState.value = null
    }
  }
)

const restoreWindowWithAnimation = (id: string) => {
  const win = props.windows?.find(w => w.id === id)
  if (win && win.isMinimized) {
    emit('focus', id)
  }
}
</script>

<template>
  <div class="window-manager">
    <!-- Snap Ghost Preview Overlay -->
    <SnapGhostOverlay :zone="activeSnapPreview?.zone || null" />

    <!-- Snap Assist Selector -->
    <SnapAssist
        v-if="snapAssistState"
        :zone="snapAssistState.zone"
        :windows="props.windows || []"
        :current-window-id="snapAssistState.sourceWindowId"
        @select="handleSnapAssistSelect"
        @close="snapAssistState = null"
    />

    <MoloWindow
        v-for="win in windows"
        :key="win.id"
        :window="win"
        :is-visible="!win.isMinimized"
        :is-modal="win.isModal"
        @close="emit('close', win.id)"
        @minimize="emit('minimize', win.id)"
        @move="(pos) => emit('move', win.id, pos)"
        @resize="(size) => emit('resize', win.id, size)"
        @maximize="emit('maximize', win.id)"
        @snap="(zone) => onWindowSnap(win.id, zone)"
        @snap-preview="(zone) => onSnapPreview(win.id, zone)"
        @focus="emit('focus', win.id)"
        class="draggable-window"
    >
      <template #default="{ refreshKey }">
        <WindowsContent
            :key="refreshKey"
            :window-key="win.key"
            :data="win.data"
            :unique-window-id="win.id"
            @updateTitle="(title) => emit('update-title', win.id, title)"
        />
      </template>
    </MoloWindow>

    <div v-if="windows?.some(w => w.isMinimized)" class="minimized-windows">
      <div class="minimized-title">Свернутые окна:</div>
      <div class="btn-group">
        <UIMoloButton
            v-for="win in windows?.filter(w => w.isMinimized)"
            :key="win.id"
            class="small confirm"
            @click="restoreWindowWithAnimation(win.id)"
        >
          {{ win.title }}
        </UIMoloButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
.window-manager {
  position: absolute;
  overflow: visible;
  height: 100%;
}

.draggable-window {
  position: absolute;
  animation: windowAppear 0.3s ease-out;
}

@keyframes windowAppear {
  from {
    opacity: 0;
    transform: translateY(250px) scale(0.95);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.minimized-windows {
  position: fixed;
  bottom: 20px;
  left: 50%;
  transform: translateX(-50%);
  background: var(--half_opacity_bg);
  border: 1px solid var(--half_opacity_border);
  border-radius: 8px;
  padding: 10px 15px;
  backdrop-filter: blur(10px);
  z-index: 999;
}

.minimized-title {
  color: rgba(255, 255, 255, 0.7);
  font-size: 12px;
  margin-bottom: 8px;
  text-align: center;
}

.minimized-list {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: center;
}

.minimized-tab {
  background: rgba(56, 71, 239, 0.1);
  border: 1px solid var(--border-color_hover);
  color: rgba(255, 255, 255, 0.9);
  padding: 6px 12px;
  border-radius: 4px;
  font-size: 12px;
  cursor: pointer;
  transition: all 0.2s ease;
  white-space: nowrap;
}

.minimized-tab:hover {
  background: rgba(56, 114, 239, 0.2);
  border-color: var(--borber-color_main);
}

/* ========================================
   АДАПТИВНОСТЬ
======================================== */
@media (max-width: 640px) {
  .minimized-windows {
    left: 8px;
    right: 8px;
    bottom: max(8px, env(safe-area-inset-bottom));
    transform: none;
    width: auto;
    box-sizing: border-box;
  }

  .minimized-list {
    flex-wrap: nowrap;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    justify-content: flex-start;
  }

  .minimized-tab {
    flex-shrink: 0;
    min-height: 40px;
    padding: 8px 14px;
  }
}
</style>
