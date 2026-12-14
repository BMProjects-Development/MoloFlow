import type { ContextMenuItem } from '~/composables/useContextMenu'

export interface ContextMenuContext {
  /** Ключ окна под курсором ('directory', 'workspace', ...) или 'desktop' */
  zone: string
  /** ID конкретного окна под курсором (если кликнули внутри окна) */
  windowId: string | null
  /** Кол-во открытых окон */
  openWindowsCount: number
  /** Базовые действия оболочки */
  openWindow: (key: string, data?: any) => void
  closeWindow: (id: string) => void
  minimizeWindow: (id: string) => void
  closeAllWindows: () => void
  openCommandBar: () => void
}

export type ContextMenuBuilder = (ctx: ContextMenuContext) => ContextMenuItem[]

/**
 * Словарь контекстных меню по зонам/окнам.
 * Ключи окон совпадают с SYSTEM_WINDOWS ('directory', 'workspace', 'molodb', 'modules', 'plugins', ...).
 * Чтобы добавить своё меню для любого окна — просто допиши новый ключ сюда.
 */
export const CONTEXT_MENUS: Record<string, ContextMenuBuilder> = {
  // 1. Обычный рабочий стол (клик мимо окон)
  desktop: (ctx) => [
    { label: 'Поиск и команды', shortcut: 'Ctrl K', sticker: 'search', action: ctx.openCommandBar },
    { label: 'Настройки рабочего стола', sticker: 'palette', action: () => ctx.openWindow('customisation') },
    { divider: true },
    {
      label: 'Закрыть все окна',
      danger: true,
      disabled: ctx.openWindowsCount === 0,
      sticker: 'close',
      action: ctx.closeAllWindows,
    },
  ],

  // 2. Окно «Справочники»
  directory: (ctx) => [
    { label: 'Открыть пространство', sticker: 'folder', action: () => ctx.openWindow('workspace') },
    { label: 'Поиск и команды', shortcut: 'Ctrl K', sticker: 'search', action: ctx.openCommandBar },
    { divider: true },
    {
      label: 'Свернуть окно',
      disabled: !ctx.windowId,
      action: () => ctx.windowId && ctx.minimizeWindow(ctx.windowId),
      sticker: 'minus'
    },
    {
      label: 'Закрыть справочники',
      danger: true,
      disabled: !ctx.windowId,
      sticker: 'close',
      action: () => ctx.windowId && ctx.closeWindow(ctx.windowId),
    },
  ],

  // 3. Окно «Пространство»
  workspace: (ctx) => [
    { label: 'Открыть справочники', sticker: 'database', action: () => ctx.openWindow('directory') },
    { label: 'Поиск и команды', shortcut: 'Ctrl K', sticker: 'search', action: ctx.openCommandBar },
    { divider: true },
    {
      label: 'Свернуть окно',
      disabled: !ctx.windowId,
      action: () => ctx.windowId && ctx.minimizeWindow(ctx.windowId),
      sticker: 'minus'

    },
    {
      label: 'Закрыть пространство',
      danger: true,
      disabled: !ctx.windowId,
      sticker: 'close',
      action: () => ctx.windowId && ctx.closeWindow(ctx.windowId),
    },
  ],

  // Запасное меню для остальных окон, для которых ещё не завели отдельный ключ
  default: (ctx) => [
    { label: 'Поиск и команды', shortcut: 'Ctrl K', sticker: 'search', action: ctx.openCommandBar },
    { divider: true },
    {
      label: 'Свернуть окно',
      disabled: !ctx.windowId,
      action: () => ctx.windowId && ctx.minimizeWindow(ctx.windowId),
      sticker: 'minus'

    },
    {
      label: 'Закрыть окно',
      danger: true,
      disabled: !ctx.windowId,
      sticker: 'close',
      action: () => ctx.windowId && ctx.closeWindow(ctx.windowId),
    },
  ],
}

export function resolveContextMenuItems(ctx: ContextMenuContext): ContextMenuItem[] {
  const builder = CONTEXT_MENUS[ctx.zone] ?? CONTEXT_MENUS.default
  return builder ? builder(ctx) : []
}
