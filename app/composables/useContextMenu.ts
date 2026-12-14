import { reactive } from 'vue'

export interface ContextMenuItem {
  label?: string
  shortcut?: string
  danger?: boolean
  disabled?: boolean
  divider?: boolean
  sticker?: string
  action?: () => void
}

const state = reactive({
  visible: false,
  x: 0,
  y: 0,
  items: [] as ContextMenuItem[],
})

export const IGNORED_CONTEXT_MENU_SELECTOR = [
  'input',
  'textarea',
  '[contenteditable="true"]',
  '.molo-sheet-root',           // Univer таблицы
  '[class*="univer-"]',         // порталы/попапы Univer
  '.monaco-editor',             // редактор кода Monaco
  '.ProseMirror',               // редактор документов TipTap
  'webview',                    // встроенный браузер
  '[data-native-contextmenu]',  // явный флаг «оставить нативное меню»
  '[data-custom-contextmenu]',  // явный флаг «здесь своё меню»
].join(', ')

export function shouldIgnoreContextMenu(event: MouseEvent): boolean {
  // Если компонент или сторонняя библиотека уже обработали ПКМ (вызвали preventDefault) — не перебиваем
  if (event.defaultPrevented) return true

  const target = event.target as HTMLElement | null
  if (target?.closest(IGNORED_CONTEXT_MENU_SELECTOR)) return true

  return false
}

export function useContextMenu() {
  const close = () => {
    state.visible = false
  }

  const open = (event: MouseEvent, items: ContextMenuItem[]) => {
    if (shouldIgnoreContextMenu(event)) {
      close()
      return
    }

    event.preventDefault()
    event.stopPropagation()

    state.x = event.clientX
    state.y = event.clientY
    state.items = items
    state.visible = true
  }

  return { state, open, close }
}
