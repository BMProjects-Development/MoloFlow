// app/utils/office/wordExtensions.ts
import { Extension, Node as TiptapNode, mergeAttributes } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import Image from '@tiptap/extension-image'
import { Table, TableCell, TableHeader } from '@tiptap/extension-table'

/* ───────────────────────── Таблица со стилями и режимами ширины ───────────────────────── */
export type WordTableStyle = 'classic' | 'zebra' | 'accent' | 'borderless'
export type WordTableLayoutMode = 'fixed' | 'auto'
export type WordTableWidth = '100%' | '85%' | '75%' | '50%' | 'auto'
export type WordTableAlign = 'left' | 'center' | 'right'

export const CustomTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      tableStyle: {
        default: 'classic',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-table-style') || 'classic',
        renderHTML: (attrs: Record<string, any>) => {
          const style = attrs.tableStyle || 'classic'
          return {
            'data-table-style': style,
            class: `molo-tbl-${style}`,
          }
        },
      },
      tableLayout: {
        default: 'fixed',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-table-layout') || 'fixed',
        renderHTML: (attrs: Record<string, any>) => ({
          'data-table-layout': attrs.tableLayout || 'fixed',
        }),
      },
      tableWidth: {
        default: '100%',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-table-width') || '100%',
        renderHTML: (attrs: Record<string, any>) => {
          const w = attrs.tableWidth || '100%'
          return {
            'data-table-width': w,
          }
        },
      },
      tableAlign: {
        default: 'left',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-table-align') || 'left',
        renderHTML: (attrs: Record<string, any>) => ({
          'data-table-align': attrs.tableAlign || 'left',
        }),
      },
    }
  },
})

export const CustomTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      backgroundColor: {
        default: null,
        parseHTML: (el: HTMLElement) => el.style.backgroundColor || null,
        renderHTML: (attrs: Record<string, any>) =>
          attrs.backgroundColor ? { style: `background-color: ${attrs.backgroundColor}` } : {},
      },
      verticalAlign: {
        default: null,
        parseHTML: (el: HTMLElement) => el.style.verticalAlign || null,
        renderHTML: (attrs: Record<string, any>) =>
          attrs.verticalAlign ? { style: `vertical-align: ${attrs.verticalAlign}` } : {},
      },
    }
  },
})

export const CustomTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      backgroundColor: {
        default: null,
        parseHTML: (el: HTMLElement) => el.style.backgroundColor || null,
        renderHTML: (attrs: Record<string, any>) =>
          attrs.backgroundColor ? { style: `background-color: ${attrs.backgroundColor}` } : {},
      },
      verticalAlign: {
        default: null,
        parseHTML: (el: HTMLElement) => el.style.verticalAlign || null,
        renderHTML: (attrs: Record<string, any>) =>
          attrs.verticalAlign ? { style: `vertical-align: ${attrs.verticalAlign}` } : {},
      },
    }
  },
})

/* ───────────────────────── Изображение с размером и выравниванием ───────────────────────── */
export const CustomImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: '100%',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-width') || el.style.width || '100%',
        renderHTML: (attrs: Record<string, any>) => {
          const w = attrs.width || '100%'
          return { 'data-width': w }
        },
      },
      align: {
        default: 'center',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-align') || 'center',
        renderHTML: (attrs: Record<string, any>) => {
          const align = attrs.align || 'center'
          const w = attrs.width || '100%'
          const margin =
            align === 'left'
              ? '6px auto 6px 0'
              : align === 'right'
                ? '6px 0 6px auto'
                : '6px auto'
          return {
            'data-align': align,
            style: `display: block; width: ${w}; max-width: 100%; height: auto; margin: ${margin};`,
          }
        },
      },
    }
  },
})

/* ───────────────────────── Размер шрифта ───────────────────────── */
export const FontSize = Extension.create({
  name: 'fontSize',
  addOptions() {
    return { types: ['textStyle'] }
  },
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          fontSize: {
            default: null,
            parseHTML: (el: HTMLElement) => el.style.fontSize || null,
            renderHTML: (attrs: Record<string, any>) =>
              attrs.fontSize ? { style: `font-size: ${attrs.fontSize}` } : {},
          },
        },
      },
    ]
  },
  addCommands() {
    return {
      setFontSize:
        (size: string) =>
        ({ chain }: any) =>
          chain().setMark('textStyle', { fontSize: size }).run(),
      unsetFontSize:
        () =>
        ({ chain }: any) =>
          chain().setMark('textStyle', { fontSize: null }).removeEmptyTextStyle().run(),
    } as any
  },
})

/* ───────────────────────── Межстрочный интервал ───────────────────────── */
export const LineHeight = Extension.create({
  name: 'lineHeight',
  addOptions() {
    return { types: ['paragraph', 'heading'] }
  },
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (el: HTMLElement) => el.style.lineHeight || null,
            renderHTML: (attrs: Record<string, any>) =>
              attrs.lineHeight ? { style: `line-height: ${attrs.lineHeight}` } : {},
          },
        },
      },
    ]
  },
  addCommands() {
    return {
      setLineHeight:
        (lineHeight: string) =>
        ({ commands }: any) =>
          this.options.types.every((type: string) => commands.updateAttributes(type, { lineHeight })),
      unsetLineHeight:
        () =>
        ({ commands }: any) =>
          this.options.types.every((type: string) => commands.resetAttributes(type, 'lineHeight')),
    } as any
  },
})

/* ───────────────────────── Отступы абзаца и красная строка ───────────────────────── */
export const Indent = Extension.create({
  name: 'indent',
  addOptions() {
    return { types: ['paragraph', 'heading'], min: 0, max: 8, stepPx: 24 }
  },
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          indent: {
            default: 0,
            parseHTML: (el: HTMLElement) => {
              const px = parseInt(el.style.marginLeft || '0', 10)
              return px ? Math.round(px / this.options.stepPx) : 0
            },
            renderHTML: (attrs: Record<string, any>) =>
              attrs.indent ? { style: `margin-left: ${attrs.indent * this.options.stepPx}px` } : {},
          },
          firstLineIndent: {
            default: false,
            parseHTML: (el: HTMLElement) => Boolean(el.style.textIndent && el.style.textIndent !== '0px'),
            renderHTML: (attrs: Record<string, any>) =>
              attrs.firstLineIndent ? { style: 'text-indent: 1.25cm' } : {},
          },
        },
      },
    ]
  },
  addCommands() {
    const applyDelta =
      (delta: number) =>
      ({ tr, state, dispatch }: any) => {
        const { selection } = state
        let changed = false
        state.doc.nodesBetween(selection.from, selection.to, (node: any, pos: number) => {
          if (this.options.types.includes(node.type.name)) {
            const current = node.attrs.indent || 0
            const next = Math.min(this.options.max, Math.max(this.options.min, current + delta))
            if (next !== current) {
              tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next })
              changed = true
            }
          }
        })
        if (changed && dispatch) dispatch(tr)
        return changed
      }

    return {
      indent: () => applyDelta(1),
      outdent: () => applyDelta(-1),
      toggleFirstLineIndent:
        () =>
        ({ tr, state, dispatch }: any) => {
          const { selection } = state
          let changed = false
          state.doc.nodesBetween(selection.from, selection.to, (node: any, pos: number) => {
            if (this.options.types.includes(node.type.name)) {
              tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                firstLineIndent: !node.attrs.firstLineIndent,
              })
              changed = true
            }
          })
          if (changed && dispatch) dispatch(tr)
          return changed
        },
    } as any
  },
})

/* ───────────────────────── Выноска / Callout-блок ───────────────────────── */
export type CalloutTone = 'info' | 'warning' | 'success' | 'note'

export const CalloutBlock = TiptapNode.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      tone: {
        default: 'info',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-callout') || 'info',
        renderHTML: (attrs: Record<string, any>) => ({
          'data-callout': attrs.tone || 'info',
          class: `molo-callout molo-callout-${attrs.tone || 'info'}`,
        }),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-callout]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes), 0]
  },

  addCommands() {
    return {
      insertCallout:
        (tone: CalloutTone = 'info') =>
        ({ commands }: any) =>
          commands.insertContent({
            type: 'callout',
            attrs: { tone },
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'Важное примечание...' }],
              },
            ],
          }),
    } as any
  },
})

/* ───────────────────────── Интерактивный чек-лист (Task Item) ───────────────────────── */
export const ChecklistItem = TiptapNode.create({
  name: 'checklistItem',
  group: 'block',
  content: 'inline*',
  defining: true,

  addAttributes() {
    return {
      checked: {
        default: false,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-checked') === 'true',
        renderHTML: (attrs: Record<string, any>) => ({
          'data-checklist-item': 'true',
          'data-checked': attrs.checked ? 'true' : 'false',
          class: `molo-checklist-item${attrs.checked ? ' is-checked' : ''}`,
        }),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-checklist-item]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes), 0]
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div')
      dom.className = `molo-checklist-item${node.attrs.checked ? ' is-checked' : ''}`
      dom.setAttribute('data-checklist-item', 'true')
      dom.setAttribute('data-checked', node.attrs.checked ? 'true' : 'false')

      const cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.className = 'molo-checklist-box'
      cb.checked = Boolean(node.attrs.checked)
      cb.contentEditable = 'false'
      cb.addEventListener('mousedown', (e) => e.stopPropagation())
      cb.addEventListener('change', () => {
        if (typeof getPos === 'function') {
          const pos = getPos()
          if (typeof pos === 'number') {
            editor.view.dispatch(
              editor.state.tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                checked: cb.checked,
              })
            )
          }
        }
      })

      const contentDOM = document.createElement('div')
      contentDOM.className = 'molo-checklist-text'

      dom.appendChild(cb)
      dom.appendChild(contentDOM)

      return {
        dom,
        contentDOM,
        update(updatedNode) {
          if (updatedNode.type.name !== 'checklistItem') return false
          node = updatedNode
          const checked = Boolean(updatedNode.attrs.checked)
          cb.checked = checked
          dom.setAttribute('data-checked', checked ? 'true' : 'false')
          dom.classList.toggle('is-checked', checked)
          return true
        },
      }
    }
  },

  addCommands() {
    return {
      insertChecklistItem:
        () =>
        ({ commands }: any) =>
          commands.insertContent({
            type: 'checklistItem',
            attrs: { checked: false },
            content: [{ type: 'text', text: 'Новая задача' }],
          }),
    } as any
  },

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        if (!editor.isActive('checklistItem')) return false
        const { state } = editor
        const { $from } = state.selection
        if ($from.parent.textContent.trim() === '') {
          return editor.commands.setNode('paragraph')
        }
        return editor.commands.splitBlock()
      },
    }
  },
})

/* ───────────────────────── Принудительный разрыв страницы ───────────────────────── */
export const PageBreak = TiptapNode.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  selectable: true,

  parseHTML() {
    return [{ tag: 'div[data-page-break]' }]
  },

  renderHTML() {
    return [
      'div',
      {
        'data-page-break': 'true',
        class: 'molo-manual-pagebreak',
        contenteditable: 'false',
      },
      '─── Разрыв страницы ───',
    ]
  },

  addCommands() {
    return {
      insertPageBreak:
        () =>
        ({ commands }: any) =>
          commands.insertContent([
            { type: 'pageBreak' },
            { type: 'paragraph' },
          ]),
    } as any
  },
})

/* ───────────────────────── Поиск и замена с подсветкой совпадений ───────────────────────── */
export interface SearchMatch {
  from: number
  to: number
}

export interface SearchPluginState {
  query: string
  caseSensitive: boolean
  matches: SearchMatch[]
  activeIndex: number
  deco: DecorationSet
}

export const searchPluginKey = new PluginKey<SearchPluginState>('moloSearchHighlight')

function findAllMatches(doc: any, query: string, caseSensitive: boolean): SearchMatch[] {
  const clean = query || ''
  if (!clean) return []
  const matches: SearchMatch[] = []
  const needle = caseSensitive ? clean : clean.toLowerCase()

  doc.descendants((node: any, pos: number) => {
    if (!node.isText || !node.text) return
    const hay = caseSensitive ? node.text : node.text.toLowerCase()
    let idx = 0
    while (idx <= hay.length - needle.length) {
      const found = hay.indexOf(needle, idx)
      if (found === -1) break
      matches.push({ from: pos + found, to: pos + found + needle.length })
      idx = found + Math.max(1, needle.length)
    }
  })
  return matches
}

function buildSearchDecorations(doc: any, matches: SearchMatch[], activeIndex: number): DecorationSet {
  if (!matches.length) return DecorationSet.empty
  const decos = matches.map((m, i) =>
    Decoration.inline(m.from, m.to, {
      class: i === activeIndex ? 'molo-search-hit molo-search-hit-active' : 'molo-search-hit',
    })
  )
  return DecorationSet.create(doc, decos)
}

export const SearchHighlight = Extension.create<{
  onResultsChange?: (count: number, activeIndex: number) => void
}>({
  name: 'searchHighlight',

  addOptions() {
    return {
      onResultsChange: undefined,
    }
  },

  addProseMirrorPlugins() {
    const onResultsChange = this.options.onResultsChange

    return [
      new Plugin<SearchPluginState>({
        key: searchPluginKey,
        state: {
          init: () => ({
            query: '',
            caseSensitive: false,
            matches: [],
            activeIndex: -1,
            deco: DecorationSet.empty,
          }),
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(searchPluginKey)
            if (meta) {
              const query = meta.query ?? prev.query
              const caseSensitive = meta.caseSensitive ?? prev.caseSensitive
              const matches = findAllMatches(newState.doc, query, caseSensitive)
              let activeIndex = meta.activeIndex ?? prev.activeIndex
              if (!matches.length) activeIndex = -1
              else if (activeIndex < 0 || activeIndex >= matches.length) activeIndex = 0
              const deco = buildSearchDecorations(newState.doc, matches, activeIndex)
              onResultsChange?.(matches.length, activeIndex)
              return { query, caseSensitive, matches, activeIndex, deco }
            }
            if (tr.docChanged && prev.query) {
              const matches = findAllMatches(newState.doc, prev.query, prev.caseSensitive)
              const activeIndex = matches.length
                ? Math.min(Math.max(0, prev.activeIndex), matches.length - 1)
                : -1
              const deco = buildSearchDecorations(newState.doc, matches, activeIndex)
              onResultsChange?.(matches.length, activeIndex)
              return { ...prev, matches, activeIndex, deco }
            }
            return prev
          },
        },
        props: {
          decorations(state) {
            const st = searchPluginKey.getState(state)
            return st && st.matches.length > 0 ? st.deco : null
          },
        },
      }),
    ]
  },

  addCommands() {
    const scrollToMatch = (view: any, match?: SearchMatch) => {
      if (!match) return
      try {
        const tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, match.from, match.to))
        view.dispatch(tr.scrollIntoView())
      } catch {
        // ignore out-of-range
      }
    }

    return {
      setSearchQuery:
        (query: string, caseSensitive = false) =>
        ({ state, dispatch, view }: any) => {
          const tr = state.tr
            .setMeta(searchPluginKey, { query, caseSensitive, activeIndex: 0 })
            .setMeta('addToHistory', false)
          if (dispatch) dispatch(tr)
          const st = searchPluginKey.getState(view.state)
          if (st?.matches.length) scrollToMatch(view, st.matches[0])
          return true
        },
      nextSearchMatch:
        () =>
        ({ state, dispatch, view }: any) => {
          const st = searchPluginKey.getState(state)
          if (!st || !st.matches.length) return false
          const next = (st.activeIndex + 1) % st.matches.length
          const tr = state.tr
            .setMeta(searchPluginKey, { activeIndex: next })
            .setMeta('addToHistory', false)
          if (dispatch) dispatch(tr)
          scrollToMatch(view, st.matches[next])
          return true
        },
      prevSearchMatch:
        () =>
        ({ state, dispatch, view }: any) => {
          const st = searchPluginKey.getState(state)
          if (!st || !st.matches.length) return false
          const prev = (st.activeIndex - 1 + st.matches.length) % st.matches.length
          const tr = state.tr
            .setMeta(searchPluginKey, { activeIndex: prev })
            .setMeta('addToHistory', false)
          if (dispatch) dispatch(tr)
          scrollToMatch(view, st.matches[prev])
          return true
        },
      replaceCurrentMatch:
        (replacement: string) =>
        ({ state, dispatch }: any) => {
          const st = searchPluginKey.getState(state)
          if (!st || st.activeIndex < 0 || !st.matches[st.activeIndex]) return false
          const match = st.matches[st.activeIndex]!
          const tr = state.tr.insertText(replacement, match.from, match.to)
          if (dispatch) dispatch(tr)
          return true
        },
      replaceAllMatches:
        (replacement: string) =>
        ({ state, dispatch }: any) => {
          const st = searchPluginKey.getState(state)
          if (!st || !st.matches.length) return false
          const tr = state.tr
          for (let i = st.matches.length - 1; i >= 0; i--) {
            const m = st.matches[i]!
            tr.insertText(replacement, m.from, m.to)
          }
          if (dispatch) dispatch(tr)
          return true
        },
    } as any
  },
})
