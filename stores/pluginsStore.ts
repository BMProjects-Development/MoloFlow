// stores/pluginsStore.ts
import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import { useAppStore } from './appStore'
import { useMoloDb } from '~/composables/useMoloDb'
import { buildAuthHeaders } from '~~/server/utils/auth/authContext'
import type { EnterprisePlugin, PluginSlot } from '~~/types/plugins'

export const usePluginsStore = defineStore('plugins', () => {
  const appStore = useAppStore()

  const plugins = ref<EnterprisePlugin[]>([])
  const loading = ref(false)
  const loaded = ref(false)
  const loadedEnterpriseId = ref<string>('')
  const dbReady = ref(false)

  const getEntId = () => {
    return String(appStore.enterpriseId || appStore.enterpriseData?._id || appStore.getEnterpriseId?.() || '')
  }

  const currentEnterpriseId = computed(() => getEntId())

  const resetPlugins = () => {
    plugins.value = []
    loaded.value = false
    loadedEnterpriseId.value = ''
  }

  const activePlugins = computed(() => {
    const entId = currentEnterpriseId.value
    if (!entId) return []
    return plugins.value.filter((p) => p.isEnabled && p.enterpriseId === entId)
  })

  const matchesTargetWindow = (target: string, windowKey: string, windowData?: any): boolean => {
    if (!target) return false
    if (target === 'all' || target === windowKey) return true
    if (target.startsWith('module:')) {
      const targetModId = target.slice('module:'.length)
      if (!targetModId) return false
      return (
        windowKey === targetModId ||
        windowKey === `module_${targetModId}` ||
        String(windowData?._id || '') === targetModId ||
        String(windowData?.moduleId || '') === targetModId
      )
    }
    return false
  }

  const pluginsForWindow = (windowKey: string, windowData?: any) => {
    return activePlugins.value.filter((p) => matchesTargetWindow(p.targetWindow, windowKey, windowData))
  }

  const pluginsForSlot = (windowKey: string, slot: PluginSlot, windowData?: any) => {
    return activePlugins.value.filter(
      (p) => matchesTargetWindow(p.targetWindow, windowKey, windowData) && (p.slot === slot || normalizeSlot(p.slot) === slot)
    )
  }

  function normalizeSlot(slot: string): PluginSlot {
    if (slot === 'table-toolbar' || slot === 'header-actions') return 'top-bar'
    if (slot === 'floating') return 'floating-bottom-right'
    return slot as PluginSlot
  }

  const getAuthHeaders = (): Record<string, string> => {
    return buildAuthHeaders(appStore.currentUser?._id)
  }

  const loadPlugins = async (enterpriseId?: string, force = false) => {
    const entId = String(enterpriseId || getEntId() || '')
    if (!entId) {
      resetPlugins()
      return
    }
    if (loaded.value && loadedEnterpriseId.value === entId && !force) return

    // Сразу очищаем плагины предыдущего предприятия при смене предприятия
    if (loadedEnterpriseId.value && loadedEnterpriseId.value !== entId) {
      plugins.value = []
      loaded.value = false
      loadedEnterpriseId.value = ''
    }

    loading.value = true
    try {
      let items: any[] = []
      try {
        if (String(appStore.enterpriseId || '') === entId) {
          // Загружаем через MoloDB: база 'company' («Данные предприятия»), коллекция 'plugins'
          const db = useMoloDb('company')
          const res = await db.collection('plugins').find({})
          items = Array.isArray(res?.items) ? res.items : (Array.isArray(res) ? res : [])
        } else {
          const res: any = await $fetch(`/api/enterprises/${entId}/plugins`, {
            headers: getAuthHeaders()
          })
          items = res?.plugins || []
        }
      } catch (dbErr) {
        // Прямой запрос к API плагинов
        const res: any = await $fetch(`/api/enterprises/${entId}/plugins`, {
          headers: getAuthHeaders()
        })
        items = res?.plugins || []
      }

      // Защита от гонки: если пользователь уже переключился в другое предприятие — отбрасываем старый ответ
      const activeEntId = getEntId()
      if (activeEntId && activeEntId !== entId) return

      plugins.value = items.map((it: any) => ({
        _id: it._id || it.id,
        enterpriseId: entId,
        name: it.name || it.title || `plugin_${it._id}`,
        title: it.title || it.name || 'Плагин',
        description: it.description || '',
        sticker: it.sticker || 'puzzle',
        targetWindow: it.targetWindow || 'directory',
        slot: it.slot || 'top-bar',
        anchorComponent: it.anchorComponent || (it.slot === 'top-bar' ? 'btn-group' : (it.slot || 'btn-group')),
        format: it.format || 'vue',
        code: it.code || '',
        files: Array.isArray(it.files) ? it.files : [],
        dependencies: it.dependencies || {},
        isEnabled: it.isEnabled !== false,
        version: it.version || 1,
        config: it.config || {},
        createdAt: it.createdAt,
        updatedAt: it.updatedAt
      }))
      loadedEnterpriseId.value = entId
      loaded.value = true
    } catch (e) {
      console.error('[PluginsStore] Ошибка загрузки плагинов предприятия:', e)
    } finally {
      loading.value = false
    }
  }

  // Автоматический сброс и перезагрузка плагинов при смене предприятия или выходе из сессии
  watch(currentEnterpriseId, (newEntId, oldEntId) => {
    if (newEntId === oldEntId) return
    resetPlugins()
    if (newEntId) {
      void loadPlugins(newEntId, true)
    }
  })

  const savePlugin = async (plugin: Partial<EnterprisePlugin>) => {
    const entId = getEntId()
    if (!entId) throw new Error('Предприятие не выбрано')

    const rawName = String(plugin.name || plugin.title || `plugin_${Date.now()}`)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_')

    const payload = {
      name: rawName,
      title: plugin.title || plugin.name || rawName,
      description: plugin.description || '',
      sticker: plugin.sticker || 'puzzle',
      targetWindow: plugin.targetWindow || 'directory',
      slot: plugin.slot || 'top-bar',
      anchorComponent: plugin.anchorComponent || (plugin.slot === 'top-bar' ? 'btn-group' : (plugin.slot || 'btn-group')),
      format: plugin.format || 'vue',
      code: plugin.code || '',
      files: Array.isArray(plugin.files) ? plugin.files : [],
      dependencies: plugin.dependencies || {},
      isEnabled: plugin.isEnabled !== false,
      version: typeof plugin.version === 'number' ? plugin.version : 1,
      config: plugin.config || {}
    }

    try {
      // Сохраняем напрямую в MoloDB (база 'company' -> коллекция 'plugins')
      const db = useMoloDb('company')
      const col = db.collection('plugins')
      if (plugin._id) {
        await col.update(plugin._id, payload)
      } else {
        await col.insert(payload)
      }
    } catch (moloErr) {
      // Fallback на REST эндпоинт
      if (plugin._id) {
        await $fetch(`/api/enterprises/${entId}/plugins/${plugin._id}`, {
          method: 'PUT',
          body: payload,
          headers: getAuthHeaders()
        })
      } else {
        await $fetch(`/api/enterprises/${entId}/plugins`, {
          method: 'POST',
          body: payload,
          headers: getAuthHeaders()
        })
      }
    }

    await loadPlugins(entId, true)
  }

  const togglePlugin = async (idOrName: string, isEnabled: boolean) => {
    const entId = getEntId()
    if (!entId) return
    const target = plugins.value.find((p) => p._id === idOrName || p.name === idOrName)
    if (!target) return
    target.isEnabled = isEnabled

    try {
      const db = useMoloDb('company')
      await db.collection('plugins').update(target._id || target.name, { isEnabled })
    } catch (e) {
      await $fetch(`/api/enterprises/${entId}/plugins/${target._id || target.name}`, {
        method: 'PUT',
        body: { isEnabled },
        headers: getAuthHeaders()
      })
    }
    await loadPlugins(entId, true)
  }

  const deletePlugin = async (idOrName: string) => {
    const entId = getEntId()
    if (!entId) return
    const target = plugins.value.find((p) => p._id === idOrName || p.name === idOrName)
    const idToDelete = target?._id || idOrName

    try {
      const db = useMoloDb('company')
      await db.collection('plugins').delete(idToDelete)
    } catch (e) {
      await $fetch(`/api/enterprises/${entId}/plugins/${idToDelete}`, {
        method: 'DELETE',
        headers: getAuthHeaders()
      })
    }
    plugins.value = plugins.value.filter((p) => p._id !== idToDelete && p.name !== idOrName)
  }

  return {
    plugins,
    loading,
    loaded,
    loadedEnterpriseId,
    activePlugins,
    pluginsForWindow,
    pluginsForSlot,
    resetPlugins,
    loadPlugins,
    savePlugin,
    togglePlugin,
    deletePlugin
  }
})

export { PLUGIN_TEMPLATES } from '~/utils/plugins/templates'
