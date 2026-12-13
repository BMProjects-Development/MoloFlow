<!-- app/components/plugins/WindowPluginsHost.vue -->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type CSSProperties } from 'vue'
import { usePluginsStore } from '~~/stores/pluginsStore'
import { useModuleCompiler } from '~/composables/compiler/useModuleCompiler'
import type { EnterprisePlugin } from '~~/types/plugins'

const props = defineProps<{
  windowKey: string
  windowData?: any
  uniqueWindowId?: string
}>()

const pluginsStore = usePluginsStore()

interface CompiledInstance {
  plugin: EnterprisePlugin
  component: any
}

type ResolvedPlacement =
  | 'modal'
  | 'sheet-toolbar'
  | 'header-actions'
  | 'btn-group-column'
  | 'molo-section'
  | 'search-bar'
  | 'floating-br'
  | 'floating-tr'
  | 'floating-bl'
  | 'sidebar'
  | 'custom'

const hostRef = ref<HTMLElement | null>(null)
const compiledPlugins = shallowRef<CompiledInstance[]>([])
const isCompiling = ref(false)
const domReady = ref(false)

// Целевые DOM-элементы строго внутри текущего окна (windowRoot), чтобы плагины никогда не перепрыгивали в соседние окна
const sheetToolbarEl = shallowRef<HTMLElement | null>(null)
const headerEl = shallowRef<HTMLElement | null>(null)
const sidebarGroupEl = shallowRef<HTMLElement | null>(null)
const sectionEl = shallowRef<HTMLElement | null>(null)
const searchEl = shallowRef<HTMLElement | null>(null)

const matchingPlugins = computed(() => {
  return pluginsStore.pluginsForWindow(props.windowKey, props.windowData)
})

const compiledCache = new Map<string, { code: string; component: any }>()

function resolveWindowTarget(selectors: string[]): HTMLElement | null {
  const windowRoot = hostRef.value?.parentElement
  if (!windowRoot) return null

  for (const sel of selectors) {
    const candidates = windowRoot.querySelectorAll<HTMLElement>(sel)
    for (const el of Array.from(candidates)) {
      if (!el.isConnected) continue
      // Исключаем превью-слепки внутри конструктора плагинов и вложенный хост плагинов
      if (el.closest('.real-window-underlay, .snapshot-canvas-container, .window-plugins-host')) continue
      // Элемент должен быть видимым в DOM этого окна
      if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') continue
      return el
    }
  }
  return null
}

function checkTargets() {
  sheetToolbarEl.value = resolveWindowTarget([
    '.sheet-toolbar .btn-group:last-of-type',
    '.sheet-toolbar .btn-group',
    '.sheet-toolbar'
  ])
  headerEl.value = resolveWindowTarget([
    '.workspace-header .btn-group',
    '.directory-header .btn-group',
    '.viewport-header .btn-group',
    '.top-nav-bar .nav-right .btn-group',
    '.window-header .btn-group',
    '.workspace-top-bar .btn-group',
    '.header-actions',
    '.module-header .btn-group',
    'header .btn-group'
  ])
  sidebarGroupEl.value = resolveWindowTarget([
    '.directory-sidebar .btn-group.column',
    '.sidebar-section .btn-group.column',
    '.btn-group.column'
  ])
  sectionEl.value = resolveWindowTarget([
    '.form-container .form-header',
    '.form-container',
    '.form-section'
  ])
  searchEl.value = resolveWindowTarget([
    '.table-toolbar .toolbar-left',
    '.data-toolbar',
    '.search-input-wrapper',
    '.directory-search-row',
    '.search-field-container'
  ])
}

let observer: MutationObserver | null = null
let initTimer: ReturnType<typeof setInterval> | null = null

function attachWindowObserver() {
  if (observer) {
    observer.disconnect()
    observer = null
  }
  const windowRoot = hostRef.value?.parentElement
  if (windowRoot && typeof MutationObserver !== 'undefined') {
    observer = new MutationObserver(() => {
      checkTargets()
    })
    observer.observe(windowRoot, { childList: true, subtree: true })
  }
}

async function compilePlugins() {
  const current = matchingPlugins.value
  if (!current.length) {
    compiledPlugins.value = []
    return
  }

  isCompiling.value = true
  const list: CompiledInstance[] = []

  for (const plugin of current) {
    if (!plugin.code?.trim()) continue
    const cacheKey = `${plugin.enterpriseId}_${plugin.name}_v${plugin.version || 1}`
    const cached = compiledCache.get(cacheKey)

    if (cached && cached.code === plugin.code) {
      list.push({ plugin, component: cached.component })
      continue
    }

    try {
      const compiler = useModuleCompiler()
      await compiler.compileModule(
        plugin.code,
        plugin.files || [],
        plugin.dependencies || {},
        plugin.name,
        plugin.version
      )
      if (compiler.compiledComponent.value) {
        compiledCache.set(cacheKey, {
          code: plugin.code,
          component: compiler.compiledComponent.value
        })
        list.push({
          plugin,
          component: compiler.compiledComponent.value
        })
      }
    } catch (err: any) {
      console.warn(`[WindowPluginsHost] Ошибка компиляции плагина "${plugin.title || plugin.name}":`, err?.message || err)
    }
  }

  compiledPlugins.value = list
  isCompiling.value = false
}

onMounted(async () => {
  await pluginsStore.loadPlugins()
  await compilePlugins()
  attachWindowObserver()
  checkTargets()
  nextTick(() => {
    domReady.value = true
    checkTargets()
  })

  // Короткий дожим на случай асинхронной загрузки Suspense внутри окна
  let ticks = 0
  initTimer = setInterval(() => {
    ticks++
    checkTargets()
    if (ticks >= 25 && initTimer) {
      clearInterval(initTimer)
      initTimer = null
    }
  }, 120)
})

onBeforeUnmount(() => {
  if (observer) {
    observer.disconnect()
    observer = null
  }
  if (initTimer) {
    clearInterval(initTimer)
    initTimer = null
  }
})

watch(
  matchingPlugins,
  async () => {
    await compilePlugins()
    nextTick(() => {
      domReady.value = true
      attachWindowObserver()
      checkTargets()
    })
  },
  { deep: true }
)

function buildPluginContext(plugin: EnterprisePlugin) {
  return {
    windowKey: props.windowKey,
    windowData: props.windowData,
    uniqueWindowId: props.uniqueWindowId,
    pluginSticker: plugin.sticker,
    pluginTitle: plugin.title
  }
}

function getPluginPlacement(plugin: EnterprisePlugin): ResolvedPlacement {
  const anchor = plugin.anchorComponent || ''
  const slot = plugin.slot || ''

  // Модальные слоты рендерятся исключительно через <PluginSlot> внутри модалки
  if (
    anchor === 'item-modal-fields' ||
    anchor === 'item-modal-actions' ||
    slot === 'item-modal-fields' ||
    slot === 'item-modal-actions'
  ) {
    return 'modal'
  }

  // Строгая привязка к панели таблицы (.sheet-toolbar) — не появляется до открытия файла таблицы
  if (anchor === 'sheet-toolbar' || (slot === 'table-toolbar' && anchor !== 'search-bar')) {
    return 'sheet-toolbar'
  }

  if (anchor === 'search-bar' || anchor === 'table-toolbar' || slot === 'table-toolbar') {
    return 'search-bar'
  }

  if (
    anchor === 'btn-group' ||
    anchor === 'header-actions' ||
    slot === 'top-bar' ||
    slot === 'header-actions' ||
    slot === 'btn-group'
  ) {
    return 'header-actions'
  }

  if (anchor === 'btn-group-column' || slot === 'btn-group-column') {
    return 'btn-group-column'
  }

  if (anchor === 'molo-section' || slot === 'molo-section') {
    return 'molo-section'
  }

  if (anchor === 'floating-tr' || slot === 'floating-top-right') {
    return 'floating-tr'
  }

  if (anchor === 'floating-bl' || slot === 'floating-bottom-left') {
    return 'floating-bl'
  }

  if (
    anchor === 'floating-br' ||
    slot === 'floating' ||
    slot === 'floating-bottom-right'
  ) {
    return 'floating-br'
  }

  if (anchor === 'sidebar' || slot === 'sidebar') {
    return 'sidebar'
  }

  return 'custom'
}

function getCustomStyle(plugin: EnterprisePlugin): CSSProperties {
  const pos = plugin.config?.position
  if (!pos) return {}
  if (pos.xPercent !== undefined && pos.yPercent !== undefined) {
    return {
      position: 'absolute',
      left: `${pos.xPercent}%`,
      top: `${pos.yPercent}%`,
      zIndex: 65,
      pointerEvents: 'auto'
    }
  }
  if (pos.x !== undefined && pos.y !== undefined) {
    return {
      position: 'absolute',
      left: `${pos.x}px`,
      top: `${pos.y}px`,
      zIndex: 65,
      pointerEvents: 'auto'
    }
  }
  return {}
}
</script>

<template>
  <div
    ref="hostRef"
    class="window-plugins-host"
    :data-window="windowKey"
    :data-window-instance="uniqueWindowId"
  >
    <template v-if="compiledPlugins.length">
      <template v-for="item in compiledPlugins" :key="item.plugin._id || item.plugin.name">
        <!-- 0. ПАНЕЛЬ ТАБЛИЦЫ (.sheet-toolbar) -->
        <Teleport
          v-if="domReady && getPluginPlacement(item.plugin) === 'sheet-toolbar' && sheetToolbarEl?.isConnected"
          :to="sheetToolbarEl"
        >
          <div class="plugin-teleported-sheet-toolbar-btn">
            <component :is="item.component" v-bind="buildPluginContext(item.plugin)" />
          </div>
        </Teleport>

        <!-- 1. ШАПКА ОКНА / КНОПКИ ДЕЙСТВИЙ -->
        <Teleport
          v-else-if="domReady && getPluginPlacement(item.plugin) === 'header-actions' && headerEl?.isConnected"
          :to="headerEl"
        >
          <div class="plugin-teleported-header-btn">
            <component :is="item.component" v-bind="buildPluginContext(item.plugin)" />
          </div>
        </Teleport>

        <!-- 2. ВЕРТИКАЛЬНАЯ ГРУППА КНОПОК -->
        <Teleport
          v-else-if="domReady && getPluginPlacement(item.plugin) === 'btn-group-column' && sidebarGroupEl?.isConnected"
          :to="sidebarGroupEl"
        >
          <div class="plugin-teleported-sidebar-btn">
            <component :is="item.component" v-bind="buildPluginContext(item.plugin)" />
          </div>
        </Teleport>

        <!-- 3. СЕКЦИЯ UIMoloSection -->
        <Teleport
          v-else-if="domReady && getPluginPlacement(item.plugin) === 'molo-section' && sectionEl?.isConnected"
          :to="sectionEl"
        >
          <div class="plugin-teleported-section-widget">
            <component :is="item.component" v-bind="buildPluginContext(item.plugin)" />
          </div>
        </Teleport>

        <!-- 4. СТРОКА ПОИСКА / ТУЛБАР ТАБЛИЦЫ -->
        <Teleport
          v-else-if="domReady && getPluginPlacement(item.plugin) === 'search-bar' && searchEl?.isConnected"
          :to="searchEl"
        >
          <div class="plugin-teleported-search-btn">
            <component :is="item.component" v-bind="buildPluginContext(item.plugin)" />
          </div>
        </Teleport>

        <!-- 5. ПЛАВАЮЩИЕ КНОПКИ В УГЛАХ -->
        <div
          v-else-if="getPluginPlacement(item.plugin) === 'floating-br'"
          class="plugins-floating floating-br"
        >
          <component :is="item.component" v-bind="buildPluginContext(item.plugin)" />
        </div>

        <div
          v-else-if="getPluginPlacement(item.plugin) === 'floating-tr'"
          class="plugins-floating floating-tr"
        >
          <component :is="item.component" v-bind="buildPluginContext(item.plugin)" />
        </div>

        <div
          v-else-if="getPluginPlacement(item.plugin) === 'floating-bl'"
          class="plugins-floating floating-bl"
        >
          <component :is="item.component" v-bind="buildPluginContext(item.plugin)" />
        </div>

        <!-- 6. БОКОВАЯ ШТОРКА -->
        <aside
          v-else-if="getPluginPlacement(item.plugin) === 'sidebar'"
          class="plugins-sidebar"
        >
          <component :is="item.component" v-bind="buildPluginContext(item.plugin)" />
        </aside>

        <!-- 7. СВОБОДНЫЕ КООРДИНАТЫ (ТОЛЬКО для custom, без утечки привязанных плагинов!) -->
        <div
          v-else-if="getPluginPlacement(item.plugin) === 'custom'"
          class="plugin-positioned-item"
          :style="getCustomStyle(item.plugin)"
        >
          <component :is="item.component" v-bind="buildPluginContext(item.plugin)" />
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.window-plugins-host {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 60;
  overflow: hidden;
}

.window-plugins-host > * {
  pointer-events: auto;
}

.plugin-teleported-sheet-toolbar-btn {
  display: inline-flex;
  align-items: center;
  pointer-events: auto;
  margin-left: 4px;
}

.plugin-teleported-header-btn {
  display: inline-flex;
  align-items: center;
  pointer-events: auto;
}

.plugin-teleported-sidebar-btn {
  display: flex;
  width: 100%;
  pointer-events: auto;
}

.plugin-teleported-section-widget {
  display: flex;
  align-items: center;
  pointer-events: auto;
  margin-left: auto;
}

.plugin-teleported-search-btn {
  display: inline-flex;
  align-items: center;
  pointer-events: auto;
}

.plugin-positioned-item {
  position: absolute;
  pointer-events: auto;
  z-index: 65;
}

.plugins-floating {
  position: absolute;
  z-index: 90;
  display: flex;
  flex-direction: column;
  gap: 10px;
  pointer-events: auto;
}

.floating-br {
  bottom: 24px;
  right: 24px;
}

.floating-tr {
  top: 14px;
  right: 18px;
}

.floating-bl {
  bottom: 24px;
  left: 24px;
}

.plugins-sidebar {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 280px;
  z-index: 80;
  background: rgba(18, 18, 20, 0.95);
  backdrop-filter: blur(12px);
  border-left: 1px solid rgba(255, 255, 255, 0.08);
  box-shadow: -4px 0 16px rgba(0, 0, 0, 0.3);
  padding: 14px;
  overflow-y: auto;
  pointer-events: auto;
}
</style>
