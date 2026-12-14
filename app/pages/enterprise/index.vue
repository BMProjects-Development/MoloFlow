<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, unref } from 'vue'
import { useRouter, useHead, useRuntimeConfig } from '#imports'
import { useNotifications } from '~/composables/useNotifications'
import { useWindowManager } from '~/composables/window/useWindowManager'
import { readDrag, consumePinnedCallback } from '~/composables/window/useDragPayload'
import { usePinnedItems } from '~/composables/window/usePinnedItems'
import { useLogger } from '~/composables/useLogger'
import { useContextMenu, shouldIgnoreContextMenu } from '~/composables/useContextMenu'
import { resolveContextMenuItems } from '~/utils/contextMenus'
import logo from '~~/public/logo.ico'
import { useAppStore, SESSION_FP_KEY } from '~~/stores/appStore'
import { useAccessSync } from '~/composables/window/useAccessSync'
import { ROLE_DEFAULT_PERMISSIONS, type UserRole } from '~/types/permissions'
import CommandPalette from '~/components/CommandPalette.vue'

const config = useRuntimeConfig()
const appStore = useAppStore()
const router = useRouter()
const { pin } = usePinnedItems()
const { notifications, addNotification, removeNotification } = useNotifications('Главная страница')
const { addLog } = useLogger('Предприятие')

// Версионирование
const localRawVersion = computed(() => String(config.public?.appVersion || '1.0.0').replace(/^v/, '').trim())
const appVersion = computed(() => `v${localRawVersion.value}`)

const latestRemoteVersion = ref<string | null>(null)
const updateNotes = ref('')
const hasNewUpdate = ref(false)
const downloadUrl = ref<string | null>(null)

// Стейт строки загрузки
const isDownloading = ref(false)
const downloadPercent = ref(0)
const transferredMb = ref('0')
const totalMb = ref('0')
const isReadyToInstall = ref(false)

const isLoading = ref(true)
const dataPreloadStarted = ref(false)

const {
  windows,
  openWindow,
  closeWindow,
  focusWindow,
  minimizeWindow,
  moveWindow,
  resizeWindow,
  maximizeWindow,
  snapWindow
} = useWindowManager()

const { open: openContextMenu, close: closeContextMenu } = useContextMenu()

// Фоновая сверка роли/прав с сервером (таймер + возврат фокуса окну)
useAccessSync()

// Единый обработчик ПКМ: сам определяет, кликнули по рабочему столу или внутри окна
const onShellContextMenu = (e: MouseEvent) => {
  // Не перебиваем встроенные контекстные меню (Univer, Monaco, TipTap и др.) и выделенный текст
  if (shouldIgnoreContextMenu(e) || window.getSelection()?.toString().trim()) {
    closeContextMenu()
    return
  }

  const target = e.target as HTMLElement | null
  const winEl = target?.closest<HTMLElement>('[data-window-key]')

  const zone = winEl?.dataset.windowKey || 'desktop'
  const windowId = winEl?.dataset.windowId || null

  const menuItems = resolveContextMenuItems({
    zone,
    windowId,
    openWindowsCount: openWindowsCount.value,
    openWindow,
    closeWindow,
    minimizeWindow,
    closeAllWindows,
    openCommandBar,
  })

  if (menuItems.length) {
    openContextMenu(e, menuItems)
  }
}

/** Закрывает все открытые окна (в т.ч. восстановленные из прошлого сеанса) */
const closeAllWindows = () => {
  const list = unref(windows) as any[]
  if (!Array.isArray(list)) return
  for (const w of [...list]) {
    const id = w?.id ?? w?.windowId ?? w?.key
    if (id !== undefined && id !== null) closeWindow(id)
  }
}

// Диагностика: если сервер не отдаёт права, причина попадёт в журнал
watch(() => appStore.accessError, (err) => {
  if (err) addLog('warning', `Синхронизация прав не удалась (${err})`)
})

let roleWatchArmed = false
let manualLogout = false

const announceRoleChange = (from?: string | null, to?: string | null) => {
  if (!from || !to || from === to) return
  const before = ROLE_DEFAULT_PERMISSIONS[from as UserRole] || []
  const after = ROLE_DEFAULT_PERMISSIONS[to as UserRole] || []
  const lostRights = before.some(p => !after.includes(p))

  addNotification('info', `Ваша роль изменена: ${from} → ${to}`)
  addLog('info', `Роль изменена: ${from} → ${to}`)

  if (lostRights) closeAllWindows()
}

// Первая сверка с сервером завершена: сравниваем с прошлым сеансом
watch(
    () => appStore.sessionChecked,
    (checked) => {
      if (!checked || !import.meta.client) return

      const prev = localStorage.getItem(SESSION_FP_KEY)
      const cur = appStore.sessionFingerprint

      if (prev && prev !== cur) {
        const [pUser, pEnt, pRole] = prev.split('|')
        const [cUser, cEnt, cRole] = cur.split('|')
        if (pUser !== cUser || pEnt !== cEnt) {
          closeAllWindows()
          addLog('info', 'Сессия изменилась: окна прошлого сеанса закрыты')
        } else {
          announceRoleChange(pRole, cRole)
        }
      }

      localStorage.setItem(SESSION_FP_KEY, cur)
      roleWatchArmed = true
    },
    { immediate: true, flush: 'sync' }
)

const name = computed(() => appStore.currentUser?.name || 'Гость')
const role = computed(() => appStore.currentMemberRole || appStore.currentUser?.role || 'Пользователь')
const enterpriseName = computed(() => appStore.enterpriseName)
const openWindowsCount = computed(() => {
  const list = unref(windows) as any[]
  return Array.isArray(list) ? list.length : 0
})

useHead({
  title: computed(() => `Предприятие — ${enterpriseName.value || 'Загрузка...'}`)
})

// Роль изменилась прямо во время работы (её сменил управляющий)
watch(role, (now, prev) => {
  if (!roleWatchArmed) return
  announceRoleChange(prev, now)
  if (import.meta.client) localStorage.setItem(SESSION_FP_KEY, appStore.sessionFingerprint)
})

// Доступ к предприятию отозван сервером
watch(() => appStore.enterpriseId, (now, prev) => {
  if (!roleWatchArmed || manualLogout || !prev || now) return
  closeAllWindows()
  addNotification('warning', 'Доступ к предприятию отозван')
})

const loadUserData = () => {
  appStore.loadEnterpriseFromStorage()
  isLoading.value = false
}

function onWorkspaceDrop(e: DragEvent) {
  const payload = readDrag(e)
  if (!payload?.type) return

  const workspace = e.currentTarget as HTMLElement
  const rect = workspace.getBoundingClientRect()
  const width = payload.width
  const height = payload.height

  pin(
      payload.type,
      payload,
      {
        x: e.clientX - rect.left - width / 2,
        y: e.clientY - rect.top - height / 2,
      },
      { width, height },
      payload.windowKey
  )
  consumePinnedCallback(payload.dragId)
}

const openSettings = () => {
  openWindow('customisation')
}

// Точка входа для Command Bar (Ctrl+K / Cmd+K)
const openCommandBar = () => {
  if (import.meta.client) {
    window.dispatchEvent(new CustomEvent('molo-command-bar-open'))
  }
}

const handleGlobalKeydown = (e: KeyboardEvent) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    openCommandBar()
  }
}

// Проверка обновлений через GitHub в Electron
async function checkForRemoteUpdates() {
  if (typeof window !== 'undefined' && (window as any).electronUpdater) {
    try {
      const res = await (window as any).electronUpdater.checkUpdates()
      if (res && res.hasUpdate && res.downloadUrl) {
        latestRemoteVersion.value = `v${res.latestVersion}`
        updateNotes.value = res.notes
        downloadUrl.value = res.downloadUrl
        hasNewUpdate.value = true
        addLog('warning', `Доступна новая версия ${latestRemoteVersion.value} на GitHub!`)
      }
    } catch (e: any) {
      console.warn('[Updater Check Error]:', e)
    }
  }
}

// Запуск скачивания с отображением шкалы
async function startDirectDownload() {
  if (!downloadUrl.value || !(window as any).electronUpdater) return

  isDownloading.value = true
  downloadPercent.value = 0
  addLog('info', `Начато скачивание обновления ${latestRemoteVersion.value}...`)

  try {
    await (window as any).electronUpdater.startDownload(downloadUrl.value)
  } catch (err: any) {
    isDownloading.value = false
    addLog('error', `Ошибка загрузки обновления: ${err.message || err}`)
  }
}

// Установка обновления
async function applyUpdate() {
  if ((window as any).electronUpdater) {
    addLog('info', 'Перезапуск приложения для установки обновления...')
    await (window as any).electronUpdater.installUpdate()
  }
}

let cleanupProgress: (() => void) | null = null
let cleanupComplete: (() => void) | null = null
let cleanupError: (() => void) | null = null

const preloadEnterpriseData = async () => {
  if (dataPreloadStarted.value) return
  dataPreloadStarted.value = true

  addLog('info', 'Начинаем предзагрузку данных предприятия...')
  try {
    if (!appStore.getEnterpriseId()) {
      appStore.loadEnterpriseFromStorage()
    }
    addLog('success', `Информация предприятия ${enterpriseName.value} загружена!`)
  } catch (error) {
    addLog('error', 'Ошибка при предзагрузке данных предприятия')
    console.error(error)
  }
}

const handleStorageChange = async (e: StorageEvent) => {
  if (e.key === 'currentEnterprise' || e.key === 'user') {
    loadUserData()
    if (e.key === 'currentEnterprise') {
      dataPreloadStarted.value = false
      await preloadEnterpriseData()
    }
  }
}

const handleEnterpriseUpdate = async () => {
  loadUserData()
  dataPreloadStarted.value = false
  await preloadEnterpriseData()
}

const handleEnterpriseLogin = async () => {
  manualLogout = false
  closeAllWindows()
  await handleEnterpriseUpdate()
  void appStore.refreshAccess()
}

const handleEnterpriseLogout = async () => {
  manualLogout = true
  closeAllWindows()
  await handleEnterpriseUpdate()
}

const handleEnterpriseUpdated = async () => {
  await handleEnterpriseUpdate()
  void appStore.refreshAccess()
}

onMounted(async () => {
  loadUserData()
  await preloadEnterpriseData()
  void checkForRemoteUpdates()

  if (typeof window !== 'undefined' && (window as any).electronUpdater) {
    const updater = (window as any).electronUpdater

    cleanupProgress = updater.onProgress((p: any) => {
      downloadPercent.value = p.percent
      transferredMb.value = (p.transferredBytes / (1024 * 1024)).toFixed(1)
      totalMb.value = (p.totalBytes / (1024 * 1024)).toFixed(1)
    })

    cleanupComplete = updater.onComplete(() => {
      isDownloading.value = false
      isReadyToInstall.value = true
      downloadPercent.value = 100
      addLog('success', 'Обновление загружено и готово к установке!')
    })

    cleanupError = updater.onError((err: string) => {
      isDownloading.value = false
      addLog('error', `Сбой скачивания: ${err}`)
    })
  }

  window.addEventListener('keydown', handleGlobalKeydown)
  window.addEventListener('storage', handleStorageChange)
  window.addEventListener('enterprise-login', handleEnterpriseLogin)
  window.addEventListener('enterprise-logout', handleEnterpriseLogout)
  window.addEventListener('enterprise-updated', handleEnterpriseUpdated)
})

onUnmounted(() => {
  if (cleanupProgress) cleanupProgress()
  if (cleanupComplete) cleanupComplete()
  if (cleanupError) cleanupError()

  window.removeEventListener('keydown', handleGlobalKeydown)
  window.removeEventListener('storage', handleStorageChange)
  window.removeEventListener('enterprise-login', handleEnterpriseLogin)
  window.removeEventListener('enterprise-logout', handleEnterpriseLogout)
  window.removeEventListener('enterprise-updated', handleEnterpriseUpdated)
})

function deleteUser() {
  manualLogout = true
  closeAllWindows()
  appStore.clearSession()
  if (import.meta.client) {
    window.dispatchEvent(new Event('enterprise-logout'))
  }
  router.push('/')
}
</script>

<template>
  <MoloGuard :allowedRoles="['Администратор', 'Управляющий', 'Бухгалтер', 'Программист', 'Сотрудник', 'Наблюдатель', 'Пользователь']">
    <div class="enterprise-shell" @contextmenu="onShellContextMenu">
      <!-- Чистый архитектурный фон рабочего стола -->
      <div class="desktop-backdrop" aria-hidden="true">
        <div class="ambient-mesh"></div>
        <div class="dot-grid"></div>
        <img :src="logo" class="watermark-logo" alt="" />
      </div>

      <!-- Уведомления (разведены с плашкой версии) -->
      <div class="notifications-wrapper">
        <LayoutMoloNotice
            v-for="(notification, index) in notifications"
            :key="notification.id"
            :notice_type="notification.type"
            :notice_title="notification.title"
            :notice_text="notification.text"
            :index="index"
            :total="notifications.length"
            @close="removeNotification(notification.id)"
        />
      </div>

      <LayoutMoloLogger />

      <!-- Экран загрузки -->
      <div v-if="isLoading" class="loading-state">
        <div class="loading-card">
          <div class="loading-spinner"></div>
          <div class="loading-meta">
            <span class="loading-title">MoloFlow OS</span>
            <span class="loading-text">Инициализация рабочего пространства...</span>
          </div>
        </div>
      </div>

      <!-- Основной слой ОС -->
      <div v-else class="os-layout">
        <!-- Компактная верхняя панель в стиле macOS / Linear -->
        <header class="os-topbar">
          <!-- Левая часть: Бренд + Текущее предприятие -->
          <div class="topbar-left">
            <UIMoloButton class="small transparent">
              <img :src="logo" class="brand-icon" alt="MoloFlow" />
              <span class="brand-name">MF</span>
            </UIMoloButton>

            <span class="topbar-divider">/</span>

            <div class="enterprise-badge" :title="enterpriseName || 'Предприятие'">
              <span class="enterprise-name">{{ enterpriseName || 'Загрузка...' }}</span>
            </div>
          </div>

          <!-- Центр: Быстрый командный центр (убийца меню 1С) -->
          <div class="topbar-center">
            <UIMoloButton
                type="button"
                class="command-trigger small"
                title="Быстрый поиск и команды (Ctrl + K)"
                @click="openCommandBar"
            >
              <span class="cmd-placeholder">Поиск документов, справочников, модулей...</span>
              <kbd class="cmd-kbd">Ctrl K</kbd>
            </UIMoloButton>
          </div>

          <!-- Правая часть: Статус, Профиль, Выход -->
          <div class="topbar-right">
            <LayoutMoloOfflineStatus />
            <div class="btn-group">
              <UIMoloButton
                  type="button"
                  class="user-pill"
                  title="Настройки и кастомизация"
                  @click="openSettings"
              >
              <span class="user-avatar">
                {{ name?.charAt(0)?.toUpperCase() || 'U' }}
              </span>
                <span class="user-meta">
                <span class="user-name">{{ name }}</span>
                <span class="user-role">{{ role }}</span>
              </span>
              </UIMoloButton>

              <UIMoloButton
                  type="button"
                  class="close"
                  title="Выйти из предприятия"
                  @click="deleteUser"
              >
                <UIMoloSticker name="arrow" size="16"/>
              </UIMoloButton>
            </div>

          </div>
        </header>

        <!-- Полноэкранная рабочая зона (Canvas) -->
        <main
            class="workspace"
            @dragover.prevent
            @drop="onWorkspaceDrop"
        >
          <DekstopMoloPinnedLayer />

          <section class="workspace-controls">
            <MoloMenu
                :role="role"
                @open-window="openWindow"
            />
            <LayoutMoloToolbar />
          </section>
        </main>

        <!-- Глобальный поиск и командная палитра Ctrl+K -->
        <CommandPalette />

        <!-- Глобальное контекстное меню (ПКМ) -->
        <UIMoloContextMenu />

        <!-- Оконный менеджер -->
        <WindowWindowsManager
            :windows="windows"
            @close="closeWindow"
            @focus="focusWindow"
            @minimize="minimizeWindow"
            @move="moveWindow"
            @resize="resizeWindow"
            @maximize="maximizeWindow"
            @snap="snapWindow"
            @open-window="openWindow"
        />
      </div>

      <!-- Минималистичная статус-плашка снизу справа -->
      <div class="version-pill">
        <span v-if="openWindowsCount > 0" class="windows-counter">
          Окон: {{ openWindowsCount }}
        </span>
        <span v-if="openWindowsCount > 0" class="pill-sep">·</span>
        <span class="version-dot"></span>
        <span>{{ appVersion }}</span>
      </div>

      <!-- Тост обновления в стиле Liquid Glass -->
      <transition name="glass-rise">
        <div v-if="hasNewUpdate" class="update-toast">
          <div class="toast-inner">
            <div class="toast-row">
              <div class="toast-info">
                <span class="toast-badge">Update</span>
                <div class="toast-copy">
                  <strong>MoloFlow {{ latestRemoteVersion }}</strong>
                  <span v-if="!isDownloading && !isReadyToInstall">
                    {{ updateNotes || 'Доступно обновление с GitHub' }}
                  </span>
                  <span v-else-if="isDownloading">
                    Загрузка: {{ transferredMb }} / {{ totalMb }} МБ ({{ downloadPercent }}%)
                  </span>
                  <span v-else-if="isReadyToInstall" class="ready-text">
                    Готово к установке
                  </span>
                </div>
              </div>

              <div class="toast-actions">
                <UIMoloButton
                    v-if="!isDownloading && !isReadyToInstall"
                    class="confirm small"
                    @click="startDirectDownload"
                >
                  Обновить
                </UIMoloButton>

                <UIMoloButton
                    v-else-if="isReadyToInstall"
                    class="confirm small ready-btn"
                    @click="applyUpdate"
                >
                  Перезапустить
                </UIMoloButton>

                <button
                    v-if="!isDownloading"
                    type="button"
                    class="toast-close"
                    title="Скрыть"
                    @click="hasNewUpdate = false"
                >
                  ✕
                </button>
              </div>
            </div>

            <div v-if="isDownloading || isReadyToInstall" class="progress-track">
              <div class="progress-fill" :style="{ width: `${downloadPercent}%` }"></div>
            </div>
          </div>
        </div>
      </transition>
    </div>
  </MoloGuard>
</template>

<style scoped>
/* ==========================================================================
   ОБОЛОЧКА WEB-OS
   ========================================================================== */
.enterprise-shell {
  position: relative;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  background-color: #07090f;
  color: #f1f5f9;
  user-select: none;
}

/* ==========================================================================
   АРХИТЕКТУРНЫЙ ФОН (БЕЗ ТЯЖЁЛЫХ АНИМАЦИЙ)
   ========================================================================== */
.desktop-backdrop {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 0;
}

.ambient-mesh {
  position: absolute;
  inset: 0;
  background:
      radial-gradient(ellipse 60% 45% at 12% 0%, rgba(56, 189, 248, 0.11), transparent 65%),
      radial-gradient(ellipse 50% 45% at 88% 100%, rgba(99, 102, 241, 0.1), transparent 65%),
      radial-gradient(circle at 50% 50%, rgba(15, 23, 42, 0.4), #07090f 85%);
}


.watermark-logo {
  position: absolute;
  top: 52%;
  left: 50%;
  width: min(26vw, 320px);
  transform: translate(-50%, -50%);
  opacity: 0.028;
  filter: grayscale(1);
}

/* ==========================================================================
   ОСНОВНОЙ ЛЭЙАУТ И КОМПАКТНЫЙ ТОПБАР (52px)
   ========================================================================== */
.os-layout {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
}

.os-topbar {
  height: 52px;
  padding: 0 16px;
  display: grid;
  grid-template-columns: 1fr minmax(240px, 440px) 1fr;
  align-items: center;
  gap: 16px;
  flex-shrink: 0;

  background: rgba(11, 15, 25, 0.62);
  backdrop-filter: blur(24px) saturate(180%);
  -webkit-backdrop-filter: blur(24px) saturate(180%);
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  box-shadow: inset 0 -1px 0 rgba(255, 255, 255, 0.03);
  z-index: 50;
}

/* Левая секция: Бренд и Предприятие */
.topbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}


.brand-icon {
  width: 18px;
  height: 18px;
  border-radius: 4px;
}

.brand-name {
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: #ffffff;
}

.topbar-divider {
  color: rgba(255, 255, 255, 0.18);
  font-size: 15px;
  font-weight: 300;
}

.enterprise-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.enterprise-name {
  font-size: 13.5px;
  font-weight: 600;
  color: rgba(248, 250, 252, 0.92);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Центр: Триггер Command Bar (Ctrl+K) */
.topbar-center {
  display: flex;
  justify-content: space-between;
}

.command-trigger {
  width: 100%;
  height: 34px;
  padding: 0 10px 0 12px;
  display: flex;
  align-items: center;
  justify-content: space-evenly;
  gap: 9px;
  border-radius: 9px;
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
  transition: background 0.2s ease, border-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease;
}

.command-trigger:hover {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(56, 189, 248, 0.4);
  color: rgba(255, 255, 255, 0.85);
  box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.16),
      0 0 16px rgba(56, 189, 248, 0.12);
}

.cmd-icon {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  opacity: 0.75;
}

.cmd-placeholder {
  flex: 1;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cmd-kbd {
  padding: 2px 6px;
  border-radius: 5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  color: rgba(255, 255, 255, 0.65);
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid rgba(255, 255, 255, 0.12);
  flex-shrink: 0;
}

/* Правая секция: Статус, Профиль, Выход */
.topbar-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
}

.user-pill {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  padding: 3px 11px 3px 4px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.08);
  cursor: pointer;
  font-family: inherit;
  transition: background 0.2s ease, border-color 0.2s ease;
}

.user-pill:hover {
  background: rgba(255, 255, 255, 0.09);
  border-color: rgba(255, 255, 255, 0.2);
}

.user-avatar {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12.5px;
  font-weight: 700;
  color: #ffffff;
  background: linear-gradient(135deg, #0ea5e9, #6366f1);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35);
}

.user-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  line-height: 1.15;
}

.user-name {
  font-size: 12.5px;
  font-weight: 600;
  color: #f8fafc;
}

.user-role {
  font-size: 10.5px;
  color: #38bdf8;
  opacity: 0.9;
}

/* ==========================================================================
   РАБОЧАЯ ЗОНА
   ========================================================================== */
.workspace {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.workspace-controls {
  position: relative;
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  padding: 12px 16px;
  pointer-events: none;
}

.workspace-controls > * {
  pointer-events: auto;
}

/* ==========================================================================
   ЗАГРУЗКА
   ========================================================================== */
.loading-state {
  position: relative;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100vh;
}

.loading-card {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 20px 26px;
  border-radius: 16px;
  background: rgba(15, 20, 32, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.2);
  backdrop-filter: blur(24px) saturate(180%);
}

.loading-spinner {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 2.5px solid rgba(56, 189, 248, 0.18);
  border-top-color: #38bdf8;
  animation: spin 0.75s linear infinite;
}

.loading-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.loading-title {
  font-size: 14px;
  font-weight: 700;
  color: #ffffff;
}

.loading-text {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.55);
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

/* ==========================================================================
   УВЕДОМЛЕНИЯ И ПЛАШКА ВЕРСИИ (РАЗВЕДЕНЫ ПО ВЫСОТЕ)
   ========================================================================== */
.notifications-wrapper {
  position: fixed;
  right: 16px;
  bottom: 44px;
  display: flex;
  flex-direction: column-reverse;
  gap: 8px;
  z-index: 1000;
  pointer-events: none;
}

.notifications-wrapper > * {
  pointer-events: auto;
}

.version-pill {
  position: fixed;
  right: 16px;
  bottom: 10px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  color: rgba(255, 255, 255, 0.42);
  background: rgba(15, 20, 32, 0.55);
  border: 1px solid rgba(255, 255, 255, 0.08);
  backdrop-filter: blur(12px);
  pointer-events: none;
  z-index: 900;
}

.windows-counter {
  color: rgba(255, 255, 255, 0.6);
}

.pill-sep {
  opacity: 0.35;
}

.version-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #38bdf8;
  opacity: 0.75;
}

/* ==========================================================================
   ТОСТ ОБНОВЛЕНИЯ (LIQUID GLASS)
   ========================================================================== */
.update-toast {
  position: fixed;
  right: 16px;
  bottom: 44px;
  width: min(410px, calc(100vw - 32px));
  border-radius: 14px;
  background: rgba(14, 19, 30, 0.78);
  border: 1px solid rgba(56, 189, 248, 0.35);
  box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.25),
      0 12px 32px rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(28px) saturate(190%);
  -webkit-backdrop-filter: blur(28px) saturate(190%);
  z-index: 9999;
  overflow: hidden;
}

.toast-inner {
  padding: 13px 15px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.toast-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.toast-info {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.toast-badge {
  padding: 3px 7px;
  border-radius: 6px;
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #7dd3fc;
  background: rgba(56, 189, 248, 0.14);
  border: 1px solid rgba(56, 189, 248, 0.3);
  flex-shrink: 0;
}

.toast-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.toast-copy strong {
  font-size: 13px;
  color: #ffffff;
}

.toast-copy span {
  font-size: 11.5px;
  color: rgba(255, 255, 255, 0.68);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ready-text {
  color: #34d399 !important;
  font-weight: 600;
}

.toast-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.ready-btn {
  --btn-glass-bg: linear-gradient(180deg, rgba(16, 185, 129, 0.38) 0%, rgba(5, 150, 105, 0.25) 100%) !important;
  --btn-glass-border: rgba(52, 211, 153, 0.55) !important;
}

.toast-close {
  width: 24px;
  height: 24px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: rgba(255, 255, 255, 0.45);
  font-size: 13px;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.toast-close:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #ffffff;
}

.progress-track {
  width: 100%;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #38bdf8, #818cf8);
  transition: width 0.2s ease;
}

.glass-rise-enter-active,
.glass-rise-leave-active {
  transition: opacity 0.25s ease, transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
}

.glass-rise-enter-from,
.glass-rise-leave-to {
  opacity: 0;
  transform: translateY(10px) scale(0.98);
}

/* Адаптив для узких экранов */
@media (max-width: 820px) {
  .os-topbar {
    grid-template-columns: auto 1fr auto;
  }
  .cmd-placeholder,
  .user-meta {
    display: none;
  }
  .command-trigger {
    width: auto;
    padding: 0 10px;
  }
}
</style>