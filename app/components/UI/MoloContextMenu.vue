<script setup lang="ts">
import { ref, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useContextMenu, type ContextMenuItem } from '~/composables/useContextMenu'

const { state, close } = useContextMenu()
const menuRef = ref<HTMLElement | null>(null)
const pos = ref({ x: 0, y: 0 })

watch(
  () => [state.visible, state.x, state.y] as const,
  async ([visible, x, y]) => {
    if (!visible) return
    pos.value = { x, y }
    await nextTick()

    const el = menuRef.value
    if (!el) return

    const { width, height } = el.getBoundingClientRect()
    const pad = 8
    pos.value = {
      x: Math.max(pad, Math.min(x, window.innerWidth - width - pad)),
      y: Math.max(pad, Math.min(y, window.innerHeight - height - pad)),
    }
  }
)

const runItem = (item: ContextMenuItem) => {
  if (item.disabled) return
  close()
  item.action?.()
}

const onPointerDown = (e: PointerEvent) => {
  if (state.visible && !menuRef.value?.contains(e.target as Node)) {
    close()
  }
}

const onKeyDown = (e: KeyboardEvent) => {
  if (e.key === 'Escape') close()
}

onMounted(() => {
  window.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('resize', close)
  window.addEventListener('scroll', close, true)
})

onUnmounted(() => {
  window.removeEventListener('pointerdown', onPointerDown)
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('resize', close)
  window.removeEventListener('scroll', close, true)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="molo-ctx-fade">
      <div
        v-if="state.visible"
        ref="menuRef"
        class="molo-ctx-menu"
        :style="{ left: `${pos.x}px`, top: `${pos.y}px` }"
        @contextmenu.prevent
      >
        <template v-for="(item, index) in state.items" :key="index">
          <div v-if="item.divider" class="molo-ctx-divider" />
          <UIMoloButton
            v-else
            class="transparent"
            style="justify-content: start"
            :class="{ close: item.danger }"
            :disabled="item.disabled"
            @click="runItem(item)"
          >
            <UIMoloSticker :name="item.sticker" size="14"/>
            <span class="molo-ctx-label">{{ item.label }}</span>
            <kbd v-if="item.shortcut" class="molo-ctx-shortcut">{{ item.shortcut }}</kbd>
          </UIMoloButton>
        </template>
      </div>
    </Transition>
  </Teleport>
</template>

<style>
.molo-ctx-menu {
  position: fixed;
  z-index: 99999;
  min-width: 210px;
  padding: 5px;
  border-radius: 12px;
  background: rgba(13, 18, 30, 0.86);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.18),
    0 14px 36px rgba(0, 0, 0, 0.52);
  backdrop-filter: blur(24px) saturate(180%);
  -webkit-backdrop-filter: blur(24px) saturate(180%);
  display: flex;
  flex-direction: column;
  gap: 2px;
  user-select: none;
}

.molo-ctx-item {
  width: 100%;
  padding: 7px 10px;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 12.5px;
  display: flex;
  align-items: start;
  justify-content: space-between;
  gap: 14px;
  text-align: left;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}



.molo-ctx-item:disabled {
  opacity: 0.4;
  cursor: default;
}

.molo-ctx-item.danger {
  color: #f87171;
}

.molo-ctx-item.danger:hover:not(:disabled) {
  background: rgba(248, 113, 113, 0.16);
}

.molo-ctx-label {
  white-space: nowrap;
}

.molo-ctx-shortcut {
  padding: 1px 5px;
  border-radius: 5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  color: rgba(255, 255, 255, 0.55);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.molo-ctx-divider {
  height: 1px;
  margin: 4px 6px;
  background: rgba(255, 255, 255, 0.1);
}

.molo-ctx-fade-enter-active,
.molo-ctx-fade-leave-active {
  transition: opacity 0.12s ease, transform 0.12s ease;
}

.molo-ctx-fade-enter-from,
.molo-ctx-fade-leave-to {
  opacity: 0;
  transform: scale(0.96);
}
</style>
