<!-- app/components/apps/MoloPrimaryDoc.vue -->
<script setup lang="ts">
import { computed, onMounted, ref, watch, reactive } from 'vue'
import * as XLSX from 'xlsx'
import { rublesToWordsRu, numberToWordsRu } from '~~/app/utils/numberToWordsRu'
import { useAppStore } from '~~/stores/appStore'
import { useDirectoryInterpolator, type DirectoryLookupItem } from '~/composables/useDirectoryInterpolator'
import DirectorySuggestDropdown from '~/components/directory/DirectorySuggestDropdown.vue'
import DirectoryResolutionModal from '~/components/directory/DirectoryResolutionModal.vue'

import Torg12Sheet from './sheets/torg/Torg12Sheet.vue'
import Torg2Sheet from './sheets/torg/Torg2Sheet.vue'
import Torg16Sheet from './sheets/torg/Torg16Sheet.vue'
import InvoiceSheet from './sheets/torg/InvoiceSheet.vue'
import ServiceActSheet from './sheets/torg/ServiceActSheet.vue'
import UpdSheet from './sheets/torg/UpdSheet.vue'

export type TorgType = 'torg12' | 'invoice' | 'act' | 'upd' | 'torg2' | 'torg16'
export type NdsMode = 'over' | 'included'

export interface TorgItem {
  id: string
  name: string
  code: string
  unitName: string
  unitOkei: string
  packageType: string
  placesCount: number
  grossWeight: number
  quantity: number
  price: number
  discount?: number
  ndsRate: number
  factQuantity?: number
  diffQuantity?: number
  defectDescription?: string
}

export interface TorgDocData {
  torgType: TorgType
  ndsMode?: NdsMode
  showStamp?: boolean
  docNumber: string
  docDate: string
  supplier: {
    name: string
    inn: string
    kpp: string
    address: string
    bankName: string
    bik: string
    corrAccount: string
    settlementAccount: string
    okpo: string
  }
  payer: {
    name: string
    inn: string
    kpp: string
    address: string
    bankName: string
    bik: string
    settlementAccount: string
    okpo: string
  }
  contractNumber: string
  contractDate: string
  items: TorgItem[]
  signers: {
    directorName: string
    accountantName: string
    releasedByName: string
    responsiblePerson?: string
    commissionMembers?: string
  }
  extra?: {
    cause?: string
    waybillNumber?: string
    fromWarehouse?: string
    toWarehouse?: string
    dueDays?: number
    updStatus?: '1' | '2'
  }
}

const props = defineProps<{
  modelValue?: any
}>()

const emit = defineEmits<{
  'update:modelValue': [val: any]
}>()

const appStore = useAppStore()
const { fetchAllDirectories, resolveVariable } = useDirectoryInterpolator()

/* ── Состояние подсказчика и модалки справочников ── */
const suggestDropdownRef = ref<InstanceType<typeof DirectorySuggestDropdown> | null>(null)
const suggestVisible = ref(false)
const suggestCoords = reactive({ x: 0, y: 0 })
const suggestQuery = ref('')
const allDirectoryItems = ref<DirectoryLookupItem[]>([])

const resolutionModalOpen = ref(false)
const resolutionCandidates = ref<DirectoryLookupItem[]>([])
let currentActiveInput: HTMLInputElement | null = null
let resolving = false
let currentApplyCallback: ((resolvedText: string, item?: DirectoryLookupItem) => void) | null = null

const previewZoom = ref(85)
const bulkNdsRate = ref(20)
const statusToast = ref('')
let toastTimer: ReturnType<typeof setTimeout> | null = null

function notify(msg: string) {
  statusToast.value = msg
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    statusToast.value = ''
  }, 2400)
}

const defaultData: TorgDocData = {
  torgType: 'torg12',
  ndsMode: 'over',
  showStamp: false,
  docNumber: '1',
  docDate: new Date().toISOString().split('T')[0]!,
  supplier: {
    name: 'ООО "МолоФлоу Предприятие"',
    inn: '7701234567',
    kpp: '770101001',
    address: 'г. Москва, ул. Складская, д. 10',
    bankName: 'АО "ТБанк"',
    bik: '044525974',
    corrAccount: '30101810145250000974',
    settlementAccount: '40702810900000001234',
    okpo: '12345678',
  },
  payer: {
    name: 'ООО "Партнёр Ритейл"',
    inn: '7801987654',
    kpp: '780101001',
    address: 'г. Санкт-Петербург, пр. Невский, д. 1',
    bankName: 'ПАО "СБЕРБАНК"',
    bik: '044030653',
    settlementAccount: '40702810123456789012',
    okpo: '87654321',
  },
  contractNumber: 'ОСН-2026/1',
  contractDate: new Date().toISOString().split('T')[0]!,
  items: [
    {
      id: '1',
      name: 'Строительные смеси / Материалы',
      code: 'МАТ-001',
      unitName: 'шт',
      unitOkei: '796',
      packageType: 'мешок',
      placesCount: 10,
      grossWeight: 250,
      quantity: 10,
      price: 1200,
      discount: 0,
      ndsRate: 20,
      factQuantity: 8,
      diffQuantity: 2,
      defectDescription: 'Бой тары',
    },
  ],
  signers: {
    directorName: 'Иванов И.И.',
    accountantName: 'Смирнова А.В.',
    releasedByName: 'Иванов И.И.',
    responsiblePerson: 'Петров С.Н.',
    commissionMembers: 'Сидоров А.П., Васильев Д.О.',
  },
  extra: {
    cause: 'Бой при разгрузке / естественная убыль',
    waybillNumber: '1-ТТН',
    fromWarehouse: 'Центральный склад',
    dueDays: 5,
    updStatus: '1',
  },
}

const doc = ref<TorgDocData>(
  props.modelValue && typeof props.modelValue === 'object'
    ? {
        ...defaultData,
        ...props.modelValue,
        supplier: { ...defaultData.supplier, ...(props.modelValue.supplier || {}) },
        payer: { ...defaultData.payer, ...(props.modelValue.payer || {}) },
        signers: { ...defaultData.signers, ...(props.modelValue.signers || {}) },
        extra: { ...defaultData.extra, ...(props.modelValue.extra || {}) },
      }
    : JSON.parse(JSON.stringify(defaultData))
)

watch(
  doc,
  (val) => {
    emit('update:modelValue', val)
  },
  { deep: true }
)

/* ───────────────────────── Перехват {@...} в инпутах первички ───────────────────────── */
async function onFieldInput(
  e: Event,
  applyFn: (resolvedText: string, item?: DirectoryLookupItem) => void
) {
  const target = e.target as HTMLInputElement
  if (!target) return

  const val = target.value || ''
  currentActiveInput = target
  currentApplyCallback = applyFn

  const exactMatch = val.match(/\{@[^}]+}/)
  if (exactMatch) {
    suggestVisible.value = false
    if (resolving || resolutionModalOpen.value) return
    resolving = true
    try {
      const expr = exactMatch[0]
      const res = await resolveVariable(expr)

      if (res.directValue) {
        const replaced = val.replace(expr, res.directValue)
        applyFn(replaced)
        target.value = replaced
      } else if (res.candidates && res.candidates.length > 0) {
        resolutionCandidates.value = res.candidates
        resolutionModalOpen.value = true
      }
    } finally {
      resolving = false
    }
    return
  }

  const match = val.match(/\{@([^}]*)$/)
  if (match) {
    suggestQuery.value = match[1] || ''
    const rect = target.getBoundingClientRect()
    suggestCoords.x = Math.max(16, rect.left)
    suggestCoords.y = rect.bottom
    suggestVisible.value = true
  } else {
    suggestVisible.value = false
  }
}

function handleFieldKeyDown(e: KeyboardEvent) {
  if (!suggestVisible.value) return
  if (['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) {
    suggestDropdownRef.value?.handleKeyDown(e)
  }
}

function handleSuggestSelect(item: DirectoryLookupItem, fieldValue?: string) {
  if (currentApplyCallback && currentActiveInput) {
    const rawVal = currentActiveInput.value || ''
    const replacement = fieldValue || item.title
    const replaced = rawVal.replace(/\{@[^}]*$/, replacement)

    currentApplyCallback(replaced, item)
    currentActiveInput.value = replaced
  }
  suggestVisible.value = false
}

function handleModalSelect(item: DirectoryLookupItem, fieldValue?: string) {
  resolutionModalOpen.value = false
  if (currentApplyCallback && currentActiveInput) {
    const rawVal = currentActiveInput.value || ''
    const replacement = fieldValue || item.title
    const replaced = rawVal.replace(/\{@[^}]+}/, replacement)

    currentApplyCallback(replaced, item)
    currentActiveInput.value = replaced
    currentActiveInput.focus()
  }
}

function applySupplierEntity(name: string, item?: DirectoryLookupItem) {
  doc.value.supplier.name = name
  if (item) {
    if (item.inn) doc.value.supplier.inn = item.inn
    if (item.kpp) doc.value.supplier.kpp = item.kpp
    if (item.address) doc.value.supplier.address = item.address
    if (item.raw.bankName) doc.value.supplier.bankName = String(item.raw.bankName)
    if (item.bik) doc.value.supplier.bik = item.bik
    if (item.accountNumber) doc.value.supplier.settlementAccount = item.accountNumber
    if (item.raw.corrAccount) doc.value.supplier.corrAccount = String(item.raw.corrAccount)
    if (item.raw.okpo) doc.value.supplier.okpo = String(item.raw.okpo)
  }
}

function applyPayerEntity(name: string, item?: DirectoryLookupItem) {
  doc.value.payer.name = name
  if (item) {
    if (item.inn) doc.value.payer.inn = item.inn
    if (item.kpp) doc.value.payer.kpp = item.kpp
    if (item.address) doc.value.payer.address = item.address
    if (item.raw.bankName) doc.value.payer.bankName = String(item.raw.bankName)
    if (item.bik) doc.value.payer.bik = item.bik
    if (item.accountNumber) doc.value.payer.settlementAccount = item.accountNumber
    if (item.raw.okpo) doc.value.payer.okpo = String(item.raw.okpo)
  }
}

function applyItemEntity(idx: number, name: string, item?: DirectoryLookupItem) {
  const row = doc.value.items[idx]
  if (!row) return
  row.name = name
  if (item) {
    if (item.code) row.code = item.code
    if (item.price !== undefined) row.price = item.price
    if (item.unit) row.unitName = item.unit
    if (item.raw.vatRate !== undefined) row.ndsRate = Number(item.raw.vatRate)
  }
}

/* ───────────────────────── Быстрые действия с реквизитами ───────────────────────── */
function fillSupplierFromEnterprise() {
  const ent = appStore.enterpriseData
  if (!ent) {
    notify('Данные предприятия не загружены')
    return
  }
  const fullName = [ent.ownershipForm, ent.enterpriseName].filter(Boolean).join(' ').trim()
  if (fullName) doc.value.supplier.name = fullName
  if (ent.inn) doc.value.supplier.inn = String(ent.inn)
  if (ent.kpp) doc.value.supplier.kpp = String(ent.kpp)
  if (ent.address) doc.value.supplier.address = String(ent.address)
  if (ent.director) {
    doc.value.signers.directorName = String(ent.director)
    doc.value.signers.releasedByName = String(ent.director)
  }
  notify('Реквизиты поставщика заполнены из предприятия')
}

function swapParties() {
  const s = { ...doc.value.supplier }
  const p = { ...doc.value.payer }
  doc.value.supplier = {
    ...s,
    name: p.name,
    inn: p.inn,
    kpp: p.kpp,
    address: p.address,
    bankName: p.bankName,
    bik: p.bik,
    settlementAccount: p.settlementAccount,
    okpo: p.okpo,
  }
  doc.value.payer = {
    ...p,
    name: s.name,
    inn: s.inn,
    kpp: s.kpp,
    address: s.address,
    bankName: s.bankName,
    bik: s.bik,
    settlementAccount: s.settlementAccount,
    okpo: s.okpo,
  }
  notify('Поставщик и покупатель поменяны местами')
}

/* ───────────────────────── Выбор бланка (6 форм первички) ───────────────────────── */
const TORG_SHEETS = {
  torg12: Torg12Sheet,
  invoice: InvoiceSheet,
  act: ServiceActSheet,
  upd: UpdSheet,
  torg2: Torg2Sheet,
  torg16: Torg16Sheet,
}

const currentSheetComponent = computed(() => TORG_SHEETS[doc.value.torgType] || Torg12Sheet)

const TORG_OPTIONS = [
  { label: 'ТОРГ-12: Товарная накладная', value: 'torg12' },
  { label: 'Счёт на оплату (с банковским QR-кодом)', value: 'invoice' },
  { label: 'Акт выполненных работ / оказанных услуг', value: 'act' },
  { label: 'УПД: Универсальный передаточный документ', value: 'upd' },
  { label: 'ТОРГ-2: Акт о расхождении (брак / недостача)', value: 'torg2' },
  { label: 'ТОРГ-16: Акт о списании товаров', value: 'torg16' },
]

const isLandscapeForm = computed(() => ['torg12', 'torg2', 'upd'].includes(doc.value.torgType))

/* ───────────────────────── Расчёты (НДС сверху / в т.ч. + скидка) ───────────────────────── */
const computedRows = computed(() => {
  const mode: NdsMode = doc.value.ndsMode || 'over'
  return doc.value.items.map((item) => {
    const qty = Number(item.quantity) || 0
    const price = Number(item.price) || 0
    const discPct = Math.min(100, Math.max(0, Number(item.discount) || 0))
    const rawLine = +(qty * price * (1 - discPct / 100)).toFixed(2)
    const rate = Number(item.ndsRate) || 0

    let sumWithoutNds = rawLine
    let ndsAmount = 0
    let totalWithNds = rawLine

    if (rate > 0) {
      if (mode === 'included') {
        totalWithNds = rawLine
        ndsAmount = +((rawLine * rate) / (100 + rate)).toFixed(2)
        sumWithoutNds = +(totalWithNds - ndsAmount).toFixed(2)
      } else {
        sumWithoutNds = rawLine
        ndsAmount = +((sumWithoutNds * rate) / 100).toFixed(2)
        totalWithNds = +(sumWithoutNds + ndsAmount).toFixed(2)
      }
    }

    return {
      ...item,
      sumWithoutNds,
      ndsAmount,
      totalWithNds,
    }
  })
})

const totals = computed(() => {
  const hasDiscount = doc.value.items.some((i) => (Number(i.discount) || 0) > 0)
  return computedRows.value.reduce(
    (acc, row) => {
      acc.placesCount += Number(row.placesCount) || 0
      acc.quantity += Number(row.quantity) || 0
      acc.sumWithoutNds = +(acc.sumWithoutNds + row.sumWithoutNds).toFixed(2)
      acc.ndsAmount = +(acc.ndsAmount + row.ndsAmount).toFixed(2)
      acc.totalWithNds = +(acc.totalWithNds + row.totalWithNds).toFixed(2)
      return acc
    },
    {
      placesCount: 0,
      quantity: 0,
      sumWithoutNds: 0,
      ndsAmount: 0,
      totalWithNds: 0,
      hasDiscount,
    }
  )
})

const totalWords = computed(() => rublesToWordsRu(totals.value.totalWithNds))
const positionsCountWords = computed(() => numberToWordsRu(doc.value.items.length))

const ndsOptions = [
  { label: '20%', value: 20 },
  { label: '10%', value: 10 },
  { label: '7% (УСН)', value: 7 },
  { label: '5% (УСН)', value: 5 },
  { label: '0%', value: 0 },
  { label: 'Без НДС', value: -1 },
]

const NDS_MODE_OPTIONS = [
  { label: 'НДС сверху', value: 'over' },
  { label: 'НДС в том числе', value: 'included' },
]

const UPD_STATUS_OPTIONS = [
  { label: '1 (СФ + Акт)', value: '1' },
  { label: '2 (Передаточный)', value: '2' },
]

function applyBulkNds() {
  doc.value.items.forEach((it) => {
    it.ndsRate = bulkNdsRate.value
  })
  notify('Ставка НДС применена ко всем позициям')
}

function addItem() {
  doc.value.items.push({
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: 'Новый товар / услуга',
    code: '',
    unitName: 'шт',
    unitOkei: '796',
    packageType: '-',
    placesCount: 1,
    grossWeight: 0,
    quantity: 1,
    price: 0,
    discount: 0,
    ndsRate: bulkNdsRate.value,
    factQuantity: 1,
    diffQuantity: 0,
  })
}

function duplicateItem(idx: number) {
  const src = doc.value.items[idx]
  if (!src) return
  doc.value.items.splice(idx + 1, 0, {
    ...JSON.parse(JSON.stringify(src)),
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
  })
}

function moveItem(idx: number, delta: number) {
  const target = idx + delta
  if (target < 0 || target >= doc.value.items.length) return
  const [moved] = doc.value.items.splice(idx, 1)
  if (moved) doc.value.items.splice(target, 0, moved)
}

function removeItem(idx: number) {
  if (doc.value.items.length > 1) {
    doc.value.items.splice(idx, 1)
  }
}

/* ───────────────────────── Экспорт первички в Excel (.xlsx) ───────────────────────── */
function exportPrimaryToExcel() {
  const metaTitle = TORG_OPTIONS.find((o) => o.value === doc.value.torgType)?.label || doc.value.torgType
  const aoa: any[][] = [
    [metaTitle],
    ['Номер документа:', doc.value.docNumber, 'Дата:', doc.value.docDate],
    ['Поставщик:', doc.value.supplier.name, 'ИНН/КПП:', `${doc.value.supplier.inn}/${doc.value.supplier.kpp}`],
    ['Покупатель:', doc.value.payer.name, 'ИНН/КПП:', `${doc.value.payer.inn}/${doc.value.payer.kpp}`],
    ['Договор:', doc.value.contractNumber, 'от:', doc.value.contractDate],
    [],
    ['№', 'Наименование', 'Артикул', 'Ед.', 'Кол-во', 'Цена', 'Скидка %', 'Сумма без НДС', 'НДС %', 'Сумма НДС', 'Итого с НДС'],
  ]

  computedRows.value.forEach((r, idx) => {
    aoa.push([
      idx + 1,
      r.name,
      r.code || '',
      r.unitName,
      r.quantity,
      r.price,
      r.discount || 0,
      r.sumWithoutNds,
      r.ndsRate > 0 ? r.ndsRate : r.ndsRate === 0 ? 0 : 'Без НДС',
      r.ndsAmount,
      r.totalWithNds,
    ])
  })

  aoa.push([
    '',
    'ИТОГО:',
    '',
    '',
    totals.value.quantity,
    '',
    '',
    totals.value.sumWithoutNds,
    '',
    totals.value.ndsAmount,
    totals.value.totalWithNds,
  ])
  aoa.push(['Сумма прописью:', totalWords.value])

  const ws = XLSX.utils.aoa_to_sheet(aoa)
  ws['!cols'] = [
    { wch: 5 },
    { wch: 36 },
    { wch: 12 },
    { wch: 7 },
    { wch: 10 },
    { wch: 12 },
    { wch: 10 },
    { wch: 14 },
    { wch: 10 },
    { wch: 12 },
    { wch: 14 },
  ]
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Документ')
  const safeNum = String(doc.value.docNumber || '1').replace(/[\\/:*?"<>|]/g, '_')
  XLSX.writeFile(wb, `${doc.value.torgType}_${safeNum}.xlsx`)
  notify('Документ выгружен в Excel (.xlsx)')
}

/* ───────────────────────── Печать / PDF ───────────────────────── */
function handlePrint() {
  const sheetEl = document.querySelector('.printable-sheet')
  if (!sheetEl) {
    window.print()
    return
  }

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

  const pageRule = isLandscapeForm.value
    ? '@page { size: A4 landscape; margin: 8mm 10mm; }'
    : '@page { size: A4 portrait; margin: 10mm 12mm; }'

  const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
    .map((el) => el.outerHTML)
    .join('\n')

  docFrame.open()
  docFrame.write(`
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <title>${doc.value.docNumber ? 'Документ №' + doc.value.docNumber : 'Печать'}</title>
        ${styles}
        <style>
          ${pageRule}
          html, body {
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            color: #000000 !important;
            width: 100% !important;
            height: auto !important;
            overflow: visible !important;
          }
          .printable-sheet {
            box-shadow: none !important;
            margin: 0 auto !important;
            padding: 0 !important;
            width: 100% !important;
          }
        </style>
      </head>
      <body>
        ${sheetEl.outerHTML}
      </body>
    </html>
  `)
  docFrame.close()

  setTimeout(() => {
    iframe.contentWindow?.focus()
    iframe.contentWindow?.print()
    setTimeout(() => {
      document.body.removeChild(iframe)
    }, 1000)
  }, 250)
}

onMounted(async () => {
  allDirectoryItems.value = await fetchAllDirectories()
})
</script>

<template>
  <div class="primary-doc-tool" :class="[`mode-${doc.torgType}`]">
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

    <Teleport to="body">
      <div class="molo-dir-modal-host">
        <DirectoryResolutionModal
          v-model="resolutionModalOpen"
          :candidates="resolutionCandidates"
          @select="handleModalSelect"
        />
      </div>
    </Teleport>

    <!-- Верхний тулбар первички -->
    <header class="doc-toolbar no-print">
      <div class="toolbar-left">
        <span class="toolbar-badge">ПЕРВИЧКА</span>

        <UIMoloSelect
          v-model="doc.torgType"
          :parent="TORG_OPTIONS"
          children="label"
          value-key="value"
          compact
          style="width: 310px;"
        />

        <span class="toolbar-summary">
          Итого: <b>{{ totals.totalWithNds.toLocaleString('ru-RU', { minimumFractionDigits: 2 }) }} ₽</b>
          <small v-if="totals.ndsAmount > 0">(НДС: {{ totals.ndsAmount.toLocaleString('ru-RU', { minimumFractionDigits: 2 }) }} ₽)</small>
        </span>

        <span v-if="statusToast" class="toolbar-toast">
          <UIMoloSticker name="check" :size="12" /> {{ statusToast }}
        </span>
      </div>

      <div class="btn-group">
        <UIMoloToggle v-model="doc.showStamp" compact t-label="Печать"/>
        <UIMoloButton class="small" title="Добавить позицию товара/услуги" @click="addItem">
          <UIMoloSticker name="file-plus" :size="14"/>
        </UIMoloButton>
        <UIMoloButton class="small" title="Экспорт документа в Excel (.xlsx)" @click="exportPrimaryToExcel">
          <UIMoloSticker name="excel" :size="14"/>
        </UIMoloButton>
        <UIMoloButton class="confirm small" @click="handlePrint">
          <UIMoloSticker name="print" :size="14"/>
          Печать / PDF
        </UIMoloButton>
      </div>
    </header>

    <div class="doc-workspace">
      <!-- ЛЕВАЯ КОЛОНКА (Инпуты) -->
      <aside class="doc-inputs-panel no-print">
        <!-- Общие параметры -->
        <UIMoloSection>
          <template #header>
            <span>Параметры документа</span>
          </template>
          <template #main>
            <div class="grid-2">
              <UIMoloInput v-model="doc.docNumber" t-label="Номер" compact />
              <UIMoloInput v-model="doc.docDate" type="date" t-label="Дата" compact />
            </div>

            <div class="grid-2" style="margin-top: 8px;">
              <UIMoloSelect
                v-model="doc.ndsMode"
                t-label="Режим НДС"
                :parent="NDS_MODE_OPTIONS"
                children="label"
                value-key="value"
                compact
              />
              <UIMoloSelect
                v-if="doc.torgType === 'upd' && doc.extra"
                v-model="doc.extra.updStatus"
                t-label="Статус УПД"
                :parent="UPD_STATUS_OPTIONS"
                children="label"
                value-key="value"
                compact
              />
              <UIMoloInput
                v-else-if="doc.torgType === 'invoice' && doc.extra"
                v-model.number="doc.extra.dueDays"
                type="number"
                t-label="Срок оплаты (дн.)"
                compact
              />
            </div>

            <div v-if="doc.torgType === 'torg16'" class="stacked" style="margin-top: 8px;">
              <UIMoloInput v-if="doc.extra" v-model="doc.extra.cause" t-label="Причина списания" compact />
              <UIMoloInput v-if="doc.extra" v-model="doc.extra.fromWarehouse" t-label="Склад списания" compact />
            </div>

            <div v-else-if="doc.torgType === 'torg2'" class="grid-2" style="margin-top: 8px;">
              <UIMoloInput v-if="doc.extra" v-model="doc.extra.waybillNumber" t-label="№ ТТН / Накладной" compact />
              <UIMoloInput v-model="doc.contractNumber" t-label="№ Договора" compact />
            </div>

            <div v-else class="grid-2" style="margin-top: 8px;">
              <UIMoloInput v-model="doc.contractNumber" t-label="№ Договора" compact />
              <UIMoloInput v-model="doc.contractDate" type="date" t-label="Дата договора" compact />
            </div>
          </template>
        </UIMoloSection>

        <!-- Поставщик / Исполнитель -->
        <UIMoloSection>
          <template #header>
            <div class="sec-head-row">
              <span>{{ doc.torgType === 'torg16' ? 'Организация' : 'Поставщик / Исполнитель' }}</span>
              <div class="sec-head-actions">
                <UIMoloButton class="small transparent" title="Подставить данные вашего предприятия" @click="fillSupplierFromEnterprise">
                  <UIMoloSticker name="management" :size="12" /> Из предприятия
                </UIMoloButton>
                <UIMoloButton v-if="doc.torgType !== 'torg16'" class="small transparent" title="Поменять местами поставщика и покупателя" @click="swapParties">
                  <UIMoloSticker name="refresh" :size="12" />
                </UIMoloButton>
              </div>
            </div>
          </template>
          <template #main>
            <div class="stacked">
              <UIMoloInput
                v-model="doc.supplier.name"
                t-label="Наименование ({@ для поиска)"
                compact
                @input="onFieldInput($event, applySupplierEntity)"
                @keydown="handleFieldKeyDown"
              />
              <div class="grid-2">
                <UIMoloInput v-model="doc.supplier.inn" t-label="ИНН" compact />
                <UIMoloInput v-model="doc.supplier.kpp" t-label="КПП" compact />
              </div>
              <div class="grid-2">
                <UIMoloInput v-model="doc.supplier.okpo" t-label="ОКПО" compact />
                <UIMoloInput v-model="doc.supplier.address" t-label="Адрес" compact />
              </div>
              <div class="grid-2">
                <UIMoloInput
                  v-model="doc.supplier.bankName"
                  t-label="Банк"
                  compact
                  @input="onFieldInput($event, (v) => (doc.supplier.bankName = v))"
                  @keydown="handleFieldKeyDown"
                />
                <UIMoloInput v-model="doc.supplier.bik" t-label="БИК" compact />
              </div>
              <div class="grid-2">
                <UIMoloInput v-model="doc.supplier.settlementAccount" t-label="Расчётный счёт" compact />
                <UIMoloInput v-model="doc.supplier.corrAccount" t-label="Корр. счёт" compact />
              </div>
            </div>
          </template>
        </UIMoloSection>

        <!-- Покупатель / Заказчик -->
        <UIMoloSection v-if="doc.torgType !== 'torg16'">
          <template #header>
            <span>Покупатель / Заказчик ({@ для поиска)</span>
          </template>
          <template #main>
            <div class="stacked">
              <UIMoloInput
                v-model="doc.payer.name"
                t-label="Наименование"
                compact
                @input="onFieldInput($event, applyPayerEntity)"
                @keydown="handleFieldKeyDown"
              />
              <div class="grid-2">
                <UIMoloInput v-model="doc.payer.inn" t-label="ИНН" compact />
                <UIMoloInput v-model="doc.payer.kpp" t-label="КПП" compact />
              </div>
              <div class="grid-2">
                <UIMoloInput v-model="doc.payer.okpo" t-label="ОКПО" compact />
                <UIMoloInput v-model="doc.payer.address" t-label="Адрес" compact />
              </div>
            </div>
          </template>
        </UIMoloSection>

        <!-- Номенклатура / Услуги -->
        <UIMoloSection>
          <template #header>
            <div class="sec-head-row">
              <span>Позиции ({{ doc.items.length }})</span>
              <div class="sec-head-actions">
                <UIMoloSelect
                  v-model.number="bulkNdsRate"
                  :parent="ndsOptions"
                  children="label"
                  value-key="value"
                  t-label="НДС для всех"
                  compact
                />
                <UIMoloButton class="small transparent" title="Применить выбранный НДС ко всем позициям" @click="applyBulkNds">
                  <UIMoloSticker name="check" :size="12" /> Всем
                </UIMoloButton>
              </div>
            </div>
          </template>
          <template #main>
            <div class="items-list">
              <div v-for="(item, idx) in doc.items" :key="item.id" class="item-edit-card">
                <div class="card-head">
                  <strong>#{{ idx + 1 }} {{ item.name || 'Позиция' }}</strong>
                  <div class="btn-group">
                    <UIMoloButton class="small transparent" title="Вверх" :disabled="idx === 0" @click="moveItem(idx, -1)">
                      <UIMoloSticker name="up" :size="12" />
                    </UIMoloButton>
                    <UIMoloButton class="small transparent" title="Вниз" :disabled="idx === doc.items.length - 1" @click="moveItem(idx, 1)">
                      <UIMoloSticker name="down" :size="12" />
                    </UIMoloButton>
                    <UIMoloButton class="small transparent" title="Дублировать позицию" @click="duplicateItem(idx)">
                      <UIMoloSticker name="copy" :size="12" />
                    </UIMoloButton>
                    <UIMoloButton class="small transparent close" title="Удалить" @click="removeItem(idx)">
                      <UIMoloSticker name="trash" :size="12" />
                    </UIMoloButton>
                  </div>
                </div>

                <UIMoloInput
                  v-model="item.name"
                  placeholder="Наименование (напр: {@Номенклатура)"
                  compact
                  @input="onFieldInput($event, (name, it) => applyItemEntity(idx, name, it))"
                  @keydown="handleFieldKeyDown"
                />

                <div class="grid-3">
                  <UIMoloInput v-model.number="item.quantity" type="number" t-label="Кол-во" compact />
                  <UIMoloInput v-model.number="item.price" type="number" t-label="Цена" compact />
                  <UIMoloSelect
                    v-model.number="item.ndsRate"
                    :parent="ndsOptions"
                    children="label"
                    value-key="value"
                    t-label="НДС"
                    compact
                  />
                </div>

                <div class="grid-3">
                  <UIMoloInput v-model="item.unitName" t-label="Ед. изм." compact />
                  <UIMoloInput v-model="item.code" t-label="Артикул" compact />
                  <UIMoloInput v-model.number="item.discount" type="number" t-label="Скидка %" compact />
                </div>

                <div v-if="doc.torgType === 'torg2'" class="grid-2">
                  <UIMoloInput v-model.number="item.factQuantity" type="number" t-label="Фактически принято" compact />
                  <UIMoloInput v-model="item.defectDescription" placeholder="Причина расхождения" t-label="Дефект" compact />
                </div>
              </div>
            </div>
          </template>
        </UIMoloSection>

        <!-- Ответственные лица -->
        <UIMoloSection>
          <template #header>
            <span>Подписанты ({@Сотрудники)</span>
          </template>
          <template #main>
            <div class="stacked">
              <UIMoloInput
                v-model="doc.signers.directorName"
                t-label="Руководитель / Председатель"
                compact
                @input="onFieldInput($event, (v) => (doc.signers.directorName = v))"
                @keydown="handleFieldKeyDown"
              />
              <UIMoloInput
                v-model="doc.signers.accountantName"
                t-label="Главный бухгалтер"
                compact
                @input="onFieldInput($event, (v) => (doc.signers.accountantName = v))"
                @keydown="handleFieldKeyDown"
              />
              <UIMoloInput
                v-model="doc.signers.releasedByName"
                t-label="Отпуск произвёл / сдал"
                compact
                @input="onFieldInput($event, (v) => (doc.signers.releasedByName = v))"
                @keydown="handleFieldKeyDown"
              />
              <UIMoloInput
                v-if="doc.torgType === 'torg16'"
                v-model="doc.signers.responsiblePerson"
                t-label="МОЛ"
                compact
                @input="onFieldInput($event, (v) => (doc.signers.responsiblePerson = v))"
                @keydown="handleFieldKeyDown"
              />
              <UIMoloInput
                v-if="doc.torgType === 'torg2' || doc.torgType === 'torg16'"
                v-model="doc.signers.commissionMembers"
                t-label="Члены комиссии"
                compact
                @input="onFieldInput($event, (v) => (doc.signers.commissionMembers = v))"
                @keydown="handleFieldKeyDown"
              />
            </div>
          </template>
        </UIMoloSection>
      </aside>

      <!-- ПРАВАЯ КОЛОНКА (Интерактивный бланк с зумом) -->
      <main class="doc-preview-viewport">
        <div class="preview-zoom-bar no-print">
          <UIMoloButton class="small transparent" @click="previewZoom = Math.max(55, previewZoom - 10)">
            <UIMoloSticker name="minus"/>
          </UIMoloButton>
          <span>{{ previewZoom }}%</span>
          <UIMoloButton class="small transparent" @click="previewZoom = Math.min(130, previewZoom + 10)">
            <UIMoloSticker name="plus"/>
          </UIMoloButton>
          <UIMoloButton class="small transparent" @click="previewZoom = isLandscapeForm ? 75 : 95" title="Подогнать под экран">
            <UIMoloSticker name="monitor"/>
          </UIMoloButton>
        </div>

        <div
          class="preview-scale-wrap"
          :style="{
            transform: `scale(${previewZoom / 100})`,
            transformOrigin: 'top center',
          }"
        >
          <component
            :is="currentSheetComponent"
            :doc="doc"
            :computed-rows="computedRows"
            :totals="totals"
            :total-words="totalWords"
            :positions-count-words="positionsCountWords"
            :show-stamp="Boolean(doc.showStamp)"
          />
        </div>
      </main>
    </div>
  </div>
</template>

<style scoped>
.primary-doc-tool {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  background: var(--half_opacity_bg);
  color: #d1d1db;
  overflow: hidden;
  position: relative;
}

.doc-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 14px;
  background: var(--half_opacity_bg);
  border-bottom: 1px solid var(--half_opacity_border);
  flex-shrink: 0;
  flex-wrap: wrap;
}

.toolbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.toolbar-badge {
  background: #2563eb;
  color: white;
  font-size: 10px;
  font-weight: 700;
  padding: 3px 6px;
  border-radius: 4px;
}

.toolbar-summary {
  font-size: 12px;
  color: #cbd5e1;
}

.toolbar-summary b {
  color: #38bdf8;
}

.toolbar-summary small {
  color: #94a3b8;
  margin-left: 4px;
}

.toolbar-toast {
  font-size: 11px;
  color: #86efac;
  background: rgba(22, 163, 74, 0.2);
  border: 1px solid rgba(34, 197, 94, 0.35);
  padding: 2px 8px;
  border-radius: 5px;
}

.stamp-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: #cbd5e1;
  cursor: pointer;
  margin-right: 4px;
}

.doc-workspace {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.doc-inputs-panel {
  width: 390px;
  flex-shrink: 0;
  border-right: 1px solid var(--half_opacity_border);
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sec-head-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
}

.sec-head-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.mini-action-btn {
  background: rgba(56, 189, 248, 0.14);
  border: 1px solid rgba(56, 189, 248, 0.35);
  color: #7dd3fc;
  font-size: 10.5px;
  padding: 2px 7px;
  border-radius: 4px;
  cursor: pointer;
}

.mini-action-btn:hover {
  background: rgba(56, 189, 248, 0.28);
  color: #fff;
}

.mini-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.mini-field label {
  font-size: 10.5px;
  color: #94a3b8;
}

.native-mini-select {
  height: 30px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 6px;
  color: #e2e8f0;
  font-size: 12px;
  padding: 0 7px;
  outline: none;
}

.native-mini-select option {
  background: #1a1c26;
  color: #fff;
}

.compact-sel {
  height: 22px;
  font-size: 10.5px;
  padding: 0 4px;
}

.stacked {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.grid-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.grid-3 {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  gap: 6px;
}

.items-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.item-edit-card {
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.08);
  padding: 8px;
  border-radius: 7px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.card-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  gap: 6px;
}

.card-head strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-actions {
  display: flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}

.row-mini-btn {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: #cbd5e1;
  border-radius: 4px;
  width: 22px;
  height: 20px;
  font-size: 11px;
  cursor: pointer;
}

.row-mini-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.remove-btn {
  background: none;
  border: none;
  color: #ef4444;
  cursor: pointer;
  padding: 0 4px;
}

.doc-preview-viewport {
  flex: 1;
  background: var(--half_opacity_bg);
  overflow: auto;
  padding: 16px 24px 40px;
  display: flex;
  flex-direction: column;
  align-items: center;
  position: relative;
}

.preview-zoom-bar {
  position: sticky;
  top: 0;
  z-index: 10;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: rgba(24, 25, 32, 0.9);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 8px;
  padding: 4px 10px;
  margin-bottom: 14px;
  font-size: 11.5px;
  color: #e2e8f0;
  backdrop-filter: blur(8px);
}

.preview-zoom-bar button {
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #fff;
  border-radius: 4px;
  padding: 2px 7px;
  font-size: 11px;
  cursor: pointer;
}

.preview-zoom-bar button:hover {
  background: rgba(56, 189, 248, 0.25);
}

.preview-scale-wrap {
  transition: transform 0.12s ease;
}

@media print {
  .no-print {
    display: none !important;
  }
}
</style>
