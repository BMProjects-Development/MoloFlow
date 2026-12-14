<!-- MoloWindow.vue -->
<script setup lang="ts">
import type { WindowItem, OpenWindowOptions, WindowSnapState } from '~/types/window'
import { useWindowManager } from '~/composables/window/useWindowManager'
import { useWindowDrag } from '~/composables/window/useWindowDrag'
import { useWindowResize } from '~/composables/window/useWindowResize'
import { ref, computed, onMounted, onUnmounted, watch, provide, nextTick } from 'vue'
import { useAppStore } from '~~/stores/appStore'
import { getAllThemes, getAllButtonStyles, THEME_STORAGE_KEY, BUTTON_STYLE_STORAGE_KEY } from '~~/types/window-themes'
import { normalizeUrl, extractHostname } from '~/utils/urlHelper'

const appStore = useAppStore()

const role = computed(() => {
  return appStore.currentMemberRole || appStore.currentUser?.role || 'Пользователь'
})

const props = defineProps<{
  window?: WindowItem
  isVisible?: boolean
  isModal?: boolean
}>()

const emit = defineEmits<{
  'close': []
  'focus': []
  'minimize': []
  'move': [position: { x: number; y: number }]
  'resize': [size: { width: number; height: number }]
  'maximize': []
  'snap': [snapState: WindowSnapState]
  'snap-preview': [snapState: WindowSnapState]
}>()

const onContainerMouseDownCapture = (e: MouseEvent) => {
  const target = e.target as HTMLElement | null
  if (target?.closest('.control-btn.close, .control-btn.minimize')) return
  emit('focus')
}

const { openWindow, updateWindowData, updateWindowTitle, focusWindow } = useWindowManager()

provide('openWindow', (key: string, data?: any, options?: OpenWindowOptions) => openWindow(key, data, options))

const containerRef = ref<HTMLElement>()
const windowRef = ref<HTMLElement>()

const isMinimizing = ref(false)
const isClosing = ref(false)

const currentTheme = ref()
const currentButtonStyle = ref()

const isMaximized = computed(() => props.window?.size?.isMaximized === true)
const snapState = computed(() => props.window?.snapState || null)
const isSnapped = computed(() => !isMaximized.value && (snapState.value === 'left' || snapState.value === 'right'))

const refreshKey = ref(0)

function refreshContent() {
  refreshKey.value++
}

const isEditingUrl = ref(false)
const urlInput = ref('')
const urlInputRef = ref<HTMLInputElement>()

function startEditUrl() {
  urlInput.value = props.window?.data?.url || ''
  isEditingUrl.value = true
  nextTick(() => {
    urlInputRef.value?.focus()
    urlInputRef.value?.select()
  })
}

function cancelEditUrl() {
  isEditingUrl.value = false
}

function submitUrl() {
  const rawTarget = urlInput.value.trim()
  if (!rawTarget) {
    cancelEditUrl()
    return
  }

  const target = normalizeUrl(rawTarget)

  if (props.window) {
    if (!props.window.data) {
      props.window.data = {}
    }

    props.window.data.url = target
    props.window.data._updated = Date.now()

    if (props.window.id) {
      updateWindowData(props.window.id, { url: target })
      const host = extractHostname(target)
      updateWindowTitle(props.window.id, `Web: ${host}`)
    }

    refreshContent()
  }

  isEditingUrl.value = false
}

function handleBadgeClick(e: MouseEvent) {
  if ((e.ctrlKey || e.metaKey) && props.window?.data?.url) {
    window.open(props.window.data.url, '_blank', 'noopener,noreferrer')
    return
  }
  startEditUrl()
}

const minimizeWithAnimation = () => {
  isMinimizing.value = true
  setTimeout(() => {
    emit('minimize')
    isMinimizing.value = false
  }, 300)
}

const closeWithAnimation = () => {
  isClosing.value = true
  setTimeout(() => {
    emit('close')
  }, 300)
}

const toggleMaximize = () => {
  emit('maximize')
}

provide('currentWindowId', props.window?.id)

const windowPosition = ref({
  x: props.window?.position?.x ?? 80,
  y: props.window?.position?.y ?? 90
})

const windowSize = ref({
  width: props.window?.size?.width ?? 800,
  height: props.window?.size?.height ?? 600,
  minWidth: props.window?.size?.minWidth || 300,
  minHeight: props.window?.size?.minHeight || 200
})

watch(
  () => props.window?.position,
  (newPos) => {
    if (newPos && !isDragging.value) {
      windowPosition.value = { x: newPos.x, y: newPos.y }
    }
  },
  { deep: true }
)

watch(
  () => props.window?.size,
  (newSize) => {
    if (newSize && !isResizing.value) {
      windowSize.value = {
        width: newSize.width,
        height: newSize.height,
        minWidth: newSize.minWidth || windowSize.value.minWidth,
        minHeight: newSize.minHeight || windowSize.value.minHeight
      }
    }
  },
  { deep: true }
)

const {
  isDragging,
  handleDragStart,
  handleDrag,
  handleDragEnd
} = useWindowDrag({
  initialPosition: windowPosition,
  windowSize: windowSize,
  isSnapped: isSnapped,
  isMaximized: isMaximized,
  onMove: (position) => {
    windowPosition.value = position
    emit('move', position)
  },
  onSnapPreview: (zone) => {
    emit('snap-preview', zone)
  },
  onSnapRelease: (zone) => {
    if (zone === 'top') {
      emit('maximize')
    } else if (zone === 'left' || zone === 'right') {
      emit('snap', zone)
    }
  },
  onRestoreDrag: (mousePos) => {
    if (isMaximized.value) {
      emit('maximize')
    }
    if (snapState.value) {
      emit('snap', null)
    }
    const restoredW = props.window?.previousSize?.width || windowSize.value.width
    const newPos = {
      x: Math.max(0, mousePos.clientX - restoredW / 2),
      y: Math.max(0, mousePos.clientY - 20)
    }
    windowPosition.value = newPos
    emit('move', newPos)
  }
})

const {
  isResizing,
  handleResizeStart,
  handleResize,
  handleResizeEnd
} = useWindowResize({
  initialSize: windowSize.value,
  position: windowPosition,
  onResize: (size) => {
    windowSize.value = size
    emit('resize', size)
  },
  onMove: (position) => {
    windowPosition.value = position
    emit('move', position)
  }
})

const handleMouseMove = (e: MouseEvent) => {
  if (isDragging.value) handleDrag(e)
  if (isResizing.value) handleResize(e)
}

const handleMouseUp = () => {
  if (isDragging.value) handleDragEnd()
  if (isResizing.value) handleResizeEnd()
}

const containerStyle = computed(() => {
  const disableTransition = isDragging.value || isResizing.value
  const currentZIndex = props.window?.zIndex || 100

  if (isMaximized.value) {
    return {
      zIndex: currentZIndex,
      position: 'fixed' as const,
      left: '0px',
      top: '0px',
      borderRadius: '0',
      width: '100vw',
      height: '100vh',
      transition: disableTransition ? 'none' : undefined
    }
  }

  if (snapState.value === 'left') {
    return {
      zIndex: currentZIndex,
      position: 'fixed' as const,
      left: '8px',
      top: '8px',
      width: 'calc(50vw - 12px)',
      height: 'calc(100vh - 16px)',
      borderRadius: '14px',
      transition: disableTransition ? 'none' : undefined
    }
  }

  if (snapState.value === 'right') {
    return {
      zIndex: currentZIndex,
      position: 'fixed' as const,
      left: 'calc(50vw + 4px)',
      top: '8px',
      width: 'calc(50vw - 12px)',
      height: 'calc(100vh - 16px)',
      borderRadius: '14px',
      transition: disableTransition ? 'none' : undefined
    }
  }

  return {
    zIndex: currentZIndex,
    left: windowPosition.value.x + 'px',
    top: windowPosition.value.y + 'px',
    width: windowSize.value.width + 'px',
    height: windowSize.value.height + 'px',
    minWidth: windowSize.value.minWidth + 'px',
    minHeight: windowSize.value.minHeight + 'px',
    transition: disableTransition ? 'none' : undefined
  }
})

const getResizeCursor = (edge: string) => {
  if (isMaximized.value || isSnapped.value) return 'default'
  const cursors: Record<string, string> = {
    'n': 'ns-resize', 's': 'ns-resize',
    'w': 'ew-resize', 'e': 'ew-resize',
    'nw': 'nwse-resize', 'se': 'nwse-resize',
    'ne': 'nesw-resize', 'sw': 'nesw-resize'
  }
  return cursors[edge] || 'default'
}

const loadTheme = () => {
  const saved = localStorage.getItem(THEME_STORAGE_KEY)
  const allThemes = getAllThemes()
  if (saved) {
    const theme = allThemes.find(t => t.id === saved)
    if (theme) {
      currentTheme.value = theme
      applyTheme(theme)
      return
    }
  }
  if (!currentTheme.value && allThemes.length) {
    currentTheme.value = allThemes[0]
    applyTheme(allThemes[0])
  }
}

const loadButtonStyle = () => {
  const saved = localStorage.getItem(BUTTON_STYLE_STORAGE_KEY)
  const allStyles = getAllButtonStyles()
  if (saved) {
    const style = allStyles.find(s => s.id === saved)
    if (style) {
      currentButtonStyle.value = style
      applyButtonStyle(style)
      return
    }
  }
  if (!currentButtonStyle.value && allStyles.length) {
    currentButtonStyle.value = allStyles[0]
    applyButtonStyle(allStyles[0])
  }
}

const applyTheme = (theme: any) => {
  if (!theme?.styles) return
  Object.entries(theme.styles).forEach(([key, value]) => {
    document.documentElement.style.setProperty(`--window-${key}`, value as string)
  })
}

const applyButtonStyle = (style: any) => {
  if (!style?.styles) return
  Object.entries(style.styles).forEach(([key, value]) => {
    document.documentElement.style.setProperty(`--button-${key}`, value as string)
  })
}

const handleThemeChange = (e: CustomEvent) => {
  currentTheme.value = e.detail
  applyTheme(e.detail)
}

const handleButtonStyleChange = (e: CustomEvent) => {
  currentButtonStyle.value = e.detail
  applyButtonStyle(e.detail)
}

const windowStyles = computed(() => {
  const theme = currentTheme.value
  const buttonStyle = currentButtonStyle.value

  if (!theme || !buttonStyle) return {}

  return {
    '--window-header-bg': theme.styles.headerBg,
    '--window-header-border': theme.styles.headerBorder,
    '--window-header-text': theme.styles.headerText,
    '--window-content-bg': theme.styles.contentBg,
    '--window-content-text': theme.styles.contentText,
    '--window-border-color': theme.styles.borderColor,
    '--window-border-radius': theme.styles.borderRadius,
    '--window-backdrop-blur': theme.styles.backdropBlur,
    '--window-controls-bg': theme.styles.controlsBg,
    '--window-controls-hover': theme.styles.controlsHover,
    '--window-accent': theme.styles.accentColor,
    '--button-controls-border': buttonStyle.styles.controlsBorder || 'none',
    '--button-button-border': buttonStyle.styles.buttonBorder || 'none',
    '--button-button-bg': buttonStyle.styles.buttonBg || 'transparent',
    '--button-button-hover-bg': buttonStyle.styles.buttonHoverBg || 'rgba(255, 255, 255, 0.1)',
    '--button-button-text-color': buttonStyle.styles.buttonTextColor || 'white',
    '--button-button-hover-text-color': buttonStyle.styles.buttonHoverTextColor || buttonStyle.styles.buttonTextColor || 'white',
    '--button-controls-gap': buttonStyle.styles.controlsGap || '6px',
    '--button-controls-padding': buttonStyle.styles.controlsPadding || '2px',
  }
})

onMounted(() => {
  window.addEventListener('theme-changed', handleThemeChange as EventListener)
  window.addEventListener('button-style-changed', handleButtonStyleChange as EventListener)
  document.addEventListener('mousemove', handleMouseMove)
  document.addEventListener('mouseup', handleMouseUp)

  if (!appStore.currentUser) {
    appStore.loadEnterpriseFromStorage()
  }

  loadTheme()
  loadButtonStyle()
})

onUnmounted(() => {
  window.removeEventListener('theme-changed', handleThemeChange as EventListener)
  window.removeEventListener('button-style-changed', handleButtonStyleChange as EventListener)
  document.removeEventListener('mousemove', handleMouseMove)
  document.removeEventListener('mouseup', handleMouseUp)
})

watch(() => props.window?.zIndex, (newZIndex) => {
  if (newZIndex && containerRef.value) {
    containerRef.value.style.zIndex = String(newZIndex)
  }
}, { immediate: true })
</script>

<template>
  <div
      v-show="isVisible"
      ref="containerRef"
      class="window-container"
      :data-window-key="props.window?.key"
      :data-window-id="props.window?.id"
      @mousedown.capture="focusWindow(props.window?.id)"
      :class="{
      'maximized': isMaximized,
      'snapped': isSnapped,
      'snapped-left': snapState === 'left',
      'snapped-right': snapState === 'right',
      'minimizing': isMinimizing,
      'closing': isClosing
    }"
      :style="containerStyle"
  >
    <div
        ref="windowRef"
        class="window"
        :class="{
        dragging: isDragging,
        resizing: isResizing,
        'maximized': isMaximized,
        'snapped': isSnapped
      }"
        :style="windowStyles"
    >
      <div class="window-header" @mousedown="handleDragStart">
        <div class="window-title">{{ props.window?.title || 'Окно' }}</div>

        <!-- Служебный URL/ключ для Управляющего и Администратора -->
        <div
            class="header-logger"
            v-if="role === 'Управляющий' || role === 'Администратор'"
            @mousedown.stop
        >
          <template v-if="!isEditingUrl">
            <span
                class="logger-label"
                @click="handleBadgeClick"
                :title="props.window?.data?.url
                ? 'Клик: редактировать | Ctrl+Клик: открыть в новой вкладке (' + props.window.data.url + ')'
                : 'Кликните, чтобы задать URL'"
            >
              <UIMoloSticker v-if="props.window?.data?.url" name="link" :size="11" />
              <span>{{ props.window?.data?.url || props.window?.key }}</span>
            </span>
          </template>
          <template v-else>
            <input
                ref="urlInputRef"
                v-model="urlInput"
                class="header-url-input"
                placeholder="https://example.com"
                @keydown.enter.prevent="submitUrl"
                @keydown.esc.prevent="cancelEditUrl"
                @blur="cancelEditUrl"
            />
          </template>
        </div>

        <div class="window-controls">
          <button class="control-btn refresh" @click="refreshContent" @mousedown.stop title="Обновить">
            <UIMoloSticker name="refresh" :size="16" />
          </button>
          <button
              class="control-btn minimize"
              @click="minimizeWithAnimation"
              @mousedown.stop
              title="Свернуть"
              v-if="!isModal"
          >
_          </button>
          <button
              class="control-btn maximize"
              @click="toggleMaximize"
              @mousedown.stop
              :title="isMaximized ? 'Восстановить' : (isSnapped ? 'Развернуть' : 'На весь экран')"
              v-if="!isModal"
          >
            <UIMoloSticker :name="isMaximized ? 'fullscreen-exit' : 'fullscreen'" :size="16" />
          </button>
          <button
              class="control-btn close"
              @click="closeWithAnimation"
              @mousedown.stop
              title="Закрыть"
          >
            <UIMoloSticker name="x" :size="16" />
          </button>
        </div>
      </div>

      <div class="window-content">
        <div class="content">
          <slot
              :key="refreshKey"
              :refreshKey="refreshKey"
          />
        </div>
      </div>

      <template v-if="!isMaximized && !isSnapped">
        <div
            v-for="edge in ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se']"
            :key="edge"
            class="resize-handle"
            :class="`resize-${edge}`"
            @mousedown="(e) => handleResizeStart(e, edge)"
            :style="{ cursor: getResizeCursor(edge) }"
        />
      </template>
    </div>
  </div>
</template>

<style scoped>
.window-container {
  position: absolute;
  transition: left 0.3s cubic-bezier(0.2, 0.9, 0.4, 1.1),
  top 0.3s cubic-bezier(0.2, 0.9, 0.4, 1.1),
  width 0.3s cubic-bezier(0.2, 0.9, 0.4, 1.1),
  height 0.3s cubic-bezier(0.2, 0.9, 0.4, 1.1);
}

.window-container:not(.minimizing):not(.closing) {
  animation: slideIn 0.3s ease-out;
}

.window-container.maximized {
  display: flex;
  justify-content: center;
  align-items: center;
  position: fixed;
  border-radius: 0;
  z-index: 1;
}

.window-container.maximized .window-header {
  cursor: auto;
}

.window-container.snapped-left,
.window-container.snapped-right {
  position: fixed;
  border-radius: 14px;
}

.window-container.minimizing {
  animation: slideOut 0.2s ease-in-out forwards;
  pointer-events: none;
}

.window-container.closing {
  animation: fadeOut 0.2s ease-in forwards;
  pointer-events: none;
}

.window {
  background: var(--window-content-bg, var(--half_opacity_bg));
  border: 1px solid var(--window-border-color, var(--half_opacity_border));
  border-radius: var(--window-border-radius, 10px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  position: relative;
  width: 100%;
  height: 100%;
  backdrop-filter: blur(20px) saturate(100%) brightness(100%);
  -webkit-backdrop-filter: blur(30px) saturate(180%) brightness(110%);
  box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.29),
      inset 0 -1px 0 rgba(255, 255, 255, 0.03),
      0 15px 40px rgba(0, 0, 0, 0);
  transition:
      border-radius .25s ease,
      transform .25s ease,
      box-shadow .25s ease;
}

.window.maximized {
  border-radius: 0px;
  box-shadow: none;
}

@keyframes slideIn {
  from {
    opacity: 0;
    transform: translateY(250px) scale(0.95);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes slideOut {
  from {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
  to {
    opacity: 0;
    transform: translateY(250px) scale(0.95);
  }
}

@keyframes fadeOut {
  from {
    opacity: 1;
    transform: scale(1);
  }
  to {
    opacity: 0;
    transform: scale(0.95);
  }
}

.window-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 5px 8px;
  gap: 15px;
  background: var(--window-header-bg, var(--half_opacity_bg));
  border-bottom: 1px solid var(--window-header-border, var(--half_opacity_border));
  cursor: move;
  user-select: none;
  flex-shrink: 0;
}

.window-title {
  color: var(--window-header-text, white);
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1;
  min-width: 0;
  padding: 0 4px;
}

/* Корректный скролл окна */
.window-content {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  position: relative;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.window-content > .content {
  flex: 1 0 auto;
  width: 100%;
  min-height: 100%;
  height: auto;
  display: flex;
  flex-direction: column;
}

.window-content::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.window-content::-webkit-scrollbar-track {
  background: transparent;
}

.window-content::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.15);
  border-radius: 4px;
}

.window-content::-webkit-scrollbar-thumb:hover {
  background: rgba(255, 255, 255, 0.3);
}

.header-logger {
  display: flex;
  cursor: pointer;
  font-size: 10px;
  background: rgba(0, 0, 0, 0.3);
  padding: 4px 10px;
  border-radius: 12px;
  color: rgba(255, 255, 255, 0.7);
  letter-spacing: 0.5px;
  white-space: nowrap;
  margin: 0 8px;
  backdrop-filter: blur(2px);
  border: 1px solid var(--half_opacity_border);
  transition: all 0.2s ease;
}

.header-logger:hover {
  background: rgba(255, 255, 255, 0.15);
  border-color: rgba(91, 141, 239, 0.6);
}

.logger-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.header-url-input {
  background: transparent;
  border: none;
  outline: none;
  color: #fff;
  font-family: inherit;
  font-size: 11px;
  width: 200px;
  padding: 0;
}

.window-controls {
  display: flex;
  gap: var(--button-controls-gap, 6px);
  padding: var(--button-controls-padding, 2px);
  border: var(--button-controls-border, none);
  border-radius: 6px;
  flex-shrink: 0;
}

.control-btn {
  border: var(--button-button-border, 1px solid var(--half_opacity_border));
  background: var(--button-button-bg, transparent);
  color: var(--button-button-text-color, white);
  width: 28px;
  height: 28px;
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.2s ease;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  padding: 0;
}

.control-btn:hover {
  background: var(--button-button-hover-bg, rgba(255, 255, 255, 0.1));
  color: var(--button-button-hover-text-color, var(--button-button-text-color));
}

.resize-handle {
  position: absolute;
  background: transparent;
  z-index: 10;
}

.resize-n { top: 0; left: 10px; right: 10px; height: 6px; }
.resize-s { bottom: 0; left: 10px; right: 10px; height: 6px; }
.resize-w { top: 10px; left: 0; width: 6px; bottom: 10px; }
.resize-e { top: 10px; right: 0; width: 6px; bottom: 10px; }
.resize-nw { top: 0; left: 0; width: 15px; height: 15px; }
.resize-ne { top: 0; right: 0; width: 15px; height: 15px; }
.resize-sw { bottom: 0; left: 0; width: 15px; height: 15px; }
.resize-se { bottom: 0; right: 0; width: 15px; height: 15px; }

.window.dragging,
.window.resizing {
  border: 1px solid #888888;
}

@media (max-width: 900px) {
  .window-container {
    width: calc(100vw - 32px) !important;
    max-width: calc(100vw - 32px);
    left: 16px !important;
  }

  .resize-n, .resize-w, .resize-nw, .resize-ne, .resize-sw {
    display: none;
  }

  .resize-e, .resize-s, .resize-se {
    width: 22px;
    height: 22px;
  }
}

@media (max-width: 640px) {
  .window-container,
  .window-container.maximized {
    position: fixed !important;
    left: 0 !important;
    top: 0 !important;
    right: 0;
    bottom: 0;
    width: 100vw !important;
    height: 100vh !important;
    height: 100dvh !important;
    max-width: 100vw;
    min-width: 0 !important;
    min-height: 0 !important;
  }

  .window,
  .window.maximized {
    border-radius: 0;
    width: 100%;
    height: 100%;
  }

  .window-header {
    padding: max(8px, env(safe-area-inset-top)) 8px 8px;
    cursor: default;
    gap: 8px;
  }

  .header-logger {
    display: none;
  }

  .control-btn {
    width: 38px;
    height: 38px;
  }

  .window-content {
    padding-bottom: env(safe-area-inset-bottom);
  }

  .resize-handle {
    display: none;
  }
}
</style>