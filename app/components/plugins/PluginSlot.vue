<!-- app/components/plugins/PluginSlot.vue -->
<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { usePluginsStore } from '~~/stores/pluginsStore'
import { useModuleCompiler } from '~/composables/compiler/useModuleCompiler'
import type { EnterprisePlugin, PluginSlot } from '~~/types/plugins'

const props = defineProps<{
  target: string
  slotName: PluginSlot
  context?: Record<string, any>
}>()

const pluginsStore = usePluginsStore()

interface CompiledPluginInstance {
  plugin: EnterprisePlugin
  component: any
}

const compiledPlugins = shallowRef<CompiledPluginInstance[]>([])
const loading = ref(false)

const matchingPlugins = computed(() => {
  return pluginsStore.pluginsForSlot(props.target, props.slotName)
})

const compiledCache = new Map<string, { code: string; component: any }>()

async function compileAllMatching() {
  const current = matchingPlugins.value
  if (!current.length) {
    compiledPlugins.value = []
    return
  }

  loading.value = true
  const list: CompiledPluginInstance[] = []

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
      console.warn(`[PluginSlot] Ошибка компиляции плагина "${plugin.title || plugin.name}":`, err?.message || err)
    }
  }

  compiledPlugins.value = list
  loading.value = false
}

onMounted(async () => {
  await pluginsStore.loadPlugins()
  await compileAllMatching()
})

watch(
  matchingPlugins,
  async () => {
    await compileAllMatching()
  },
  { deep: true }
)
</script>

<template>
  <div
    v-if="compiledPlugins.length"
    class="molo-plugin-slot-container"
    :class="['slot-' + slotName, 'target-' + target]"
  >
    <div
      v-for="item in compiledPlugins"
      :key="item.plugin.name"
      class="plugin-entry-wrap"
    >
      <component
        :is="item.component"
        v-bind="context"
      />
    </div>
  </div>
</template>

<style scoped>
.molo-plugin-slot-container {
  display: contents;
}

.molo-plugin-slot-container.slot-table-toolbar {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.molo-plugin-slot-container.slot-header-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.molo-plugin-slot-container.slot-item-modal-fields {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
}

.molo-plugin-slot-container.slot-item-modal-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.molo-plugin-slot-container.slot-floating {
  position: absolute;
  bottom: 16px;
  right: 16px;
  z-index: 50;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.plugin-entry-wrap {
  display: contents;
}
</style>
