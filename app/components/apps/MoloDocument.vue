<!-- app/components/apps/MoloDocument.vue -->
<script lang="ts" setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { EditorContent, useEditor } from '@tiptap/vue-3'
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'
import TextAlign from '@tiptap/extension-text-align'
import { TableKit } from '@tiptap/extension-table'
import { FontFamily, TextStyle } from '@tiptap/extension-text-style'
import Color from '@tiptap/extension-color'
import Highlight from '@tiptap/extension-highlight'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import mammoth from 'mammoth'
import QRCode from 'qrcode'
import { useDirectoryInterpolator, type DirectoryLookupItem } from '~/composables/useDirectoryInterpolator'
import DirectorySuggestDropdown from '~/components/directory/DirectorySuggestDropdown.vue'
import {
  CustomTable,
  CustomTableCell,
  CustomTableHeader,
  CustomImage,
  FontSize,
  LineHeight,
  Indent,
  CalloutBlock,
  ChecklistItem,
  PageBreak,
  SearchHighlight,
  type CalloutTone,
  type WordTableStyle,
  type WordTableWidth,
  type WordTableAlign,
} from '~/utils/office/wordExtensions'
import {
  getWordTemplates,
  WORD_SIGNATURE_BLOCK_HTML,
  WORD_SPECIAL_SYMBOLS,
  type WordTemplateItem,
} from '~/utils/office/wordTemplates'
import {
  exportHtmlToDocx,
  exportHtmlToMarkdown,
  exportHtmlToStandaloneHtml,
  exportTextToTxt,
  type WordPageSetup,
} from '~/utils/office/wordExport'

const props = defineProps<{
  modelValue?: string
  fileName?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', html: string): void
  (e: 'resolve-variable', payload: { rawExpression: string; apply: (replacement: string) => void }): void
}>()

const interpolator = useDirectoryInterpolator()

/* ───────────────────────── Параметры листа и макета ───────────────────────── */
const PAGE_GAP = 24
const pageSetup = reactive<WordPageSetup>({
  orientation: 'portrait',
  marginLeftPx: 70,
  marginRightPx: 70,
  marginTopPx: 72,
  marginBottomPx: 72,
  headerText: '',
  footerText: '',
  showPageNumbers: true,
  watermarkText: '',
  pageBg: '#ffffff',
})

const pageWidth = computed(() => (pageSetup.orientation === 'landscape' ? 1123 : 794))
const pageHeight = computed(() => (pageSetup.orientation === 'landscape' ? 794 : 1123))
const contentHeight = computed(() => pageHeight.value - pageSetup.marginTopPx - pageSetup.marginBottomPx)
const cmCount = computed(() => (pageSetup.orientation === 'landscape' ? 29 : 21))
const pxPerCm = computed(() => pageWidth.value / (pageSetup.orientation === 'landscape' ? 29.7 : 21))
const rulerTicks = computed(() => Array.from({ length: cmCount.value + 1 }, (_, i) => i))

const zoom = ref(100)
const focusMode = ref(false)
const outlineOpen = ref(false)

interface OutlineHeading {
  level: number
  text: string
  pos: number
}
const outlineItems = ref<OutlineHeading[]>([])

const pageCount = ref(1)
const wordCount = ref(0)
const charCount = ref(0)
const charCountNoSpaces = ref(0)
const readingMinutes = computed(() => Math.max(1, Math.ceil(wordCount.value / 180)))

/* ───────────────────────── Вкладки ленты и попапы ───────────────────────── */
type RibbonTab = 'home' | 'insert' | 'layout' | 'templates' | 'table' | 'image'
const activeRibbonTab = ref<RibbonTab>('home')

const tablePickerOpen = ref(false)
const hoverRows = ref(1)
const hoverCols = ref(1)
const customTableRows = ref(4)
const customTableCols = ref(4)
const GRID_MAX_ROWS = 8
const GRID_MAX_COLS = 10

const symbolsOpen = ref(false)
const calloutMenuOpen = ref(false)
const caseMenuOpen = ref(false)
const exportMenuOpen = ref(false)
const linkPopupOpen = ref(false)
const linkUrlInput = ref('')
const qrPopupOpen = ref(false)
const qrTextInput = ref('')

const wordTemplates = computed<WordTemplateItem[]>(() => getWordTemplates())

/* ───────────────────────── Поиск и замена ───────────────────────── */
const isSearchOpen = ref(false)
const showReplaceRow = ref(false)
const searchQuery = ref('')
const replaceQuery = ref('')
const searchCaseSensitive = ref(false)
const searchMatchCount = ref(0)
const searchActiveIdx = ref(-1)
const searchInputEl = ref<HTMLInputElement | null>(null)

/* ───────────────────────── Формат по образцу (Format Painter) ───────────────────────── */
const formatPainterActive = ref(false)
let copiedFormat: {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  code: boolean
  color: string | null
  highlight: string | null
  fontFamily: string | null
  fontSize: string | null
} | null = null

/* ───────────────────────── Саджест справочников {@...} ───────────────────────── */
const suggestDropdownRef = ref<InstanceType<typeof DirectorySuggestDropdown> | null>(null)
const suggestVisible = ref(false)
const suggestCoords = reactive({ x: 0, y: 0 })
const suggestQuery = ref('')
const allDirectoryItems = ref<DirectoryLookupItem[]>([])
let mentionActiveRange: { from: number; to: number } | null = null

const editorRootEl = ref<HTMLElement | null>(null)
const canvasEl = ref<HTMLElement | null>(null)

onMounted(async () => {
  await interpolator.fetchDefinitions()
  allDirectoryItems.value = await interpolator.fetchAllDirectories()
  document.addEventListener('click', handleGlobalClick)
  window.addEventListener('keydown', handleWordShortcuts)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleGlobalClick)
  window.removeEventListener('keydown', handleWordShortcuts)
})

function closeAllPopups() {
  tablePickerOpen.value = false
  symbolsOpen.value = false
  calloutMenuOpen.value = false
  caseMenuOpen.value = false
  exportMenuOpen.value = false
  linkPopupOpen.value = false
  qrPopupOpen.value = false
}

function handleGlobalClick(e: MouseEvent) {
  const target = e.target as HTMLElement
  if (!target.closest('.molo-popover-host')) {
    closeAllPopups()
  }
}

function handleWordShortcuts(e: KeyboardEvent) {
  if (!editorRootEl.value || editorRootEl.value.offsetWidth === 0) return
  const active = document.activeElement
  if (active && !editorRootEl.value.contains(active)) return

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault()
    openSearch(false)
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
    e.preventDefault()
    openSearch(true)
  } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault()
    exec('insertPageBreak')
  }
}

function openSearch(withReplace: boolean) {
  isSearchOpen.value = true
  showReplaceRow.value = withReplace
  const selText = editor.value
    ? editor.value.state.doc.textBetween(editor.value.state.selection.from, editor.value.state.selection.to, ' ')
    : ''
  if (selText && selText.length < 80 && !selText.includes('\n')) {
    searchQuery.value = selText
  }
  nextTick(() => {
    searchInputEl.value?.focus()
    searchInputEl.value?.select()
    applySearch()
  })
}

function closeSearch() {
  isSearchOpen.value = false
  searchQuery.value = ''
  searchMatchCount.value = 0
  searchActiveIdx.value = -1
  ;(editor.value?.commands as any)?.setSearchQuery?.('', false)
}

function applySearch() {
  ;(editor.value?.commands as any)?.setSearchQuery?.(searchQuery.value, searchCaseSensitive.value)
}

function nextMatch() {
  ;(editor.value?.commands as any)?.nextSearchMatch?.()
}

function prevMatch() {
  ;(editor.value?.commands as any)?.prevSearchMatch?.()
}

function doReplaceOne() {
  ;(editor.value?.commands as any)?.replaceCurrentMatch?.(replaceQuery.value)
}

function doReplaceAll() {
  ;(editor.value?.commands as any)?.replaceAllMatches?.(replaceQuery.value)
}

/* ───────────────────────── Плагин перехвата {@...} в тексте ───────────────────────── */
const directoryMentionKey = new PluginKey('directoryMention')

const DirectoryMention = Extension.create({
  name: 'directoryMention',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: directoryMentionKey,
        props: {
          handleKeyDown(_view, event) {
            if (!suggestVisible.value) return false
            if (['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) {
              suggestDropdownRef.value?.handleKeyDown(event)
              return true
            }
            return false
          },
          handleTextInput(view, from, to, text) {
            if (text === '}') {
              suggestVisible.value = false
              const { state } = view
              const $from = state.doc.resolve(from)
              const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc') + text

              const match = textBefore.match(/\{@[^}]+}$/)
              if (match) {
                const rawExpr = match[0]
                const matchStart = from - (rawExpr.length - 1)
                const matchEnd = to

                emit('resolve-variable', {
                  rawExpression: rawExpr,
                  apply: (replacement: string) => {
                    const tr = view.state.tr.replaceWith(
                      matchStart,
                      matchEnd + 1,
                      view.state.schema.text(replacement)
                    )
                    view.dispatch(tr)
                  },
                })
              }
            }
            return false
          },
        },
        view() {
          return {
            update(view) {
              const { state } = view
              const { selection } = state
              if (!selection.empty) {
                suggestVisible.value = false
                return
              }

              const $pos = selection.$from
              const textBefore = $pos.parent.textBetween(0, $pos.parentOffset, undefined, '\ufffc')

              const match = textBefore.match(/\{@([^}]*)$/)
              if (match) {
                mentionActiveRange = {
                  from: $pos.start() + match.index!,
                  to: $pos.pos,
                }
                suggestQuery.value = match[1] || ''

                const coords = view.coordsAtPos($pos.pos)
                suggestCoords.x = coords.left
                suggestCoords.y = coords.bottom
                suggestVisible.value = true
              } else {
                suggestVisible.value = false
                mentionActiveRange = null
              }
            },
          }
        },
      }),
    ]
  },
})

function handleSuggestSelect(item: DirectoryLookupItem, fieldValue?: string) {
  if (!editor.value || !mentionActiveRange) return

  const { from, to } = mentionActiveRange
  const view = editor.value.view
  const textToInsert = fieldValue || item.title

  const tr = view.state.tr.replaceWith(from, to, view.state.schema.text(textToInsert))
  view.dispatch(tr)

  suggestVisible.value = false
  mentionActiveRange = null
  view.focus()
}

/* ───────────────────────── Плагин пагинации (с учётом ручных разрывов и ориентации) ───────────────────────── */
const pagerKey = new PluginKey<{ deco: DecorationSet; sig: string }>('moloPager')

const Pagination = Extension.create<{ onPages: (n: number) => void }>({
  name: 'pagination',
  addOptions() {
    return { onPages: () => {} }
  },
  addProseMirrorPlugins() {
    const onPages = this.options.onPages

    const breakEl = (height: number, bandTop: number) => () => {
      const el = document.createElement('div')
      el.className = 'molo-pb'
      el.setAttribute('contenteditable', 'false')
      el.style.height = `${height}px`
      el.style.pointerEvents = 'none'

      const band = document.createElement('div')
      band.className = 'molo-pb-band'
      band.style.top = `${bandTop}px`
      band.style.height = `${PAGE_GAP}px`
      el.appendChild(band)
      return el
    }

    const fillerEl = (height: number) => () => {
      const el = document.createElement('div')
      el.className = 'molo-pb-end'
      el.setAttribute('contenteditable', 'false')
      el.style.height = `${height}px`
      el.style.pointerEvents = 'none'
      return el
    }

    return [
      new Plugin({
        key: pagerKey,
        state: {
          init: () => ({ deco: DecorationSet.empty, sig: '' }),
          apply(tr, prev) {
            const meta = tr.getMeta(pagerKey)
            if (meta) return meta
            return tr.docChanged ? { deco: prev.deco.map(tr.mapping, tr.doc), sig: prev.sig } : prev
          },
        },
        props: {
          decorations: (state) => {
            const st = pagerKey.getState(state)
            return st && st.deco !== DecorationSet.empty ? st.deco : null
          },
        },
        view(view) {
          let raf = 0
          let debounceTimer: ReturnType<typeof setTimeout> | null = null

          const run = () => {
            raf = 0
            const dom = view.dom as HTMLElement
            if (view.isDestroyed || !dom.isConnected || dom.offsetParent === null) return

            const { doc } = view.state
            const scale = zoom.value / 100
            const contentH = contentHeight.value
            const marginVTop = pageSetup.marginTopPx
            const marginVBottom = pageSetup.marginBottomPx

            interface UnitInfo {
              offset: number
              el: HTMLElement
              isHeading: boolean
              isManualBreak: boolean
            }

            const units: UnitInfo[] = []
            doc.forEach((node, offset) => {
              const el = view.nodeDOM(offset) as HTMLElement | null
              if (el && el.nodeType === 1) {
                units.push({
                  offset,
                  el,
                  isHeading: node.type.name === 'heading',
                  isManualBreak: node.type.name === 'pageBreak',
                })
              }
            })

            if (!units.length) {
              onPages(1)
              return
            }

            let currentBudget = contentH
            let pages = 1
            const breaks: { offset: number; height: number; bandTop: number }[] = []
            let prevMarginBottom = 0

            for (let i = 0; i < units.length; i++) {
              const unit = units[i]!
              const cs = window.getComputedStyle(unit.el)
              const mt = parseFloat(cs.marginTop) || 0
              const mb = parseFloat(cs.marginBottom) || 0

              const effectiveMarginTop = i === 0 ? mt : Math.max(mt, prevMarginBottom)
              const selfHeight = unit.el.getBoundingClientRect().height / (scale || 1)
              const blockTotalHeight = Math.round(selfHeight + effectiveMarginTop)
              prevMarginBottom = mb

              if (unit.isManualBreak) {
                const remainingSpace = Math.max(0, Math.round(currentBudget - blockTotalHeight))
                const breakHeight = remainingSpace + marginVBottom + PAGE_GAP + marginVTop
                const nextUnit = units[i + 1]
                if (nextUnit) {
                  breaks.push({
                    offset: nextUnit.offset,
                    height: breakHeight,
                    bandTop: marginVBottom + remainingSpace,
                  })
                  pages++
                  currentBudget = contentH
                  prevMarginBottom = 0
                }
                continue
              }

              let requiredSpace = blockTotalHeight
              if (unit.isHeading && i < units.length - 1) {
                requiredSpace += 40
              }

              if (i > 0 && requiredSpace > currentBudget) {
                const remainingSpace = Math.max(0, Math.round(currentBudget))
                const breakHeight = remainingSpace + marginVBottom + PAGE_GAP + marginVTop

                breaks.push({
                  offset: unit.offset,
                  height: breakHeight,
                  bandTop: marginVBottom + remainingSpace,
                })

                pages++
                currentBudget = contentH - Math.round(selfHeight)
                prevMarginBottom = mb
              } else {
                currentBudget -= blockTotalHeight
              }
            }

            const filler = Math.max(0, Math.round(currentBudget))
            const sig = `${pageSetup.orientation}:${contentH}:${breaks.map(b => `${b.offset}:${b.height}`).join('|')}#${filler}#${pages}`

            if (pagerKey.getState(view.state)?.sig === sig) return

            const decos = breaks.map((b, idx) =>
              Decoration.widget(b.offset, breakEl(b.height, b.bandTop), {
                side: -1,
                key: `pb_${idx}_${b.height}`,
                ignoreSelection: true,
              })
            )

            if (filler > 0) {
              decos.push(
                Decoration.widget(doc.content.size, fillerEl(filler), {
                  side: 1,
                  key: `pf_${filler}`,
                  ignoreSelection: true,
                })
              )
            }

            const nextDeco = decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty
            view.dispatch(
              view.state.tr
                .setMeta(pagerKey, { deco: nextDeco, sig })
                .setMeta('addToHistory', false)
            )

            onPages(pages)
          }

          const schedule = () => {
            if (debounceTimer) clearTimeout(debounceTimer)
            debounceTimer = setTimeout(() => {
              debounceTimer = null
              if (!raf) raf = requestAnimationFrame(run)
            }, 140)
          }

          const ro = new ResizeObserver(schedule)
          ro.observe(view.dom)
          schedule()

          return {
            update(curView, prevState) {
              if (prevState && prevState.doc !== curView.state.doc) {
                schedule()
              }
            },
            destroy() {
              if (debounceTimer) clearTimeout(debounceTimer)
              cancelAnimationFrame(raf)
              ro.disconnect()
            },
          }
        },
      }),
    ]
  },
})

/* ───────────────────────── Линейка полей ───────────────────────── */
let dragging: 'left' | 'right' | null = null
let rulerEl: HTMLElement | null = null

function setRulerEl(el: Element | null) {
  rulerEl = el as HTMLElement | null
}
function startDrag(side: 'left' | 'right', ev: MouseEvent) {
  dragging = side
  window.addEventListener('mousemove', onDrag)
  window.addEventListener('mouseup', stopDrag)
  ev.preventDefault()
}
function onDrag(ev: MouseEvent) {
  if (!dragging || !rulerEl) return
  const rect = rulerEl.getBoundingClientRect()
  const scale = zoom.value / 100
  const x = (ev.clientX - rect.left) / (scale || 1)
  if (dragging === 'left') pageSetup.marginLeftPx = Math.round(Math.min(260, Math.max(24, x)))
  else pageSetup.marginRightPx = Math.round(Math.min(260, Math.max(24, pageWidth.value - x)))
}
function stopDrag() {
  dragging = null
  window.removeEventListener('mousemove', onDrag)
  window.removeEventListener('mouseup', stopDrag)
}

function applyMarginPreset(preset: 'normal' | 'narrow' | 'wide' | 'gost') {
  if (preset === 'normal') {
    pageSetup.marginLeftPx = 70
    pageSetup.marginRightPx = 70
    pageSetup.marginTopPx = 72
    pageSetup.marginBottomPx = 72
  } else if (preset === 'narrow') {
    pageSetup.marginLeftPx = 42
    pageSetup.marginRightPx = 42
    pageSetup.marginTopPx = 45
    pageSetup.marginBottomPx = 45
  } else if (preset === 'wide') {
    pageSetup.marginLeftPx = 110
    pageSetup.marginRightPx = 110
    pageSetup.marginTopPx = 90
    pageSetup.marginBottomPx = 90
  } else if (preset === 'gost') {
    // ГОСТ Р 7.0.97: левое 30мм, правое 15мм, верх/низ 20мм
    pageSetup.marginLeftPx = 113
    pageSetup.marginRightPx = 56
    pageSetup.marginTopPx = 75
    pageSetup.marginBottomPx = 75
  }
}

const pageStyle = computed(() => ({
  width: `${pageWidth.value}px`,
  minHeight: `${pageHeight.value}px`,
  paddingLeft: `${pageSetup.marginLeftPx}px`,
  paddingRight: `${pageSetup.marginRightPx}px`,
  paddingTop: `${pageSetup.marginTopPx}px`,
  paddingBottom: `${pageSetup.marginBottomPx}px`,
  backgroundColor: pageSetup.pageBg || '#ffffff',
  '--ml': `${pageSetup.marginLeftPx}px`,
  '--mr': `${pageSetup.marginRightPx}px`,
}))

/* ───────────────────────── Импорт / Экспорт / Печать ───────────────────────── */
async function handleExportDocx() {
  if (!editor.value) return
  exportMenuOpen.value = false
  try {
    await exportHtmlToDocx(editor.value.getHTML(), props.fileName || 'document', pageSetup)
  } catch (err) {
    console.error('Ошибка экспорта в DOCX:', err)
  }
}

function handleExportHtml() {
  if (!editor.value) return
  exportMenuOpen.value = false
  exportHtmlToStandaloneHtml(editor.value.getHTML(), props.fileName || 'document', pageSetup)
}

function handleExportMd() {
  if (!editor.value) return
  exportMenuOpen.value = false
  exportHtmlToMarkdown(editor.value.getHTML(), props.fileName || 'document')
}

function handleExportTxt() {
  if (!editor.value) return
  exportMenuOpen.value = false
  exportTextToTxt(editor.value.getText(), props.fileName || 'document')
}

function triggerFileImport() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.docx,.html,.htm,.md,.txt'
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file || !editor.value) return

    try {
      const ext = file.name.split('.').pop()?.toLowerCase() || ''
      if (ext === 'docx') {
        const arrayBuffer = await file.arrayBuffer()
        const options = {
          styleMap: ['u => u'],
          convertImage: mammoth.images.imgElement((image: any) =>
            image.read('base64').then((imageBuffer: string) => ({
              src: `data:${image.contentType};base64,${imageBuffer}`,
            }))
          ),
        }
        const result = await mammoth.convertToHtml({ arrayBuffer }, options as any)
        editor.value.commands.setContent(result.value || '<p></p>', false)
        emitNow()
      } else if (ext === 'html' || ext === 'htm') {
        const raw = await file.text()
        const parsed = new DOMParser().parseFromString(raw, 'text/html')
        editor.value.commands.setContent(parsed.body.innerHTML || '<p></p>', false)
        emitNow()
      } else {
        const text = await file.text()
        const htmlContent = text
          .split(/\r?\n\r?\n/)
          .map((block) => {
            const trimmed = block.trim()
            if (!trimmed) return ''
            if (trimmed.startsWith('### ')) return `<h3>${trimmed.slice(4)}</h3>`
            if (trimmed.startsWith('## ')) return `<h2>${trimmed.slice(3)}</h2>`
            if (trimmed.startsWith('# ')) return `<h1>${trimmed.slice(2)}</h1>`
            return `<p>${trimmed.replace(/\r?\n/g, '<br/>')}</p>`
          })
          .filter(Boolean)
          .join('')
        editor.value.commands.setContent(htmlContent || '<p></p>', false)
        emitNow()
      }
    } catch (error) {
      console.error('Ошибка импорта документа:', error)
      alert('Не удалось прочитать файл. Поддерживаются .docx, .html, .md, .txt')
    }
  }
  input.click()
}

function printDocument() {
  const pageDom = editorRootEl.value?.querySelector('.molo-page')
  if (!pageDom) return

  const iframe = document.createElement('iframe')
  iframe.style.position = 'fixed'
  iframe.style.right = '0'
  iframe.style.bottom = '0'
  iframe.style.width = '0'
  iframe.style.height = '0'
  iframe.style.border = '0'
  document.body.appendChild(iframe)

  const docFrame = iframe.contentWindow?.document
  if (!docFrame) return

  const clone = pageDom.cloneNode(true) as HTMLElement
  clone.querySelectorAll('.molo-pb, .molo-pb-band, .molo-pb-end, .molo-page-header-preview, .molo-page-footer-preview, .molo-watermark-overlay').forEach(el => el.remove())

  const marginMmTop = Math.round(pageSetup.marginTopPx / 3.78)
  const marginMmBottom = Math.round(pageSetup.marginBottomPx / 3.78)
  const marginMmLeft = Math.round(pageSetup.marginLeftPx / 3.78)
  const marginMmRight = Math.round(pageSetup.marginRightPx / 3.78)

  const watermarkHtml = pageSetup.watermarkText.trim()
    ? `<div class="print-watermark">${pageSetup.watermarkText.trim()}</div>`
    : ''
  const headerHtml = pageSetup.headerText.trim()
    ? `<div class="print-header">${pageSetup.headerText.trim()}</div>`
    : ''
  const footerHtml = pageSetup.footerText.trim()
    ? `<div class="print-footer">${pageSetup.footerText.trim()}</div>`
    : ''

  docFrame.open()
  docFrame.write(`
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <title>${props.fileName || 'Печать документа'}</title>
        <style>
          @page {
            size: A4 ${pageSetup.orientation};
            margin: ${marginMmTop}mm ${marginMmRight}mm ${marginMmBottom}mm ${marginMmLeft}mm;
          }
          body {
            margin: 0;
            padding: 0;
            font-family: Arial, sans-serif;
            font-size: 11pt;
            line-height: 1.25;
            color: #000;
            background: ${pageSetup.pageBg || '#fff'};
          }
          table { border-collapse: collapse; width: 100%; margin: 8px 0; table-layout: fixed; }
          table[data-table-layout="auto"] { table-layout: auto !important; width: auto !important; max-width: 100%; }
          table[data-table-width="85%"] { width: 85% !important; }
          table[data-table-width="75%"] { width: 75% !important; }
          table[data-table-width="50%"] { width: 50% !important; }
          table[data-table-align="center"] { margin-left: auto; margin-right: auto; }
          table[data-table-align="right"] { margin-left: auto; margin-right: 0; }
          td, th { border: 1px solid #333; padding: 4px 8px; vertical-align: top; }
          th { background: #f0f0f0; font-weight: bold; }
          table.molo-tbl-borderless td, table.molo-tbl-borderless th { border: none !important; }
          table.molo-tbl-zebra tr:nth-child(even) td { background: #f8fafc; }
          table.molo-tbl-accent th { background: #1d4ed8; color: #fff; }
          blockquote { border-left: 3px solid #2b7de9; padding-left: 12px; margin: 8px 0; color: #555; font-style: italic; }
          .molo-callout { padding: 8px 12px; border-left: 4px solid #2563eb; background: #eff6ff; margin: 8px 0; border-radius: 4px; }
          .molo-callout-warning { border-left-color: #d97706; background: #fffbeb; }
          .molo-callout-success { border-left-color: #16a34a; background: #f0fdf4; }
          .molo-callout-note { border-left-color: #64748b; background: #f8fafc; }
          .molo-checklist-item { display: flex; align-items: baseline; gap: 6px; margin: 3px 0; }
          .molo-manual-pagebreak { page-break-after: always; break-after: page; height: 0; overflow: hidden; visibility: hidden; }
          h1 { font-size: 20pt; margin: 12px 0 6px; }
          h2 { font-size: 15pt; margin: 10px 0 4px; }
          h3 { font-size: 12.5pt; margin: 8px 0 3px; }
          p { margin: 0 0 4px; }
          img { max-width: 100%; height: auto; }
          .print-header { font-size: 9pt; color: #64748b; text-align: right; margin-bottom: 10px; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
          .print-footer { font-size: 9pt; color: #64748b; text-align: center; margin-top: 16px; border-top: 1px solid #e2e8f0; padding-top: 4px; }
          .print-watermark {
            position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
            font-size: 64pt; font-weight: 800; color: rgba(15, 23, 42, 0.07);
            transform: rotate(-35deg); pointer-events: none; z-index: 0;
          }
        </style>
      </head>
      <body>${watermarkHtml}${headerHtml}${clone.innerHTML}${footerHtml}</body>
    </html>
  `)
  docFrame.close()

  setTimeout(() => {
    iframe.contentWindow?.focus()
    iframe.contentWindow?.print()
    setTimeout(() => document.body.removeChild(iframe), 1000)
  }, 250)
}

/* ───────────────────────── Редактор TipTap ───────────────────────── */
const toHtml = (v: unknown) => (typeof v === 'string' && v.trim() ? v : '<p></p>')

let saveTimeout: ReturnType<typeof setTimeout> | null = null
let statsTimeout: ReturnType<typeof setTimeout> | null = null
let lastEmitted = props.modelValue ?? ''

function emitNow() {
  if (saveTimeout) {
    clearTimeout(saveTimeout)
    saveTimeout = null
  }
  const html = editor.value?.getHTML()
  if (html === undefined) return
  lastEmitted = html
  emit('update:modelValue', html)
}

function updateStatsAndOutline() {
  if (!editor.value) return
  const text = editor.value.getText()
  charCount.value = text.length
  charCountNoSpaces.value = text.replace(/\s+/g, '').length
  wordCount.value = text.trim() ? text.trim().split(/\s+/).length : 0

  const headings: OutlineHeading[] = []
  editor.value.state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      const t = node.textContent.trim()
      if (t) headings.push({ level: node.attrs.level || 1, text: t, pos })
    }
  })
  outlineItems.value = headings
}

function scheduleStatsUpdate() {
  if (statsTimeout) clearTimeout(statsTimeout)
  statsTimeout = setTimeout(() => {
    statsTimeout = null
    updateStatsAndOutline()
  }, 300)
}

function insertImageFile(file: File) {
  if (!file.type.startsWith('image/')) return
  const reader = new FileReader()
  reader.onload = () => {
    const rawSrc = String(reader.result || '')
    if (!rawSrc) return
    // Оптимизируем тяжёлые изображения (чтобы base64 не тормозил редактор и сохранение)
    if (file.size <= 180 * 1024 || file.type === 'image/gif' || file.type === 'image/svg+xml') {
      chain()?.setImage({ src: rawSrc }).run()
      return
    }
    const img = new window.Image()
    img.onload = () => {
      try {
        const maxW = 1280
        const scale = img.width > maxW ? maxW / img.width : 1
        const w = Math.max(1, Math.round(img.width * scale))
        const h = Math.max(1, Math.round(img.height * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          chain()?.setImage({ src: rawSrc }).run()
          return
        }
        ctx.drawImage(img, 0, 0, w, h)
        const outMime = file.type === 'image/png' ? 'image/webp' : 'image/jpeg'
        const compressed = canvas.toDataURL(outMime, 0.85)
        chain()?.setImage({ src: compressed.length < rawSrc.length ? compressed : rawSrc }).run()
      } catch {
        chain()?.setImage({ src: rawSrc }).run()
      }
    }
    img.onerror = () => chain()?.setImage({ src: rawSrc }).run()
    img.src = rawSrc
  }
  reader.readAsDataURL(file)
}

const editor = useEditor({
  content: toHtml(props.modelValue),
  editorProps: {
    handlePaste(_view, event) {
      const files = Array.from(event.clipboardData?.files || [])
      const imgFile = files.find(f => f.type.startsWith('image/'))
      if (imgFile) {
        event.preventDefault()
        insertImageFile(imgFile)
        return true
      }
      return false
    },
    handleDrop(_view, event) {
      const files = Array.from(event.dataTransfer?.files || [])
      const imgFile = files.find(f => f.type.startsWith('image/'))
      if (imgFile) {
        event.preventDefault()
        insertImageFile(imgFile)
        return true
      }
      return false
    },
    handleClick(_view, _pos, event) {
      if ((event.ctrlKey || event.metaKey) && (event.target as HTMLElement)?.closest('a')) {
        const href = (event.target as HTMLElement).closest('a')?.getAttribute('href')
        if (href) window.open(href, '_blank', 'noopener,noreferrer')
        return true
      }
      return false
    },
  },
  extensions: [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4] },
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
      },
    }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    CustomImage.configure({ allowBase64: true }),
    TableKit.configure({
      table: false,
      tableCell: false,
      tableHeader: false,
    }),
    CustomTable.configure({ resizable: true }),
    CustomTableCell,
    CustomTableHeader,
    TextStyle,
    FontFamily,
    Color,
    Highlight.configure({ multicolor: true }),
    Subscript,
    Superscript,
    FontSize,
    LineHeight,
    Indent,
    CalloutBlock,
    ChecklistItem,
    PageBreak,
    SearchHighlight.configure({
      onResultsChange: (count, activeIdx) => {
        searchMatchCount.value = count
        searchActiveIdx.value = activeIdx
      },
    }),
    Pagination.configure({
      onPages: (n: number) => {
        pageCount.value = n
      },
    }),
    DirectoryMention,
  ],
  onUpdate: () => {
    scheduleStatsUpdate()
    if (saveTimeout) clearTimeout(saveTimeout)
    saveTimeout = setTimeout(emitNow, 800)
  },
  onSelectionUpdate: () => {
    if (formatPainterActive.value && copiedFormat && editor.value && !editor.value.state.selection.empty) {
      applyCopiedFormat()
    }
  },
  onCreate: () => {
    updateStatsAndOutline()
  },
})

watch(
  () => props.modelValue,
  (val) => {
    if (!editor.value || val === lastEmitted) return
    const html = toHtml(val)
    if (html !== editor.value.getHTML()) {
      editor.value.commands.setContent(html, false)
      updateStatsAndOutline()
    }
    lastEmitted = val ?? ''
  }
)

function chain() {
  return (editor.value as any)?.chain().focus()
}
function exec(cmd: string, arg?: any) {
  const c = chain()
  if (!c) return
  if (arg !== undefined) c[cmd]?.(arg).run()
  else c[cmd]?.().run()
}
function isActive(name: string, attrs?: Record<string, any>) {
  return editor.value?.isActive(name, attrs) ?? false
}

const isInsideTable = computed(() => isActive('table'))
const isImageSelected = computed(() => isActive('image'))

watch(isInsideTable, (inTable) => {
  if (inTable && activeRibbonTab.value !== 'table') {
    activeRibbonTab.value = 'table'
  } else if (!inTable && activeRibbonTab.value === 'table') {
    activeRibbonTab.value = 'home'
  }
})

watch(isImageSelected, (selImg) => {
  if (selImg) {
    activeRibbonTab.value = 'image'
  } else if (activeRibbonTab.value === 'image') {
    activeRibbonTab.value = 'home'
  }
})

/* ───────────────────────── Формат по образцу ───────────────────────── */
function toggleFormatPainter() {
  if (!editor.value) return
  if (formatPainterActive.value) {
    formatPainterActive.value = false
    copiedFormat = null
    return
  }
  const ts = editor.value.getAttributes('textStyle') || {}
  const hl = editor.value.getAttributes('highlight') || {}
  copiedFormat = {
    bold: isActive('bold'),
    italic: isActive('italic'),
    underline: isActive('underline'),
    strike: isActive('strike'),
    code: isActive('code'),
    color: ts.color || null,
    highlight: hl.color || null,
    fontFamily: ts.fontFamily || null,
    fontSize: ts.fontSize || null,
  }
  formatPainterActive.value = true
}

function applyCopiedFormat() {
  if (!copiedFormat || !editor.value) return
  let c = chain()?.unsetAllMarks()
  if (!c) return
  if (copiedFormat.bold) c = c.setBold()
  if (copiedFormat.italic) c = c.setItalic()
  if (copiedFormat.underline) c = c.setUnderline()
  if (copiedFormat.strike) c = c.setStrike()
  if (copiedFormat.code) c = c.setCode()
  if (copiedFormat.color) c = c.setColor(copiedFormat.color)
  if (copiedFormat.highlight) c = c.setHighlight({ color: copiedFormat.highlight })
  if (copiedFormat.fontFamily) c = c.setFontFamily(copiedFormat.fontFamily)
  if (copiedFormat.fontSize) c = c.setFontSize(copiedFormat.fontSize)
  c.run()
  formatPainterActive.value = false
  copiedFormat = null
}

/* ───────────────────────── Изменение регистра текста ───────────────────────── */
function transformSelectionCase(mode: 'upper' | 'lower' | 'sentence' | 'title') {
  caseMenuOpen.value = false
  if (!editor.value) return
  const { from, to, empty } = editor.value.state.selection
  if (empty) return
  const raw = editor.value.state.doc.textBetween(from, to, '\n')
  let next = raw
  if (mode === 'upper') next = raw.toUpperCase()
  else if (mode === 'lower') next = raw.toLowerCase()
  else if (mode === 'sentence') {
    next = raw.toLowerCase().replace(/(^\s*\p{L}|[.!?]\s+\p{L})/gu, (m) => m.toUpperCase())
  } else if (mode === 'title') {
    next = raw.toLowerCase().replace(/\b\p{L}/gu, (m) => m.toUpperCase())
  }
  editor.value.view.dispatch(editor.value.state.tr.insertText(next, from, to))
  editor.value.view.focus()
}

/* ───────────────────────── Типографика и размеры ───────────────────────── */
const FONT_SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 28, 32, 36, 48, 60, 72]

const BLOCK_TYPE_OPTIONS = [
  { value: 'p', label: 'Обычный текст' },
  { value: 'h1', label: 'Заголовок 1' },
  { value: 'h2', label: 'Заголовок 2' },
  { value: 'h3', label: 'Заголовок 3' },
  { value: 'h4', label: 'Заголовок 4' },
  { value: 'quote', label: 'Цитата' },
]

const FONT_FAMILY_OPTIONS = [
  { value: '', label: 'Шрифт по умолчанию' },
  { value: 'Arial, sans-serif', label: 'Arial' },
  { value: "'Times New Roman', serif", label: 'Times New Roman' },
  { value: 'Georgia, serif', label: 'Georgia' },
  { value: 'Calibri, sans-serif', label: 'Calibri' },
  { value: 'Verdana, sans-serif', label: 'Verdana' },
  { value: 'Tahoma, sans-serif', label: 'Tahoma' },
  { value: "'Trebuchet MS', sans-serif", label: 'Trebuchet MS' },
  { value: "'Segoe UI', sans-serif", label: 'Segoe UI' },
  { value: 'Inter, sans-serif', label: 'Inter' },
  { value: "'Courier New', monospace", label: 'Courier New' },
]

const FONT_SIZE_OPTIONS = [
  { value: '', label: 'Размер' },
  ...FONT_SIZES.map((s) => ({ value: `${s}pt`, label: `${s} pt` })),
]

const LINE_HEIGHT_OPTIONS = [
  { value: '1.0', label: '1.0' },
  { value: '1.15', label: '1.15' },
  { value: '1.3', label: '1.3' },
  { value: '1.5', label: '1.5' },
  { value: '1.75', label: '1.75' },
  { value: '2.0', label: '2.0' },
]

const WATERMARK_OPTIONS = [
  { value: '', label: 'Без водяного знака' },
  { value: 'КОНФИДЕНЦИАЛЬНО', label: 'КОНФИДЕНЦИАЛЬНО' },
  { value: 'ЧЕРНОВИК', label: 'ЧЕРНОВИК' },
  { value: 'ОБРАЗЕЦ', label: 'ОБРАЗЕЦ' },
  { value: 'КОПИЯ', label: 'КОПИЯ' },
]

const currentFontFamily = computed({
  get: () => editor.value?.getAttributes('textStyle').fontFamily || '',
  set: (val: string) => {
    if (!val) exec('unsetFontFamily')
    else exec('setFontFamily', val)
  },
})

const currentFontSize = computed({
  get: () => editor.value?.getAttributes('textStyle').fontSize || '',
  set: (val: string) => {
    if (!val) exec('unsetFontSize')
    else exec('setFontSize', val)
  },
})

function stepFontSize(delta: number) {
  const raw = parseFloat(currentFontSize.value || '11') || 11
  let idx = FONT_SIZES.findIndex((s) => s >= raw)
  if (idx === -1) idx = FONT_SIZES.length - 1
  const nextIdx = Math.min(FONT_SIZES.length - 1, Math.max(0, idx + delta))
  currentFontSize.value = `${FONT_SIZES[nextIdx]}pt`
}

const currentBlockType = computed({
  get: () => {
    if (isActive('heading', { level: 1 })) return 'h1'
    if (isActive('heading', { level: 2 })) return 'h2'
    if (isActive('heading', { level: 3 })) return 'h3'
    if (isActive('heading', { level: 4 })) return 'h4'
    if (isActive('blockquote')) return 'quote'
    return 'p'
  },
  set: (val: string) => {
    if (val === 'p') exec('setParagraph')
    else if (val === 'quote') exec('toggleBlockquote')
    else exec('toggleHeading', { level: Number(val.slice(1)) })
  },
})

const currentLineHeight = computed({
  get: () => editor.value?.getAttributes('paragraph').lineHeight || '1.15',
  set: (val: string) => {
    exec('setLineHeight', val)
  },
})

const hasFirstLineIndent = computed(() => Boolean(editor.value?.getAttributes('paragraph').firstLineIndent))

function setTextColor(e: Event) {
  exec('setColor', (e.target as HTMLInputElement).value)
}
function setHighlight(e: Event) {
  exec('setHighlight', { color: (e.target as HTMLInputElement).value })
}
function clearHighlight() {
  exec('unsetHighlight')
}
function setAlign(align: string) {
  chain()?.setTextAlign(align).run()
}
function clearFormatting() {
  chain()?.clearNodes().unsetAllMarks().run()
}

/* ───────────────────────── Вставка объектов ───────────────────────── */
function insertGridTable(rows: number, cols: number) {
  chain()?.insertTable({ rows, cols, withHeaderRow: true }).run()
  tablePickerOpen.value = false
}

function insertCustomTable() {
  const r = Math.max(1, Math.min(40, customTableRows.value || 3))
  const c = Math.max(1, Math.min(20, customTableCols.value || 3))
  insertGridTable(r, c)
}

function setCellBg(color: string) {
  chain()?.setCellAttribute('backgroundColor', color).run()
}

function setCellVAlign(valign: 'top' | 'middle' | 'bottom') {
  chain()?.setCellAttribute('verticalAlign', valign).run()
}

function setTableStyle(style: WordTableStyle) {
  chain()?.updateAttributes('table', { tableStyle: style }).run()
}

const currentTableAttrs = computed(() => editor.value?.getAttributes('table') || {})

function resetCurrentTableColWidths() {
  if (!editor.value) return
  const { state, view } = editor.value
  const { $from } = state.selection
  let tablePos = -1
  let tableNode: any = null
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d)
    if (n.type.name === 'table') {
      tablePos = $from.before(d)
      tableNode = n
      break
    }
  }
  if (tablePos < 0 || !tableNode) return
  const tr = state.tr
  let changed = false
  tableNode.descendants((node: any, relPos: number) => {
    if ((node.type.name === 'tableCell' || node.type.name === 'tableHeader') && node.attrs.colwidth) {
      tr.setNodeMarkup(tablePos + 1 + relPos, undefined, { ...node.attrs, colwidth: null })
      changed = true
    }
  })
  if (changed) view.dispatch(tr)
}

function setTableAutoFitText() {
  resetCurrentTableColWidths()
  chain()?.updateAttributes('table', { tableLayout: 'auto', tableWidth: 'auto' }).run()
}

function setTableWidthPreset(width: WordTableWidth) {
  if (width === 'auto') {
    setTableAutoFitText()
    return
  }
  resetCurrentTableColWidths()
  chain()?.updateAttributes('table', { tableLayout: 'fixed', tableWidth: width }).run()
}

function setTableAlign(align: WordTableAlign) {
  chain()?.updateAttributes('table', { tableAlign: align }).run()
}

const canMergeCells = computed(() => editor.value?.can().mergeCells() ?? false)
const canSplitCell = computed(() => editor.value?.can().splitCell() ?? false)

function triggerImageUpload() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/*'
  input.onchange = () => {
    const file = input.files?.[0]
    if (file) insertImageFile(file)
  }
  input.click()
}

function insertImagePrompt() {
  const url = prompt('Введите URL изображения (https://... или data:image/...)')
  if (url?.trim()) {
    chain()?.setImage({ src: url.trim() }).run()
  }
}

function setSelectedImageAttr(attrs: Record<string, any>) {
  chain()?.updateAttributes('image', attrs).run()
}

function openLinkPopup() {
  closeAllPopups()
  linkUrlInput.value = editor.value?.getAttributes('link')?.href || 'https://'
  linkPopupOpen.value = true
}

function applyLink() {
  const href = linkUrlInput.value.trim()
  if (!href || href === 'https://') {
    exec('unsetLink')
  } else {
    chain()?.extendMarkRange('link').setLink({ href }).run()
  }
  linkPopupOpen.value = false
}

function removeLink() {
  exec('unsetLink')
  linkPopupOpen.value = false
}

async function insertQrCode() {
  const text = qrTextInput.value.trim()
  if (!text) return
  try {
    const dataUrl = await QRCode.toDataURL(text, { width: 220, margin: 1 })
    chain()?.setImage({ src: dataUrl, width: '25%', align: 'center' }).run()
    qrTextInput.value = ''
    qrPopupOpen.value = false
  } catch (err) {
    console.error('Ошибка генерации QR-кода:', err)
  }
}

function insertCallout(tone: CalloutTone) {
  calloutMenuOpen.value = false
  exec('insertCallout', tone)
}

function insertSymbol(ch: string) {
  chain()?.insertContent(ch).run()
  symbolsOpen.value = false
}

function insertDate(withTime = false) {
  const now = new Date()
  const formatted = withTime
    ? now.toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })
    : now.toLocaleDateString('ru-RU')
  chain()?.insertContent(formatted).run()
}

function insertSignatureBlock() {
  chain()?.insertContent(WORD_SIGNATURE_BLOCK_HTML).run()
}

function insertDirectoryTrigger() {
  chain()?.insertContent('{@').run()
}

function applyTemplate(tpl: WordTemplateItem) {
  if (!editor.value) return
  const hasContent = editor.value.getText().trim().length > 0
  if (hasContent && !confirm(`Заменить текущее содержимое шаблоном «${tpl.title}»?`)) {
    return
  }
  editor.value.commands.setContent(tpl.html, false)
  emitNow()
  updateStatsAndOutline()
  activeRibbonTab.value = 'home'
}

function jumpToHeading(pos: number) {
  if (!editor.value) return
  const tr = editor.value.state.tr.setSelection(TextSelection.create(editor.value.state.doc, pos + 1))
  editor.value.view.dispatch(tr.scrollIntoView())
  editor.value.view.focus()
}

onBeforeUnmount(() => {
  if (statsTimeout) clearTimeout(statsTimeout)
  if (saveTimeout) emitNow()
  window.removeEventListener('mousemove', onDrag)
  window.removeEventListener('mouseup', stopDrag)
  editor.value?.destroy()
})
</script>

<template>
  <div ref="editorRootEl" class="molo-editor-root" :class="{ 'is-focus-mode': focusMode }">
    <DirectorySuggestDropdown
      ref="suggestDropdownRef"
      :visible="suggestVisible"
      :x="suggestCoords.x"
      :y="suggestCoords.y"
      :query="suggestQuery"
      :items="allDirectoryItems"
      :definitions="interpolator.customDefs.value"
      @select="handleSuggestSelect"
      @close="suggestVisible = false"
    />

    <!-- Верхний тулбар документа -->
    <div class="sheet-toolbar">
      <div class="btn-group molo-popover-host" style="position: relative;">
        <UIMoloButton class="small" title="Экспорт документа (DOCX / HTML / MD / TXT)" @click="exportMenuOpen = !exportMenuOpen">
          <UIMoloSticker name="word" :size="14" />
          <span>Экспорт</span>
          <UIMoloSticker name="down" :size="11" />
        </UIMoloButton>
        <div v-if="exportMenuOpen" class="molo-dropdown-menu" @click.stop>
          <UIMoloButton class="small transparent full menu-item-btn" @click="handleExportDocx">
            <UIMoloSticker name="word" :size="14" /> Word (.docx)
          </UIMoloButton>
          <UIMoloButton class="small transparent full menu-item-btn" @click="handleExportHtml">
            <UIMoloSticker name="globe" :size="14" /> Веб-страница (.html)
          </UIMoloButton>
          <UIMoloButton class="small transparent full menu-item-btn" @click="handleExportMd">
            <UIMoloSticker name="file-text" :size="14" /> Markdown (.md)
          </UIMoloButton>
          <UIMoloButton class="small transparent full menu-item-btn" @click="handleExportTxt">
            <UIMoloSticker name="file" :size="14" /> Обычный текст (.txt)
          </UIMoloButton>
        </div>

        <UIMoloButton class="small" title="Импорт (.docx, .html, .md, .txt)" @click="triggerFileImport">
          <UIMoloSticker name="folder" :size="14" />
        </UIMoloButton>
        <UIMoloButton class="small" title="Печать / Сохранить в PDF" @click="printDocument">
          <UIMoloSticker name="print" :size="14" />
        </UIMoloButton>
      </div>

      <div class="toolbar-sep" />

      <!-- Вкладки ленты Word -->
      <div class="btn-group">
        <UIMoloButton class="small" :class="{ confirm: activeRibbonTab === 'home' }" @click="activeRibbonTab = 'home'">
          Главная
        </UIMoloButton>
        <UIMoloButton class="small" :class="{ confirm: activeRibbonTab === 'insert' }" @click="activeRibbonTab = 'insert'">
          Вставка
        </UIMoloButton>
        <UIMoloButton class="small" :class="{ confirm: activeRibbonTab === 'layout' }" @click="activeRibbonTab = 'layout'">
          Макет
        </UIMoloButton>
        <UIMoloButton class="small" :class="{ confirm: activeRibbonTab === 'templates' }" @click="activeRibbonTab = 'templates'">
          Шаблоны
        </UIMoloButton>
        <UIMoloButton
          v-if="isInsideTable"
          class="small"
          :class="{ confirm: activeRibbonTab === 'table' }"
          @click="activeRibbonTab = 'table'"
        >
          <UIMoloSticker name="table" :size="12" />
          Таблица
        </UIMoloButton>
        <UIMoloButton
          v-if="isImageSelected"
          class="small"
          :class="{ confirm: activeRibbonTab === 'image' }"
          @click="activeRibbonTab = 'image'"
        >
          <UIMoloSticker name="image" :size="12" />
          Изображение
        </UIMoloButton>
      </div>

      <div class="toolbar-sep" />

      <div class="toolbar-group" style="margin-left: auto;">
        <UIMoloButton
          class="small transparent"
          :class="{ confirm: outlineOpen }"
          title="Панель оглавления (структура документа)"
          @click="outlineOpen = !outlineOpen"
        >
          <UIMoloSticker name="sidebar" :size="14" />
        </UIMoloButton>
        <UIMoloButton
          class="small transparent"
          :class="{ confirm: isSearchOpen }"
          title="Поиск и замена (Ctrl+F / Ctrl+H)"
          @click="isSearchOpen ? closeSearch() : openSearch(false)"
        >
          <UIMoloSticker name="search" :size="14" />
        </UIMoloButton>
        <UIMoloButton
          class="small transparent"
          :class="{ confirm: focusMode }"
          title="Режим фокуса (скрыть лишние панели)"
          @click="focusMode = !focusMode"
        >
          <UIMoloSticker :name="focusMode ? 'fullscreen-exit' : 'fullscreen'" :size="14" />
        </UIMoloButton>
      </div>
    </div>

    <!-- Панель Поиска и Замены -->
    <div v-if="isSearchOpen" class="doc-search-bar">
      <div class="search-row">
        <UIMoloSticker name="search" :size="14" />
        <div class="search-input-wrap">
          <UIMoloInput
            v-model="searchQuery"
            compact
            placeholder="Найти в документе..."
            @input="applySearch"
            @keydown.enter.exact.prevent="nextMatch"
            @keydown.shift.enter.prevent="prevMatch"
            @keydown.esc="closeSearch"
          />
        </div>
        <span v-if="searchQuery" class="search-count">
          {{ searchMatchCount > 0 ? `${searchActiveIdx + 1} / ${searchMatchCount}` : '0 совпадений' }}
        </span>
        <UIMoloButton
          class="small transparent"
          :class="{ confirm: searchCaseSensitive }"
          title="Учитывать регистр"
          @click="searchCaseSensitive = !searchCaseSensitive; applySearch()"
        >
          Aa
        </UIMoloButton>
        <UIMoloButton class="small transparent" title="Предыдущее (Shift+Enter)" @click="prevMatch">
          <UIMoloSticker name="up" :size="13" />
        </UIMoloButton>
        <UIMoloButton class="small transparent" title="Следующее (Enter)" @click="nextMatch">
          <UIMoloSticker name="down" :size="13" />
        </UIMoloButton>
        <UIMoloButton
          class="small transparent"
          :class="{ confirm: showReplaceRow }"
          title="Показать замену"
          @click="showReplaceRow = !showReplaceRow"
        >
          <UIMoloSticker name="refresh" :size="12" /> Замена
        </UIMoloButton>
        <UIMoloButton class="small transparent" style="margin-left: auto;" title="Закрыть поиск" @click="closeSearch">
          <UIMoloSticker name="x" :size="13" />
        </UIMoloButton>
      </div>

      <div v-if="showReplaceRow" class="search-row replace-row">
        <span class="replace-lbl">Заменить на:</span>
        <div class="search-input-wrap">
          <UIMoloInput
            v-model="replaceQuery"
            compact
            placeholder="Новый текст..."
            @keydown.enter.prevent="doReplaceOne"
          />
        </div>
        <UIMoloButton class="small" :disabled="!searchMatchCount" @click="doReplaceOne">Заменить</UIMoloButton>
        <UIMoloButton class="small confirm" :disabled="!searchMatchCount" @click="doReplaceAll">
          Заменить все ({{ searchMatchCount }})
        </UIMoloButton>
      </div>
    </div>

    <!-- Лента инструментов (Word Ribbon в стиле MoloFlow) -->
    <div v-if="editor && !focusMode" class="molo-ribbon">
      <!-- ВКЛАДКА 1: ГЛАВНАЯ -->
      <template v-if="activeRibbonTab === 'home'">
        <div class="ribbon-group">
          <UIMoloButton class="small transparent" title="Отменить (Ctrl+Z)" @click="exec('undo')">
            <UIMoloSticker name="undo" :size="14" />
          </UIMoloButton>
          <UIMoloButton class="small transparent" title="Повторить (Ctrl+Y)" @click="exec('redo')">
            <UIMoloSticker name="redo" :size="14" />
          </UIMoloButton>
          <UIMoloButton
            class="small transparent"
            :class="{ confirm: formatPainterActive }"
            title="Формат по образцу — скопировать стиль и выделить целевой текст"
            @click="toggleFormatPainter"
          >
            <UIMoloSticker name="pen" :size="13" />
          </UIMoloButton>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <div class="ribbon-select-box w-md">
            <UIMoloSelect
              v-model="currentBlockType"
              :parent="BLOCK_TYPE_OPTIONS"
              children="label"
              value-key="value"
              compact
            />
          </div>

          <div class="ribbon-select-box w-lg">
            <UIMoloSelect
              v-model="currentFontFamily"
              :parent="FONT_FAMILY_OPTIONS"
              children="label"
              value-key="value"
              compact
            />
          </div>

          <div class="ribbon-select-box w-sm">
            <UIMoloSelect
              v-model="currentFontSize"
              :parent="FONT_SIZE_OPTIONS"
              children="label"
              value-key="value"
              compact
            />
          </div>

          <UIMoloButton class="small transparent" title="Уменьшить шрифт" @click="stepFontSize(-1)">
            <UIMoloSticker name="minus" :size="12" />
          </UIMoloButton>
          <UIMoloButton class="small transparent" title="Увеличить шрифт" @click="stepFontSize(1)">
            <UIMoloSticker name="plus" :size="12" />
          </UIMoloButton>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <UIMoloButton class="small transparent" :class="{ confirm: isActive('bold') }" title="Жирный (Ctrl+B)" @click="exec('toggleBold')"><b>Ж</b></UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: isActive('italic') }" title="Курсив (Ctrl+I)" @click="exec('toggleItalic')"><i>К</i></UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: isActive('underline') }" title="Подчёркнутый (Ctrl+U)" @click="exec('toggleUnderline')"><u>Ч</u></UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: isActive('strike') }" title="Зачёркнутый" @click="exec('toggleStrike')"><s>S</s></UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: isActive('subscript') }" title="Нижний индекс" @click="exec('toggleSubscript')">x₂</UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: isActive('superscript') }" title="Верхний индекс" @click="exec('toggleSuperscript')">x²</UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: isActive('code') }" title="Инлайн-код" @click="exec('toggleCode')">
            <UIMoloSticker name="code" :size="13" />
          </UIMoloButton>

          <div class="molo-popover-host" style="position: relative;">
            <UIMoloButton class="small transparent" title="Регистр выделенного текста" @click="caseMenuOpen = !caseMenuOpen">
              <UIMoloSticker name="type" :size="13" />
              <span>Аа</span>
            </UIMoloButton>
            <div v-if="caseMenuOpen" class="molo-dropdown-menu" @click.stop>
              <UIMoloButton class="small transparent full menu-item-btn" @click="transformSelectionCase('sentence')">Как в предложениях</UIMoloButton>
              <UIMoloButton class="small transparent full menu-item-btn" @click="transformSelectionCase('lower')">все строчные</UIMoloButton>
              <UIMoloButton class="small transparent full menu-item-btn" @click="transformSelectionCase('upper')">ВСЕ ПРОПИСНЫЕ</UIMoloButton>
              <UIMoloButton class="small transparent full menu-item-btn" @click="transformSelectionCase('title')">Каждое Слово С Заглавной</UIMoloButton>
            </div>
          </div>

          <label class="color-swatch" title="Цвет текста">
            <UIMoloSticker name="palette" :size="13" />
            <input type="color" @input="setTextColor" />
          </label>
          <label class="color-swatch" title="Маркер (фон текста)">
            <UIMoloSticker name="highlighter" :size="13" />
            <input type="color" value="#fef08a" @input="setHighlight" />
          </label>
          <UIMoloButton v-if="isActive('highlight')" class="small transparent" title="Снять выделение маркером" @click="clearHighlight">
            <UIMoloSticker name="x" :size="12" /> Фон
          </UIMoloButton>
          <UIMoloButton class="small transparent" title="Очистить всё форматирование" @click="clearFormatting">
            <UIMoloSticker name="backspace" :size="13" />
          </UIMoloButton>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <UIMoloButton class="small transparent" :class="{ confirm: isActive({ textAlign: 'left' }) }" title="По левому краю" @click="setAlign('left')">
            <UIMoloSticker name="align-left" :size="14" />
          </UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: isActive({ textAlign: 'center' }) }" title="По центру" @click="setAlign('center')">
            <UIMoloSticker name="align-center" :size="14" />
          </UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: isActive({ textAlign: 'right' }) }" title="По правому краю" @click="setAlign('right')">
            <UIMoloSticker name="align-right" :size="14" />
          </UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: isActive({ textAlign: 'justify' }) }" title="По ширине" @click="setAlign('justify')">
            <UIMoloSticker name="menu" :size="14" />
          </UIMoloButton>

          <div class="ribbon-select-box w-xs">
            <UIMoloSelect
              v-model="currentLineHeight"
              :parent="LINE_HEIGHT_OPTIONS"
              children="label"
              value-key="value"
              compact
            />
          </div>

          <UIMoloButton
            class="small transparent"
            :class="{ confirm: hasFirstLineIndent }"
            title="Красная строка (отступ первой строки 1.25 см)"
            @click="exec('toggleFirstLineIndent')"
          >
            ¶→
          </UIMoloButton>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <UIMoloButton class="small transparent" :class="{ confirm: isActive('bulletList') }" title="Маркированный список" @click="exec('toggleBulletList')">
            <UIMoloSticker name="dot" :size="13" /> Список
          </UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: isActive('orderedList') }" title="Нумерованный список" @click="exec('toggleOrderedList')">
            1. Список
          </UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: isActive('checklistItem') }" title="Чек-лист (интерактивные задачи)" @click="exec('insertChecklistItem')">
            <UIMoloSticker name="check-circle" :size="13" /> Задача
          </UIMoloButton>
          <UIMoloButton class="small transparent" title="Уменьшить отступ" @click="exec('outdent')">
            <UIMoloSticker name="left" :size="13" />
          </UIMoloButton>
          <UIMoloButton class="small transparent" title="Увеличить отступ" @click="exec('indent')">
            <UIMoloSticker name="right" :size="13" />
          </UIMoloButton>
        </div>
      </template>

      <!-- ВКЛАДКА 2: ВСТАВКА -->
      <template v-else-if="activeRibbonTab === 'insert'">
        <div class="ribbon-group molo-popover-host">
          <UIMoloButton class="small" :class="{ confirm: tablePickerOpen }" @click="tablePickerOpen = !tablePickerOpen">
            <UIMoloSticker name="table" :size="14" />
            <span>Таблица</span>
            <UIMoloSticker name="down" :size="11" />
          </UIMoloButton>

          <div v-if="tablePickerOpen" class="word-table-picker-dropdown" @click.stop>
            <div class="picker-header">
              <span class="picker-size-label">
                {{ hoverRows > 0 && hoverCols > 0 ? `Таблица ${hoverCols} × ${hoverRows}` : 'Выделите размер таблицы' }}
              </span>
            </div>
            <div class="picker-grid-matrix" @mouseleave="hoverRows = 0; hoverCols = 0">
              <div v-for="r in GRID_MAX_ROWS" :key="r" class="picker-matrix-row">
                <div
                  v-for="c in GRID_MAX_COLS"
                  :key="c"
                  class="picker-cell-box"
                  :class="{ selected: r <= hoverRows && c <= hoverCols }"
                  @mouseenter="hoverRows = r; hoverCols = c"
                  @click="insertGridTable(r, c)"
                />
              </div>
            </div>
            <div class="picker-custom-inputs">
              <span>Свой размер:</span>
              <div class="custom-row">
                <div style="width: 56px;"><UIMoloInput v-model.number="customTableCols" type="number" compact /></div>
                <UIMoloSticker name="x" :size="11" />
                <div style="width: 56px;"><UIMoloInput v-model.number="customTableRows" type="number" compact /></div>
                <UIMoloButton class="small confirm" @click="insertCustomTable">Вставить</UIMoloButton>
              </div>
            </div>
          </div>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <UIMoloButton class="small transparent" title="Загрузить картинку с компьютера (поддерживается также Ctrl+V и Drag&Drop)" @click="triggerImageUpload">
            <UIMoloSticker name="upload" :size="13" /> Фото с диска
          </UIMoloButton>
          <UIMoloButton class="small transparent" title="Вставить изображение по ссылке URL" @click="insertImagePrompt">
            <UIMoloSticker name="image" :size="13" /> По URL
          </UIMoloButton>

          <div class="molo-popover-host" style="position: relative;">
            <UIMoloButton class="small transparent" title="Сгенерировать и вставить QR-код" @click="closeAllPopups(); qrPopupOpen = true">
              <UIMoloSticker name="grid" :size="13" /> QR-код
            </UIMoloButton>
            <div v-if="qrPopupOpen" class="molo-inline-popup" @click.stop>
              <span class="popup-title">Вставить QR-код</span>
              <UIMoloInput v-model="qrTextInput" compact placeholder="Ссылка или текст для QR..." @keydown.enter.prevent="insertQrCode" />
              <div class="popup-actions">
                <UIMoloButton class="small confirm" @click="insertQrCode">Вставить</UIMoloButton>
                <UIMoloButton class="small transparent" @click="qrPopupOpen = false">Отмена</UIMoloButton>
              </div>
            </div>
          </div>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <div class="molo-popover-host" style="position: relative;">
            <UIMoloButton class="small transparent" :class="{ confirm: isActive('link') }" title="Вставить или изменить гиперссылку" @click="openLinkPopup">
              <UIMoloSticker name="link" :size="13" /> Ссылка
            </UIMoloButton>
            <div v-if="linkPopupOpen" class="molo-inline-popup" @click.stop>
              <span class="popup-title">Гиперссылка</span>
              <UIMoloInput v-model="linkUrlInput" compact placeholder="https://example.com" @keydown.enter.prevent="applyLink" />
              <div class="popup-actions">
                <UIMoloButton class="small confirm" @click="applyLink">Применить</UIMoloButton>
                <UIMoloButton v-if="isActive('link')" class="small close" @click="removeLink">Удалить</UIMoloButton>
              </div>
            </div>
          </div>

          <div class="molo-popover-host" style="position: relative;">
            <UIMoloButton class="small transparent" title="Вставить цветную выноску (Callout)" @click="closeAllPopups(); calloutMenuOpen = true">
              <UIMoloSticker name="info" :size="13" /> Выноска
              <UIMoloSticker name="down" :size="11" />
            </UIMoloButton>
            <div v-if="calloutMenuOpen" class="molo-dropdown-menu" @click.stop>
              <UIMoloButton class="small transparent full menu-item-btn" @click="insertCallout('info')">
                <UIMoloSticker name="info" :size="13" color="#60a5fa" /> Информация (синий)
              </UIMoloButton>
              <UIMoloButton class="small transparent full menu-item-btn" @click="insertCallout('warning')">
                <UIMoloSticker name="alert" :size="13" color="#fbbf24" /> Важно (жёлтый)
              </UIMoloButton>
              <UIMoloButton class="small transparent full menu-item-btn" @click="insertCallout('success')">
                <UIMoloSticker name="check-circle" :size="13" color="#4ade80" /> Успех (зелёный)
              </UIMoloButton>
              <UIMoloButton class="small transparent full menu-item-btn" @click="insertCallout('note')">
                <UIMoloSticker name="dev-notes" :size="13" color="#94a3b8" /> Заметка (серый)
              </UIMoloButton>
            </div>
          </div>

          <UIMoloButton class="small transparent" title="Добавить пункт чек-листа" @click="exec('insertChecklistItem')">
            <UIMoloSticker name="check-circle" :size="13" /> Чек-лист
          </UIMoloButton>
          <UIMoloButton class="small transparent" title="Принудительный разрыв страницы (Ctrl+Enter)" @click="exec('insertPageBreak')">
            <UIMoloSticker name="file-plus" :size="13" /> Разрыв стр.
          </UIMoloButton>
          <UIMoloButton class="small transparent" title="Горизонтальная линия" @click="exec('setHorizontalRule')">
            <UIMoloSticker name="minus" :size="13" /> Линия
          </UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: isActive('codeBlock') }" title="Блок исходного кода" @click="exec('toggleCodeBlock')">
            <UIMoloSticker name="code" :size="13" /> Код
          </UIMoloButton>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <UIMoloButton class="small transparent" title="Вставить данные из справочника ({@...})" @click="insertDirectoryTrigger">
            <UIMoloSticker name="database" :size="13" /> Справочник
          </UIMoloButton>
          <UIMoloButton class="small transparent" title="Вставить готовый блок подписей сторон" @click="insertSignatureBlock">
            <UIMoloSticker name="signature" :size="13" /> Подписи
          </UIMoloButton>
          <UIMoloButton class="small transparent" title="Вставить текущую дату" @click="insertDate(false)">
            <UIMoloSticker name="dev-calendar" :size="13" /> Дата
          </UIMoloButton>
          <UIMoloButton class="small transparent" title="Вставить дату и время" @click="insertDate(true)">
            <UIMoloSticker name="dev-clock" :size="13" /> Время
          </UIMoloButton>

          <div class="molo-popover-host" style="position: relative;">
            <UIMoloButton class="small transparent" title="Вставить спецсимвол (₽, §, №, ©, —...)" @click="closeAllPopups(); symbolsOpen = true">
              <UIMoloSticker name="sigma" :size="13" /> Символы
            </UIMoloButton>
            <div v-if="symbolsOpen" class="symbols-grid-popup" @click.stop>
              <UIMoloButton
                v-for="sym in WORD_SPECIAL_SYMBOLS"
                :key="sym.char"
                class="small transparent sym-btn"
                :title="sym.label"
                @click="insertSymbol(sym.char)"
              >
                {{ sym.char }}
              </UIMoloButton>
            </div>
          </div>
        </div>
      </template>

      <!-- ВКЛАДКА 3: МАКЕТ СТРАНИЦЫ -->
      <template v-else-if="activeRibbonTab === 'layout'">
        <div class="ribbon-group">
          <span class="group-label">Ориентация:</span>
          <UIMoloButton class="small transparent" :class="{ confirm: pageSetup.orientation === 'portrait' }" @click="pageSetup.orientation = 'portrait'">
            <UIMoloSticker name="file" :size="13" /> Книжная
          </UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: pageSetup.orientation === 'landscape' }" @click="pageSetup.orientation = 'landscape'">
            <UIMoloSticker name="monitor" :size="13" /> Альбомная
          </UIMoloButton>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <span class="group-label">Поля:</span>
          <UIMoloButton class="small transparent" @click="applyMarginPreset('normal')">Обычные</UIMoloButton>
          <UIMoloButton class="small transparent" @click="applyMarginPreset('narrow')">Узкие</UIMoloButton>
          <UIMoloButton class="small transparent" @click="applyMarginPreset('wide')">Широкие</UIMoloButton>
          <UIMoloButton class="small transparent" title="Левое 30мм, правое 15мм, верх/низ 20мм" @click="applyMarginPreset('gost')">ГОСТ</UIMoloButton>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <span class="group-label">Колонтитулы:</span>
          <div class="ribbon-input-box"><UIMoloInput v-model="pageSetup.headerText" compact placeholder="Верхний..." /></div>
          <div class="ribbon-input-box"><UIMoloInput v-model="pageSetup.footerText" compact placeholder="Нижний..." /></div>
          <UIMoloToggle v-model="pageSetup.showPageNumbers" label="№ стр." compact />
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <span class="group-label">Водяной знак:</span>
          <div class="ribbon-select-box w-md">
            <UIMoloSelect
              v-model="pageSetup.watermarkText"
              :parent="WATERMARK_OPTIONS"
              children="label"
              value-key="value"
              compact
            />
          </div>
          <div class="ribbon-input-box short"><UIMoloInput v-model="pageSetup.watermarkText" compact placeholder="Свой текст..." /></div>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <span class="group-label">Лист:</span>
          <UIMoloButton class="small color-dot" style="background:#ffffff;" title="Белый" @click="pageSetup.pageBg = '#ffffff'">&nbsp;</UIMoloButton>
          <UIMoloButton class="small color-dot" style="background:#fdfbf3;" title="Кремовый (комфортное чтение)" @click="pageSetup.pageBg = '#fdfbf3'">&nbsp;</UIMoloButton>
          <UIMoloButton class="small color-dot" style="background:#f8fafc;" title="Светло-серый" @click="pageSetup.pageBg = '#f8fafc'">&nbsp;</UIMoloButton>
        </div>
      </template>

      <!-- ВКЛАДКА 4: ШАБЛОНЫ -->
      <template v-else-if="activeRibbonTab === 'templates'">
        <div class="templates-strip">
          <UIMoloButton
            v-for="tpl in wordTemplates"
            :key="tpl.id"
            class="small transparent tpl-chip-btn"
            :title="tpl.description"
            @click="applyTemplate(tpl)"
          >
            <UIMoloSticker name="file-text" :size="13" />
            <span class="tpl-name">{{ tpl.title }}</span>
            <span class="tpl-cat">{{ tpl.category }}</span>
          </UIMoloButton>
        </div>
      </template>

      <!-- ВКЛАДКА 5: КОНСТРУКТОР ТАБЛИЦЫ -->
      <template v-else-if="activeRibbonTab === 'table' && isInsideTable">
        <div class="ribbon-group">
          <span class="group-label">Строки:</span>
          <UIMoloButton class="small transparent" title="Добавить строку сверху" @click="exec('addRowBefore')">
            <UIMoloSticker name="plus" :size="11" /> Сверху
          </UIMoloButton>
          <UIMoloButton class="small transparent" title="Добавить строку снизу" @click="exec('addRowAfter')">
            <UIMoloSticker name="plus" :size="11" /> Снизу
          </UIMoloButton>
          <UIMoloButton class="small transparent close" title="Удалить строку" @click="exec('deleteRow')">
            <UIMoloSticker name="trash" :size="12" /> Строку
          </UIMoloButton>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <span class="group-label">Столбцы:</span>
          <UIMoloButton class="small transparent" title="Добавить столбец слева" @click="exec('addColumnBefore')">
            <UIMoloSticker name="plus" :size="11" /> Слева
          </UIMoloButton>
          <UIMoloButton class="small transparent" title="Добавить столбец справа" @click="exec('addColumnAfter')">
            <UIMoloSticker name="plus" :size="11" /> Справа
          </UIMoloButton>
          <UIMoloButton class="small transparent close" title="Удалить столбец" @click="exec('deleteColumn')">
            <UIMoloSticker name="trash" :size="12" /> Столбец
          </UIMoloButton>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <span class="group-label">Стиль:</span>
          <UIMoloButton class="small transparent" :class="{ confirm: (currentTableAttrs.tableStyle || 'classic') === 'classic' }" @click="setTableStyle('classic')">Классика</UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: currentTableAttrs.tableStyle === 'zebra' }" @click="setTableStyle('zebra')">Зебра</UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: currentTableAttrs.tableStyle === 'accent' }" @click="setTableStyle('accent')">Синий</UIMoloButton>
          <UIMoloButton class="small transparent" :class="{ confirm: currentTableAttrs.tableStyle === 'borderless' }" @click="setTableStyle('borderless')">Без границ</UIMoloButton>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <span class="group-label">Ширина:</span>
          <UIMoloButton
            class="small transparent"
            :class="{ confirm: currentTableAttrs.tableLayout === 'auto' }"
            title="Автоподбор ширины таблицы и столбцов по размеру текста"
            @click="setTableAutoFitText"
          >
            <UIMoloSticker name="fit" :size="12" /> По тексту
          </UIMoloButton>
          <UIMoloButton
            class="small transparent"
            :class="{ confirm: currentTableAttrs.tableLayout !== 'auto' && (currentTableAttrs.tableWidth || '100%') === '100%' }"
            title="На всю ширину листа (границы столбцов можно тянуть мышкой)"
            @click="setTableWidthPreset('100%')"
          >
            100%
          </UIMoloButton>
          <UIMoloButton
            class="small transparent"
            :class="{ confirm: currentTableAttrs.tableWidth === '75%' }"
            title="Ширина таблицы 75%"
            @click="setTableWidthPreset('75%')"
          >
            75%
          </UIMoloButton>
          <UIMoloButton
            class="small transparent"
            :class="{ confirm: currentTableAttrs.tableWidth === '50%' }"
            title="Ширина таблицы 50%"
            @click="setTableWidthPreset('50%')"
          >
            50%
          </UIMoloButton>
          <UIMoloButton
            class="small transparent"
            :class="{ confirm: (currentTableAttrs.tableAlign || 'left') === 'left' }"
            title="Выровнять таблицу по левому краю"
            @click="setTableAlign('left')"
          >
            <UIMoloSticker name="align-left" :size="12" />
          </UIMoloButton>
          <UIMoloButton
            class="small transparent"
            :class="{ confirm: currentTableAttrs.tableAlign === 'center' }"
            title="Выровнять таблицу по центру"
            @click="setTableAlign('center')"
          >
            <UIMoloSticker name="align-center" :size="12" />
          </UIMoloButton>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <UIMoloButton class="small transparent" :disabled="!canMergeCells" title="Объединить выделенные ячейки" @click="exec('mergeCells')">Объединить</UIMoloButton>
          <UIMoloButton class="small transparent" :disabled="!canSplitCell" title="Разделить ячейку" @click="exec('splitCell')">Разделить</UIMoloButton>
          <UIMoloButton class="small transparent" title="Строка шапки" @click="exec('toggleHeaderRow')">Шапка</UIMoloButton>
          <UIMoloButton class="small transparent" title="Выравнивание сверху" @click="setCellVAlign('top')"><UIMoloSticker name="up" :size="12" /></UIMoloButton>
          <UIMoloButton class="small transparent" title="По центру вертикали" @click="setCellVAlign('middle')"><UIMoloSticker name="minus" :size="12" /></UIMoloButton>
          <UIMoloButton class="small transparent" title="Выравнивание снизу" @click="setCellVAlign('bottom')"><UIMoloSticker name="down" :size="12" /></UIMoloButton>

          <div class="cell-bg-picker">
            <div class="swatches-row">
              <UIMoloButton class="small color-dot" style="background:#ffffff;" title="Белый" @click="setCellBg('#ffffff')">&nbsp;</UIMoloButton>
              <UIMoloButton class="small color-dot" style="background:#f1f5f9;" title="Светло-серый" @click="setCellBg('#f1f5f9')">&nbsp;</UIMoloButton>
              <UIMoloButton class="small color-dot" style="background:#fee2e2;" title="Красный" @click="setCellBg('#fee2e2')">&nbsp;</UIMoloButton>
              <UIMoloButton class="small color-dot" style="background:#fef3c7;" title="Желтый" @click="setCellBg('#fef3c7')">&nbsp;</UIMoloButton>
              <UIMoloButton class="small color-dot" style="background:#dcfce7;" title="Зеленый" @click="setCellBg('#dcfce7')">&nbsp;</UIMoloButton>
              <UIMoloButton class="small color-dot" style="background:#e0f2fe;" title="Голубой" @click="setCellBg('#e0f2fe')">&nbsp;</UIMoloButton>
              <label class="color-swatch mini-swatch" title="Свой цвет ячейки">
                <UIMoloSticker name="palette" :size="12" />
                <input type="color" @input="(e) => setCellBg((e.target as HTMLInputElement).value)" />
              </label>
            </div>
          </div>

          <UIMoloButton class="small close" title="Удалить всю таблицу" @click="exec('deleteTable')">
            <UIMoloSticker name="trash" :size="13" /> Удалить
          </UIMoloButton>
        </div>
      </template>

      <!-- ВКЛАДКА 6: НАСТРОЙКА ВЫДЕЛЕННОЙ КАРТИНКИ -->
      <template v-else-if="activeRibbonTab === 'image' && isImageSelected">
        <div class="ribbon-group">
          <span class="group-label">Размер изображения:</span>
          <UIMoloButton class="small transparent" @click="setSelectedImageAttr({ width: '25%' })">25%</UIMoloButton>
          <UIMoloButton class="small transparent" @click="setSelectedImageAttr({ width: '50%' })">50%</UIMoloButton>
          <UIMoloButton class="small transparent" @click="setSelectedImageAttr({ width: '75%' })">75%</UIMoloButton>
          <UIMoloButton class="small transparent" @click="setSelectedImageAttr({ width: '100%' })">100%</UIMoloButton>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <span class="group-label">Выравнивание:</span>
          <UIMoloButton class="small transparent" @click="setSelectedImageAttr({ align: 'left' })"><UIMoloSticker name="align-left" :size="13" /> Слева</UIMoloButton>
          <UIMoloButton class="small transparent" @click="setSelectedImageAttr({ align: 'center' })"><UIMoloSticker name="align-center" :size="13" /> По центру</UIMoloButton>
          <UIMoloButton class="small transparent" @click="setSelectedImageAttr({ align: 'right' })"><UIMoloSticker name="align-right" :size="13" /> Справа</UIMoloButton>
        </div>

        <div class="ribbon-sep" />

        <div class="ribbon-group">
          <UIMoloButton class="small close" @click="exec('deleteSelection')">
            <UIMoloSticker name="trash" :size="13" /> Удалить картинку
          </UIMoloButton>
        </div>
      </template>
    </div>

    <!-- Рабочая область: Оглавление + Холст листа А4 -->
    <div class="molo-editor-body">
      <aside v-if="outlineOpen" class="molo-outline-sidebar">
        <div class="outline-header">
          <span>Оглавление</span>
          <UIMoloButton class="small transparent" title="Закрыть оглавление" @click="outlineOpen = false">
            <UIMoloSticker name="x" :size="12" />
          </UIMoloButton>
        </div>
        <div v-if="!outlineItems.length" class="outline-empty">
          Добавьте заголовки (H1–H4), чтобы здесь появилась навигация по разделам.
        </div>
        <ul v-else class="outline-list">
          <li
            v-for="(item, i) in outlineItems"
            :key="i"
            class="outline-item"
            :style="{ paddingLeft: `${8 + (item.level - 1) * 12}px` }"
            @click="jumpToHeading(item.pos)"
          >
            <span class="outline-lvl">H{{ item.level }}</span>
            <span class="outline-txt">{{ item.text }}</span>
          </li>
        </ul>
      </aside>

      <div ref="canvasEl" class="molo-editor-canvas">
        <div
          class="molo-zoom-shell"
          :style="{
            width: `${Math.round(pageWidth * (zoom / 100))}px`,
          }"
        >
          <div
            class="molo-page-wrap"
            :style="{
              width: `${pageWidth}px`,
              transform: `scale(${zoom / 100})`,
              transformOrigin: 'top left',
            }"
          >
            <div v-if="!focusMode" class="molo-ruler" :ref="setRulerEl">
              <div v-for="cm in rulerTicks" :key="cm" class="ruler-tick" :style="{ left: `${cm * pxPerCm}px` }">
                <span class="ruler-label">{{ cm }}</span>
              </div>
              <div class="ruler-margin-shade left" :style="{ width: `${pageSetup.marginLeftPx}px` }" />
              <div class="ruler-margin-shade right" :style="{ width: `${pageSetup.marginRightPx}px` }" />
              <div class="ruler-handle" :style="{ left: `${pageSetup.marginLeftPx}px` }" @mousedown="startDrag('left', $event)" />
              <div class="ruler-handle" :style="{ left: `${pageWidth - pageSetup.marginRightPx}px` }" @mousedown="startDrag('right', $event)" />
            </div>

            <div class="molo-page" :style="pageStyle">
              <div v-if="pageSetup.watermarkText.trim()" class="molo-watermark-overlay">
                {{ pageSetup.watermarkText.trim() }}
              </div>

              <div v-if="pageSetup.headerText.trim()" class="molo-page-header-preview">
                {{ pageSetup.headerText.trim() }}
              </div>

              <EditorContent :editor="editor" />

              <div v-if="pageSetup.footerText.trim() || pageSetup.showPageNumbers" class="molo-page-footer-preview">
                <span>{{ pageSetup.footerText.trim() }}</span>
                <span v-if="pageSetup.showPageNumbers">Стр. 1 из {{ pageCount }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Нижняя статус-строка Word -->
    <footer class="molo-statusbar">
      <div class="status-left">
        <span>Стр: <b>{{ pageCount }}</b></span>
        <span>·</span>
        <span>Слов: <b>{{ wordCount }}</b></span>
        <span>·</span>
        <span>Символов: <b>{{ charCount }}</b> (без пробелов: {{ charCountNoSpaces }})</span>
        <span>·</span>
        <span>~{{ readingMinutes }} мин чтения</span>
        <span v-if="formatPainterActive" class="status-badge">
          <UIMoloSticker name="pen" :size="11" /> Выделите текст для применения стиля
        </span>
      </div>

      <div class="status-right">
        <UIMoloButton class="small transparent" title="Уменьшить масштаб" @click="zoom = Math.max(50, zoom - 10)">
          <UIMoloSticker name="zoom-out" :size="13" />
        </UIMoloButton>
        <input v-model.number="zoom" type="range" min="50" max="175" step="5" class="zoom-slider" />
        <UIMoloButton class="small transparent" title="Увеличить масштаб" @click="zoom = Math.min(175, zoom + 10)">
          <UIMoloSticker name="zoom-in" :size="13" />
        </UIMoloButton>
        <UIMoloButton class="small transparent" title="Сбросить масштаб 100%" @click="zoom = 100">
          {{ zoom }}%
        </UIMoloButton>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.molo-editor-root {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: #eef0f3;
  position: relative;
  font-family: inherit;
}

.sheet-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  background: #181920;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  z-index: 25;
  flex-shrink: 0;
}

.toolbar-sep {
  width: 1px;
  align-self: stretch;
  background: rgba(255, 255, 255, 0.15);
  margin: 2px 6px;
}

.toolbar-group {
  display: flex;
  align-items: center;
  gap: 6px;
}

/* Поиск и замена */
.doc-search-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 7px 14px;
  background: #1d1f29;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  color: #fff;
  font-size: 12px;
  z-index: 20;
}

.search-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.search-input-wrap {
  width: 260px;
}

.replace-lbl {
  font-size: 11px;
  color: #9ca3af;
}

.search-count {
  font-size: 11px;
  color: #38bdf8;
  min-width: 72px;
}

/* Лента инструментов в фирменном тёмном стиле MoloFlow */
.molo-ribbon {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 12px;
  background: #1b1d26;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  flex-wrap: wrap;
  flex-shrink: 0;
  color: #e2e8f0;
  z-index: 18;
}

.ribbon-group {
  display: flex;
  align-items: center;
  gap: 4px;
  position: relative;
}

.group-label {
  font-size: 11px;
  font-weight: 600;
  color: #94a3b8;
  margin-right: 2px;
}

.ribbon-sep {
  width: 1px;
  align-self: stretch;
  background: rgba(255, 255, 255, 0.12);
  margin: 2px 5px;
}

.ribbon-select-box.w-xs { width: 64px; }
.ribbon-select-box.w-sm { width: 82px; }
.ribbon-select-box.w-md { width: 132px; }
.ribbon-select-box.w-lg { width: 148px; }

.ribbon-input-box { width: 130px; }
.ribbon-input-box.short { width: 110px; }

.color-swatch {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 6px;
  cursor: pointer;
  color: #e2e8f0;
}

.color-swatch:hover {
  background: rgba(56, 189, 248, 0.16);
  border-color: rgba(56, 189, 248, 0.4);
}

.color-swatch.mini-swatch {
  width: 24px;
  height: 24px;
}

.color-swatch input[type='color'] {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}

/* Выпадающие меню */
.molo-dropdown-menu {
  position: absolute;
  top: calc(100% + 5px);
  left: 0;
  min-width: 196px;
  background: #1a1c26;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 8px;
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
  padding: 5px;
  z-index: 120;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.menu-item-btn {
  justify-content: flex-start !important;
  text-align: left;
}

.molo-inline-popup {
  position: absolute;
  top: calc(100% + 5px);
  left: 0;
  width: 260px;
  background: #1a1c26;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 8px;
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
  padding: 10px;
  z-index: 120;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.popup-title {
  font-size: 11px;
  font-weight: 700;
  color: #cbd5e1;
}

.popup-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.symbols-grid-popup {
  position: absolute;
  top: calc(100% + 5px);
  right: 0;
  width: 256px;
  background: #1a1c26;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 8px;
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
  padding: 8px;
  z-index: 120;
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 4px;
}

.sym-btn {
  min-width: 0 !important;
  padding: 0 !important;
}

/* Шаблоны */
.templates-strip {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.tpl-chip-btn {
  gap: 6px !important;
}

.tpl-cat {
  font-size: 9.5px;
  text-transform: uppercase;
  color: #38bdf8;
  background: rgba(56, 189, 248, 0.14);
  padding: 1px 5px;
  border-radius: 4px;
  font-weight: 700;
}

.tpl-name {
  font-size: 11.5px;
  font-weight: 600;
}

/* Селектор таблиц */
.word-table-picker-dropdown {
  position: absolute;
  top: calc(100% + 5px);
  left: 0;
  background: #1a1c26;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 8px;
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
  padding: 10px;
  z-index: 120;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 220px;
}

.picker-header {
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  padding-bottom: 5px;
}

.picker-size-label {
  font-size: 12px;
  font-weight: 600;
  color: #e2e8f0;
}

.picker-grid-matrix {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 5px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 6px;
  cursor: pointer;
}

.picker-matrix-row {
  display: flex;
  gap: 3px;
}

.picker-cell-box {
  width: 16px;
  height: 16px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 2px;
  transition: background 0.08s, border-color 0.08s;
}

.picker-cell-box.selected {
  background: rgba(56, 189, 248, 0.45);
  border-color: #38bdf8;
}

.picker-custom-inputs {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 11px;
  color: #94a3b8;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  padding-top: 6px;
}

.custom-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.cell-bg-picker {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: 2px;
}

.swatches-row {
  display: flex;
  align-items: center;
  gap: 3px;
}

.color-dot {
  width: 20px !important;
  height: 20px !important;
  min-width: 20px !important;
  min-height: 20px !important;
  padding: 0 !important;
  border-radius: 4px !important;
  border: 1px solid rgba(255, 255, 255, 0.35) !important;
}

/* Тело: Оглавление + Холст */
.molo-editor-body {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

.molo-outline-sidebar {
  width: 230px;
  flex-shrink: 0;
  background: #181a22;
  border-right: 1px solid rgba(255, 255, 255, 0.1);
  display: flex;
  flex-direction: column;
  color: #e2e8f0;
  overflow-y: auto;
}

.outline-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  font-size: 12px;
  font-weight: 700;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}

.outline-empty {
  padding: 14px 12px;
  font-size: 11.5px;
  color: #94a3b8;
  line-height: 1.45;
}

.outline-list {
  list-style: none;
  margin: 0;
  padding: 6px 4px;
}

.outline-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border-radius: 5px;
  cursor: pointer;
  font-size: 12px;
}

.outline-item:hover {
  background: rgba(56, 189, 248, 0.14);
}

.outline-lvl {
  font-size: 9px;
  font-weight: 700;
  color: #38bdf8;
  background: rgba(56, 189, 248, 0.16);
  padding: 1px 4px;
  border-radius: 3px;
  flex-shrink: 0;
}

.outline-txt {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.molo-editor-canvas {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 24px 24px 60px;
  display: flex;
  justify-content: safe center;
  align-items: flex-start;
}

.molo-zoom-shell {
  flex-shrink: 0;
}

.molo-page-wrap {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  flex-shrink: 0;
}

.molo-ruler {
  position: relative;
  height: 22px;
  background: #fff;
  border: 1px solid #d7dbe0;
  border-bottom: none;
  border-radius: 4px 4px 0 0;
  user-select: none;
}

.ruler-margin-shade {
  position: absolute;
  top: 0;
  bottom: 0;
  background: #e7eaee;
}
.ruler-margin-shade.left { left: 0; }
.ruler-margin-shade.right { right: 0; }

.ruler-tick {
  position: absolute;
  top: 12px;
  width: 1px;
  height: 8px;
  background: #99a1ab;
}

.ruler-label {
  position: absolute;
  top: -13px;
  left: 2px;
  font-size: 9px;
  color: #6b7280;
}

.ruler-handle {
  position: absolute;
  top: 0;
  width: 10px;
  height: 22px;
  margin-left: -5px;
  cursor: ew-resize;
  z-index: 5;
}

.ruler-handle::before {
  content: '';
  position: absolute;
  left: 3px;
  right: 3px;
  top: 4px;
  bottom: 4px;
  background: #2b7de9;
  border-radius: 2px;
}

.molo-page {
  position: relative;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2), 0 10px 30px rgba(0, 0, 0, 0.15);
  border-radius: 0 0 4px 4px;
  color: #111827;
  color-scheme: light;
  caret-color: #111827;
  cursor: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='20' viewBox='0 0 16 20'%3E%3Cpath d='M5 2h6M5 18h6M8 2v16' stroke='%23ffffff' stroke-width='3.5' stroke-linecap='round'/%3E%3Cpath d='M5 2h6M5 18h6M8 2v16' stroke='%23111827' stroke-width='1.6' stroke-linecap='round'/%3E%3C/svg%3E") 8 10, text;
  box-sizing: border-box;
  overflow: hidden;
}

.molo-watermark-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 64px;
  font-weight: 800;
  letter-spacing: 6px;
  color: rgba(15, 23, 42, 0.06);
  transform: rotate(-35deg);
  pointer-events: none;
  user-select: none;
  z-index: 0;
}

.molo-page-header-preview {
  position: absolute;
  top: 22px;
  left: var(--ml);
  right: var(--mr);
  font-size: 9.5pt;
  color: #64748b;
  text-align: right;
  border-bottom: 1px dashed #e2e8f0;
  padding-bottom: 4px;
  pointer-events: none;
}

.molo-page-footer-preview {
  position: absolute;
  bottom: 20px;
  left: var(--ml);
  right: var(--mr);
  font-size: 9.5pt;
  color: #64748b;
  display: flex;
  justify-content: space-between;
  border-top: 1px dashed #e2e8f0;
  padding-top: 4px;
  pointer-events: none;
}

/* Стили ProseMirror контента */
.molo-page :deep(.ProseMirror) {
  position: relative;
  z-index: 1;
  outline: none;
  display: flex;
  flex-direction: column;
  font-family: Arial, 'Liberation Sans', Helvetica, sans-serif;
  font-size: 10.5pt;
  line-height: 1.15;
  color: #111827;
  caret-color: #111827;
  cursor: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='20' viewBox='0 0 16 20'%3E%3Cpath d='M5 2h6M5 18h6M8 2v16' stroke='%23ffffff' stroke-width='3.5' stroke-linecap='round'/%3E%3Cpath d='M5 2h6M5 18h6M8 2v16' stroke='%23111827' stroke-width='1.6' stroke-linecap='round'/%3E%3C/svg%3E") 8 10, text;
  word-wrap: break-word;
  overflow-wrap: break-word;
}
.molo-page :deep(.ProseMirror.resize-cursor) {
  cursor: col-resize !important;
}

.molo-page :deep(.ProseMirror > *) {
  flex: none;
  min-width: 0;
  max-width: 100%;
  margin: 0 0 4px;
}

.molo-page :deep(.ProseMirror > ul),
.molo-page :deep(.ProseMirror > ol) {
  margin-top: 2px;
  margin-bottom: 4px;
  padding-left: 24px;
}

.molo-page :deep(.ProseMirror p) {
  margin: 0 0 3px;
}

.molo-page :deep(.ProseMirror a) {
  color: #1d4ed8;
  text-decoration: underline;
  cursor: pointer;
}

.molo-page :deep(.ProseMirror code) {
  background: #f1f5f9;
  color: #0f172a;
  padding: 1px 4px;
  border-radius: 3px;
  font-family: 'Courier New', monospace;
  font-size: 9.5pt;
}

.molo-page :deep(.ProseMirror blockquote) {
  border-left: 3px solid #2b7de9;
  padding-left: 10px;
  margin: 6px 0;
  color: #475569;
  font-style: italic;
}

.molo-page :deep(.ProseMirror > h1) { font-size: 19pt; font-weight: 700; margin: 10px 0 4px; }
.molo-page :deep(.ProseMirror > h2) { font-size: 14pt; font-weight: 700; margin: 8px 0 3px; }
.molo-page :deep(.ProseMirror > h3) { font-size: 12pt; font-weight: 700; margin: 6px 0 2px; }
.molo-page :deep(.ProseMirror > h4) { font-size: 10.5pt; font-weight: 700; margin: 5px 0 2px; color: #334155; }

/* Callout-выноски */
.molo-page :deep(.molo-callout) {
  padding: 9px 14px;
  border-radius: 6px;
  border-left: 4px solid #2563eb;
  background: #eff6ff;
  margin: 8px 0;
  color: #1e293b;
}
.molo-page :deep(.molo-callout-warning) { border-left-color: #d97706; background: #fffbeb; }
.molo-page :deep(.molo-callout-success) { border-left-color: #16a34a; background: #f0fdf4; }
.molo-page :deep(.molo-callout-note) { border-left-color: #64748b; background: #f8fafc; }

/* Чек-лист */
.molo-page :deep(.molo-checklist-item) {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 3px 0;
}
.molo-page :deep(.molo-checklist-box) {
  margin-top: 3px;
  width: 15px;
  height: 15px;
  accent-color: #16a34a;
  cursor: pointer;
  flex-shrink: 0;
}
.molo-page :deep(.molo-checklist-text) {
  flex: 1;
  min-width: 0;
}
.molo-page :deep(.molo-checklist-item.is-checked .molo-checklist-text) {
  text-decoration: line-through;
  color: #64748b;
}

/* Принудительный разрыв страницы */
.molo-page :deep(.molo-manual-pagebreak) {
  text-align: center;
  font-size: 10px;
  color: #2563eb;
  letter-spacing: 1px;
  padding: 4px 0;
  margin: 8px 0;
  border-top: 1px dashed #93c5fd;
  border-bottom: 1px dashed #93c5fd;
  background: #eff6ff;
  user-select: none;
}

/* Подсветка поиска */
.molo-page :deep(.molo-search-hit) {
  background: #fef08a;
  color: #111;
  border-radius: 2px;
}
.molo-page :deep(.molo-search-hit-active) {
  background: #f97316;
  color: #fff;
}

/* Таблицы, режимы ширины и перетаскивание границ столбцов */
.molo-page :deep(.tableWrapper) {
  overflow-x: auto;
  margin: 6px 0;
  padding: 2px 0;
}
.molo-page :deep(table) {
  border-collapse: collapse;
  width: 100%;
  max-width: 100%;
  margin: 0;
  table-layout: fixed;
}
.molo-page :deep(table[data-table-width="85%"]) {
  width: 85%;
}
.molo-page :deep(table[data-table-width="75%"]) {
  width: 75%;
}
.molo-page :deep(table[data-table-width="50%"]) {
  width: 50%;
}
.molo-page :deep(table[data-table-layout="auto"]) {
  table-layout: auto !important;
  width: auto !important;
  min-width: 0;
  max-width: 100%;
}
.molo-page :deep(table[data-table-layout="auto"] colgroup col) {
  width: auto !important;
  min-width: 0 !important;
}
.molo-page :deep(table[data-table-layout="auto"] td),
.molo-page :deep(table[data-table-layout="auto"] th) {
  width: auto !important;
  min-width: 44px;
}
.molo-page :deep(table[data-table-align="center"]) {
  margin-left: auto;
  margin-right: auto;
}
.molo-page :deep(table[data-table-align="right"]) {
  margin-left: auto;
  margin-right: 0;
}
.molo-page :deep(td),
.molo-page :deep(th) {
  border: 1px solid #cbd5e1;
  padding: 5px 8px;
  word-wrap: break-word;
  overflow-wrap: break-word;
  vertical-align: top;
  position: relative;
  min-width: 32px;
  box-sizing: border-box;
}
.molo-page :deep(.column-resize-handle) {
  position: absolute;
  right: -2px;
  top: 0;
  bottom: -2px;
  width: 4px;
  background-color: #2563eb;
  cursor: col-resize;
  pointer-events: none;
  z-index: 20;
}
.molo-page :deep(th) {
  background-color: #f1f5f9;
  font-weight: 600;
}
.molo-page :deep(table.molo-tbl-zebra tr:nth-child(even) td) {
  background-color: #f8fafc;
}
.molo-page :deep(table.molo-tbl-accent th) {
  background-color: #1d4ed8;
  color: #ffffff;
}
.molo-page :deep(table.molo-tbl-borderless td),
.molo-page :deep(table.molo-tbl-borderless th) {
  border: 1px dashed rgba(148, 163, 184, 0.35);
  background: transparent;
}
.molo-page :deep(.selectedCell:after) {
  z-index: 2;
  position: absolute;
  content: "";
  inset: 0;
  background: rgba(56, 189, 248, 0.22);
  pointer-events: none;
}

.molo-page :deep(pre) {
  background: #1e1e26;
  color: #f1f5f9;
  border-radius: 6px;
  padding: 8px 12px;
  font-family: monospace;
  font-size: 10pt;
  overflow-x: auto;
}
.molo-page :deep(pre code) {
  background: transparent;
  color: inherit;
  padding: 0;
}
.molo-page :deep(img.ProseMirror-selectednode) {
  outline: 2px solid #2563eb;
  outline-offset: 2px;
}

.molo-page :deep(.molo-pb) {
  position: relative;
  margin-top: 0 !important;
  margin-bottom: 0 !important;
  pointer-events: none;
  user-select: none;
}
.molo-page :deep(.molo-pb-band) {
  position: absolute;
  left: calc(-1 * var(--ml));
  right: calc(-1 * var(--mr));
  background: #eef0f3;
  box-shadow: inset 0 8px 8px -8px rgba(0, 0, 0, 0.25), inset 0 -8px 8px -8px rgba(0, 0, 0, 0.25);
}
.molo-page :deep(.molo-pb-end) {
  margin: 0 !important;
  pointer-events: none;
  user-select: none;
}

/* Нижняя статус-строка */
.molo-statusbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 14px;
  background: #181920;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  color: #9ca3af;
  font-size: 11px;
  flex-shrink: 0;
  z-index: 20;
}

.status-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.status-left b {
  color: #e2e8f0;
}

.status-badge {
  background: rgba(37, 99, 235, 0.25);
  color: #93c5fd;
  padding: 1px 8px;
  border-radius: 4px;
  font-weight: 600;
}

.status-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.zoom-slider {
  width: 84px;
  accent-color: #38bdf8;
  cursor: pointer;
}

.zoom-btn,
.zoom-reset-btn {
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #e2e8f0;
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
  cursor: pointer;
}

.zoom-btn:hover,
.zoom-reset-btn:hover {
  background: rgba(56, 189, 248, 0.2);
}
</style>
