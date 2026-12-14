<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useEnterprise } from '~~/app/composables/useEnterprise'
import lock from '~~/public/lock.svg'
import { useAppStore } from '~~/stores/appStore'
import { buildAuthHeaders } from '~~/server/utils/auth/authContext'
import { useMenuStore } from '~~/stores/menuStore'
import { useModulesStore } from '~~/stores/modulesStore'
import { useWindowManager } from '~~/app/composables/window/useWindowManager'
import { useModulePrefetch } from '~/composables/compiler/useModulePrefetch'
import { executeServerModule } from '~~/app/composables/compiler/useServerExecute'

const props = defineProps<{ role?: string }>()
const emit = defineEmits<{
  'lock-hover': [value: boolean]
}>()

const menuStore = useMenuStore()
const modulesStore = useModulesStore()
const appStore = useAppStore()

// Все запросы к API идут с токеном из стора. Без заголовков сервер отвечает «Требуется авторизация»
const apiFetch = <T = any>(url: string, opts: any = {}) =>
    $fetch<T>(url, { ...opts, headers: { ...buildAuthHeaders(appStore.currentUser?._id), ...(opts.headers || {}) } })

const { openWindow } = useWindowManager()
const { addLog } = useLogger('Меню')

const { menuGroups } = storeToRefs(menuStore)
const { enterpriseModules } = storeToRefs(modulesStore)
const { prefetchOne } = useModulePrefetch()

const enterprise = useEnterprise()

const loading = ref(false)
const executingModules = ref<Set<string>>(new Set())
const isLoaded = ref(false)
const showLock = ref(false)
const tooltipX = ref(0)
const tooltipY = ref(0)

const isOpen = ref(false)
const activeGroupId = ref<string | null>(null)
const breadcrumbStack = ref<any[]>([])
const searchQuery = ref('')
const searchInputRef = ref<HTMLInputElement | null>(null)

const createDynamicItems = () => {
  return (enterpriseModules.value || [])
      .filter((m: any) => m && (m._id || m.fileName))
      .map((m: any) => ({
        id: m.fileName || `module_${m._id}`,
        placeName: m.fileName || `module_${m._id}`,
        title: m.name || m.title || 'Без названия',
        icon: m.icon || m.sticker || '',
        format: m.format || 'vue',
        isActive: true,
        isModule: true,
        moduleId: m._id,
        moduleData: {
          _id: m._id,
          name: m.name,
          icon: m.icon || m.sticker || '',
          format: m.format,
          code: m.code || '',
          fileName: m.fileName
        },
        componentName: m.format === 'vue' ? 'DynamicModuleLoader' : undefined,
        isScript: m.format !== 'vue'
      }))
}

// Удаление эмодзи из названий для чистого рендеринга
const cleanTitle = (text: string) => {
  if (!text) return ''
  return text.replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '').trim()
}

const getItemSticker = (item: any): string => {
  return item?.icon || item?.sticker || item?.moduleData?.icon || item?.moduleData?.sticker || ''
}

const getGroupSticker = (group: any) => {
  if (group?.icon || group?.sticker) return group.icon || group.sticker
  const id = group?.id || ''
  const t = (group?.title || '').toLowerCase()
  if (t.includes('плагин')) return 'puzzle'
  if (id === 'custom_dynamic_modules' || id === 'custom_modules' || t.includes('модул')) return 'it'
  if (t.includes('склад') || t.includes('товар') || t.includes('номенклатур')) return 'warehouse'
  if (t.includes('финанс') || t.includes('бухгалтер') || t.includes('счет')) return 'finance'
  if (t.includes('банк')) return 'bank'
  if (t.includes('строит')) return 'construction'
  if (t.includes('производ')) return 'production'
  if (t.includes('продаж') || t.includes('магазин')) return 'store'
  if (t.includes('контрагент') || t.includes('клиент')) return 'counterparties'
  if (t.includes('доступ') || t.includes('безопасн') || t.includes('руковод')) return 'management'
  if (t.includes('документ') || t.includes('справочник')) return 'glossary'
  return 'folder'
}

const allGroups = computed(() => {
  const rawGroups = Array.isArray(menuGroups.value) ? [...menuGroups.value] : []
  const dynamicItems = createDynamicItems()

  if (dynamicItems.length > 0) {
    rawGroups.push({
      id: 'custom_dynamic_modules',
      title: 'Мои модули',
      items: dynamicItems
    })
  }

  // Защита от дубликатов групп в UI
  const uniqueMap = new Map<string, any>()
  for (const g of rawGroups) {
    const key = String(g.id || g.placeName || g.title || g.groupId || g._id)
    if (!uniqueMap.has(key)) {
      uniqueMap.set(key, {
        ...g,
        id: g.id || g.groupId || g._id || key,
        items: g.items || []
      })
    } else {
      // Объединяем уникальные пункты меню
      const existing = uniqueMap.get(key)
      const existingItems = Array.isArray(existing.items) ? existing.items : []
      const seenItemKeys = new Set(existingItems.map((it: any) => String(it.id || it.placeName || it.title)))
      for (const it of (g.items || [])) {
        const itemKey = String(it.id || it.placeName || it.title)
        if (!seenItemKeys.has(itemKey)) {
          existingItems.push(it)
          seenItemKeys.add(itemKey)
        }
      }
      existing.items = existingItems
    }
  }

  return Array.from(uniqueMap.values())
})

const orbClasses = computed(() => ({
  lg: loading.value === true,
  empty: isLoaded.value === true && allGroups.value.length === 0
}))

const loadAll = async (force = false) => {
  loading.value = true
  const enterpriseId = appStore.getEnterpriseId()
  // Раньше при неизвестной роли подставлялась 'Администратор' — теперь минимальные права
  const role = appStore.currentMemberRole || props.role || 'Пользователь'

  try {
    await Promise.all([
      menuStore.loadMenu(role, force),
      enterpriseId ? modulesStore.loadEnterpriseModules(enterpriseId, force) : Promise.resolve()
    ])
  } catch (e: any) {
    addLog('error', `Ошибка загрузки меню: ${e?.message || e}`)
  } finally {
    loading.value = false
    isLoaded.value = true
    if (allGroups.value.length > 0 && !activeGroupId.value) {
      activeGroupId.value = allGroups.value[0].id
    }
  }
}

const syncingMenu = ref(false)
const handleSyncMenu = async () => {
  syncingMenu.value = true
  try {
    await loadAll(true)
    addLog('info', 'Меню синхронизировано с базой данных')
  } catch (err: any) {
    addLog('error', `Ошибка синхронизации: ${err?.message || err}`)
  } finally {
    syncingMenu.value = false
  }
}

watch(
    () => enterprise.isLoggedIn.value,
    async (isLoggedIn, wasLoggedIn) => {
      if (isLoggedIn !== wasLoggedIn) {
        menuStore.invalidate()
        await loadAll(true)
      }
    }
)

watch(
    () => enterprise.enterpriseId.value,
    async (newId, oldId) => {
      if (newId && newId !== oldId) {
        menuStore.invalidate()
        await loadAll(true)
      }
    }
)

// Роль изменили (например, управляющий назначил нового администратора) — перечитываем меню
watch(
    () => appStore.currentMemberRole,
    async (newRole, oldRole) => {
      if (!newRole || !oldRole || newRole === oldRole) return
      menuStore.invalidate()
      await loadAll(true)
    }
)

const activeGroup = computed(() =>
    allGroups.value.find(g => g.id === activeGroupId.value) || allGroups.value[0] || null
)

const currentItems = computed(() => {
  if (!activeGroup.value) return []
  const base = breadcrumbStack.value.length
      ? breadcrumbStack.value[breadcrumbStack.value.length - 1].items
      : activeGroup.value.items
  return (base || []).filter((i: any) => i?.isActive !== false)
})

const itemCount = (group: any) =>
    (group.items || []).filter((i: any) => i?.isActive !== false).length

const selectCategory = (group: any) => {
  activeGroupId.value = group.id
  breadcrumbStack.value = []
}

const jumpBreadcrumb = (index: number) => {
  breadcrumbStack.value = index < 0 ? [] : breadcrumbStack.value.slice(0, index + 1)
}

const flattenItems = (items: any[], group: any, parents: any[] = []): any[] => {
  let out: any[] = []
  for (const item of (items || [])) {
    if (item?.isActive === false) continue
    out.push({ item, group, parents: [...parents] })
    if (item.items?.length) {
      out = out.concat(flattenItems(item.items, group, [...parents, item]))
    }
  }
  return out
}

const flatIndex = computed(() => allGroups.value.flatMap(g => flattenItems(g.items, g)))

const searchResults = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return []
  return flatIndex.value
      .filter(r => (cleanTitle(r.item.title) || '').toLowerCase().includes(q))
      .slice(0, 40)
})

const resultPath = (result: any) => {
  const parts = [cleanTitle(result.group.title), ...result.parents.map((p: any) => cleanTitle(p.title))]
  return parts.filter(Boolean).join(' / ')
}


const restartModule = async (moduleData: any) => {
  if (!moduleData) return
  const moduleId = moduleData._id

  if (executingModules.value.has(moduleId)) {
    addLog('warning', `Модуль "${moduleData.name}" уже обрабатывается`)
    return
  }

  try {
    executingModules.value.add(moduleId)
    addLog('info', `Запуск модуля: ${moduleData.name}`)

    const enterpriseId = appStore.getEnterpriseId()
    if (!enterpriseId) {
      addLog('error', 'Нет ID предприятия')
      return
    }

    // executeServerModule сам проиграет оригинальные логи от файла и выполнит действия (открытие окон и т.д.)
    await executeServerModule(moduleData._id, undefined, {
      moduleName: moduleData.name,
      enterpriseId,
      moduleId
    })
  } catch (error: any) {
    addLog('error', `Ошибка выполнения: ${error.message}`)
  } finally {
    executingModules.value.delete(moduleId)
  }
}

const openItem = (item: any, group: any, parent?: any) => {
  if (item.isScript) {
    restartModule(item.moduleData)
    closePanel()
    return
  }

  if (item.isModule) {
    openWindow(item.placeName, item.moduleData)
  } else {
    openWindow(item.id || item.placeName, item.data)
  }

  closePanel()
}

const handleCardClick = (item: any) => {
  if (!activeGroup.value) return
  if (item.items?.length) {
    breadcrumbStack.value = [...breadcrumbStack.value, item]
    return
  }
  const parent = breadcrumbStack.value[breadcrumbStack.value.length - 1]
  openItem(item, activeGroup.value, parent)
}

const selectResult = (result: any) => {
  if (result.item.items?.length) {
    activeGroupId.value = result.group.id
    breadcrumbStack.value = [...result.parents, result.item]
    searchQuery.value = ''
    nextTick(() => searchInputRef.value?.focus())
    return
  }
  const parent = result.parents[result.parents.length - 1]
  openItem(result.item, result.group, parent)
}

const openPanel = () => {
  isOpen.value = true
  if (!activeGroupId.value || !allGroups.value.some(g => g.id === activeGroupId.value)) {
    activeGroupId.value = allGroups.value[0]?.id || null
  }
  breadcrumbStack.value = []
  searchQuery.value = ''
  nextTick(() => searchInputRef.value?.focus())
}

const closePanel = () => {
  isOpen.value = false
  searchQuery.value = ''
}

const togglePanel = () => (isOpen.value ? closePanel() : openPanel())

// Замок показываем только когда роль подтверждена сервером, иначе он мелькал бы у тех,
// чьи права ещё не успели обновиться
const isLocked = computed(() => {
  const effective = appStore.currentMemberRole || props.role
  return effective === 'Пользователь' && appStore.sessionChecked
})

watch(isLocked, (locked) => {
  if (!locked && showLock.value) {
    showLock.value = false
    emit('lock-hover', false)
  }
})

const onLockEnter = () => {
  if (isLocked.value) {
    showLock.value = true
    emit('lock-hover', true)
  }
}

const onLockLeave = () => {
  if (showLock.value) {
    showLock.value = false
    emit('lock-hover', false)
  }
}

const handleMouseMove = (e: MouseEvent) => {
  tooltipX.value = e.clientX + 10
  tooltipY.value = e.clientY + 10
}

const handleGlobalKeydown = (e: KeyboardEvent) => {
  const isToggleCombo = (e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyQ'

  if (isToggleCombo) {
    if (e.repeat) return
    e.preventDefault()
    e.stopPropagation()
    togglePanel()
  } else if (e.key === 'Escape' && isOpen.value) {
    closePanel()
  }
}

onMounted(async () => {
  window.addEventListener('mousemove', handleMouseMove)
  window.addEventListener('keydown', handleGlobalKeydown, { capture: true })
  await loadAll(false)
})

onUnmounted(() => {
  window.removeEventListener('mousemove', handleMouseMove)
  window.removeEventListener('keydown', handleGlobalKeydown, { capture: true })
})
</script>

<template>
  <div class="deck-wrapper">
    <div class="launcher-row" @mouseenter="onLockEnter" @mouseleave="onLockLeave">
      <UIMoloButton class="launcher-btn" :class="{ open: isOpen }" @click="togglePanel">
        <span class="orb" :class="orbClasses">
          <span class="orb-ring" :class="orbClasses"></span>
          <span class="orb-ring delay" :class="orbClasses"></span>
          <span class="orb-core" :class="orbClasses"></span>
        </span>
        <span class="launcher-text">Меню</span>
        <span class="launcher-kbd">Ctrl + Q</span>
      </UIMoloButton>

      <div v-if="loading" class="loading-inline">
        <UIMoloLoaders wnd-loader />
      </div>
    </div>

    <Teleport to="body">
      <transition name="deck-fade">
        <div v-if="isOpen" class="deck-overlay" @click.self="closePanel">
          <transition name="deck-pop" appear>
            <div class="deck-panel">
              <div class="deck-header">
                <div class="prompt-box">
                  <span class="prompt-caret">›</span>
                  <input
                      ref="searchInputRef"
                      v-model="searchQuery"
                      class="prompt-input"
                      type="text"
                      placeholder="найти раздел или модуль…"
                      @keydown.esc="closePanel"
                  />
                </div>
                <div class="deck-header-actions">
                  <UIMoloButton
                      class="small transparent"
                      title="Синхронизировать меню"
                      :loading="syncingMenu"
                      @click="handleSyncMenu"
                  >
                    <UIMoloSticker name="refresh" :size="14" />
                  </UIMoloButton>
                  <UIMoloButton class="small close" title="Закрыть (Esc)" @click="closePanel"><UIMoloSticker name="x" :size="14" /></UIMoloButton>
                </div>
              </div>

              <div v-if="searchQuery.trim()" class="search-mode">
                <div v-if="searchResults.length" class="search-list">
                  <button
                      v-for="(result, i) in searchResults"
                      :key="result.group.id + '-' + result.item.id + '-' + i"
                      class="search-row"
                      @click="selectResult(result)"
                  >
                    <span class="search-icon">
                      <UIMoloSticker
                          v-if="getItemSticker(result.item)"
                          :name="getItemSticker(result.item)"
                          :size="18"
                      />
                      <UIMoloSticker
                          v-else-if="result.item.items?.length"
                          name="folder"
                          :size="18"
                      />
                      <UIMoloSticker v-else-if="result.item.format === 'ts'" name="ts" :size="18" />
                      <UIMoloSticker v-else-if="result.item.format === 'js'" name="js" :size="18" />
                      <UIMoloSticker v-else-if="result.item.format === 'py'" name="py" :size="18" />
                      <UIMoloSticker v-else name="vue" :size="18" />
                    </span>
                    <span class="search-texts">
                      <span class="search-title">{{ cleanTitle(result.item.title) }}</span>
                      <span class="search-path">{{ resultPath(result) }}</span>
                    </span>
                    <span class="search-go"><UIMoloSticker name="corner-down-left" :size="14" /></span>
                  </button>
                </div>
                <div v-else class="empty-block">
                  <UIMoloSticker name="it" :size="36" glow />
                  <span>Ничего не найдено по «{{ searchQuery }}»</span>
                </div>
              </div>

              <div v-else class="deck-body">
                <aside class="btn-group column">
                  <UIMoloButton
                      v-for="group in allGroups"
                      :key="group.id"
                      class="transparent menu-btn"
                      :class="{ active: group.id === activeGroupId }"
                      @click="selectCategory(group)"
                  >
                    <span class="rail-sticker-wrap">
                      <UIMoloSticker :name="getGroupSticker(group)" :size="16" />
                    </span>
                    <span class="rail-label">{{ cleanTitle(group.title) }}</span>
                    <span class="rail-count">{{ itemCount(group) }}</span>
                  </UIMoloButton>
                </aside>

                <main class="deck-main">
                  <div class="breadcrumb">
                    <span class="bc-root" @click="jumpBreadcrumb(-1)">~/{{ cleanTitle(activeGroup?.title || '') }}</span>
                    <template v-for="(crumb, i) in breadcrumbStack" :key="crumb.id || i">
                      <span class="bc-sep">/</span>
                      <span class="bc-item" @click="jumpBreadcrumb(i)">{{ cleanTitle(crumb.title) }}</span>
                    </template>
                  </div>

                  <div v-if="currentItems.length" class="items-grid">
                    <UIMoloButton
                        v-for="item in currentItems"
                        :key="item.id"
                        class="item-card"
                        :class="{
                        folder: item.items?.length,
                        script: item.isScript,
                        executing: item.isScript && executingModules.has(item.moduleId)
                      }"
                        @click="handleCardClick(item)"
                        @mouseenter="item.isModule && item.moduleId && prefetchOne(item.moduleId, appStore.getEnterpriseId() || '')"
                    >
                      <span class="card-icon">
                        <UIMoloSticker
                            v-if="getItemSticker(item)"
                            :name="getItemSticker(item)"
                            :size="22"
                        />
                        <UIMoloSticker
                            v-else-if="item.items?.length"
                            name="folder"
                            :size="20"
                        />
                        <UIMoloSticker v-else-if="item.format === 'ts'" name="ts" :size="22" />
                        <UIMoloSticker v-else-if="item.format === 'js'" name="js" :size="22" />
                        <UIMoloSticker v-else-if="item.format === 'py'" name="py" :size="22" />
                        <UIMoloSticker v-else name="vue" :size="22" />
                      </span>
                      <span class="card-title">{{ cleanTitle(item.title) }}</span>
                      <span v-if="item.items?.length" class="card-meta-items">{{ item.items.length }} пунктов</span>
                      <span v-else-if="item.isScript" class="card-meta">
                        <span v-if="executingModules.has(item.moduleId)" class="executing-indicator">
                          выполняется...
                        </span>
                        <span v-else class="card-meta-items" >скрипт · {{ item.format }}</span>
                      </span>
                    </UIMoloButton>
                  </div>
                  <div v-else class="empty-block">
                    <UIMoloSticker name="warehouse" :size="36" glow />
                    <span>Здесь пока пусто</span>
                  </div>
                </main>
              </div>
            </div>
          </transition>
        </div>
      </transition>
    </Teleport>

    <div v-if="showLock" class="lock-overlay">
      <img :src="lock" class="lock-icon" />
      <div class="lock-tooltip" :style="{ left: tooltipX + 'px', top: tooltipY + 'px' }">
        Нет доступа
      </div>
    </div>
  </div>
</template>

<style scoped>
.deck-wrapper {
  --panel-border: rgba(255, 255, 255, 0.08);
  --text-muted: #7d8590;
  display: flex;
  z-index: 100;
  padding: 10px 20px;
}

.launcher-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.launcher-btn {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 14px 7px 10px;
  background: var(--half_opacity_bg);
  border: 1px solid var(--half_opacity_border);
  border-radius: 999px;
  cursor: pointer;
  color: white;
  backdrop-filter: blur(18px);
  transition: background 0.2s, border-color 0.2s, transform 0.15s;
}

.launcher-btn:hover {
  background: rgba(255, 255, 255, 0.08);
  border-color: var(--border-color_hover);
}

.launcher-btn.open {
  border-color: var(--borber-color_main);
  background: rgba(91, 141, 239, 0.12);
}

.launcher-btn:active {
  transform: scale(0.97);
}

.orb {
  position: relative;
  width: 18px;
  height: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.orb-core {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--borber-color_main);
  box-shadow: 0 0 8px 1px rgba(91, 141, 239, 0.9);
  transition: background 0.3s ease, box-shadow 0.3s ease;
}

.orb-core.lg {
  background: #ffd700;
  box-shadow: 0 0 16px 3px rgba(255, 215, 0, 0.8);
  animation: glow-pulse 0.8s ease-in-out infinite alternate;
}

.orb-core.empty {
  background: #ff4444;
  box-shadow: 0 0 16px 3px rgba(255, 68, 68, 0.8);
}

.orb-ring {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 1px solid var(--borber-color_main);
  animation: radar-pulse 2.4s ease-out infinite;
  transition: border-color 0.3s ease;
}

.orb-ring.lg {
  border-color: #ffd700;
}

.orb-ring.empty {
  border-color: #ff4444;
}

.orb-ring.delay {
  animation-delay: 1.2s;
}

@keyframes radar-pulse {
  0% { transform: scale(0.3); opacity: 0.9; }
  100% { transform: scale(2.4); opacity: 0; }
}

@keyframes glow-pulse {
  0% { box-shadow: 0 0 12px 2px rgba(255, 215, 0, 0.6); }
  100% { box-shadow: 0 0 24px 6px rgba(255, 215, 0, 0.9); }
}

.launcher-text {
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.2px;
}

.launcher-kbd {
  font-family: 'JetBrains Mono', monospace;
  font-size: 10px;
  color: var(--text-muted);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid var(--panel-border);
  border-radius: 4px;
  padding: 2px 6px;
}

.loading-inline {
  display: flex;
  align-items: center;
  padding: 0 8px;
}

.deck-overlay {
  position: fixed;
  inset: 0;
  backdrop-filter: blur(6px);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 9vh 20px 20px;
  z-index: 100;
}

.deck-fade-enter-active, .deck-fade-leave-active {
  transition: opacity 0.2s ease;
}

.deck-fade-enter-from, .deck-fade-leave-to {
  opacity: 0;
}

.deck-panel {
  width: 100%;
  max-width: 920px;
  max-height: 76vh;
  display: flex;
  flex-direction: column;
  background: #141419;
  border: 1px solid var(--half_opacity_border);
  border-radius: 20px;
  box-shadow: 0 30px 80px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.02) inset;
  overflow: hidden;
}

.deck-pop-enter-active {
  transition: transform 0.25s cubic-bezier(.2, .9, .3, 1.2), opacity 0.2s ease;
}

.deck-pop-enter-from {
  transform: translateY(-14px) scale(0.97);
  opacity: 0;
}

.deck-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--panel-border);
  flex-shrink: 0;
  color: white;
}

.deck-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.prompt-box {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  background: rgba(0, 0, 0, 0.3);
  border: 1px solid var(--panel-border);
  border-radius: 10px;
  padding: 9px 12px;
}

.prompt-caret {
  color: var(--borber-color_main);
  font-family: 'JetBrains Mono', monospace;
  font-weight: 700;
}

.prompt-input {
  flex: 1;
  background: transparent;
  border: none;
  outline: none;
  color: white;
  font-family: 'JetBrains Mono', monospace;
  font-size: 14px;
}

.prompt-input::placeholder {
  color: var(--text-muted);
}

.deck-body {
  display: flex;
  min-height: 0;
  flex: 1;
  padding: 0 20px 20px;
}


.rail-sticker-wrap {
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.rail-label {
  flex: 1;
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: white;
}

.rail-count {
  font-family: 'JetBrains Mono', monospace;
  font-size: 10px;
  background: rgba(255, 255, 255, 0.05);
  border-radius: 4px;
  padding: 1px 6px;
  color: #999;
}

.deck-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding: 14px 18px 18px;
  overflow-y: auto;
}

.breadcrumb {
  font-family: 'JetBrains Mono', monospace;
  font-size: 12px;
  margin-bottom: 12px;
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  color: white;
}

.bc-root, .bc-item:active {
  cursor: pointer;
  transition: color 0.15s;
  color: white;
}

.bc-sep {
  color: white;
  opacity: 0.4;
}

.bc-root:hover, .bc-item:hover {
  color: var(--borber-color_main);
}

.bc-item:last-child {
  color: white;
}

.menu-btn {
  display: flex;
  justify-content: start;
  gap: 10px;
}

.items-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 10px;
}

.item-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 14px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid var(--half_opacity_border);
  border-radius: 14px;
  cursor: pointer;
  text-align: left;
  transition: transform 0.15s, border-color 0.2s, background 0.2s, box-shadow 0.2s;
  color: #d0d0d0;
}

.item-card:hover {
  transform: translateY(-3px);
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(91, 141, 239, 0.45);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.35);
}

.item-card.folder:hover {
  border-color: rgba(139, 92, 246, 0.5);
}

.item-card.executing {
  border-color: var(--borber-color_main);
  box-shadow: 0 0 15px rgba(91, 141, 239, 0.3);
  animation: pulse-border 1.5s ease-in-out infinite;
}

@keyframes pulse-border {
  0%, 100% { border-color: var(--borber-color_main); }
  50% { border-color: rgba(91, 141, 239, 0.3); }
}

.card-icon {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.card-icon img {
  width: 34px;
  height: 34px;
}

.vue-badge {
  width: 20px;
  height: 20px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 800;
  color: #fff;
  background: linear-gradient(135deg, #42b883, #35495e);
}

.card-title {
  font-size: 13.5px;
  font-weight: 600;
  color: white;
  line-height: 1.3;
}

.card-meta {
  font-size: 11px;
  color: var(--text-muted);
  font-family: 'JetBrains Mono', monospace;
}

.card-meta-items {
  position: absolute;
  top: 5px;
  right: 10px;
  font-size: 9px;
}

.executing-indicator {
  color: var(--borber-color_main);
  animation: pulse-text 1s ease-in-out infinite;
}

@keyframes pulse-text {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

.search-mode {
  flex: 1;
  overflow-y: auto;
  padding: 10px;
}

.search-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.search-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px 12px;
  background: transparent;
  border: none;
  border-radius: 10px;
  cursor: pointer;
  text-align: left;
  transition: background 0.15s;
}

.search-row:hover {
  background: rgba(255, 255, 255, 0.06);
}

.search-icon {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.05);
  flex-shrink: 0;
}

.search-icon img {
  width: 18px;
  height: 18px;
}

.search-texts {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.search-title {
  font-size: 13.5px;
  color: white;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.search-path {
  font-size: 11px;
  color: #b4b4b4;
  font-family: 'JetBrains Mono', monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.search-go {
  color: #b4b4b4;
  font-size: 12px;
  font-family: 'JetBrains Mono', monospace;
  flex-shrink: 0;
}

.empty-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 60px 20px;
  font-size: 13px;
  text-align: center;
  color: #aaa;
}

.lock-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  justify-content: center;
  align-items: center;
  background: rgba(0, 0, 0, 0.15);
  backdrop-filter: blur(4px);
  z-index: 6000;
  pointer-events: none;
}

.lock-icon {
  width: 48px;
  height: 48px;
  opacity: 0.8;
}

.lock-tooltip {
  position: fixed;
  padding: 8px 12px;
  border-radius: 10px;
  font-size: 12px;
  color: white;
  background: rgba(0, 0, 0, 0.85);
  border: 1px solid rgba(255, 80, 80, 0.3);
  pointer-events: none;
  white-space: nowrap;
}

.launcher-btn:focus-visible,
.item-card:focus-visible,
.search-row:focus-visible {
  outline: 2px solid var(--borber-color_main);
  outline-offset: 2px;
}

@media (max-width: 900px) {
  .items-grid {
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  }
}

@media (max-width: 720px) {
  .deck-overlay {
    padding: 4vh 10px 10px;
  }
  .deck-panel {
    max-height: 88vh;
  }
  .deck-body {
    flex-direction: column;
  }
  .rail-label {
    max-width: 100px;
  }
  .launcher-kbd {
    display: none;
  }
}

@media (max-width: 600px) {
  .deck-overlay {
    padding: 0;
    align-items: stretch;
  }
  .deck-panel {
    max-height: 100vh;
    height: 100vh;
    height: 100dvh;
    width: 100vw;
    border-radius: 0;
    padding-bottom: env(safe-area-inset-bottom);
  }
  .deck-header {
    padding-top: max(12px, env(safe-area-inset-top));
  }
  .prompt-input {
    font-size: 16px;
  }
  .items-grid {
    grid-template-columns: repeat(auto-fill, minmax(122px, 1fr));
    gap: 8px;
  }
  .item-card {
    padding: 10px;
    min-height: 44px;
  }
  .card-title {
    font-size: 12.5px;
  }
  .launcher-text {
    display: none;
  }
  .launcher-btn {
    padding: 8px 10px;
    min-height: 44px;
  }
  .search-row {
    min-height: 44px;
  }
  .breadcrumb {
    flex-wrap: wrap;
  }
}

@media (max-width: 400px) {
  .items-grid {
    grid-template-columns: repeat(2, 1fr);
  }
  .rail-label {
    max-width: 72px;
  }
}

@media (hover: none) and (pointer: coarse) {
  .item-card,
  .search-row,
  .launcher-btn {
    min-height: 40px;
  }
}
</style>