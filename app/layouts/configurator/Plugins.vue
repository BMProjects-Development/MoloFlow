<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { usePluginsStore, PLUGIN_TEMPLATES } from '~~/stores/pluginsStore'
import { useModuleCompiler, setGlobalComposables } from '~/composables/compiler/useModuleCompiler'
import { useNotifications } from '~/composables/useNotifications'
import { useLogger } from '~/composables/useLogger'
import { useAppStore } from '~~/stores/appStore'
import { useMoloDb } from '~/composables/useMoloDb'
import { SYSTEM_WINDOWS, getSystemWindow } from '~/composables/window/systemWindows'
import { useWindowManager } from '~~/app/composables/window/useWindowManager'
import { buildAuthHeaders } from '~~/server/utils/auth/authContext'
import DynamicModuleLoader from '~/layouts/configurator/DynamicModuleLoader.vue'
import type { EnterprisePlugin, PluginSlot } from '~~/types/plugins'

setGlobalComposables({
  useLogger,
  useNotifications,
  useWindowManager,
  useAppStore,
  useMoloDb
})

const pluginsStore = usePluginsStore()
const appStore = useAppStore()
const { openWindow } = useWindowManager()
const { addNotification } = useNotifications('Создание плагина')
const { addLog } = useLogger('Плагины')

// Основные вкладки IDE (1:1 стиль Modules.vue)
const activeMainTab = ref<'code' | 'preview'>('code')

// Выбранный плагин
const selectedPluginId = ref<string | null>(null)
const isEditing = computed(() => !!selectedPluginId.value)

const loading = ref(false)
const saving = ref(false)
const isDeletingPlugin = ref(false)
const showDeleteConfirm = ref(false)
const showPresetsModal = ref(false)
const showToolsModal = ref(false)

// Форма плагина
const form = ref<{
  _id?: string
  name: string
  title: string
  description: string
  sticker: string
  targetWindow: string
  slot: PluginSlot
  anchorComponent: string
  format: 'vue' | 'js' | 'ts'
  code: string
  files: any[]
  isEnabled: boolean
  version: number
  config: Record<string, any>
}>({
  name: '',
  title: '',
  description: '',
  sticker: 'zap',
  targetWindow: 'directory',
  slot: 'top-bar',
  anchorComponent: 'btn-group',
  format: 'vue',
  code: '',
  files: [],
  isEnabled: true,
  version: 1,
  config: {
    position: { x: 720, y: 14, xPercent: 60.8, yPercent: 0.4 }
  }
})

const monacoEditorRef = ref<any>(null)
const customModules = ref<any[]>([])

const EXCLUDED_SYSTEM_WINDOWS = new Set(['login', 'register', 'confirm'])

async function loadEnterpriseModules() {
  const entId = appStore.getEnterpriseId?.()
  if (!entId) {
    customModules.value = []
    return
  }
  try {
    const res: any = await $fetch(`/api/enterprises/${entId}/dynamicModules?minimal=1`, {
      headers: buildAuthHeaders(appStore.currentUser?._id)
    })
    const list = Array.isArray(res?.modules) ? res.modules : []
    customModules.value = list.filter((m: any) => !m.format || m.format === 'vue')
  } catch {
    customModules.value = []
  }
}

// Опции окон: все системные окна + кастомные окна модулей предприятия
const windowOptions = computed(() => {
  const sysOpts = Object.entries(SYSTEM_WINDOWS)
    .filter(([key]) => !EXCLUDED_SYSTEM_WINDOWS.has(key))
    .map(([key, def]) => ({
      label: `${def.title} (${key})`,
      value: key
    }))

  const modOpts = customModules.value.map((m: any) => ({
    label: `Окно модуля: ${m.name} (${m.fileName || String(m._id).slice(-6)})`,
    value: `module:${String(m._id)}`
  }))

  return [
    ...sysOpts,
    ...modOpts,
    { label: 'Все окна (all)', value: 'all' }
  ]
})

// Варианты привязки к компонентам окна
const ANCHOR_OPTIONS = [
  { label: '📊 Таблица: к панели листа (sheet-toolbar)', value: 'sheet-toolbar', slot: 'table-toolbar' },
  { label: '📌 Шапка: к кнопкам действий (header-actions)', value: 'header-actions', slot: 'top-bar' },
  { label: '🔍 Панель: к строке поиска (search-bar)', value: 'search-bar', slot: 'table-toolbar' },
  { label: '📋 Карточка: к полям формы (item-modal-fields)', value: 'item-modal-fields', slot: 'item-modal-fields' },
  { label: '💾 Карточка: к кнопкам сохранения (item-modal-actions)', value: 'item-modal-actions', slot: 'item-modal-actions' },
  { label: '📍 Угол: плавающий справа внизу (floating-br)', value: 'floating-br', slot: 'floating-bottom-right' },
  { label: '📑 Боковая панель: шторка справа (sidebar)', value: 'sidebar', slot: 'sidebar' },
  { label: '📑 К группе кнопок', value: 'btn-group', slot: 'btn-group' },
  { label: '📐 Свободные координаты (custom)', value: 'custom', slot: 'custom' }
]

const pluginsList = computed(() => {
  return (pluginsStore.plugins || []).map((p) => ({
    _id: p._id || p.name,
    name: p.title || p.name,
    title: p.title || p.name,
    plugin: p
  }))
})

const selectedCustomModuleId = computed(() => {
  const tw = String(form.value.targetWindow || '')
  return tw.startsWith('module:') ? tw.slice('module:'.length) : undefined
})

const selectedCustomModuleData = computed(() => {
  const id = selectedCustomModuleId.value
  if (!id) return undefined
  return customModules.value.find((m: any) => String(m._id) === id)
})

const currentWindowLabel = computed(() => {
  const found = windowOptions.value.find((w) => w.value === form.value.targetWindow)
  return found ? found.label : form.value.targetWindow
})

// =================== РЕАЛЬНЫЙ СЛЕПОК ОКНА ===================
const targetWindowComponent = shallowRef<any>(null)
const snapshotLoading = ref(false)
const previewUnderlayRef = ref<HTMLElement | null>(null)

// Режим экрана слепка: 'window' = главное окно (таблица), 'modal' = форма карточки сотрудника
const screenView = ref<'window' | 'modal'>('window')

function loadTargetWindowSnapshot(windowKey: string) {
  snapshotLoading.value = true

  if (windowKey?.startsWith('module:')) {
    targetWindowComponent.value = DynamicModuleLoader
    nextTick(() => {
      snapshotLoading.value = false
      startDomDetection()
    })
    return
  }

  const realKey = windowKey === 'all' ? 'directory' : windowKey
  const def = getSystemWindow(realKey)

  if (def?.component) {
    targetWindowComponent.value = defineAsyncComponent({
      loader: def.component,
      loadingComponent: { template: '<div class="snapshot-loader"><UIMoloLoaders wndLoader /></div>' },
      errorComponent: { template: '<div class="snapshot-error">Не удалось загрузить окно</div>' },
      delay: 50,
      timeout: 10000
    })
  } else {
    targetWindowComponent.value = null
  }
  nextTick(() => {
    snapshotLoading.value = false
    startDomDetection()
  })
}

watch(() => form.value.targetWindow, (newVal) => {
  loadTargetWindowSnapshot(newVal)
}, { immediate: true })

watch(() => appStore.getEnterpriseId?.(), () => {
  void loadEnterpriseModules()
})

// =================== ПРИВЯЗКА К КОМПОНЕНТАМ И DRAG & DROP ===================
const isDragMode = ref(true)
const enableSnap = ref(false) // При выключенном магните — свободные точные координаты без прилипания
const isDragging = ref(false)
const snapshotCanvasRef = ref<HTMLElement | null>(null)
const hoveredSnapZone = ref<string | null>(null)

interface SnapBox {
  left: number
  top: number
  width: number
  height: number
  label: string
  zone: string
}
const activeSnapBox = ref<SnapBox | null>(null)

// Точные координаты для режима custom
const customPosition = ref({
  x: 720,
  y: 14,
  xPercent: 60.8,
  yPercent: 0.4
})

let dragStartMouse = { x: 0, y: 0 }
let dragStartPos = { x: 0, y: 0 }

function setAnchor(anchorKey: string) {
  form.value.anchorComponent = anchorKey
  const found = ANCHOR_OPTIONS.find(o => o.value === anchorKey)
  if (found) {
    form.value.slot = found.slot as PluginSlot
  }
  if (anchorKey === 'item-modal-fields' || anchorKey === 'item-modal-actions') {
    screenView.value = 'modal'
  } else {
    screenView.value = 'window'
  }
}

function startDrag(e: MouseEvent) {
  if (!isDragMode.value || !snapshotCanvasRef.value) return
  e.preventDefault()
  e.stopPropagation()

  isDragging.value = true
  dragStartMouse = { x: e.clientX, y: e.clientY }

  const rect = snapshotCanvasRef.value.getBoundingClientRect()
  const currentPixelX = Math.round((customPosition.value.xPercent / 100) * rect.width)
  const currentPixelY = Math.round((customPosition.value.yPercent / 100) * rect.height)
  dragStartPos = { x: currentPixelX, y: currentPixelY }

  window.addEventListener('mousemove', onDragging)
  window.addEventListener('mouseup', stopDrag)
}

interface SnapCandidate {
  zone: string
  label: string
  selector: string
  padding?: number
}

const SNAP_CANDIDATES: SnapCandidate[] = [
  // 1. Панель листа таблицы (.sheet-toolbar)
  {
    zone: 'sheet-toolbar',
    label: '📊 .sheet-toolbar (Панель листа таблицы)',
    selector: '.real-window-underlay .sheet-toolbar .btn-group, .real-window-underlay .sheet-toolbar',
    padding: 8
  },
  // 2. Вертикальная колонка кнопок (боковое меню разделов)
  {
    zone: 'btn-group-column',
    label: '📑 .btn-group.column (Боковое меню разделов)',
    selector: '.real-window-underlay .directory-sidebar .btn-group.column, .real-window-underlay .btn-group.column',
    padding: 6
  },
  // 3. Горизонтальная группа кнопок шапки окна / панели действий
  {
    zone: 'btn-group',
    label: '📌 .btn-group (Кнопки действий шапки)',
    selector: '.real-window-underlay .workspace-header .btn-group, .real-window-underlay .directory-header .btn-group, .real-window-underlay .viewport-header .btn-group, .real-window-underlay .top-nav-bar .nav-right .btn-group, .real-window-underlay .window-header .btn-group, .real-window-underlay .workspace-top-bar .btn-group, .real-window-underlay .header-actions, .real-window-underlay header .btn-group',
    padding: 6
  },
  // 4. Строка поиска и панель инструментов
  {
    zone: 'search-bar',
    label: '🔍 .table-toolbar / .data-toolbar (Строка поиска)',
    selector: '.real-window-underlay .table-toolbar, .real-window-underlay .data-toolbar, .real-window-underlay .search-input-wrapper, .real-window-underlay .directory-search-row',
    padding: 6
  },
  // 5. Компонент секции (UIMoloSection)
  {
    zone: 'molo-section',
    label: '📦 UIMoloSection (.form-container)',
    selector: '.real-window-underlay .form-container, .real-window-underlay .form-section',
    padding: 6
  }
]

function onDragging(e: MouseEvent) {
  if (!isDragging.value || !snapshotCanvasRef.value) return

  const canvas = snapshotCanvasRef.value
  const rect = canvas.getBoundingClientRect()
  const dx = e.clientX - dragStartMouse.x
  const dy = e.clientY - dragStartMouse.y

  let newX = Math.round(dragStartPos.x + dx)
  let newY = Math.round(dragStartPos.y + dy)

  newX = Math.max(4, Math.min(newX, rect.width - 60))
  newY = Math.max(4, Math.min(newY, rect.height - 30))

  const xPercent = Math.max(0, Math.min(100, Math.round((newX / rect.width) * 1000) / 10))
  const yPercent = Math.max(0, Math.min(100, Math.round((newY / rect.height) * 1000) / 10))

  customPosition.value = {
    x: newX,
    y: newY,
    xPercent,
    yPercent
  }

  // Если магнит выключен или зажата клавиша Alt/Shift — свободное позиционирование без прилипания
  if (!enableSnap.value || e.altKey || e.shiftKey) {
    hoveredSnapZone.value = 'custom'
    activeSnapBox.value = null
    return
  }

  // РЕАЛЬНОЕ ОБНАРУЖЕНИЕ КОМПОНЕНТОВ ПОД КУРСОРОМ (DOM Snap Detection)
  let detectedZone = 'custom'
  let matchedElement: HTMLElement | null = null
  let snapLabel = ''

  if (screenView.value === 'window') {
    // Проверяем кандидатов по реальным DOM-элементам внутри слепка окна
    for (const cand of SNAP_CANDIDATES) {
      const elements = canvas.querySelectorAll<HTMLElement>(cand.selector)
      let found = false
      for (const el of Array.from(elements)) {
        const elRect = el.getBoundingClientRect()
        const pad = cand.padding || 6
        if (
          e.clientX >= elRect.left - pad &&
          e.clientX <= elRect.right + pad &&
          e.clientY >= elRect.top - pad &&
          e.clientY <= elRect.bottom + pad
        ) {
          detectedZone = cand.zone
          matchedElement = el
          snapLabel = cand.label
          found = true
          break
        }
      }
      if (found) break
    }

    // Если курсор у правого нижнего угла (отступ < 60px)
    if (!matchedElement && newX > rect.width - 70 && newY > rect.height - 50) {
      detectedZone = 'floating-br'
      snapLabel = '📍 Правый нижний угол (floating-br)'
    } else if (!matchedElement && newX > rect.width - 70 && newY < 40) {
      detectedZone = 'floating-tr'
      snapLabel = '📍 Правый верхний угол (floating-tr)'
    }
  } else {
    // Режим модального окна карточки записи
    const actionsEl = canvas.querySelector<HTMLElement>('.modal-replica-btns, .modal-actions')
    if (actionsEl) {
      const aRect = actionsEl.getBoundingClientRect()
      if (
        e.clientX >= aRect.left - 6 &&
        e.clientX <= aRect.right + 6 &&
        e.clientY >= aRect.top - 6 &&
        e.clientY <= aRect.bottom + 6
      ) {
        detectedZone = 'item-modal-actions'
        matchedElement = actionsEl
        snapLabel = '💾 .modal-replica-btns (Кнопки формы)'
      }
    }

    if (!matchedElement) {
      const fieldsEl = canvas.querySelector<HTMLElement>('.modal-replica-body, .anchored-plugin-row')
      if (fieldsEl) {
        const fRect = fieldsEl.getBoundingClientRect()
        if (
          e.clientX >= fRect.left - 6 &&
          e.clientX <= fRect.right + 6 &&
          e.clientY >= fRect.top - 6 &&
          e.clientY <= fRect.bottom + 6
        ) {
          detectedZone = 'item-modal-fields'
          matchedElement = fieldsEl
          snapLabel = '📋 .form-row (Поля формы карточки)'
        }
      }
    }
  }

  hoveredSnapZone.value = detectedZone

  // Подсветка границ реального компонента
  if (matchedElement) {
    const elRect = matchedElement.getBoundingClientRect()
    activeSnapBox.value = {
      left: Math.round(elRect.left - rect.left),
      top: Math.round(elRect.top - rect.top),
      width: Math.round(elRect.width),
      height: Math.round(elRect.height),
      label: snapLabel,
      zone: detectedZone
    }
  } else if (detectedZone === 'floating-br') {
    activeSnapBox.value = {
      left: Math.round(rect.width - 160),
      top: Math.round(rect.height - 60),
      width: 140,
      height: 42,
      label: snapLabel,
      zone: detectedZone
    }
  } else if (detectedZone === 'floating-tr') {
    activeSnapBox.value = {
      left: Math.round(rect.width - 160),
      top: 10,
      width: 140,
      height: 42,
      label: snapLabel,
      zone: detectedZone
    }
  } else {
    activeSnapBox.value = null
  }
}

function stopDrag() {
  if (!isDragging.value) return
  isDragging.value = false
  window.removeEventListener('mousemove', onDragging)
  window.removeEventListener('mouseup', stopDrag)

  // Если включен магнит и зона обнаружена — привязываем к зоне.
  // Иначе оставляем свободные координаты (custom) прямо там, где отпустили кнопку!
  if (enableSnap.value && hoveredSnapZone.value && hoveredSnapZone.value !== 'custom') {
    setAnchor(hoveredSnapZone.value)
  } else {
    form.value.anchorComponent = 'custom'
    form.value.slot = 'custom'
  }

  if (!form.value.config) form.value.config = {}
  form.value.config.position = {
    x: customPosition.value.x,
    y: customPosition.value.y,
    xPercent: customPosition.value.xPercent,
    yPercent: customPosition.value.yPercent,
    slot: form.value.slot,
    anchorComponent: form.value.anchorComponent
  }

  hoveredSnapZone.value = null
  activeSnapBox.value = null
}

// Изолированные DOM-цели строго внутри подложки текущего слепка (.real-window-underlay)
const previewSheetEl = shallowRef<HTMLElement | null>(null)
const previewHeaderEl = shallowRef<HTMLElement | null>(null)
const previewSidebarGroupEl = shallowRef<HTMLElement | null>(null)
const previewSectionEl = shallowRef<HTMLElement | null>(null)
const previewSearchEl = shallowRef<HTMLElement | null>(null)

let domCheckTimer: any = null
let domObserver: MutationObserver | null = null

function resolvePreviewTarget(selectors: string[]): HTMLElement | null {
  const root = previewUnderlayRef.value
  if (!root) return null
  for (const sel of selectors) {
    const candidates = root.querySelectorAll<HTMLElement>(sel)
    for (const el of Array.from(candidates)) {
      if (!el.isConnected) continue
      if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') continue
      return el
    }
  }
  return null
}

function triggerDomUpdate() {
  previewSheetEl.value = resolvePreviewTarget([
    '.sheet-toolbar .btn-group:last-of-type',
    '.sheet-toolbar .btn-group',
    '.sheet-toolbar'
  ])
  previewHeaderEl.value = resolvePreviewTarget([
    '.workspace-header .btn-group',
    '.directory-header .btn-group',
    '.viewport-header .btn-group',
    '.top-nav-bar .nav-right .btn-group',
    '.window-header .btn-group',
    '.workspace-top-bar .btn-group',
    '.header-actions',
    'header .btn-group'
  ])
  previewSidebarGroupEl.value = resolvePreviewTarget([
    '.directory-sidebar .btn-group.column',
    '.sidebar-section .btn-group.column',
    '.btn-group.column'
  ])
  previewSectionEl.value = resolvePreviewTarget([
    '.form-header',
    '.form-section',
    '.form-container'
  ])
  previewSearchEl.value = resolvePreviewTarget([
    '.table-toolbar .toolbar-left',
    '.data-toolbar',
    '.search-input-wrapper',
    '.directory-search-row',
    '.search-field-container'
  ])
}

function startDomDetection() {
  stopDomDetection()

  triggerDomUpdate()
  nextTick(() => {
    triggerDomUpdate()
    if (typeof requestAnimationFrame !== 'undefined') {
      requestAnimationFrame(triggerDomUpdate)
    }
  })

  // Быстрый опрос в течение первых 2 секунд для асинхронных компонентов
  let attempts = 0
  domCheckTimer = setInterval(() => {
    attempts++
    triggerDomUpdate()
    if (attempts >= 40) {
      clearInterval(domCheckTimer)
      domCheckTimer = null
    }
  }, 50)

  // Наблюдение за изменениями DOM строго внутри подложки окна
  nextTick(() => {
    const root = previewUnderlayRef.value
    if (root && typeof MutationObserver !== 'undefined') {
      domObserver = new MutationObserver(() => {
        triggerDomUpdate()
      })
      domObserver.observe(root, { childList: true, subtree: true })
    }
  })
}

function stopDomDetection() {
  if (domCheckTimer) {
    clearInterval(domCheckTimer)
    domCheckTimer = null
  }
  if (domObserver) {
    domObserver.disconnect()
    domObserver = null
  }
}

const draggableBoxStyle = computed(() => {
  if (isDragging.value) {
    return {
      left: `${customPosition.value.xPercent}%`,
      top: `${customPosition.value.yPercent}%`,
      position: 'absolute' as const,
      zIndex: 100,
      pointerEvents: 'auto' as const
    }
  }

  if (form.value.anchorComponent === 'floating-br') {
    return {
      right: '24px',
      bottom: '24px',
      position: 'absolute' as const,
      zIndex: 80,
      pointerEvents: 'auto' as const
    }
  }

  if (form.value.anchorComponent === 'floating-tr') {
    return {
      right: '18px',
      top: '14px',
      position: 'absolute' as const,
      zIndex: 80,
      pointerEvents: 'auto' as const
    }
  }

  if (form.value.anchorComponent === 'floating-bl') {
    return {
      left: '24px',
      bottom: '24px',
      position: 'absolute' as const,
      zIndex: 80,
      pointerEvents: 'auto' as const
    }
  }

  return {
    left: `${customPosition.value.xPercent}%`,
    top: `${customPosition.value.yPercent}%`,
    position: 'absolute' as const,
    zIndex: 80,
    pointerEvents: 'auto' as const
  }
})

const isFloatingOrCustom = computed(() => {
  if (isDragging.value) return true
  const a = form.value.anchorComponent
  return a === 'custom' || a.startsWith('floating')
})

const missingAnchorHint = computed(() => {
  if (screenView.value !== 'window' || isDragging.value || isFloatingOrCustom.value) return ''
  const a = form.value.anchorComponent
  const slot = form.value.slot

  if (a === 'sheet-toolbar' || (slot === 'table-toolbar' && a !== 'search-bar')) {
    if (!previewSheetEl.value?.isConnected) {
      return 'Панель листа таблицы (.sheet-toolbar) сейчас скрыта — откройте таблицу в режиме «Интерактив», и кнопка появится прямо в её тулбаре'
    }
  } else if ((a === 'btn-group' || a === 'header-actions') && !previewHeaderEl.value?.isConnected) {
    return 'В текущем состоянии окна нет панели кнопок шапки (.btn-group)'
  } else if (a === 'btn-group-column' && !previewSidebarGroupEl.value?.isConnected) {
    return 'В этом окне нет боковой колонки кнопок (.btn-group.column)'
  } else if (a === 'molo-section' && !previewSectionEl.value?.isConnected) {
    return 'В текущем состоянии окна нет секции формы (.form-container)'
  } else if ((a === 'search-bar' || a === 'table-toolbar') && !previewSearchEl.value?.isConnected) {
    return 'В текущем состоянии окна нет панели поиска/тулбара таблицы'
  }
  return ''
})

// Запуск живого целевого окна в MoloFlow
function openLiveTargetWindow() {
  const tw = form.value.targetWindow
  const key = tw === 'all' ? 'directory' : (tw.startsWith('module:') ? tw.slice('module:'.length) : tw)
  openWindow(key)
  addNotification('info', `Окно «${currentWindowLabel.value}» открыто! Плагины встроены в интерфейс.`)
}

// Предпросмотр компонента
const compilingPreview = ref(false)
const previewError = ref<string | null>(null)
const previewComponent = shallowRef<any>(null)

// Инструменты-сниппеты

onMounted(async () => {
  await Promise.all([
    pluginsStore.loadPlugins(undefined, true),
    loadEnterpriseModules()
  ])
  const firstPlugin = pluginsStore.plugins[0]
  if (!selectedPluginId.value && firstPlugin) {
    selectPlugin(firstPlugin._id || firstPlugin.name)
  } else if (!selectedPluginId.value) {
    initNewPlugin()
  }
})

function initNewPlugin(templateKey = 'toolbar_action') {
  selectedPluginId.value = null
  const tmpl = PLUGIN_TEMPLATES[templateKey] || PLUGIN_TEMPLATES.toolbar_action

  form.value = {
    name: `${tmpl?.name || ''}`,
    title: tmpl?.title || '',
    description: tmpl?.description || '',
    sticker: tmpl?.sticker || 'zap',
    targetWindow: tmpl?.targetWindow || 'directory',
    slot: tmpl?.slot || 'top-bar',
    anchorComponent: tmpl?.anchorComponent || 'btn-group',
    format: 'vue',
    code: tmpl?.code || `<script setup lang="ts">
import { ref } from 'vue'
import { useNotifications } from '~/composables/useNotifications'

const { addNotification } = useNotifications('Плагин')

function doAction() {
  addNotification('info', 'Пользовательский плагин успешно запущен!')
}
<\/script>

<template>
  <div class="custom-plugin-btn">
    <UIMoloButton variant="action" class="small" @click="doAction">
      <UIMoloSticker name="zap" :size="14" color="#f59e0b" />
      <span>Действие</span>
    </UIMoloButton>
  </div>
</template>

<style scoped>
.custom-plugin-btn {
  display: inline-flex;
  align-items: center;
}
</style>`,
    files: [],
    isEnabled: true,
    version: 1,
    config: {
      position: { x: 720, y: 14, xPercent: 60.8, yPercent: 0.4 }
    }
  }

  customPosition.value = { x: 720, y: 14, xPercent: 60.8, yPercent: 0.4 }
  activeMainTab.value = 'code'
  addLog('info', 'Открыт редактор нового плагина')
  compilePreview()
}

function selectPlugin(id: string | null) {
  if (!id) {
    initNewPlugin()
    return
  }

  const p = pluginsStore.plugins.find((item) => item._id === id || item.name === id)
  if (!p) {
    initNewPlugin()
    return
  }

  selectedPluginId.value = p._id || p.name
  let resolvedAnchor = p.anchorComponent || (p.slot === 'top-bar' ? 'header-actions' : p.slot)
  if (resolvedAnchor === 'btn-group') resolvedAnchor = 'header-actions'

  form.value = {
    _id: p._id,
    name: p.name,
    title: p.title || p.name,
    description: p.description || '',
    sticker: p.sticker || 'discord',
    targetWindow: p.targetWindow || 'directory',
    slot: p.slot || 'top-bar',
    anchorComponent: resolvedAnchor,
    format: p.format || 'vue',
    code: p.code || '',
    files: p.files || [],
    isEnabled: p.isEnabled !== false,
    version: Number(p.version) || 1,
    config: p.config || { position: { x: 720, y: 14, xPercent: 60.8, yPercent: 0.4 } }
  }

  if (p.config?.position) {
    customPosition.value = {
      x: p.config.position.x || 720,
      y: p.config.position.y || 14,
      xPercent: p.config.position.xPercent ?? 60.8,
      yPercent: p.config.position.yPercent ?? 0.4
    }
  }

  // Заранее компилируем превью выбранного плагина для мгновенного отображения в слепке
  compilePreview()
}

function applyPreset(key: string) {
  const tmpl = PLUGIN_TEMPLATES[key]
  if (!tmpl) return

  form.value.title = tmpl.title || form.value.title
  form.value.description = tmpl.description || form.value.description
  form.value.sticker = tmpl.sticker || form.value.sticker
  form.value.targetWindow = tmpl.targetWindow || form.value.targetWindow
  form.value.slot = tmpl.slot || form.value.slot
  form.value.anchorComponent = tmpl.anchorComponent || (tmpl.slot === 'top-bar' ? 'btn-group' : (tmpl.slot || 'btn-group'))
  form.value.code = tmpl.code || form.value.code

  if (tmpl.slot === 'item-modal-fields' || tmpl.slot === 'item-modal-actions') {
    screenView.value = 'modal'
  } else {
    screenView.value = 'window'
  }

  showPresetsModal.value = false
  addNotification('success', `Применен шаблон «${tmpl.title}»`)
}

function insertSnippet(snippet: string) {
  form.value.code = form.value.code + '\n\n' + snippet
  showToolsModal.value = false
  addNotification('info', 'Фрагмент добавлен в код плагина')
}

async function compilePreview() {
  compilingPreview.value = true
  previewError.value = null

  try {
    const compiler = useModuleCompiler()
    await compiler.compileModule(form.value.code, form.value.files || [], {}, form.value.name, form.value.version)
    if (compiler.compiledComponent.value) {
      previewComponent.value = compiler.compiledComponent.value
      previewError.value = null
    } else if (compiler.compileError.value) {
      previewError.value = compiler.compileError.value
    }
  } catch (err: any) {
    previewError.value = err?.message || String(err)
  } finally {
    compilingPreview.value = false
    startDomDetection()
  }
}

async function openPreview() {
  activeMainTab.value = 'preview'
  startDomDetection()
  await compilePreview()
}

watch(activeMainTab, async (val) => {
  if (val === 'preview') {
    startDomDetection()
    await compilePreview()
  } else {
    stopDomDetection()
  }
})

onBeforeUnmount(() => {
  stopDomDetection()
})

async function savePlugin() {
  if (!form.value.title.trim()) {
    addNotification('warning', 'Укажите название плагина')
    return
  }
  if (!form.value.name.trim()) {
    addNotification('warning', 'Укажите уникальное имя (ID) плагина')
    return
  }

  saving.value = true
  try {
    if (!form.value.config) form.value.config = {}
    form.value.config.position = {
      x: customPosition.value.x,
      y: customPosition.value.y,
      xPercent: customPosition.value.xPercent,
      yPercent: customPosition.value.yPercent,
      slot: form.value.slot,
      anchorComponent: form.value.anchorComponent
    }

    await pluginsStore.savePlugin(form.value)
    addNotification('success', `Плагин «${form.value.title}» сохранен в базе данных предприятия!`)
    addLog('info', `Плагин ${form.value.name} успешно сохранён в коллекции plugins`)
    const updated = pluginsStore.plugins.find((p) => p.name === form.value.name)
    if (updated) {
      selectedPluginId.value = updated._id || updated.name
    }
  } catch (err: any) {
    addNotification('error', `Ошибка сохранения: ${err?.data?.message || err?.message || err}`)
    addLog('error', `Ошибка сохранения плагина: ${err?.data?.message || err?.message || err}`)
  } finally {
    saving.value = false
  }
}

async function handleDeletePlugin() {
  if (!selectedPluginId.value) return
  isDeletingPlugin.value = true
  try {
    await pluginsStore.deletePlugin(selectedPluginId.value)
    addNotification('success', 'Плагин удален из базы данных предприятия')
    showDeleteConfirm.value = false
    initNewPlugin()
  } catch (err: any) {
    addNotification('error', `Ошибка удаления: ${err?.data?.message || err?.message || err}`)
  } finally {
    isDeletingPlugin.value = false
  }
}
</script>

<template>
  <div class="creator-workspace">
    <!-- Верхняя панель навигации (1:1 стиль Modules.vue) -->
    <header class="top-nav-bar">
      <div class="nav-left">
        <div class="badge-title">
          <UIMoloSticker :name="form.sticker || 'puzzle'" :size="15" glow />
          <span>{{ isEditing ? form.title || form.name : 'Новый плагин' }}</span>
        </div>

        <div class="quick-nav-actions">
          <section class="btn-group">
            <UIMoloButton
              class="small"
              :class="selectedPluginId ? 'default' : 'confirm'"
              @click="initNewPlugin()"
              title="Создать новый плагин"
            >
              <UIMoloSticker name="plus" />
              Создать
            </UIMoloButton>

            <UIMoloButton
              class="small confirm"
              title="Запустить слепок экрана и интерактивную привязку"
              @click="openPreview"
            >
              <UIMoloSticker name="play" />
              Запуск
            </UIMoloButton>
          </section>
        </div>
      </div>

      <div class="nav-right">
        <div class="select-wrap">
          <UIMoloSelect
            compact
            :model-value="selectedPluginId"
            :disabled="!pluginsList || pluginsList.length === 0 ? 'Нет плагинов' : 'Выбрать плагин...'"
            :parent="pluginsList"
            children="name"
            valueKey="_id"
            @update:model-value="selectPlugin"
          />
        </div>

        <section class="btn-group">
          <UIMoloButton
            v-if="selectedPluginId"
            class="small close"
            :disabled="isDeletingPlugin"
            title="Удалить плагин"
            @click="showDeleteConfirm = true"
          >
            <UIMoloLoaders v-if="isDeletingPlugin" btnLoader />
            <UIMoloSticker v-else name="trash" />
            Удалить
          </UIMoloButton>

          <UIMoloButton
            :loading="saving"
            class="small confirm save-btn"
            @click="savePlugin"
          >
            <UIMoloSticker v-if="isEditing" name="upload" />
            <UIMoloSticker v-else name="production" />
            {{ isEditing ? 'Обновить' : 'Сохранить' }}
          </UIMoloButton>
        </section>
      </div>
    </header>

    <!-- Основной IDE-лейаут (1:1 стиль Modules.vue) -->
    <main class="ide-layout">
      <!-- Левая панель редактора / предпросмотра -->
      <section class="editor-pane">
        <div class="ide-tab-bar">
          <button
            class="tab-btn"
            :class="{ active: activeMainTab === 'code' }"
            @click="activeMainTab = 'code'"
          >
            <UIMoloSticker name="edit" :size="13" class="tab-sticker" />
            <span>Основной код ({{ form.name || 'plugin' }}.vue)</span>
          </button>

          <button
            class="tab-btn"
            :class="{ active: activeMainTab === 'preview' }"
            @click="activeMainTab = 'preview'"
          >
            <UIMoloSticker name="play" :size="13" class="tab-sticker" />
            <span>Слепок окна & Привязка к компонентам</span>
          </button>
        </div>

        <div class="tab-content-area">
          <!-- Редактор Monaco -->
          <div v-show="activeMainTab === 'code'" class="monaco-full-height">
            <UIMoloMonaco
              ref="monacoEditorRef"
              :initial-code="form.code"
              language="html"
              :on-save="savePlugin"
              @update:code="(code) => (form.code = code)"
            />
          </div>

          <!-- СЛЕПОК РЕАЛЬНОГО ОКНА И ПРИВЯЗКА К КОМПОНЕНТАМ -->
          <div v-show="activeMainTab === 'preview'" class="snapshot-fullscreen-wrap">
            <!-- Верхняя панель управления слепком -->
            <div class="snapshot-control-toolbar">
              <div class="toolbar-left">
                <!-- Переключатель экранов слепка: главное окно vs модалка карточки -->
                <div class="screen-selector-tabs">
                  <button
                    class="screen-tab"
                    :class="{ active: screenView === 'window' }"
                    @click="screenView = 'window'"
                    title="Главный экран окна предприятия со справочниками"
                  >
                    <UIMoloSticker name="folder" :size="12" />
                    <span>Главное окно (Таблица)</span>
                  </button>

                  <button
                    class="screen-tab"
                    :class="{ active: screenView === 'modal' }"
                    @click="screenView = 'modal'"
                    title="Форма карточки сотрудника (Редактирование записи)"
                  >
                    <UIMoloSticker name="user" :size="12" />
                    <span>Карточка записи (Модалка)</span>
                  </button>
                </div>

                <div class="btn-group">
                  <UIMoloButton
                    class="small"
                    :class="isDragMode ? 'confirm' : 'default'"
                    @click="isDragMode = true"
                    title="Режим перетаскивания для выбора места привязки"
                  >
                    <UIMoloSticker name="cursor" :size="13" />
                    <span>Перетаскивание</span>
                  </UIMoloButton>

                  <UIMoloButton
                    class="small"
                    :class="enableSnap ? 'confirm' : 'default'"
                    @click="enableSnap = !enableSnap"
                    title="Магнитная привязка к компонентам окна (ВКЛ — прилипать к панелям, ВЫКЛ — свободное размещение)"
                  >
                    <UIMoloSticker name="target" :size="13" />
                    <span>Магнит: {{ enableSnap ? 'ВКЛ' : 'ВЫКЛ' }}</span>
                  </UIMoloButton>

                  <UIMoloButton
                    class="small"
                    :class="!isDragMode ? 'confirm' : 'default'"
                    @click="isDragMode = false"
                    title="Тестирование клика по кнопкам плагина и модалкам"
                  >
                    <UIMoloSticker name="it" :size="13" />
                    <span>Интерактив</span>
                  </UIMoloButton>
                </div>
              </div>

              <div class="toolbar-right">
                <div class="anchor-badge">
                  <span>Привязан к: <strong>{{ form.anchorComponent }}</strong></span>
                </div>

                <UIMoloButton class="small action" :loading="compilingPreview" @click="compilePreview">
                  <UIMoloSticker name="refresh" :size="12" />
                  Обновить
                </UIMoloButton>
              </div>
            </div>

            <div v-if="compilingPreview && !previewComponent" class="subview-loader">
              <UIMoloLoaders wndLoader />
              <span>Компиляция плагина...</span>
            </div>

            <div v-if="previewError" class="preview-error-box">
              <UIMoloSticker name="alert-triangle" :size="24" color="#ef4444" />
              <div>
                <strong>Ошибка компиляции:</strong>
                <pre class="error-pre">{{ previewError }}</pre>
              </div>
            </div>

            <!-- ХОЛСТ СЛЕПКА ОКНА И ВСТРОЕННЫЙ КОМПОНЕНТ -->
            <div class="snapshot-canvas-container">
              <div
                ref="snapshotCanvasRef"
                class="real-window-canvas"
                :class="{ 'dragging-active': isDragging }"
              >
                <!-- ВИД 1: ЖИВОЙ СЛЕПОК ЦЕЛЕВОГО ОКНА -->
                <div v-if="screenView === 'window'" class="canvas-screen-layer real-window-layer">
                  <div ref="previewUnderlayRef" class="real-window-underlay" :class="{ 'prevent-input': isDragMode }">
                    <component
                      :is="targetWindowComponent"
                      v-if="targetWindowComponent"
                      :key="form.targetWindow"
                      :enterprise-id="appStore.getEnterpriseId()"
                      :module-id="selectedCustomModuleId"
                      :module-data="selectedCustomModuleData"
                    />
                    <div v-else class="snapshot-loading-view">
                      <UIMoloLoaders wndLoader />
                      <span>Загрузка окна «{{ currentWindowLabel }}»...</span>
                    </div>
                  </div>

                  <!-- Подсказка, если привязанный компонент ещё не открыт в окне (например, таблица не выбрана) -->
                  <div v-if="missingAnchorHint" class="missing-anchor-banner">
                    <UIMoloSticker name="info" :size="14" color="#38bdf8" />
                    <span>{{ missingAnchorHint }}</span>
                  </div>

                  <!-- 0. TELEPORT В ПАНЕЛЬ ТАБЛИЦЫ (.sheet-toolbar) -->
                  <Teleport
                    v-if="targetWindowComponent && !isDragging && (form.anchorComponent === 'sheet-toolbar' || (form.slot === 'table-toolbar' && form.anchorComponent !== 'search-bar')) && previewSheetEl?.isConnected"
                    :to="previewSheetEl"
                  >
                    <div
                      class="plugin-preview-anchored-sheet-toolbar"
                      :class="{ 'drag-enabled': isDragMode }"
                      title="Нажмите и потяните для изменения привязки"
                      @mousedown="startDrag"
                    >
                      <component :is="previewComponent" v-if="previewComponent" />
                      <div v-else class="fallback-plugin-widget">
                        <UIMoloSticker :name="form.sticker || 'puzzle'" :size="14" />
                        <span>{{ form.title || form.name }}</span>
                      </div>
                    </div>
                  </Teleport>

                  <!-- 1. TELEPORT В ГОРИЗОНТАЛЬНУЮ ГРУППУ КНОПОК (.btn-group) В ШАПКЕ -->
                  <Teleport
                    v-if="targetWindowComponent && !isDragging && (form.anchorComponent === 'btn-group' || form.anchorComponent === 'header-actions') && previewHeaderEl?.isConnected"
                    :to="previewHeaderEl"
                  >
                    <div
                      class="plugin-preview-anchored-header"
                      :class="{ 'drag-enabled': isDragMode }"
                      title="Нажмите и потяните для изменения привязки"
                      @mousedown="startDrag"
                    >
                      <component :is="previewComponent" v-if="previewComponent" />
                      <div v-else class="fallback-plugin-widget">
                        <UIMoloSticker :name="form.sticker || 'puzzle'" :size="14" />
                        <span>{{ form.title || form.name }}</span>
                      </div>
                    </div>
                  </Teleport>

                  <!-- 2. TELEPORT В ВЕРТИКАЛЬНУЮ ГРУППУ КНОПОК (.btn-group.column) В САЙДБАРЕ -->
                  <Teleport
                    v-if="targetWindowComponent && !isDragging && form.anchorComponent === 'btn-group-column' && previewSidebarGroupEl?.isConnected"
                    :to="previewSidebarGroupEl"
                  >
                    <div
                      class="plugin-preview-anchored-sidebar-btn"
                      :class="{ 'drag-enabled': isDragMode }"
                      title="Нажмите и потяните для изменения привязки"
                      @mousedown="startDrag"
                    >
                      <component :is="previewComponent" v-if="previewComponent" />
                      <div v-else class="fallback-plugin-widget">
                        <UIMoloSticker :name="form.sticker || 'puzzle'" :size="14" />
                        <span>{{ form.title || form.name }}</span>
                      </div>
                    </div>
                  </Teleport>

                  <!-- 3. TELEPORT В СЕКЦИЮ UIMoloSection (.form-container / .form-section) -->
                  <Teleport
                    v-if="targetWindowComponent && !isDragging && form.anchorComponent === 'molo-section' && previewSectionEl?.isConnected"
                    :to="previewSectionEl"
                  >
                    <div
                      class="plugin-preview-anchored-section"
                      :class="{ 'drag-enabled': isDragMode }"
                      title="Нажмите и потяните для изменения привязки"
                      @mousedown="startDrag"
                    >
                      <component :is="previewComponent" v-if="previewComponent" />
                      <div v-else class="fallback-plugin-widget">
                        <UIMoloSticker :name="form.sticker || 'puzzle'" :size="14" />
                        <span>{{ form.title || form.name }}</span>
                      </div>
                    </div>
                  </Teleport>

                  <!-- 4. TELEPORT В СТРОКУ ПОИСКА / ТУЛБАР -->
                  <Teleport
                    v-if="targetWindowComponent && !isDragging && (form.anchorComponent === 'search-bar' || form.anchorComponent === 'table-toolbar') && previewSearchEl?.isConnected"
                    :to="previewSearchEl"
                  >
                    <div
                      class="plugin-preview-anchored-search"
                      :class="{ 'drag-enabled': isDragMode }"
                      title="Нажмите и потяните для изменения привязки"
                      @mousedown="startDrag"
                    >
                      <component :is="previewComponent" v-if="previewComponent" />
                      <div v-else class="fallback-plugin-widget">
                        <UIMoloSticker :name="form.sticker || 'puzzle'" :size="14" />
                        <span>{{ form.title || form.name }}</span>
                      </div>
                    </div>
                  </Teleport>

                  <!-- РЕАЛЬНАЯ ПОДСВЕТКА МАГНИТНОЙ ПРИВЯЗКИ (SNAP HIGHLIGHT BOX) -->
                  <div
                    v-if="isDragging && activeSnapBox"
                    class="magnetic-snap-box"
                    :style="{
                      left: `${activeSnapBox.left}px`,
                      top: `${activeSnapBox.top}px`,
                      width: `${activeSnapBox.width}px`,
                      height: `${activeSnapBox.height}px`
                    }"
                  >
                    <div class="snap-box-badge">
                      <UIMoloSticker name="target" :size="12" color="#38bdf8" />
                      <span>{{ activeSnapBox.label }}</span>
                    </div>
                  </div>
                </div>

                <!-- ВИД 2: МОДАЛЬНОЕ ОКНО «РЕДАКТИРОВАНИЕ ЗАПИСИ» (Image 1) -->
                <div v-else class="canvas-screen-layer modal-screen-layer">
                  <div class="modal-replica-backdrop">
                    <!-- Шапка модалки -->
                    <div class="modal-replica-head">
                      <span class="modal-replica-title">Редактирование записи</span>
                      <div class="modal-replica-btns">
                        <!-- ВСТРОЕННЫЙ ПЛАГИН В КНОПКИ МОДАЛКИ -->
                        <div
                          v-if="form.anchorComponent === 'item-modal-actions'"
                          class="anchored-plugin-item"
                          :class="{ 'drag-enabled': isDragMode }"
                          @mousedown="startDrag"
                        >
                          <component :is="previewComponent" v-if="previewComponent" />
                          <div v-else class="fallback-plugin-widget">
                            <UIMoloSticker :name="form.sticker || 'puzzle'" :size="14" />
                            <span>{{ form.title || form.name }}</span>
                          </div>
                        </div>

                        <span class="btn-cancel">Отмена</span>
                        <span class="btn-save">Сохранить</span>
                      </div>
                    </div>

                    <!-- Тело формы (1:1 со скриншотом Image 1) -->
                    <div class="modal-replica-body">
                      <div class="form-sec-title">Основная информация</div>

                      <div class="form-row">
                        <div class="form-group">
                          <label>ФИО сотрудника *</label>
                          <div class="mock-input">MolodecOfficial</div>
                        </div>
                      </div>

                      <div class="form-row">
                        <div class="form-group">
                          <label>Табельный номер / ID</label>
                          <div class="mock-input">WEB_1</div>
                        </div>
                      </div>

                      <div class="form-row two-col">
                        <div class="form-group">
                          <label>Отдел</label>
                          <div class="mock-input select">Web-Разработка ▼</div>
                        </div>
                        <div class="form-btn-col">
                          <span class="btn-secondary">+ Отдел</span>
                        </div>
                      </div>

                      <div class="form-sec-title">Дополнительные атрибуты <span class="tag-counter">7 полей</span></div>

                      <div class="form-row avatar-row">
                        <div class="mock-avatar-box">
                          <span class="cat-avatar">🐱</span>
                        </div>
                        <span class="btn-delete-file">✕ Удалить файл</span>
                      </div>

                      <div class="form-row two-col">
                        <div class="form-group">
                          <label>Должность</label>
                          <div class="mock-input">Администратор</div>
                        </div>
                        <div class="form-group">
                          <label>Телефон</label>
                          <div class="mock-input">79875872007</div>
                        </div>
                      </div>

                      <!-- ВСТРОЕННЫЙ ПЛАГИН В ПОЛЯ ФОРМЫ КАРТОЧКИ -->
                      <div
                        v-if="form.anchorComponent === 'item-modal-fields'"
                        class="form-row anchored-plugin-row"
                        :class="{ 'drag-enabled': isDragMode }"
                        @mousedown="startDrag"
                      >
                        <div class="form-group">
                          <label>Расширение плагина ({{ form.title }})</label>
                          <div class="anchored-plugin-box">
                            <component :is="previewComponent" v-if="previewComponent" />
                            <div v-else class="fallback-plugin-widget">
                              <UIMoloSticker :name="form.sticker || 'puzzle'" :size="14" />
                              <span>{{ form.title || form.name }}</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div class="form-row two-col">
                        <div class="form-group">
                          <label>Дата рождения</label>
                          <div class="mock-input">03.02.2005 📅</div>
                        </div>
                        <div class="form-group toggle-group">
                          <label>Испытательный срок</label>
                          <div class="mock-toggle"><span></span> Нет</div>
                        </div>
                      </div>

                      <div class="form-row">
                        <div class="form-group">
                          <label>Ссылка</label>
                          <div class="mock-input">fsddfs</div>
                        </div>
                      </div>

                      <div class="form-sec-title">Дополнительно</div>
                      <div class="form-row">
                        <div class="form-group">
                          <label>Примечание</label>
                          <div class="mock-input">Телефон: 79875872007</div>
                        </div>
                      </div>
                    </div>
                    <!-- РЕАЛЬНАЯ ПОДСВЕТКА МАГНИТНОЙ ПРИВЯЗКИ (МОДАЛКА) -->
                    <div
                      v-if="isDragging && activeSnapBox"
                      class="magnetic-snap-box"
                      :style="{
                        left: `${activeSnapBox.left}px`,
                        top: `${activeSnapBox.top}px`,
                        width: `${activeSnapBox.width}px`,
                        height: `${activeSnapBox.height}px`
                      }"
                    >
                      <div class="snap-box-badge">
                        <UIMoloSticker name="target" :size="12" color="#38bdf8" />
                        <span>{{ activeSnapBox.label }}</span>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- СВОБОДНЫЙ ИЛИ ПЛАВАЮЩИЙ РЕЖИМ (И ВО ВРЕМЯ ПЕРЕТАСКИВАНИЯ) -->
                <div
                  v-if="isFloatingOrCustom"
                  class="draggable-plugin-wrapper"
                  :style="draggableBoxStyle"
                  :class="{ dragging: isDragging, 'drag-enabled': isDragMode }"
                  @mousedown="startDrag"
                >
                  <div class="drag-handle-pill" v-if="isDragMode">
                    <UIMoloSticker name="cursor" :size="10" />
                    <span class="handle-title">{{ form.title || form.name }}</span>
                  </div>

                  <div class="plugin-rendered-content">
                    <component :is="previewComponent" v-if="previewComponent" />
                    <div v-else class="fallback-plugin-widget">
                      <UIMoloSticker :name="form.sticker || 'puzzle'" :size="14" />
                      <span>{{ form.title || form.name }}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- Правая панель параметров (1:1 стиль Modules.vue) -->
      <aside class="sidebar-pane">
        <!-- Секция 1: Параметры плагина -->
        <UIMoloSection>
          <template #header>
            <span class="pane-sec-title">Параметры плагина</span>
          </template>
          <template #main>
            <div class="form-vertical-stack">
              <UIMoloInput
                v-model="form.title"
                compact
                lRequired
                tLabel="Название плагина"
                placeholder="Быстрое действие"
              />

              <div class="grid-two-col">
                <UIMoloInput
                  v-model="form.name"
                  compact
                  lRequired
                  tLabel="Имя файла (slug)"
                  placeholder="quick_action"
                  :disabled="isEditing"
                />
                <UIMoloSelect
                  v-model="form.format"
                  compact
                  :parent="[{ label: '.vue (SFC)', value: 'vue' }, { label: '.js', value: 'js' }, { label: '.ts', value: 'ts' }]"
                  children="label"
                  tLabel="Формат"
                  valueKey="value"
                />
              </div>

              <UIMoloInput
                v-model="form.description"
                compact
                tLabel="Описание назначения"
                placeholder="Что выполняет плагин..."
              />

              <UIMoloStickerPicker
                v-model="form.sticker"
                label="Иконка / стикер"
              />
              <div class="custom-check-row">
                <UIMoloToggle
                    tLabel="Включен?"
                    v-model="form.isEnabled"
                    true-label="Да"
                    false-label="Нет"
                />
              </div>
            </div>
          </template>
        </UIMoloSection>

        <!-- Секция 2: Привязка к компонентам окна -->
        <UIMoloSection>
          <template #header>
            <span class="pane-sec-title">Привязка к компонентам окна</span>
          </template>
          <template #main>
            <div class="form-vertical-stack">
              <UIMoloSelect
                v-model="form.targetWindow"
                compact
                :parent="windowOptions"
                children="label"
                tLabel="Целевое окно для плагина"
                valueKey="value"
              />

              <UIMoloSelect
                :model-value="form.anchorComponent"
                compact
                :parent="ANCHOR_OPTIONS"
                children="label"
                tLabel="Привязать к компоненту окна"
                valueKey="value"
                @update:model-value="setAnchor"
              />

              <!-- Ползунки координат (для режима custom) -->
              <div v-if="form.anchorComponent === 'custom'" class="coord-sliders-box">
                <div class="coord-slider-row">
                  <div class="coord-head">
                    <span>Позиция X:</span>
                    <strong>{{ customPosition.xPercent }}%</strong>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="0.5"
                    v-model.number="customPosition.xPercent"
                    class="molo-slider"
                  />
                </div>

                <div class="coord-slider-row">
                  <div class="coord-head">
                    <span>Позиция Y:</span>
                    <strong>{{ customPosition.yPercent }}%</strong>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="0.5"
                    v-model.number="customPosition.yPercent"
                    class="molo-slider"
                  />
                </div>
              </div>
            </div>
          </template>
        </UIMoloSection>
      </aside>
    </main>

    <!-- Модалка: Предустановки плагинов -->
    <UIMoloModal
      v-model="showPresetsModal"
      title="Библиотека предустановок плагинов"
      width="680px"
      @cancel="showPresetsModal = false"
    >
      <template #body>
        <div class="presets-modal-grid">
          <div
            v-for="(tmpl, key) in PLUGIN_TEMPLATES"
            :key="key"
            class="preset-card"
          >
            <div class="preset-card-top">
              <div class="preset-icon">
                <UIMoloSticker :name="tmpl.sticker || 'puzzle'" :size="20" />
              </div>
              <div>
                <h4 class="preset-title">{{ tmpl.title }}</h4>
                <span class="preset-badge">{{ tmpl.targetWindow }} / {{ tmpl.slot }}</span>
              </div>
            </div>
            <p class="preset-desc">{{ tmpl.description }}</p>
            <UIMoloButton
                @click="applyPreset(String(key))"
                class="small confirm full">
              Применить шаблон
            </UIMoloButton>
          </div>
        </div>
      </template>
    </UIMoloModal>

    <!-- Модалка: Удаление -->
    <UIMoloModal
      v-model="showDeleteConfirm"
      title="Удаление плагина"
      :modal-text="`Удалить плагин «${form.title || form.name}» из базы данных предприятия?`"
      confirm-text="Удалить"
      cancel-text="Отмена"
      width="440px"
      :loading="isDeletingPlugin"
      @confirm="handleDeletePlugin"
      @cancel="showDeleteConfirm = false"
    />
  </div>
</template>

<style scoped>
.creator-workspace {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  background: var(--half_opacity_bg, #121217);
  color: #e0e0e0;
  box-sizing: border-box;
  overflow: hidden;
}

.top-nav-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 14px;
  background: var(--half_opacity_bg, #141419);
  border-bottom: 1px solid var(--half_opacity_border, rgba(255, 255, 255, 0.08));
  flex-shrink: 0;
  gap: 12px;
}

.nav-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.badge-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 700;
  color: #fff;
  background: rgba(255, 255, 255, 0.04);
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--half_opacity_border, rgba(255, 255, 255, 0.08));
}

.quick-nav-actions {
  display: flex;
  gap: 6px;
}

.nav-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.select-wrap {
  width: 220px;
}

.ide-layout {
  flex: 1 1 0%;
  display: flex;
  min-height: 0;
  height: 100%;
  overflow: hidden;
}

.editor-pane {
  flex: 1 1 0%;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border-right: 1px solid var(--half_opacity_border, rgba(255, 255, 255, 0.08));
  background: var(--half_opacity_bg, #0f0f14);
}

.ide-tab-bar {
  display: flex;
  border-bottom: 1px solid var(--half_opacity_border, rgba(255, 255, 255, 0.08));
  flex-shrink: 0;
}

.tab-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  background: none;
  border: none;
  border-right: 1px solid var(--half_opacity_border, rgba(255, 255, 255, 0.08));
  color: #8c8c9e;
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.tab-btn:hover {
  background: rgba(255, 255, 255, 0.03);
  color: #fff;
}

.tab-btn.active {
  background: #1a1b26;
  color: #6496ff;
  font-weight: 600;
  border-bottom: 2px solid #6496ff;
}

.tab-sticker {
  display: inline-flex;
  vertical-align: middle;
}

.tab-content-area {
  flex: 1 1 0%;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.monaco-full-height {
  width: 100%;
  height: 100%;
}

.sidebar-pane {
  width: 320px;
  flex-shrink: 0;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow-y: auto;
  border-left: 1px solid var(--half_opacity_border, rgba(255, 255, 255, 0.08));
}

.pane-sec-title {
  font-size: 11px;
  font-weight: 700;
  color: #fff;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.form-vertical-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.grid-two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.custom-check-row {
  display: flex;
  flex-direction: column;
}

/* ================= СЛЕПОК РЕАЛЬНОГО ОКНА И ПЕРЕТАСКИВАНИЕ ================= */
.snapshot-fullscreen-wrap {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  background: #0b0b0e;
}

.snapshot-control-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 14px;
  background: #141419;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  flex-shrink: 0;
  gap: 12px;
}

.toolbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.screen-selector-tabs {
  display: flex;
  background: rgba(0, 0, 0, 0.35);
  padding: 2px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.screen-tab {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  background: none;
  border: none;
  color: #8c8c9e;
  font-size: 11px;
  font-weight: 600;
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.screen-tab.active {
  background: #2563eb;
  color: #fff;
}

.mode-btn-group {
  display: flex;
  gap: 4px;
}

.toolbar-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.anchor-badge {
  font-size: 11px;
  color: #94a3b8;
  background: rgba(255, 255, 255, 0.04);
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.06);
}

.anchor-badge strong {
  color: #60a5fa;
}

.snapshot-canvas-container {
  flex: 1;
  min-height: 0;
  padding: 12px;
  display: flex;
  overflow: hidden;
}

.real-window-canvas {
  position: relative;
  flex: 1;
  width: 100%;
  height: 100%;
  background: #101014;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  overflow: hidden;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.6);
}

.canvas-screen-layer {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: auto;
}

/* ================= РЕАЛЬНЫЙ СЛЕПОК ОКНА (LIVE TARGET WINDOW) ================= */
.real-window-layer {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.real-window-underlay {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: auto;
  background: #090e17;
}

.real-window-underlay.prevent-input {
  pointer-events: none;
}

.snapshot-loading-view {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: #94a3b8;
  font-size: 13px;
}

.missing-anchor-banner {
  position: absolute;
  left: 50%;
  bottom: 14px;
  transform: translateX(-50%);
  z-index: 75;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 90%;
  padding: 7px 14px;
  border-radius: 999px;
  border: 1px solid rgba(56, 189, 248, 0.35);
  background: rgba(15, 23, 42, 0.92);
  color: #cbd5e1;
  font-size: 11px;
  line-height: 1.3;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  pointer-events: none;
}

.plugin-preview-anchored-sheet-toolbar {
  display: inline-flex;
  align-items: center;
  pointer-events: auto;
  position: relative;
  z-index: 50;
  margin-left: 4px;
}

.plugin-preview-anchored-sheet-toolbar.drag-enabled {
  cursor: grab;
}

.plugin-preview-anchored-sheet-toolbar.drag-enabled:active {
  cursor: grabbing;
}

.plugin-preview-anchored-header {
  display: inline-flex;
  align-items: center;
  pointer-events: auto;
  position: relative;
  z-index: 50;
  margin-right: 6px;
}

.plugin-preview-anchored-header.drag-enabled {
  cursor: grab;
}

.plugin-preview-anchored-header.drag-enabled:active {
  cursor: grabbing;
}

.plugin-preview-anchored-sidebar-btn {
  display: flex;
  width: 100%;
  pointer-events: auto;
  position: relative;
  z-index: 50;
  margin: 4px 0;
}

.plugin-preview-anchored-sidebar-btn.drag-enabled {
  cursor: grab;
}

.plugin-preview-anchored-sidebar-btn.drag-enabled:active {
  cursor: grabbing;
}

.plugin-preview-anchored-section {
  display: flex;
  align-items: center;
  pointer-events: auto;
  position: relative;
  z-index: 50;
  margin-left: auto;
}

.plugin-preview-anchored-section.drag-enabled {
  cursor: grab;
}

.plugin-preview-anchored-section.drag-enabled:active {
  cursor: grabbing;
}

.plugin-preview-anchored-search {
  display: inline-flex;
  align-items: center;
  pointer-events: auto;
  position: relative;
  z-index: 50;
  margin-right: 8px;
}

.plugin-preview-anchored-search.drag-enabled {
  cursor: grab;
}

.plugin-preview-anchored-search.drag-enabled:active {
  cursor: grabbing;
}

/* ================= РЕАЛЬНАЯ МАГНИТНАЯ ПОДСВЕТКА КОМПОНЕНТОВ ================= */
.magnetic-snap-box {
  position: absolute;
  pointer-events: none;
  border: 2px dashed #38bdf8;
  background: rgba(56, 189, 248, 0.12);
  border-radius: 8px;
  box-shadow: 0 0 20px rgba(56, 189, 248, 0.45);
  transition: all 0.12s cubic-bezier(0.2, 0.8, 0.2, 1);
  z-index: 95;
  display: flex;
  align-items: flex-start;
  justify-content: flex-end;
  padding: 4px;
}

.snap-box-badge {
  background: rgba(15, 23, 42, 0.94);
  border: 1px solid rgba(56, 189, 248, 0.7);
  border-radius: 6px;
  padding: 3px 8px;
  font-size: 11px;
  font-weight: 600;
  color: #e2e8f0;
  display: flex;
  align-items: center;
  gap: 6px;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.6);
  transform: translateY(-85%);
  white-space: nowrap;
}

.draggable-plugin-wrapper.dragging {
  pointer-events: none !important;
  opacity: 0.9;
  filter: drop-shadow(0 0 12px rgba(56, 189, 248, 0.5));
}

/* ================= 1:1 ТОЧНЫЙ СЛЕПОК ОКНА «СПРАВОЧНИКИ» (IMAGE 7) ================= */
.snapshot-full-directory-replica {
  width: 100%;
  min-height: 100%;
  background: #090e17;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: #e6edf7;
  font-size: 13px;
  box-sizing: border-box;
}

.replica-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.replica-title-box {
  display: flex;
  align-items: center;
  gap: 10px;
}

.replica-title {
  font-size: 15px;
  font-weight: 700;
  color: #fff;
}

.replica-sub {
  font-size: 11px;
  color: #8491a5;
}

.replica-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 4px;
  border-radius: 6px;
  transition: all 0.2s ease;
}

.replica-actions.snap-target-highlight {
  background: rgba(59, 130, 246, 0.25);
  box-shadow: 0 0 16px rgba(59, 130, 246, 0.6);
}

.anchored-plugin-item {
  display: inline-flex;
  align-items: center;
}

.anchored-plugin-item.drag-enabled {
  cursor: grab;
}

/* ================= 1:1 ТОЧНЫЙ СЛЕПОК МОДАЛКИ (IMAGE 1) ================= */
.modal-screen-layer {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: #090e17;
}

.modal-replica-backdrop {
  width: 100%;
  max-width: 680px;
  background: rgba(18, 18, 22, 0.95);
  border: 1px solid rgba(255, 255, 255, 0.15);
  border-radius: 10px;
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.7);
  overflow: hidden;
}

.modal-replica-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 18px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  background: #15151c;
}

.modal-replica-title {
  font-size: 16px;
  font-weight: 700;
  color: #fff;
}

.modal-replica-btns {
  display: flex;
  align-items: center;
  gap: 8px;
}

.btn-cancel {
  padding: 5px 12px;
  background: rgba(239, 68, 68, 0.15);
  color: #ef4444;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
}

.btn-save {
  padding: 5px 14px;
  background: #2563eb;
  color: #fff;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
}

.modal-replica-body {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.form-sec-title {
  font-size: 12px;
  font-weight: 700;
  color: #fff;
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
}

.tag-counter {
  font-size: 10px;
  color: #64748b;
  font-weight: normal;
}

.form-row {
  display: flex;
  gap: 12px;
}

.form-row.two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
}

.form-group label {
  font-size: 11px;
  color: #8491a5;
}

.mock-input {
  background: #181820;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 6px;
  padding: 7px 10px;
  font-size: 12px;
  color: #e2e8f0;
}

.mock-input.select {
  display: flex;
  justify-content: space-between;
}

.form-btn-col {
  display: flex;
  align-items: flex-end;
}

.btn-secondary {
  padding: 7px 12px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 6px;
  font-size: 12px;
  color: #fff;
}

.avatar-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.mock-avatar-box {
  width: 48px;
  height: 48px;
  border-radius: 8px;
  background: #facc15;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 26px;
  overflow: hidden;
}

.btn-delete-file {
  padding: 6px 12px;
  background: rgba(239, 68, 68, 0.15);
  border: 1px solid rgba(239, 68, 68, 0.3);
  color: #ef4444;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
}

.toggle-group {
  justify-content: center;
}

.mock-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #cbd5e1;
}

.mock-toggle span {
  display: inline-block;
  width: 28px;
  height: 16px;
  border-radius: 10px;
  background: #334155;
}

.anchored-plugin-row {
  background: rgba(59, 130, 246, 0.08);
  border: 1px dashed rgba(59, 130, 246, 0.4);
  padding: 8px;
  border-radius: 6px;
}

.anchored-plugin-box {
  padding: 4px 0;
}

/* ================= СВОБОДНЫЙ ЭЛЕМЕНТ ПЛАГИНА ================= */
.draggable-plugin-wrapper {
  position: absolute;
  z-index: 95;
  display: inline-flex;
  flex-direction: column;
  user-select: none;
}

.draggable-plugin-wrapper.drag-enabled {
  cursor: grab;
}

.draggable-plugin-wrapper.dragging {
  cursor: grabbing;
  z-index: 120;
}

.drag-handle-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 8px;
  background: #2563eb;
  color: white;
  font-size: 10px;
  font-weight: 600;
  border-radius: 4px;
  margin-bottom: 4px;
  width: fit-content;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.5);
}

.plugin-rendered-content {
  border: 1px dashed rgba(59, 130, 246, 0.7);
  border-radius: 6px;
  padding: 3px;
  background: rgba(18, 18, 24, 0.85);
  backdrop-filter: blur(8px);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
}

.fallback-plugin-widget {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  background: #27272a;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 6px;
  font-size: 12px;
  color: #fff;
}

/* ================= ИНФОРМАЦИЯ О ПРИВЯЗКЕ ================= */
.anchor-info-card {
  background: rgba(0, 0, 0, 0.25);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.anchor-info-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-weight: 600;
  color: #fff;
}

.anchor-info-text {
  font-size: 11px;
  color: #94a3b8;
  line-height: 1.4;
  margin: 0;
}

.coord-sliders-box {
  background: rgba(0, 0, 0, 0.25);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.coord-slider-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.coord-head {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: #8c8c9e;
}

.coord-head strong {
  color: #60a5fa;
}

.molo-slider {
  width: 100%;
  accent-color: #3b82f6;
  cursor: pointer;
}

/* ================= МОДАЛКИ ================= */
.presets-modal-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  max-height: 480px;
  overflow-y: auto;
  padding: 4px;
}

.preset-card {
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.preset-card:hover {
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(59, 130, 246, 0.4);
}

.preset-card-top {
  display: flex;
  align-items: center;
  gap: 10px;
}

.preset-title {
  font-size: 13px;
  font-weight: 700;
  color: #fff;
  margin: 0;
}

.preset-badge {
  font-size: 10px;
  color: #94a3b8;
}

.preset-desc {
  font-size: 11px;
  color: #8c8c9e;
  line-height: 1.4;
  margin: 0;
  flex: 1;
}

.tools-modal-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 480px;
  overflow-y: auto;
  padding: 4px;
}

.tool-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
  gap: 14px;
}

.tool-info {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
}

.tool-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.tool-title {
  font-size: 12px;
  font-weight: 700;
  color: #fff;
}

.tool-desc {
  font-size: 11px;
  color: #8c8c9e;
  margin: 0;
}

.preview-error-box {
  padding: 16px;
  background: rgba(239, 68, 68, 0.1);
  border: 1px solid rgba(239, 68, 68, 0.25);
  border-radius: 8px;
  margin: 14px;
  display: flex;
  gap: 12px;
  color: #fca5a5;
}

.error-pre {
  margin-top: 6px;
  font-family: monospace;
  font-size: 11px;
  white-space: pre-wrap;
  color: #ef4444;
}

.subview-loader {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40px;
  gap: 10px;
  color: #8c8c9e;
  font-size: 12px;
}
</style>
