<script lang="ts" setup>
import {computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, toRaw, watch} from 'vue'
import type {FUniver, Univer} from '@univerjs/presets'
import {createUniver, LocaleType, mergeLocales} from '@univerjs/presets'
import {UniverSheetsCorePreset} from '@univerjs/preset-sheets-core'
import UniverPresetSheetsCoreRuRU from '@univerjs/preset-sheets-core/locales/ru-RU'
import '@univerjs/preset-sheets-core/lib/index.css'
import * as XLSX from 'xlsx'
import {type DirectoryLookupItem, useDirectoryInterpolator} from '~/composables/useDirectoryInterpolator'
import DirectorySuggestDropdown from '~/components/directory/DirectorySuggestDropdown.vue'
import type {ApiImportPayload, ApiSource} from '~/composables/table/useApiTable'
import {
  EXCEL_FORMULAS,
  EXCEL_TEMPLATES,
  colIndexToLetter,
  computeSelectionStats,
  exportActiveSheetToCsv,
  exportActiveSheetToJson,
  extractActiveSheetMatrix,
  printActiveSheet,
  type ExcelFormulaHint,
  type ExcelTemplateDef,
  type SelectionStats,
} from '~/utils/office/excelTools'

const props = defineProps<{
  modelValue?: Record<string, any>
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', data: Record<string, any>): void
  (e: 'resolve-variable', payload: { rawExpression: string; apply: (replacement: string) => void }): void
}>()

const {fetchAllDirectories, fetchDefinitions, customDefs} = useDirectoryInterpolator()

const containerEl = ref<HTMLElement | null>(null)
const suggestDropdownRef = ref<InstanceType<typeof DirectorySuggestDropdown> | null>(null)

/* ── Выпадающие панели инструментов Excel ── */
const activeMenu = ref<null | 'export' | 'templates' | 'data' | 'formulas' | 'directory'>(null)
const selectionStats = ref<SelectionStats | null>(null)
const sheetFrozen = ref(false)
const toastMessage = ref('')
let toastTimer: ReturnType<typeof setTimeout> | null = null

function showToast(msg: string) {
  toastMessage.value = msg
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toastMessage.value = ''
  }, 2600)
}

function toggleMenu(name: 'export' | 'templates' | 'data' | 'formulas' | 'directory') {
  activeMenu.value = activeMenu.value === name ? null : name
}

function handleToolbarOutsideClick(e: MouseEvent) {
  if (!(e.target as HTMLElement)?.closest('.excel-popover-host')) {
    activeMenu.value = null
  }
}

const directorySlugs = computed(() => {
  const map = new Map<string, { slug: string; title: string; count: number }>()
  for (const item of allDirectoryItems.value) {
    const slug = item.directorySlug || 'default'
    const existing = map.get(slug)
    if (existing) {
      existing.count++
    } else {
      map.set(slug, {
        slug,
        title: item.directoryTitle || slug,
        count: 1,
      })
    }
  }
  return Array.from(map.values())
})

let univerInstance: Univer | null = null
let univerAPIInstance: FUniver | null = null
let saveTimeout: ReturnType<typeof setTimeout> | null = null
let commandUnsub: (() => void) | null = null
let resizeObserver: ResizeObserver | null = null
let lastEmitted: any = null

const graphModalOpen = ref(false)
const graphMatrixHeaders = ref<string[]>([])
const graphMatrixRows = ref<any[][]>()

/* ── Состояние подсказчика ── */
const suggestVisible = ref(false)
const suggestCoords = reactive({x: 0, y: 0})
const suggestQuery = ref('')
const allDirectoryItems = ref<DirectoryLookupItem[]>([])

let editCtx: { row: number; col: number; text: string } | null = null
let lastResolveKey = ''
let editDisposables: Array<{ dispose: () => void } | (() => void)> = []

const IMPORT_DEFAULT_ROW_H = 20
const IMPORT_DEFAULT_COL_W = 64

/* ── Подключённые API-источники ── */
const API_SOURCES_KEY = 'moloApiSources'
const apiModalOpen = ref(false)
const apiSources = ref<ApiSource[]>([])

function openMoloGraph() {
  const wb: any = univerAPIInstance?.getActiveWorkbook()
  if (!wb) return

  const sheet = wb.getActiveSheet()
  if (!sheet) return

  const range = sheet.getDataRange?.() || sheet.getRange(0, 0, sheet.getRowCount(), sheet.getColumnCount())
  const rawValues: any[][] = range.getValues?.() || []

  if (!rawValues.length) {
    alert('Лист пуст — нечего анализировать')
    return
  }

  // Первая строка — заголовки, остальные — строки данных
  const [headers, ...rows] = rawValues
  graphMatrixHeaders.value = (headers || []).map((h, i) => String(h || `Колонка ${i + 1}`))
  graphMatrixRows.value = rows.filter(r => r.some(c => c !== null && c !== undefined && c !== ''))

  graphModalOpen.value = true
}

function readSources(data?: Record<string, any> | null): ApiSource[] {
  const list = data?.[API_SOURCES_KEY]
  return Array.isArray(list) ? JSON.parse(JSON.stringify(list)) : []
}

function stripSources(data: Record<string, any>): Record<string, any> {
  if (!data || typeof data !== 'object') return data || {}
  if (!(API_SOURCES_KEY in data)) return data
  const {[API_SOURCES_KEY]: _omit, ...rest} = data
  return rest
}

function sanitizeWorkbookData(data?: Record<string, any> | null): Record<string, any> {
  if (!data || typeof data !== 'object' || !Object.keys(data).length) {
    return {
      name: 'Новая таблица',
      sheetOrder: ['sheet_default'],
      sheets: {
        sheet_default: {
          id: 'sheet_default',
          name: 'Лист 1',
          rowCount: 100,
          columnCount: 26,
          defaultColumnWidth: 88,
          defaultRowHeight: 24,
          cellData: {},
          columnData: {},
          rowData: {}
        }
      }
    }
  }
  const clean = stripSources(data)
  if (clean.sheets && typeof clean.sheets === 'object') {
    for (const sId of Object.keys(clean.sheets)) {
      const s = clean.sheets[sId]
      if (!s) continue
      if (!s.defaultColumnWidth || s.defaultColumnWidth <= 0) s.defaultColumnWidth = 88
      if (!s.defaultRowHeight || s.defaultRowHeight <= 0) s.defaultRowHeight = 24
      if (!s.columnData) s.columnData = {}
      if (!s.rowData) s.rowData = {}
      if (typeof s.columnData === 'object') {
        for (const cKey of Object.keys(s.columnData)) {
          if (s.columnData[cKey]?.w != null && s.columnData[cKey].w <= 0) {
            s.columnData[cKey].w = 88
          }
        }
      }
    }
  }
  return clean
}

function serializeSources(): ApiSource[] {
  return apiSources.value.map((s) => {
    const copy: ApiSource = JSON.parse(JSON.stringify(s))
    if (!copy.saveHeaders) {
      copy.needsHeaders = copy.needsHeaders || copy.headers.some(h => h.value) || Boolean(copy.authPassword)
      copy.headers = copy.headers.map(h => ({key: h.key, value: ''}))
      copy.authPassword = '' // стираем ключ ЮKassa из сохранённого JSON таблицы
    }
    return copy
  })
}

function flushEmit(workbook?: any) {
  if (saveTimeout) {
    clearTimeout(saveTimeout)
    saveTimeout = null
  }
  const base = (workbook ?? univerAPIInstance?.getActiveWorkbook())?.save()
  if (!base) return
  const extra: Record<string, any> = {}
  if (apiSources.value.length) extra[API_SOURCES_KEY] = serializeSources()
  const snapshot = Object.keys(extra).length ? {...base, ...extra} : base
  lastEmitted = snapshot
  emit('update:modelValue', snapshot)
}

function scheduleEmit() {
  if (saveTimeout) clearTimeout(saveTimeout)
  saveTimeout = setTimeout(() => flushEmit(), 500)
}

function replaceWorkbook(data: Record<string, any>) {
  const api = univerAPIInstance
  if (!api) return null
  try {
    const oldId = api.getActiveWorkbook()?.getId()
    if (oldId) (api as any).disposeUnit?.(oldId)
    apiSources.value = readSources(data)
    return api.createWorkbook(sanitizeWorkbookData(data))
  } catch (e) {
    console.error('Не удалось загрузить таблицу', e)
    return null
  }
}

function sheetToWs(sheet: any): XLSX.WorkSheet {
  const cellData = sheet.cellData || {}
  const colData = sheet.columnData || {}
  const rowData = sheet.rowData || {}
  const defW = sheet.defaultColumnWidth || 88
  const defH = sheet.defaultRowHeight || 24

  const ws: XLSX.WorkSheet = {}
  let maxR = 0
  let maxC = 0

  for (const rKey of Object.keys(cellData)) {
    const row = cellData[rKey] || {}
    for (const cKey of Object.keys(row)) {
      const cell = row[cKey]
      const empty = !cell || cell.v === undefined || cell.v === null || cell.v === ''
      if (!cell || (empty && !cell.f)) continue

      const r = Number(rKey)
      const c = Number(cKey)
      maxR = Math.max(maxR, r)
      maxC = Math.max(maxC, c)

      let out: XLSX.CellObject
      if (cell.t === 3) {
        out = {t: 'b', v: cell.v === true || cell.v === 1 || cell.v === 'TRUE'}
      } else if (typeof cell.v === 'number' || (cell.t === 2 && Number.isFinite(Number(cell.v)))) {
        out = {t: 'n', v: Number(cell.v)}
      } else {
        out = {t: 's', v: String(cell.v ?? '')}
      }
      if (cell.f) out.f = String(cell.f).replace(/^=/, '')
      ws[XLSX.utils.encode_cell({r, c})] = out
    }
  }

  const merges = (sheet.mergeData || []).map((m: any) => ({
    s: {r: m.startRow, c: m.startColumn},
    e: {r: m.endRow, c: m.endColumn},
  }))
  merges.forEach((m: any) => {
    maxR = Math.max(maxR, m.e.r)
    maxC = Math.max(maxC, m.e.c)
  })
  Object.keys(rowData).forEach(k => {
    if (rowData[k]?.h) maxR = Math.max(maxR, Number(k))
  })
  Object.keys(colData).forEach(k => {
    if (colData[k]?.w) maxC = Math.max(maxC, Number(k))
  })

  ws['!ref'] = XLSX.utils.encode_range({s: {r: 0, c: 0}, e: {r: maxR, c: maxC}})
  if (merges.length) ws['!merges'] = merges

  ws['!cols'] = Array.from({length: maxC + 1}, (_, c) => ({
    wpx: colData[c]?.w ?? defW,
    hidden: colData[c]?.hd === 1,
  }))
  ws['!rows'] = Array.from({length: maxR + 1}, (_, r) => ({
    hpx: rowData[r]?.h ?? rowData[r]?.ah ?? defH,
    hidden: rowData[r]?.hd === 1,
  }))

  return ws
}

function exportToXlsx() {
  const data = univerAPIInstance?.getActiveWorkbook()?.save()
  if (!data) return

  const wb = XLSX.utils.book_new()
  const used = new Set<string>()
  for (const id of data.sheetOrder || []) {
    const sheet = data.sheets?.[id]
    if (!sheet) continue
    let name = String(sheet.name || 'Лист').replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || 'Лист'
    while (used.has(name.toLowerCase())) name = `${name.slice(0, 28)}_${used.size}`
    used.add(name.toLowerCase())
    XLSX.utils.book_append_sheet(wb, sheetToWs(sheet), name)
  }
  if (!wb.SheetNames.length) return

  const fileName = String(data.name || 'table').replace(/[\\/:*?"<>|]/g, '_')
  XLSX.writeFile(wb, `${fileName}.xlsx`)
}

function triggerExcelImport() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.xlsx,.xls,.csv,.ods'
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file || !univerAPIInstance) return

    try {
      const buf = await file.arrayBuffer()
      const wb = XLSX.read(buf, {type: 'array', cellStyles: true})

      const sheets: Record<string, any> = {}
      const sheetOrder: string[] = []
      wb.SheetNames.forEach((sheetName, i) => {
        const id = `sheet_${i + 1}`
        sheets[id] = wsToSheet(wb.Sheets[sheetName], id, sheetName)
        sheetOrder.push(id)
      })

      const workbook = replaceWorkbook({
        id: `wb_${Date.now()}`,
        name: file.name.replace(/\.[^.]+$/, ''),
        sheetOrder,
        sheets,
      })
      flushEmit(workbook)
    } catch (e) {
      console.error('Ошибка импорта таблицы', e)
      alert('Не удалось прочитать файл. Проверьте, что это валидная таблица (.xlsx, .xls, .csv)')
    }
  }
  input.click()
}

function wsToSheet(ws: XLSX.WorkSheet, id: string, name: string) {
  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1:A1')
  const cellData: Record<number, Record<number, any>> = {}

  for (const addr of Object.keys(ws)) {
    if (addr[0] === '!') continue
    const cell = ws[addr] as XLSX.CellObject
    if (!cell || ((cell.v === undefined || cell.v === null) && !cell.f)) continue

    const {r, c} = XLSX.utils.decode_cell(addr)
    const out: Record<string, any> = {}
    if (cell.t === 'n') {
      out.v = cell.v
      out.t = 2
    } else if (cell.t === 'b') {
      out.v = cell.v ? 1 : 0
      out.t = 3
    } else if (cell.t === 'e') {
      out.v = cell.w ?? '#ERROR'
      out.t = 1
    } else {
      out.v = cell.v instanceof Date ? cell.v.toISOString() : String(cell.v ?? '')
      out.t = 1
    }
    if (cell.f) out.f = `=${cell.f}`
    if (!cellData[r]) cellData[r] = {}
    cellData[r][c] = out
  }

  const mergeData = (ws['!merges'] || []).map((m: any) => ({
    startRow: m.s.r,
    endRow: m.e.r,
    startColumn: m.s.c,
    endColumn: m.e.c,
  }))

  const columnData: Record<number, any> = {}
  ;(ws['!cols'] || []).forEach((col: XLSX.ColInfo, i: number) => {
    if (!col) return
    const w = col.wpx ?? (col.wch != null ? col.wch * 7 + 5 : col.width != null ? col.width * 7 + 5 : undefined)
    if (w || col.hidden) columnData[i] = {...(w ? {w: Math.round(w)} : {}), ...(col.hidden ? {hd: 1} : {})}
  })

  const rowData: Record<number, any> = {}
  ;(ws['!rows'] || []).forEach((row: XLSX.RowInfo, i: number) => {
    if (!row) return
    const h = row.hpx ?? (row.hpt != null ? (row.hpt * 96) / 72 : undefined)
    if (h || row.hidden) rowData[i] = {...(h ? {h: Math.round(h)} : {}), ...(row.hidden ? {hd: 1} : {})}
  })

  return {
    id,
    name,
    cellData,
    rowCount: Math.max(range.e.r + 1 + 20, 100),
    columnCount: Math.max(range.e.c + 1 + 5, 26),
    defaultRowHeight: IMPORT_DEFAULT_ROW_H,
    defaultColumnWidth: IMPORT_DEFAULT_COL_W,
    mergeData,
    columnData,
    rowData,
  }
}

/* ───────────────────────── Импорт из API ───────────────────────── */

const API_DATE_FALLBACK_COL_W = 64

function toUniverCell(v: any) {
  return typeof v === 'string' && v.startsWith('=') ? {v, t: 1} : v
}

function uniqueSheetName(wb: any, wanted: string): string {
  const used = new Set<string>((wb.getSheets?.() ?? []).map((s: any) => String(s.getSheetName()).toLowerCase()))
  const base = (String(wanted || 'API').replace(/[\\/?*[\]:]/g, '_').slice(0, 28).trim()) || 'API'
  let name = base
  let i = 2
  while (used.has(name.toLowerCase())) name = `${base} ${i++}`
  return name
}

function ensureSheetCapacity(sheet: any, needRows: number, needCols: number) {
  try {
    const maxRows = sheet.getMaxRows?.() ?? 0
    if (needRows > maxRows) {
      if (sheet.setRowCount) sheet.setRowCount(needRows + 20)
      else sheet.insertRows?.(Math.max(0, maxRows - 1), needRows - maxRows + 20)
    }
    const maxCols = sheet.getMaxColumns?.() ?? 0
    if (needCols > maxCols) {
      if (sheet.setColumnCount) sheet.setColumnCount(needCols + 2)
      else sheet.insertColumns?.(Math.max(0, maxCols - 1), needCols - maxCols + 2)
    }
  } catch (e) {
    console.warn('Не удалось расширить лист', e)
  }
}

function handleApiImport({source, matrix, target}: ApiImportPayload) {
  const wb: any = univerAPIInstance?.getActiveWorkbook()
  if (!wb) return

  try {
    const cols = matrix.headers.length
    const values: any[][] = [matrix.headers, ...matrix.rows].map(r => r.map(toUniverCell))
    let sheet: any = null
    let anchorRow = 0
    let anchorCol = 0
    let isNewSheet = false
    let isRefresh = false

    if (target === 'refresh' && source.sheetId) {
      sheet = wb.getSheetBySheetId?.(source.sheetId) ?? null
      if (sheet) {
        isRefresh = true
        anchorRow = source.anchorRow ?? 0
        anchorCol = source.anchorCol ?? 0
        if (source.lastRows && source.lastCols) {
          const old = sheet.getRange(anchorRow, anchorCol, source.lastRows, source.lastCols)
          if (old.clearContent) old.clearContent()
          else old.clear?.()
        }
      }
    }

    if (!sheet && target === 'active') {
      sheet = wb.getActiveSheet()
      const sel = sheet?.getSelection?.()?.getActiveRange?.() ?? sheet?.getActiveRange?.()
      anchorRow = sel?.getRow?.() ?? 0
      anchorCol = sel?.getColumn?.() ?? 0
    }

    if (!sheet) {
      sheet = wb.create(uniqueSheetName(wb, source.name), values.length + 20, Math.max(cols + 5, 26))
      isNewSheet = true
      anchorRow = 0
      anchorCol = 0
    }

    ensureSheetCapacity(sheet, anchorRow + values.length, anchorCol + cols)
    sheet.getRange(anchorRow, anchorCol, values.length, cols).setValues(values)

    if (!isRefresh) {
      try {
        const head = sheet.getRange(anchorRow, anchorCol, 1, cols)
        head.setFontWeight?.('bold')
        head.setBackground?.('#242938')
        head.setFontColor?.('#ffffff')

        // Устанавливаем ширину колонок из трансформера или вычисляем автоматически
        if (matrix.columnWidths && matrix.columnWidths.length === cols) {
          for (let c = 0; c < cols; c++) {
            sheet.setColumnWidth?.(anchorCol + c, matrix.columnWidths[c])
          }
        } else {
          const sample = values.slice(0, 200)
          for (let c = 0; c < cols; c++) {
            let maxLen = 0
            for (const row of sample) {
              const cell: any = row[c]
              const len = String(typeof cell === 'object' && cell !== null ? cell.v : cell ?? '').length
              if (len > maxLen) maxLen = len
            }
            const w = Math.min(320, Math.max(API_DATE_FALLBACK_COL_W, maxLen * 7 + 20))
            sheet.setColumnWidth?.(anchorCol + c, w)
          }
        }

        if (isNewSheet) sheet.setFrozenRows?.(1)
      } catch (e) {
        console.warn('Не удалось оформить таблицу', e)
      }
    }

    const saved: ApiSource = {
      ...source,
      needsHeaders: source.saveHeaders ? false : (source.headers.some(h => h.value) || Boolean(source.authPassword) || source.needsHeaders),
      sheetId: sheet.getSheetId(),
      sheetName: sheet.getSheetName(),
      anchorRow,
      anchorCol,
      lastRows: values.length,
      lastCols: cols,
      lastSyncAt: new Date().toISOString(),
    }
    const idx = apiSources.value.findIndex(s => s.id === saved.id)
    if (idx >= 0) apiSources.value.splice(idx, 1, saved)
    else apiSources.value.push(saved)

    wb.setActiveSheet?.(sheet)
    flushEmit()
  } catch (e) {
    console.error('Ошибка вставки данных из API', e)
    alert('Не удалось вставить данные в таблицу. Подробности — в консоли браузера.')
  }
}

function removeApiSource(id: string) {
  apiSources.value = apiSources.value.filter(s => s.id !== id)
  flushEmit()
}

/* ───────────────────────── Прокачанные инструменты Excel ───────────────────────── */

function createTemplateSheet(tpl: ExcelTemplateDef) {
  activeMenu.value = null
  const wb: any = univerAPIInstance?.getActiveWorkbook()
  if (!wb) return

  const values: any[][] = [tpl.headers, ...tpl.rows]
  const cols = tpl.headers.length
  const sheet = wb.create(uniqueSheetName(wb, tpl.sheetName), Math.max(values.length + 25, 100), Math.max(cols + 5, 26))
  ensureSheetCapacity(sheet, values.length, cols)
  sheet.getRange(0, 0, values.length, cols).setValues(values)

  try {
    const head = sheet.getRange(0, 0, 1, cols)
    head.setFontWeight?.('bold')
    head.setBackground?.('#1e293b')
    head.setFontColor?.('#ffffff')

    // Подсветка строк ИТОГО
    for (let r = 1; r < values.length; r++) {
      const rowText = values[r]!.map(v => String(v ?? '')).join(' ').toUpperCase()
      if (rowText.includes('ИТОГО') || rowText.includes('ВСЕГО') || rowText.includes('САЛЬДО')) {
        const totalRange = sheet.getRange(r, 0, 1, cols)
        totalRange.setFontWeight?.('bold')
        totalRange.setBackground?.('#e0f2fe')
      } else if (r % 2 === 0) {
        sheet.getRange(r, 0, 1, cols).setBackground?.('#f8fafc')
      }
    }

    if (tpl.widths) {
      tpl.widths.forEach((w, c) => sheet.setColumnWidth?.(c, w))
    }
    sheet.setFrozenRows?.(1)
  } catch (e) {
    console.warn('Ошибка стилизации шаблона:', e)
  }

  wb.setActiveSheet?.(sheet)
  flushEmit()
  showToast(`Создан лист «${tpl.title}» с живыми формулами`)
}

function importDirectoryAsSheet(slug: string, title: string) {
  activeMenu.value = null
  const wb: any = univerAPIInstance?.getActiveWorkbook()
  if (!wb) return

  const items = allDirectoryItems.value.filter(i => (i.directorySlug || 'default') === slug)
  if (!items.length) {
    showToast('Справочник пуст')
    return
  }

  const def = customDefs.value.find(d => d.slug === slug)
  const extraKeys = new Set<string>()
  if (def?.fields?.length) {
    def.fields.forEach((f: any) => {
      if (f.key && f.type !== 'file') extraKeys.add(f.key)
    })
  } else {
    items.slice(0, 30).forEach(it => {
      const attrs = it.raw?.attributes || {}
      Object.keys(attrs).forEach(k => {
        const v = attrs[k]
        if (typeof v !== 'object' && !String(v || '').startsWith('data:image/')) extraKeys.add(k)
      })
    })
  }

  const keysList = Array.from(extraKeys).slice(0, 15)
  const labelMap = new Map<string, string>()
  def?.fields?.forEach((f: any) => {
    if (f.key) labelMap.set(f.key, f.label || f.key)
  })

  const headers = ['Название', 'Код', ...keysList.map(k => labelMap.get(k) || k)]
  const rows = items.map(it => {
    const attrs = it.raw?.attributes || {}
    return [
      it.title || '',
      it.code || '',
      ...keysList.map(k => {
        const val = attrs[k] ?? it.raw?.[k] ?? ''
        return typeof val === 'boolean' ? (val ? 'Да' : 'Нет') : val
      }),
    ]
  })

  const values = [headers, ...rows]
  const cols = headers.length
  const sheet = wb.create(uniqueSheetName(wb, title), Math.max(values.length + 20, 100), Math.max(cols + 4, 26))
  ensureSheetCapacity(sheet, values.length, cols)
  sheet.getRange(0, 0, values.length, cols).setValues(values)

  try {
    const head = sheet.getRange(0, 0, 1, cols)
    head.setFontWeight?.('bold')
    head.setBackground?.('#1e293b')
    head.setFontColor?.('#ffffff')
    sheet.setFrozenRows?.(1)
  } catch {}

  wb.setActiveSheet?.(sheet)
  autoFitAllColumns(false)
  flushEmit()
  showToast(`Выгружено записей из «${title}»: ${rows.length}`)
}

function autoFitAllColumns(announce = true) {
  activeMenu.value = null
  const info = extractActiveSheetMatrix(univerAPIInstance)
  if (!info || !info.rows.length) return

  const cols = info.maxC + 1
  for (let c = 0; c < cols; c++) {
    let maxLen = 6
    for (let r = 0; r < Math.min(info.rows.length, 300); r++) {
      const len = String(info.rows[r]?.[c] ?? '').length
      if (len > maxLen) maxLen = len
    }
    const w = Math.min(360, Math.max(68, maxLen * 7.5 + 22))
    info.sheet.setColumnWidth?.(c, Math.round(w))
  }
  flushEmit()
  if (announce) showToast('Ширина всех колонок подобрана автоматически')
}

function toggleFreezeHeader() {
  activeMenu.value = null
  const sheet = univerAPIInstance?.getActiveWorkbook()?.getActiveSheet()
  if (!sheet) return
  sheetFrozen.value = !sheetFrozen.value
  try {
    sheet.setFrozenRows?.(sheetFrozen.value ? 1 : 0)
    flushEmit()
    showToast(sheetFrozen.value ? 'Первая строка (шапка) закреплена' : 'Закрепление строки снято')
  } catch (e) {
    console.warn('Freeze error:', e)
  }
}

function formatAsZebraTable() {
  activeMenu.value = null
  const info = extractActiveSheetMatrix(univerAPIInstance)
  if (!info || !info.rows.length) return

  const cols = info.maxC + 1
  try {
    const head = info.sheet.getRange(0, 0, 1, cols)
    head.setFontWeight?.('bold')
    head.setBackground?.('#1e293b')
    head.setFontColor?.('#ffffff')

    for (let r = 1; r <= info.maxR; r++) {
      info.sheet.getRange(r, 0, 1, cols).setBackground?.(r % 2 === 0 ? '#f1f5f9' : '#ffffff')
    }
    info.sheet.setFrozenRows?.(1)
    sheetFrozen.value = true
  } catch (e) {
    console.warn('Format table error:', e)
  }
  autoFitAllColumns(false)
  flushEmit()
  showToast('Таблица оформлена в стиле «Зебра»')
}

function addAutoSumRow() {
  activeMenu.value = null
  const info = extractActiveSheetMatrix(univerAPIInstance)
  if (!info || info.rows.length < 2) {
    showToast('Нужно минимум 2 строки с данными')
    return
  }

  const targetRow = info.maxR + 1
  const cols = info.maxC + 1
  ensureSheetCapacity(info.sheet, targetRow + 2, cols)

  const sumRow: any[] = Array(cols).fill('')
  sumRow[0] = 'ИТОГО'
  let numericCols = 0

  for (let c = 0; c < cols; c++) {
    let hasNum = false
    for (let r = 1; r <= info.maxR; r++) {
      const val = info.rows[r]?.[c]
      if (typeof val === 'number' || (typeof val === 'string' && val.trim() !== '' && Number.isFinite(Number(val.replace(',', '.'))))) {
        hasNum = true
        break
      }
    }
    if (hasNum && c > 0) {
      const colLetter = colIndexToLetter(c)
      sumRow[c] = `=SUM(${colLetter}2:${colLetter}${info.maxR + 1})`
      numericCols++
    }
  }

  info.sheet.getRange(targetRow, 0, 1, cols).setValues([sumRow])
  try {
    const rng = info.sheet.getRange(targetRow, 0, 1, cols)
    rng.setFontWeight?.('bold')
    rng.setBackground?.('#dbeafe')
  } catch {}

  flushEmit()
  showToast(`Добавлена строка ИТОГО (формул: ${numericCols})`)
}

function removeDuplicateRows() {
  activeMenu.value = null
  const info = extractActiveSheetMatrix(univerAPIInstance)
  if (!info || info.rows.length < 2) return

  const [header, ...body] = info.rows
  const seen = new Set<string>()
  const unique: any[][] = [header!]
  let removed = 0

  for (const row of body) {
    const key = JSON.stringify(row.map(v => String(v ?? '').trim().toLowerCase()))
    if (seen.has(key)) {
      removed++
    } else {
      seen.add(key)
      unique.push(row)
    }
  }

  if (!removed) {
    showToast('Дубликатов строк не найдено')
    return
  }

  const cols = info.maxC + 1
  info.sheet.getRange(0, 0, info.rows.length, cols).clearContent?.()
  info.sheet.getRange(0, 0, unique.length, cols).setValues(unique)
  flushEmit()
  showToast(`Удалено дубликатов: ${removed}`)
}

function cleanEmptyRowsAndTrim() {
  activeMenu.value = null
  const info = extractActiveSheetMatrix(univerAPIInstance)
  if (!info || !info.rows.length) return

  const cleaned = info.rows
    .map(row => row.map(cell => (typeof cell === 'string' ? cell.trim() : cell)))
    .filter(row => row.some(c => c !== '' && c !== null && c !== undefined))

  const removed = info.rows.length - cleaned.length
  const cols = info.maxC + 1
  info.sheet.getRange(0, 0, info.rows.length, cols).clearContent?.()
  if (cleaned.length) {
    info.sheet.getRange(0, 0, cleaned.length, cols).setValues(cleaned)
  }
  flushEmit()
  showToast(`Очищено пустых строк: ${removed}, пробелы обрезаны`)
}

function sortByActiveColumn(direction: 'asc' | 'desc') {
  activeMenu.value = null
  const info = extractActiveSheetMatrix(univerAPIInstance)
  if (!info || info.rows.length < 3) return

  const sel = info.sheet.getSelection?.()?.getActiveRange?.() ?? info.sheet.getActiveRange?.()
  const colIdx = Math.min(info.maxC, Math.max(0, sel?.getColumn?.() ?? 0))

  const [header, ...body] = info.rows
  const sorted = [...body].sort((a, b) => {
    const va = a[colIdx] ?? ''
    const vb = b[colIdx] ?? ''
    const na = Number(String(va).replace(',', '.'))
    const nb = Number(String(vb).replace(',', '.'))
    let cmp = 0
    if (String(va).trim() !== '' && String(vb).trim() !== '' && Number.isFinite(na) && Number.isFinite(nb)) {
      cmp = na - nb
    } else {
      cmp = String(va).localeCompare(String(vb), 'ru', { numeric: true })
    }
    return direction === 'asc' ? cmp : -cmp
  })

  const cols = info.maxC + 1
  info.sheet.getRange(0, 0, info.rows.length, cols).setValues([header!, ...sorted])
  flushEmit()
  showToast(`Сортировка по колонке ${colIndexToLetter(colIdx)} (${direction === 'asc' ? 'А→Я' : 'Я→А'})`)
}

function highlightPosNegNumbers() {
  activeMenu.value = null
  const info = extractActiveSheetMatrix(univerAPIInstance)
  if (!info || info.rows.length < 2) return

  let marked = 0
  for (let r = 1; r <= info.maxR; r++) {
    for (let c = 0; c <= info.maxC; c++) {
      const val = info.rows[r]?.[c]
      if (typeof val !== 'number') continue
      const cellRng = info.sheet.getRange(r, c, 1, 1)
      if (val < 0) {
        cellRng.setBackground?.('#fee2e2')
        cellRng.setFontColor?.('#b91c1c')
        marked++
      } else if (val > 0) {
        cellRng.setBackground?.('#dcfce7')
        cellRng.setFontColor?.('#15803d')
        marked++
      }
    }
  }
  flushEmit()
  showToast(`Подсвечено числовых ячеек: ${marked}`)
}

function insertFormulaToActiveCell(f: ExcelFormulaHint) {
  activeMenu.value = null
  const sheet = univerAPIInstance?.getActiveWorkbook()?.getActiveSheet()
  if (!sheet) return
  const sel = sheet.getSelection?.()?.getActiveRange?.() ?? sheet.getActiveRange?.()
  const r = sel?.getRow?.() ?? 0
  const c = sel?.getColumn?.() ?? 0
  sheet.getRange(r, c, 1, 1).setValue(f.insertText)
  flushEmit()
  showToast(`Вставлена формула ${f.name} в ${colIndexToLetter(c)}${r + 1}`)
}

function refreshSelectionStats() {
  selectionStats.value = computeSelectionStats(univerAPIInstance)
}

/* ───────────────────────── Перехват {@...} в ячейках ───────────────────────── */

function placeSuggest() {
  const root = containerEl.value
  const active = document.activeElement as HTMLElement | null
  const candidates: (Element | null | undefined)[] = [
    active && root?.contains(active) ? active : null,
    root?.querySelector('.univer-editor-container'),
    root?.querySelector('.univer-formula-editor'),
    document.querySelector('.univer-cell-editor'),
  ]
  for (const el of candidates) {
    const rect = el?.getBoundingClientRect()
    if (rect && rect.width > 0 && rect.height > 0) {
      suggestCoords.x = Math.max(16, rect.left)
      suggestCoords.y = rect.bottom
      return
    }
  }
  const cRect = root?.getBoundingClientRect()
  if (cRect) {
    suggestCoords.x = cRect.left + 80
    suggestCoords.y = cRect.top + 70
  }
}

function onEditText(row: number, col: number, rawText: string) {
  if (!containerEl.value || containerEl.value.offsetWidth === 0) {
    suggestVisible.value = false
    return
  }
  const text = (rawText || '').replace(/[\u200B-\u200D\uFEFF]/g, '')
  editCtx = {row, col, text}

  const exactMatch = text.match(/\{@[^}]+}/)
  if (exactMatch) {
    suggestVisible.value = false
    const key = `${row}:${col}:${text}`
    if (key === lastResolveKey) return
    lastResolveKey = key

    emit('resolve-variable', {
      rawExpression: exactMatch[0],
      apply: (replacement: string) => {
        lastResolveKey = ''
        void commitToCell(row, col, text.replace(exactMatch[0], replacement))
      },
    })
    return
  }
  lastResolveKey = ''

  const match = text.match(/\{@([^}]*)$/)
  if (match) {
    suggestQuery.value = match[1] || ''
    placeSuggest()
    suggestVisible.value = true
  } else {
    suggestVisible.value = false
  }
}

function bindEditorEvents(api: any) {
  const ev = api.Event
  const add = (name: string, cb: (p: any) => void) => {
    if (!name) return
    const d = api.addEvent(name, cb)
    if (d) editDisposables.push(d)
  }
  add(ev?.SheetEditStarted, (p) => {
    editCtx = {row: p.row, col: p.column, text: ''}
  })
  add(ev?.SheetEditChanging, (p) => onEditText(p.row, p.column, p.value?.toPlainText?.() ?? ''))
  add(ev?.SheetEditEnded, () => {
    suggestVisible.value = false
    editCtx = null
  })
}

function handleGlobalKeyDown(e: KeyboardEvent) {
  if (!containerEl.value || containerEl.value.offsetWidth === 0) return
  if (!suggestVisible.value) return

  if (['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) {
    suggestDropdownRef.value?.handleKeyDown(e)
  }
}

function writeToUniverCell(row: number, col: number, text: string) {
  if (!univerAPIInstance) return
  const sheet = univerAPIInstance.getActiveWorkbook()?.getActiveSheet()
  const range = sheet?.getRange(row, col)
  if (range) {
    range.setValue(text)
    scheduleEmit()
  }
}

async function commitToCell(row: number, col: number, text: string) {
  try {
    await (univerAPIInstance?.getActiveWorkbook() as any)?.endEditingAsync?.(false)
  } catch (e) {
    console.warn('Univer endEditing:', e)
  }
  setTimeout(() => writeToUniverCell(row, col, text), 50)
}

function handleSuggestSelect(item: DirectoryLookupItem, fieldValue?: string) {
  const ctx = editCtx
  suggestVisible.value = false
  if (!ctx) return

  const textToInsert = fieldValue || item.title
  void commitToCell(ctx.row, ctx.col, ctx.text.replace(/\{@[^}]*$/, textToInsert))
}

function resizeUniver() {
  if (!univerAPIInstance || !containerEl.value) return
  try {
    const w = containerEl.value.clientWidth
    const h = containerEl.value.clientHeight
    if (w <= 0 || h <= 0) return

    const api: any = univerAPIInstance
    api.resize?.()
    const wb: any = api.getActiveWorkbook?.()
    wb?.resize?.()
    window.dispatchEvent(new Event('resize'))
  } catch (e) {
    console.warn('Univer resize:', e)
  }
}

function handleExternalImport(e: any) {
  if (e?.detail) {
    const wb = replaceWorkbook(e.detail)
    flushEmit(wb)
  }
}

onMounted(async () => {
  document.addEventListener('click', handleToolbarOutsideClick)
  // Загружаем подсказки справочников в фоне, не задерживая мгновенный запуск таблицы
  fetchDefinitions().catch(() => {})
  fetchAllDirectories().then(items => {
    allDirectoryItems.value = items || []
  }).catch(() => {})

  if (!containerEl.value) return
  await nextTick()

  const {univer, univerAPI} = createUniver({
    locale: LocaleType.RU_RU,
    locales: {
      [LocaleType.RU_RU]: mergeLocales(UniverPresetSheetsCoreRuRU),
    },
    presets: [
      UniverSheetsCorePreset({
        container: containerEl.value,
      }),
    ],
  })

  univerInstance = univer
  univerAPIInstance = univerAPI

  if (typeof window !== 'undefined') {
    (window as any).__moloTableAPI = {
      univerAPI,
      replaceWorkbook: (data: any) => replaceWorkbook(data),
      updateData: (snapshot: any) => {
        const wb = replaceWorkbook(snapshot)
        flushEmit(wb)
        return wb
      },
      getValues: (): any[][] => {
        try {
          const wb: any = univerAPI.getActiveWorkbook?.()
          if (!wb) return []
          const data = wb.save?.()
          if (data?.sheets) {
            const sheetId = data.sheetOrder?.[0] || Object.keys(data.sheets)[0]
            const sheet = data.sheets[sheetId]
            const cellData = sheet?.cellData || {}
            const rowKeys = Object.keys(cellData).map(Number)
            if (rowKeys.length > 0) {
              const maxR = Math.max(...rowKeys)
              let maxC = 0
              for (const r of rowKeys) {
                const cols = Object.keys(cellData[r] || {}).map(Number)
                if (cols.length) maxC = Math.max(maxC, Math.max(...cols))
              }
              const matrix: any[][] = []
              for (let r = 0; r <= maxR; r++) {
                matrix[r] = []
                for (let c = 0; c <= maxC; c++) {
                  const cell = cellData[r]?.[c]
                  matrix[r][c] = cell?.v !== undefined && cell?.v !== null ? cell.v : ''
                }
              }
              return matrix
            }
          }
          const sheet = wb.getActiveSheet?.()
          if (sheet) {
            const range = sheet.getDataRange?.() || sheet.getRange(0, 0, Math.min(sheet.getRowCount?.() || 50, 100), Math.min(sheet.getColumnCount?.() || 26, 50))
            const vals = range?.getValues?.()
            if (Array.isArray(vals) && vals.length) return vals
          }
          return []
        } catch (e) {
          console.warn('[__moloTableAPI] getValues error:', e)
          return []
        }
      },
      setCells: (changes: Array<{ r: number; c: number; v: any }>) => {
        try {
          const wb: any = univerAPI.getActiveWorkbook?.()
          const sheet = wb?.getActiveSheet?.()
          if (!sheet || !changes?.length) return
          for (const ch of changes) {
            sheet.getRange(ch.r, ch.c, 1, 1).setValue(ch.v)
          }
          flushEmit()
        } catch (err) {
          console.warn('[__moloTableAPI] setCells error:', err)
        }
      }
    }
    window.addEventListener('moloflow:import-table', handleExternalImport)
  }

  const hasData = props.modelValue && Object.keys(props.modelValue).length > 0
  if (hasData) {
    apiSources.value = readSources(props.modelValue)
  }
  const workbook = univerAPI.createWorkbook(hasData ? sanitizeWorkbookData(props.modelValue!) : sanitizeWorkbookData(null))
  lastEmitted = hasData ? toRaw(props.modelValue) : null

  bindEditorEvents(univerAPI)
  window.addEventListener('keydown', handleGlobalKeyDown, true)

  const sub: any = univerAPI.onCommandExecuted((command: any) => {
    if (command?.type === 2) {
      scheduleEmit()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('moloflow:table-cell-change', { detail: { command } }))
      }
    }
    requestAnimationFrame(refreshSelectionStats)
  })
  commandUnsub = () => (typeof sub === 'function' ? sub() : sub?.dispose?.())
  void workbook

  resizeObserver = new ResizeObserver(() => {
    requestAnimationFrame(() => resizeUniver())
  })
  resizeObserver.observe(containerEl.value)

  requestAnimationFrame(() => {
    resizeUniver()
    setTimeout(resizeUniver, 50)
    setTimeout(resizeUniver, 150)
  })
})

watch(() => props.modelValue, (val) => {
  if (!univerAPIInstance || !val || Object.keys(val).length === 0) return
  if (toRaw(val) === lastEmitted) return
  lastEmitted = toRaw(val)
  replaceWorkbook(val)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleToolbarOutsideClick)
  if (toastTimer) clearTimeout(toastTimer)
  if (typeof window !== 'undefined') {
    if ((window as any).__moloTableAPI?.univerAPI === univerAPIInstance) {
      (window as any).__moloTableAPI = null
    }
    window.removeEventListener('moloflow:import-table', handleExternalImport)
  }
  if (saveTimeout) flushEmit()
  editDisposables.forEach(d => {
    try {
      typeof d === 'function' ? d() : d.dispose()
    } catch {
    }
  })
  editDisposables = []
  window.removeEventListener('keydown', handleGlobalKeyDown, true)
  resizeObserver?.disconnect()
  resizeObserver = null
  commandUnsub?.()
  commandUnsub = null
  try {
    univerAPIInstance?.dispose()
  } catch {
  }
  try {
    univerInstance?.dispose()
  } catch {
  }
  univerAPIInstance = null
  univerInstance = null
})
</script>

<template>
  <div class="molo-sheet-wrapper">
    <DirectorySuggestDropdown
        ref="suggestDropdownRef"
        :visible="suggestVisible"
        :x="suggestCoords.x"
        :y="suggestCoords.y"
        :query="suggestQuery"
        :items="allDirectoryItems"
        @select="handleSuggestSelect"
        @close="suggestVisible = false"
    />

    <div class="sheet-toolbar">
      <!-- Экспорт / Импорт / Печать -->
      <div class="btn-group excel-popover-host" style="position: relative;">
        <UIMoloButton class="small" title="Экспорт таблицы (XLSX / CSV / JSON)" @click="toggleMenu('export')">
          <UIMoloSticker name="excel" :size="14"/>
          <span>Экспорт</span>
          <UIMoloSticker name="down" :size="11"/>
        </UIMoloButton>
        <div v-if="activeMenu === 'export'" class="excel-menu" @click.stop>
          <UIMoloButton class="small transparent full excel-menu-btn" @click="activeMenu = null; exportToXlsx()">
            <UIMoloSticker name="excel" :size="14"/> Excel (.xlsx)
          </UIMoloButton>
          <UIMoloButton class="small transparent full excel-menu-btn" @click="activeMenu = null; exportActiveSheetToCsv(univerAPIInstance)">
            <UIMoloSticker name="file-text" :size="14"/> CSV для Excel (.csv)
          </UIMoloButton>
          <UIMoloButton class="small transparent full excel-menu-btn" @click="activeMenu = null; exportActiveSheetToJson(univerAPIInstance)">
            <UIMoloSticker name="dev-json" :size="14"/> JSON-массив (.json)
          </UIMoloButton>
          <UIMoloButton class="small transparent full excel-menu-btn" @click="activeMenu = null; printActiveSheet(univerAPIInstance)">
            <UIMoloSticker name="print" :size="14"/> Печать / PDF
          </UIMoloButton>
        </div>

        <UIMoloButton class="small" title="Импорт из Excel (.xlsx, .xls, .csv, .ods)" @click="triggerExcelImport">
          <UIMoloSticker name="folder"/>
        </UIMoloButton>
        <UIMoloButton class="small" title="Печать активного листа" @click="printActiveSheet(univerAPIInstance)">
          <UIMoloSticker name="print"/>
        </UIMoloButton>
      </div>

      <div class="toolbar-sep"/>

      <!-- Шаблоны, Данные, Формулы, Справочники -->
      <div class="btn-group excel-popover-host" style="position: relative;">
        <UIMoloButton class="small" title="Готовые бизнес-таблицы с формулами" @click="toggleMenu('templates')">
          <UIMoloSticker name="table" :size="13"/>
          <span>Шаблоны</span>
          <UIMoloSticker name="down" :size="11"/>
        </UIMoloButton>
        <div v-if="activeMenu === 'templates'" class="excel-menu wide" @click.stop>
          <div class="excel-menu-title">Создать лист по шаблону</div>
          <UIMoloButton
            v-for="tpl in EXCEL_TEMPLATES"
            :key="tpl.id"
            class="small transparent full excel-tpl-btn"
            @click="createTemplateSheet(tpl)"
          >
            <div class="excel-tpl-inner">
              <span class="tpl-head"><b>{{ tpl.title }}</b> <small>{{ tpl.category }}</small></span>
              <span class="tpl-desc">{{ tpl.description }}</span>
            </div>
          </UIMoloButton>
        </div>

        <UIMoloButton class="small" title="Инструменты обработки данных" @click="toggleMenu('data')">
          <UIMoloSticker name="zap" :size="13"/>
          <span>Данные</span>
          <UIMoloSticker name="down" :size="11"/>
        </UIMoloButton>
        <div v-if="activeMenu === 'data'" class="excel-menu wide" @click.stop>
          <div class="excel-menu-title">Операции с активным листом</div>
          <UIMoloButton class="small transparent full excel-menu-btn" @click="addAutoSumRow">
            <UIMoloSticker name="sigma" :size="13"/> Добавить строку ИТОГО (AutoSum)
          </UIMoloButton>
          <UIMoloButton class="small transparent full excel-menu-btn" @click="formatAsZebraTable">
            <UIMoloSticker name="palette" :size="13"/> Оформить как таблицу («Зебра»)
          </UIMoloButton>
          <UIMoloButton class="small transparent full excel-menu-btn" @click="autoFitAllColumns(true)">
            <UIMoloSticker name="fit" :size="13"/> Авто-ширина всех колонок
          </UIMoloButton>
          <UIMoloButton class="small transparent full excel-menu-btn" @click="toggleFreezeHeader">
            <UIMoloSticker :name="sheetFrozen ? 'unlock' : 'lock'" :size="13"/> {{ sheetFrozen ? 'Открепить шапку' : 'Закрепить 1-ю строку' }}
          </UIMoloButton>
          <div class="excel-menu-divider" />
          <UIMoloButton class="small transparent full excel-menu-btn" @click="sortByActiveColumn('asc')">
            <UIMoloSticker name="up" :size="13"/> Сортировать колонку (А → Я / 0 → 9)
          </UIMoloButton>
          <UIMoloButton class="small transparent full excel-menu-btn" @click="sortByActiveColumn('desc')">
            <UIMoloSticker name="down" :size="13"/> Сортировать колонку (Я → А / 9 → 0)
          </UIMoloButton>
          <UIMoloButton class="small transparent full excel-menu-btn" @click="highlightPosNegNumbers">
            <UIMoloSticker name="trend-up" :size="13"/> Подсветить + / − числа
          </UIMoloButton>
          <div class="excel-menu-divider" />
          <UIMoloButton class="small transparent full excel-menu-btn" @click="removeDuplicateRows">
            <UIMoloSticker name="filter" :size="13"/> Удалить дубликаты строк
          </UIMoloButton>
          <UIMoloButton class="small transparent full excel-menu-btn" @click="cleanEmptyRowsAndTrim">
            <UIMoloSticker name="backspace" :size="13"/> Убрать пустые строки и лишние пробелы
          </UIMoloButton>
        </div>

        <UIMoloButton class="small" title="Справочник формул (fx)" @click="toggleMenu('formulas')">
          <UIMoloSticker name="sigma" :size="13"/>
          <span>fx</span>
          <UIMoloSticker name="down" :size="11"/>
        </UIMoloButton>
        <div v-if="activeMenu === 'formulas'" class="excel-menu wide formulas" @click.stop>
          <div class="excel-menu-title">Вставить формулу в активную ячейку</div>
          <UIMoloButton
            v-for="f in EXCEL_FORMULAS"
            :key="f.name"
            class="small transparent full excel-tpl-btn"
            @click="insertFormulaToActiveCell(f)"
          >
            <div class="excel-tpl-inner">
              <span class="tpl-head"><b>{{ f.name }}</b> <code>{{ f.syntax }}</code></span>
              <span class="tpl-desc">{{ f.desc }}</span>
            </div>
          </UIMoloButton>
        </div>

        <UIMoloButton class="small" title="Выгрузить справочник MoloFlow на лист" @click="toggleMenu('directory')">
          <UIMoloSticker name="database" :size="13"/>
          <span>Справочники</span>
          <UIMoloSticker name="down" :size="11"/>
        </UIMoloButton>
        <div v-if="activeMenu === 'directory'" class="excel-menu wide" @click.stop>
          <div class="excel-menu-title">Импорт справочника в таблицу</div>
          <div v-if="!directorySlugs.length" class="excel-menu-empty">Справочники ещё загружаются или пусты</div>
          <UIMoloButton
            v-for="d in directorySlugs"
            :key="d.slug"
            class="small transparent full excel-menu-btn"
            @click="importDirectoryAsSheet(d.slug, d.title)"
          >
            <UIMoloSticker name="folder" :size="13"/>
            <span>{{ d.title }}</span>
            <small style="opacity:0.65; margin-left: auto;">({{ d.count }})</small>
          </UIMoloButton>
        </div>
      </div>

      <div class="toolbar-sep"/>

      <!-- API и MoloGraph -->
      <div class="btn-group">
        <UIMoloButton class="small" title="Подключить API и показать данные таблицей" @click="apiModalOpen = true">
          <UIMoloSticker name="dev-json"/>
        </UIMoloButton>
        <UIMoloButton class="small" title="MoloGraph: Авто-аналитика и диаграммы" @click="openMoloGraph">
          <UIMoloSticker name="sales"/>
        </UIMoloButton>
      </div>

      <div v-if="toastMessage" class="excel-toast">
        <UIMoloSticker name="check" :size="12" /> {{ toastMessage }}
      </div>
    </div>

    <div ref="containerEl" class="molo-sheet-root"/>

    <!-- Нижняя аналитическая статус-строка Excel -->
    <div v-if="selectionStats" class="excel-statusbar">
      <span>Ячеек: <b>{{ selectionStats.cells }}</b> (заполнено: {{ selectionStats.nonEmpty }})</span>
      <template v-if="selectionStats.numericCount > 0">
        <span>·</span>
        <span>Чисел: <b>{{ selectionStats.numericCount }}</b></span>
        <span>·</span>
        <span>Сумма: <b>{{ selectionStats.sum.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) }}</b></span>
        <span>·</span>
        <span>Среднее: <b>{{ selectionStats.avg.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) }}</b></span>
        <span>·</span>
        <span>Мин: <b>{{ selectionStats.min.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) }}</b></span>
        <span>·</span>
        <span>Макс: <b>{{ selectionStats.max.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) }}</b></span>
      </template>
    </div>

  <AppsMoloAPIImportModal
      v-model="apiModalOpen"
      :sources="apiSources"
      @import="handleApiImport"
      @remove="removeApiSource"
  />
  <AppsMoloGraphModal
      v-model="graphModalOpen"
      :headers="graphMatrixHeaders"
      :rows="graphMatrixRows"
      :title="univerAPIInstance?.getActiveWorkbook()?.getActiveSheet()?.getSheetName()"
  />
  </div>
</template>

<style scoped>
.molo-sheet-wrapper {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  box-sizing: border-box;
  position: relative;
  background: #141419;
  color: #fff;

}

.sheet-toolbar {
  background: var(--half_opacity_bg, #1a1a22);
  border-bottom: 1px solid var(--half_opacity_border, #2a2a38);
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 12px;

  flex-shrink: 0;
}

.toolbar-group {
  display: flex;
  align-items: center;
  gap: 4px;
}

.toolbar-sep {
  width: 1px;
  align-self: stretch;
  background: #d7dbe0;
  margin: 2px 8px;
}

.toolbar-hint {
  font-size: 11px;
  color: #6b7280;
}

.molo-sheet-root {
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-width: 280px;
  min-height: 200px;
  position: relative;
  overflow: hidden;
}

.molo-sheet-root :deep(> .univer),
.molo-sheet-root :deep(> .univer-app),
.molo-sheet-root :deep(> .univer-container),
.molo-sheet-root :deep(> .univer-workbench),
.molo-sheet-root :deep(> .univer-workbench-layout) {
  width: 100% !important;
  height: 100% !important;
  display: flex !important;
  flex-direction: column !important;
  min-height: 0 !important;
}

.excel-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  min-width: 210px;
  max-height: 360px;
  overflow-y: auto;
  background: #1a1c26;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 8px;
  box-shadow: 0 14px 34px rgba(0, 0, 0, 0.48);
  padding: 5px;
  z-index: 1000;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.excel-menu.wide {
  min-width: 300px;
}

.excel-menu-title {
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: #64748b;
  padding: 4px 8px 6px;
  font-weight: 700;
}

.excel-menu-empty {
  padding: 10px 8px;
  font-size: 12px;
  color: #94a3b8;
}

.excel-menu-divider {
  height: 1px;
  background: rgba(255, 255, 255, 0.08);
  margin: 4px 0;
}

.excel-menu-btn {
  justify-content: flex-start !important;
  text-align: left;
}

.excel-tpl-btn {
  justify-content: flex-start !important;
  text-align: left;
  height: auto !important;
  padding: 6px 9px !important;
}

.excel-tpl-inner {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
}

.excel-tpl-inner .tpl-head {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.excel-tpl-inner .tpl-head small {
  font-size: 10px;
  color: #38bdf8;
  background: rgba(56, 189, 248, 0.14);
  padding: 1px 6px;
  border-radius: 4px;
}

.excel-tpl-inner .tpl-head code {
  font-size: 10px;
  color: #93c5fd;
  background: rgba(255, 255, 255, 0.07);
  padding: 1px 5px;
  border-radius: 4px;
}

.excel-tpl-inner .tpl-desc {
  font-size: 11px;
  color: #94a3b8;
  white-space: normal;
  text-align: left;
}

.excel-toast {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: #86efac;
  background: rgba(22, 163, 74, 0.18);
  border: 1px solid rgba(34, 197, 94, 0.35);
  padding: 3px 10px;
  border-radius: 6px;
}

.excel-statusbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 14px;
  background: #14151c;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  font-size: 11.5px;
  color: #94a3b8;
  flex-shrink: 0;
}

.excel-statusbar b {
  color: #38bdf8;
}
</style>