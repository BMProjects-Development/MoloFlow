<!-- app/components/UI/MoloStickerPicker.vue -->
<script setup lang="ts">
import {computed, ref} from 'vue'
import {MOLO_STICKERS, MOLO_STICKER_CATEGORIES} from '~/utils/moloStickers'

const props = withDefaults(
    defineProps<{
      modelValue?: string
      label?: string
    }>(),
    {
      modelValue: 'puzzle',
      label: 'Иконка / стикер'
    }
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const open = ref(false)
const search = ref('')
const activeCategory = ref<string>('Все')

const currentOption = computed(() => {
  return MOLO_STICKERS.find((s) => s.name === props.modelValue) || null
})

const filteredStickers = computed(() => {
  const q = search.value.trim().toLowerCase()
  return MOLO_STICKERS.filter((s) => {
    if (activeCategory.value !== 'Все' && s.category !== activeCategory.value) return false
    if (!q) return true
    return s.name.toLowerCase().includes(q) || s.label.toLowerCase().includes(q)
  })
})

function openPicker() {
  search.value = ''
  activeCategory.value = 'Все'
  open.value = true
}

function selectSticker(name: string) {
  emit('update:modelValue', name)
  open.value = false
}
</script>

<template>
  <div class="sticker-picker-field">
    <span v-if="label" class="picker-label">{{ label }}</span>

    <UIMoloButton variant="action" type="button" class="small" @click="openPicker">
      <span class="trigger-icon-box">
        <UIMoloSticker :name="modelValue || 'puzzle'" :size="14"/>
      </span>
      <span class="trigger-text">
        <strong>{{ currentOption?.label || modelValue || 'Выбрать стикер' }}</strong>
      </span>
    </UIMoloButton>

    <UIMoloModal
        v-model="open"
        title="Выбор стикера MoloSticker"
        width="720px"
        cancel-text="Закрыть"
        @cancel="open = false"
    >
      <template #body>
        <div class="sticker-modal-body">
          <div class="sticker-search-row">
            <UIMoloInput
                v-model="search"
                compact
                placeholder="Поиск стикера по названию или ключу (например: discord, таблица, сервер)..."
            />
            <span class="sticker-count">{{ filteredStickers.length }} шт.</span>
          </div>

          <div class="sticker-categories">
            <UIMoloButton
                type="button"
                class="small"
                :class="{ active: activeCategory === 'Все' }"
                @click="activeCategory = 'Все'"
            >
              Все ({{ MOLO_STICKERS.length }})
            </UIMoloButton>
            <UIMoloButton
                v-for="cat in MOLO_STICKER_CATEGORIES"
                :key="cat"
                type="button"
                class="small"
                :class="{ confirm: activeCategory === cat }"
                @click="activeCategory = cat"
            >
              {{ cat }}
            </UIMoloButton>
          </div>

          <div v-if="filteredStickers.length" class="stickers-grid">
            <UIMoloButton
                v-for="st in filteredStickers"
                :key="st.name"
                class="sticker-tile"
                :class="{ selected: st.name === modelValue }"
                :title="`${st.label} (${st.name})`"
                @click="selectSticker(st.name)"
            >
              <UIMoloSticker :name="st.name" :size="20" :glow="st.name === modelValue"/>
              <span class="tile-label">{{ st.label }}</span>
              <span class="tile-code"> {{ st.name }} </span>
            </UIMoloButton>
          </div>
          <div v-else class="stickers-empty">
            Стикеры по запросу «{{ search }}» не найдены
          </div>
        </div>
      </template>
    </UIMoloModal>
  </div>
</template>

<style scoped>
.sticker-picker-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 100%;
}

.picker-label {
  font-size: 11px;
  color: rgba(255, 255, 255, 0.72);
}

.trigger-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
  line-height: 1.15;
}

.trigger-text strong {
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.trigger-text small {
  font-size: 10px;
  color: rgba(148, 163, 184, 0.85);
  font-family: monospace;
}

.trigger-action {
  font-size: 10.5px;
  font-weight: 600;
  color: #38bdf8;
  flex-shrink: 0;
}

.sticker-modal-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sticker-search-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.sticker-search-row > :first-child {
  flex: 1;
}

.sticker-count {
  font-size: 11px;
  color: #94a3b8;
  white-space: nowrap;
}

.sticker-categories {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.cat-pill {
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.04);
  color: #cbd5e1;
  font-size: 11px;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 999px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.cat-pill:hover {
  border-color: rgba(56, 189, 248, 0.45);
  color: #fff;
}

.cat-pill.active {
  background: rgba(56, 189, 248, 0.18);
  border-color: #38bdf8;
  color: #38bdf8;
}

.stickers-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(126px, 1fr));
  gap: 8px;
  max-height: 390px;
  overflow-y: auto;
  padding-right: 4px;
}

.sticker-tile {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 10px 6px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(255, 255, 255, 0.03);
  color: #e2e8f0;
  cursor: pointer;
  transition: all 0.14s ease;
}

.sticker-tile:hover {
  border-color: rgba(56, 189, 248, 0.5);
  background: rgba(56, 189, 248, 0.1);
  color: #fff;
}

.sticker-tile.selected {
  border-color: #38bdf8;
  color: #38bdf8;
}

.tile-label {
  font-size: 10.5px;
  line-height: 1.2;
  color: rgba(255, 255, 255, 0.86);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.tile-code {
  position: absolute;
  top: 2px;
  right: 5px;
  font-size: 9.5px;
  color: rgba(148, 163, 184, 0.8);
  font-family: monospace;
}

.stickers-empty {
  padding: 36px 12px;
  text-align: center;
  color: #94a3b8;
  font-size: 12px;
}
</style>
