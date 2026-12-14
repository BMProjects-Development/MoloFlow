// app/utils/office/excelTools.ts
import { saveAs } from 'file-saver'

export interface ExcelTemplateDef {
  id: string
  title: string
  category: string
  description: string
  sheetName: string
  headers: string[]
  rows: (string | number)[][]
  widths?: number[]
}

export interface ExcelFormulaHint {
  name: string
  syntax: string
  desc: string
  insertText: string
}

export const EXCEL_FORMULAS: ExcelFormulaHint[] = [
  { name: 'СУММ (SUM)', syntax: '=SUM(B2:B20)', desc: 'Сумма диапазона чисел', insertText: '=SUM(B2:B10)' },
  { name: 'СРЗНАЧ (AVERAGE)', syntax: '=AVERAGE(B2:B20)', desc: 'Среднее арифметическое', insertText: '=AVERAGE(B2:B10)' },
  { name: 'ЕСЛИ (IF)', syntax: '=IF(B2>100,"Да","Нет")', desc: 'Условная логика', insertText: '=IF(B2>0,"Ок","Проверить")' },
  { name: 'СУММЕСЛИ (SUMIF)', syntax: '=SUMIF(A2:A20,"Доход",C2:C20)', desc: 'Сумма по условию', insertText: '=SUMIF(A2:A20,"Доход",C2:C20)' },
  { name: 'СЧЁТЕСЛИ (COUNTIF)', syntax: '=COUNTIF(A2:A20,"Оплачено")', desc: 'Кол-во ячеек по условию', insertText: '=COUNTIF(A2:A20,"Оплачено")' },
  { name: 'МИН / МАКС', syntax: '=MIN(B2:B20)', desc: 'Минимальное значение', insertText: '=MIN(B2:B10)' },
  { name: 'МАКС (MAX)', syntax: '=MAX(B2:B20)', desc: 'Максимальное значение', insertText: '=MAX(B2:B10)' },
  { name: 'СЧЁТ (COUNTA)', syntax: '=COUNTA(A2:A50)', desc: 'Кол-во непустых ячеек', insertText: '=COUNTA(A2:A20)' },
  { name: 'ОКРУГЛ (ROUND)', syntax: '=ROUND(B2*1.2, 2)', desc: 'Округление до N знаков', insertText: '=ROUND(B2*1.2,2)' },
  { name: 'ВПР (VLOOKUP)', syntax: '=VLOOKUP(A2,Лист2!A:C,3,FALSE)', desc: 'Поиск значения в таблице', insertText: '=VLOOKUP(A2,A2:D20,2,FALSE)' },
  { name: 'СЕГОДНЯ (TODAY)', syntax: '=TODAY()', desc: 'Текущая дата', insertText: '=TODAY()' },
  { name: 'СЦЕПИТЬ', syntax: '=CONCATENATE(A2," ",B2)', desc: 'Склеить текст из ячеек', insertText: '=CONCATENATE(A2," ",B2)' },
]

export const EXCEL_TEMPLATES: ExcelTemplateDef[] = [
  {
    id: 'cashflow',
    title: 'Бюджет и ДДС',
    category: 'Финансы',
    description: 'Учёт доходов и расходов с автоматическим расчётом итогов и сальдо.',
    sheetName: 'ДДС Бюджет',
    headers: ['Дата', 'Тип', 'Категория', 'Описание', 'Сумма, ₽', 'Статус'],
    rows: [
      ['2026-12-01', 'Доход', 'Продажи', 'Оплата по счёту №101', 250000, 'Оплачено'],
      ['2026-12-03', 'Доход', 'Подписки', 'Ежемесячные лицензии', 140000, 'Оплачено'],
      ['2026-12-05', 'Расход', 'Серверы', 'Облачная инфраструктура', -38500, 'Оплачено'],
      ['2026-12-07', 'Расход', 'Маркетинг', 'Таргет и реклама', -65000, 'Оплачено'],
      ['2026-12-10', 'Расход', 'ФОТ', 'Аванс команде', -180000, 'План'],
      ['', '', '', 'ИТОГО ДОХОДЫ:', '=SUMIF(B2:B6,"Доход",E2:E6)', ''],
      ['', '', '', 'ИТОГО РАСХОДЫ:', '=SUMIF(B2:B6,"Расход",E2:E6)', ''],
      ['', '', '', 'ЧИСТЫЙ ПОТОК (САЛЬДО):', '=SUM(E2:E6)', ''],
    ],
    widths: [110, 95, 130, 230, 120, 100],
  },
  {
    id: 'warehouse',
    title: 'Склад и остатки',
    category: 'Склад',
    description: 'Приход, расход, текущий остаток, стоимость запасов и статус пополнения.',
    sheetName: 'Склад',
    headers: ['Артикул', 'Наименование', 'Приход', 'Расход', 'Остаток', 'Цена, ₽', 'Сумма остатка, ₽', 'Статус'],
    rows: [
      ['SKU-001', 'Бумага А4 (пачка)', 120, 45, '=C2-D2', 420, '=E2*F2', '=IF(E2<20,"Заказать","В наличии")'],
      ['SKU-002', 'Картридж лазерный', 15, 12, '=C3-D3', 3200, '=E3*F3', '=IF(E3<5,"Заказать","В наличии")'],
      ['SKU-003', 'Коробка архивная', 80, 30, '=C4-D4', 180, '=E4*F4', '=IF(E4<20,"Заказать","В наличии")'],
      ['SKU-004', 'Пломба номерная', 500, 490, '=C5-D5', 18, '=E5*F5', '=IF(E5<50,"Заказать","В наличии")'],
      ['', 'ИТОГО ПО СКЛАДУ:', '=SUM(C2:C5)', '=SUM(D2:D5)', '=SUM(E2:E5)', '', '=SUM(G2:G5)', ''],
    ],
    widths: [100, 210, 85, 85, 90, 95, 140, 115],
  },
  {
    id: 'sales_kpi',
    title: 'План продаж / KPI',
    category: 'Продажи',
    description: 'Контроль выполнения плана по менеджерам и расчёт премии.',
    sheetName: 'KPI Продажи',
    headers: ['Сотрудник', 'Отдел', 'План, ₽', 'Факт, ₽', '% выполнения', 'Бонус 5%, ₽'],
    rows: [
      ['Иванов А.С.', 'B2B', 500000, 560000, '=ROUND(D2/C2*100,1)', '=IF(D2>=C2,D2*0.05,0)'],
      ['Петрова М.В.', 'B2B', 450000, 410000, '=ROUND(D3/C3*100,1)', '=IF(D3>=C3,D3*0.05,0)'],
      ['Сидоров К.О.', 'Enterprise', 800000, 920000, '=ROUND(D4/C4*100,1)', '=IF(D4>=C4,D4*0.05,0)'],
      ['ИТОГО', '', '=SUM(C2:C4)', '=SUM(D2:D4)', '=ROUND(D5/C5*100,1)', '=SUM(F2:F4)'],
    ],
    widths: [150, 110, 115, 115, 120, 120],
  },
  {
    id: 'project_estimate',
    title: 'Смета проекта (с НДС)',
    category: 'Проекты',
    description: 'Калькуляция работ и материалов с НДС 20% и итоговыми суммами.',
    sheetName: 'Смета',
    headers: ['№', 'Работа / Позиция', 'Ед.', 'Кол-во', 'Цена без НДС', 'Сумма без НДС', 'НДС 20%', 'Итого с НДС'],
    rows: [
      [1, 'Аналитика и проектирование', 'час', 40, 2500, '=D2*E2', '=ROUND(F2*0.2,2)', '=F2+G2'],
      [2, 'Разработка модулей', 'час', 120, 3000, '=D3*E3', '=ROUND(F3*0.2,2)', '=F3+G3'],
      [3, 'Тестирование и деплой', 'час', 30, 2200, '=D4*E4', '=ROUND(F4*0.2,2)', '=F4+G4'],
      ['', 'ВСЕГО ПО СМЕТЕ:', '', '=SUM(D2:D4)', '', '=SUM(F2:F4)', '=SUM(G2:G4)', '=SUM(H2:H4)'],
    ],
    widths: [45, 220, 60, 75, 115, 125, 105, 125],
  },
  {
    id: 'timesheet',
    title: 'Табель рабочего времени',
    category: 'Кадры',
    description: 'Учёт часов за неделю и автоматический расчёт к выплате.',
    sheetName: 'Табель',
    headers: ['ФИО', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Всего ч.', 'Ставка ₽/ч', 'К выплате, ₽'],
    rows: [
      ['Алексеев Д.Н.', 8, 8, 8, 8, 8, '=SUM(B2:F2)', 1500, '=G2*H2'],
      ['Волкова Е.А.', 8, 9, 8, 7, 8, '=SUM(B3:F3)', 1800, '=G3*H3'],
      ['Морозов И.П.', 6, 8, 8, 8, 6, '=SUM(B4:F4)', 1400, '=G4*H4'],
      ['ИТОГО', '=SUM(B2:B4)', '=SUM(C2:C4)', '=SUM(D2:D4)', '=SUM(E2:E4)', '=SUM(F2:F4)', '=SUM(G2:G4)', '', '=SUM(I2:I4)'],
    ],
    widths: [155, 55, 55, 55, 55, 55, 85, 100, 120],
  },
]

export function colIndexToLetter(col: number): string {
  let n = col + 1
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

export function extractActiveSheetMatrix(univerAPI: any): {
  sheet: any
  sheetName: string
  rows: any[][]
  maxR: number
  maxC: number
} | null {
  const wb = univerAPI?.getActiveWorkbook?.()
  if (!wb) return null
  const sheet = wb.getActiveSheet?.()
  if (!sheet) return null
  const sheetName = String(sheet.getSheetName?.() || 'Лист')
  const snap = wb.save?.()
  const sheetId = sheet.getSheetId?.()
  const sheetSnap = snap?.sheets?.[sheetId]
  const cellData = sheetSnap?.cellData || {}

  const rKeys = Object.keys(cellData).map(Number).filter(Number.isFinite)
  if (!rKeys.length) {
    return { sheet, sheetName, rows: [], maxR: -1, maxC: -1 }
  }
  const maxR = Math.max(...rKeys)
  let maxC = 0
  for (const r of rKeys) {
    const cKeys = Object.keys(cellData[r] || {}).map(Number).filter(Number.isFinite)
    if (cKeys.length) maxC = Math.max(maxC, ...cKeys)
  }

  const rows: any[][] = []
  for (let r = 0; r <= maxR; r++) {
    const row: any[] = []
    for (let c = 0; c <= maxC; c++) {
      const cell = cellData[r]?.[c]
      row.push(cell?.v !== undefined && cell?.v !== null ? cell.v : '')
    }
    rows.push(row)
  }
  return { sheet, sheetName, rows, maxR, maxC }
}

export function exportActiveSheetToCsv(univerAPI: any) {
  const info = extractActiveSheetMatrix(univerAPI)
  if (!info || !info.rows.length) {
    alert('Лист пуст — нечего экспортировать')
    return
  }
  const escCsv = (val: any) => {
    const s = String(val ?? '')
    return /[;"\n\r,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const csv = '\uFEFF' + info.rows.map(r => r.map(escCsv).join(';')).join('\r\n')
  const name = info.sheetName.replace(/[\\/:*?"<>|]/g, '_')
  saveAs(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${name}.csv`)
}

export function exportActiveSheetToJson(univerAPI: any) {
  const info = extractActiveSheetMatrix(univerAPI)
  if (!info || !info.rows.length) {
    alert('Лист пуст — нечего экспортировать')
    return
  }
  const [headerRow, ...dataRows] = info.rows
  const headers = (headerRow || []).map((h, i) => String(h || `col_${i + 1}`).trim())
  const objects = dataRows
    .filter(r => r.some(c => c !== '' && c !== null && c !== undefined))
    .map(r => {
      const obj: Record<string, any> = {}
      headers.forEach((h, i) => {
        obj[h] = r[i] ?? ''
      })
      return obj
    })
  const name = info.sheetName.replace(/[\\/:*?"<>|]/g, '_')
  saveAs(new Blob([JSON.stringify(objects, null, 2)], { type: 'application/json;charset=utf-8' }), `${name}.json`)
}

export function printActiveSheet(univerAPI: any) {
  const info = extractActiveSheetMatrix(univerAPI)
  if (!info || !info.rows.length) {
    alert('Лист пуст — нечего печатать')
    return
  }
  const escHtml = (v: any) =>
    String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')

  const isWide = info.maxC >= 6
  const tableRowsHtml = info.rows
    .map((r, rIdx) => {
      const tag = rIdx === 0 ? 'th' : 'td'
      const cells = r.map(c => `<${tag}>${escHtml(c)}</${tag}>`).join('')
      return `<tr>${cells}</tr>`
    })
    .join('')

  const iframe = document.createElement('iframe')
  iframe.style.position = 'fixed'
  iframe.style.right = '0'
  iframe.style.bottom = '0'
  iframe.style.width = '0'
  iframe.style.height = '0'
  iframe.style.border = '0'
  document.body.appendChild(iframe)

  const doc = iframe.contentWindow?.document
  if (!doc) return
  doc.open()
  doc.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escHtml(info.sheetName)}</title>
  <style>
    @page { size: A4 ${isWide ? 'landscape' : 'portrait'}; margin: 10mm; }
    body { font-family: Arial, sans-serif; font-size: 9.5pt; color: #111; margin: 0; }
    h2 { font-size: 13pt; margin: 0 0 10px; }
    table { border-collapse: collapse; width: 100%; }
    th, td { border: 1px solid #94a3b8; padding: 4px 6px; text-align: left; word-break: break-word; }
    th { background: #e2e8f0; font-weight: 700; }
    tr:nth-child(even) td { background: #f8fafc; }
  </style>
</head>
<body>
  <h2>${escHtml(info.sheetName)}</h2>
  <table><tbody>${tableRowsHtml}</tbody></table>
</body>
</html>`)
  doc.close()
  setTimeout(() => {
    iframe.contentWindow?.focus()
    iframe.contentWindow?.print()
    setTimeout(() => document.body.removeChild(iframe), 1000)
  }, 250)
}

export interface SelectionStats {
  cells: number
  nonEmpty: number
  numericCount: number
  sum: number
  avg: number
  min: number
  max: number
}

export function computeSelectionStats(univerAPI: any): SelectionStats | null {
  try {
    const sheet = univerAPI?.getActiveWorkbook?.()?.getActiveSheet?.()
    if (!sheet) return null
    const range = sheet.getSelection?.()?.getActiveRange?.() ?? sheet.getActiveRange?.()
    if (!range) return null
    const values: any[][] = range.getValues?.() || []
    if (!values.length) return null

    let cells = 0
    let nonEmpty = 0
    const nums: number[] = []

    for (const row of values) {
      for (const raw of row) {
        cells++
        if (raw === null || raw === undefined || raw === '') continue
        nonEmpty++
        const num = typeof raw === 'number' ? raw : Number(String(raw).replace(/\s+/g, '').replace(',', '.'))
        if (Number.isFinite(num) && String(raw).trim() !== '') {
          nums.push(num)
        }
      }
    }

    if (cells <= 1 && nonEmpty <= 1) return null

    const sum = nums.reduce((a, b) => a + b, 0)
    const avg = nums.length ? sum / nums.length : 0
    const min = nums.length ? Math.min(...nums) : 0
    const max = nums.length ? Math.max(...nums) : 0

    return { cells, nonEmpty, numericCount: nums.length, sum, avg, min, max }
  } catch {
    return null
  }
}
