<!-- app/components/apps/sheets/torg/InvoiceSheet.vue -->
<script setup lang="ts">
import { ref, watch } from 'vue'
import QRCode from 'qrcode'

const props = defineProps<{
  doc: any
  computedRows: any[]
  totals: any
  totalWords: string
  positionsCountWords: string
  showStamp?: boolean
}>()

const qrDataUrl = ref('')

// Генерация платёжного QR-кода по ГОСТ Р 56042-2014 (читается Сбер / Т-Банк / ВТБ / Альфа)
async function buildPaymentQr() {
  try {
    const s = props.doc?.supplier || {}
    const sumKop = Math.round((Number(props.totals?.totalWithNds) || 0) * 100)
    const purpose = `Оплата по счету №${props.doc?.docNumber || ''} от ${props.doc?.docDate || ''}`
    const parts = [
      'ST00012',
      `Name=${s.name || 'Поставщик'}`,
      `PersonalAcc=${s.settlementAccount || ''}`,
      `BankName=${s.bankName || ''}`,
      `BIC=${s.bik || ''}`,
      `CorrespAcc=${s.corrAccount || ''}`,
      `PayeeINN=${s.inn || ''}`,
      s.kpp ? `KPP=${s.kpp}` : '',
      sumKop > 0 ? `Sum=${sumKop}` : '',
      `Purpose=${purpose}`,
    ].filter(Boolean)

    qrDataUrl.value = await QRCode.toDataURL(parts.join('|'), {
      width: 128,
      margin: 1,
      errorCorrectionLevel: 'M',
    })
  } catch {
    qrDataUrl.value = ''
  }
}

watch(
  () => [
    props.doc?.docNumber,
    props.doc?.docDate,
    props.doc?.supplier?.name,
    props.doc?.supplier?.inn,
    props.doc?.supplier?.kpp,
    props.doc?.supplier?.bik,
    props.doc?.supplier?.bankName,
    props.doc?.supplier?.settlementAccount,
    props.doc?.supplier?.corrAccount,
    props.totals?.totalWithNds,
  ],
  () => {
    void buildPaymentQr()
  },
  { immediate: true }
)
</script>

<template>
  <div class="a4-portrait-page printable-sheet invoice-sheet">
    <!-- Верхний блок: банковские реквизиты + QR-код оплаты -->
    <div class="invoice-top-grid">
      <table class="bank-table">
        <tbody>
          <tr>
            <td colspan="2" rowspan="2" class="bank-name-cell">
              <div class="val-main">{{ doc.supplier.bankName }}</div>
              <div class="sub-lbl">Банк получателя</div>
            </td>
            <td class="lbl-cell">БИК</td>
            <td>{{ doc.supplier.bik }}</td>
          </tr>
          <tr>
            <td class="lbl-cell">Сч. №</td>
            <td>{{ doc.supplier.corrAccount }}</td>
          </tr>
          <tr>
            <td><span class="sub-inline">ИНН</span> {{ doc.supplier.inn }}</td>
            <td><span class="sub-inline">КПП</span> {{ doc.supplier.kpp }}</td>
            <td rowspan="2" class="lbl-cell">Сч. №</td>
            <td rowspan="2">{{ doc.supplier.settlementAccount }}</td>
          </tr>
          <tr>
            <td colspan="2" class="bank-name-cell">
              <div class="val-main">{{ doc.supplier.name }}</div>
              <div class="sub-lbl">Получатель</div>
            </td>
          </tr>
        </tbody>
      </table>

      <div v-if="qrDataUrl" class="qr-box">
        <img :src="qrDataUrl" alt="QR для оплаты" class="qr-img" />
        <div class="qr-caption">Оплата по QR<br />(ГОСТ Р 56042)</div>
      </div>
    </div>

    <div class="invoice-title">
      Счёт на оплату № {{ doc.docNumber }} от {{ doc.docDate }}
    </div>

    <div class="parties-block">
      <div class="party-row">
        <span class="p-lbl">Поставщик (Исполнитель):</span>
        <span class="p-val">
          <strong>{{ doc.supplier.name }}</strong>, ИНН {{ doc.supplier.inn }}, КПП {{ doc.supplier.kpp }}, {{ doc.supplier.address }}
        </span>
      </div>
      <div class="party-row">
        <span class="p-lbl">Покупатель (Заказчик):</span>
        <span class="p-val">
          <strong>{{ doc.payer.name }}</strong>, ИНН {{ doc.payer.inn }}, КПП {{ doc.payer.kpp }}, {{ doc.payer.address }}
        </span>
      </div>
      <div v-if="doc.contractNumber" class="party-row">
        <span class="p-lbl">Основание:</span>
        <span class="p-val">Договор № {{ doc.contractNumber }} от {{ doc.contractDate }}</span>
      </div>
    </div>

    <table class="inv-items-table">
      <thead>
        <tr>
          <th style="width: 30px;">№</th>
          <th>Товары (работы, услуги)</th>
          <th style="width: 55px;">Кол-во</th>
          <th style="width: 45px;">Ед.</th>
          <th style="width: 82px;">Цена</th>
          <th v-if="totals.hasDiscount" style="width: 56px;">Скидка</th>
          <th style="width: 60px;">НДС</th>
          <th style="width: 92px;">Сумма</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, idx) in computedRows" :key="row.id">
          <td class="text-center">{{ idx + 1 }}</td>
          <td>{{ row.name }}<span v-if="row.code" class="art-code"> (арт. {{ row.code }})</span></td>
          <td class="text-right">{{ row.quantity }}</td>
          <td class="text-center">{{ row.unitName }}</td>
          <td class="text-right">{{ row.price.toFixed(2) }}</td>
          <td v-if="totals.hasDiscount" class="text-center">{{ row.discount ? row.discount + '%' : '—' }}</td>
          <td class="text-center">{{ row.ndsRate > 0 ? row.ndsRate + '%' : (row.ndsRate === 0 ? '0%' : 'Без НДС') }}</td>
          <td class="text-right bold">{{ row.totalWithNds.toFixed(2) }}</td>
        </tr>
      </tbody>
    </table>

    <div class="inv-totals-box">
      <div class="tot-line">
        <span>Итого без НДС:</span>
        <strong>{{ totals.sumWithoutNds.toFixed(2) }} ₽</strong>
      </div>
      <div class="tot-line">
        <span>{{ totals.ndsAmount > 0 ? 'В том числе НДС:' : 'Без налога (НДС):' }}</span>
        <strong>{{ totals.ndsAmount > 0 ? totals.ndsAmount.toFixed(2) + ' ₽' : '—' }}</strong>
      </div>
      <div class="tot-line grand">
        <span>Всего к оплате:</span>
        <strong>{{ totals.totalWithNds.toFixed(2) }} ₽</strong>
      </div>
    </div>

    <div class="words-block">
      <div>Всего наименований {{ computedRows.length }}, на сумму {{ totals.totalWithNds.toFixed(2) }} руб.</div>
      <div class="words-bold">{{ totalWords }}</div>
      <div v-if="doc.extra?.dueDays" class="due-note">
        Счёт действителен к оплате в течение {{ doc.extra.dueDays }} банковских дней.
      </div>
    </div>

    <div class="inv-sign-block">
      <div class="inv-sign-row">
        <span class="s-role">Руководитель</span>
        <span class="s-line"></span>
        <span class="s-name">({{ doc.signers.directorName }})</span>
      </div>
      <div class="inv-sign-row">
        <span class="s-role">Главный бухгалтер</span>
        <span class="s-line"></span>
        <span class="s-name">({{ doc.signers.accountantName }})</span>
      </div>

      <!-- Визуальная круглая SVG-печать организации -->
      <svg v-if="showStamp" class="org-stamp-svg" viewBox="0 0 130 130" width="112" height="112">
        <circle cx="65" cy="65" r="58" fill="none" stroke="#1d4ed8" stroke-width="2.5" opacity="0.82" />
        <circle cx="65" cy="65" r="46" fill="none" stroke="#1d4ed8" stroke-width="1.2" stroke-dasharray="3 2" opacity="0.75" />
        <text x="65" y="48" text-anchor="middle" fill="#1d4ed8" font-size="7.5" font-weight="700" opacity="0.85">
          {{ (doc.supplier.name || '').slice(0, 22) }}
        </text>
        <text x="65" y="65" text-anchor="middle" fill="#1d4ed8" font-size="8" font-weight="800" opacity="0.9">
          ДЛЯ ДОКУМЕНТОВ
        </text>
        <text x="65" y="80" text-anchor="middle" fill="#1d4ed8" font-size="7.5" opacity="0.85">
          ИНН {{ doc.supplier.inn || '—' }}
        </text>
        <text x="65" y="92" text-anchor="middle" fill="#1d4ed8" font-size="6.5" opacity="0.75">
          М.П.
        </text>
      </svg>
    </div>
  </div>
</template>

<style scoped>
.a4-portrait-page {
  width: 210mm;
  min-height: 297mm;
  background: #ffffff;
  color: #000000;
  padding: 14mm 14mm 16mm;
  box-shadow: 0 4px 24px rgba(0, 0, 0, 0.35);
  box-sizing: border-box;
  font-family: Arial, 'Times New Roman', sans-serif;
  font-size: 9.5pt;
  line-height: 1.35;
}

.invoice-top-grid {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 14px;
}

.bank-table {
  flex: 1;
  border-collapse: collapse;
  font-size: 8.5pt;
}

.bank-table td {
  border: 1px solid #000;
  padding: 3px 6px;
  vertical-align: top;
}

.bank-name-cell {
  min-height: 28px;
}

.val-main {
  font-weight: 600;
}

.sub-lbl {
  font-size: 7pt;
  color: #444;
  margin-top: 2px;
}

.sub-inline {
  font-size: 7.5pt;
  color: #444;
  margin-right: 4px;
}

.lbl-cell {
  width: 44px;
  color: #333;
}

.qr-box {
  width: 112px;
  text-align: center;
  border: 1px solid #cbd5e1;
  border-radius: 4px;
  padding: 4px;
  flex-shrink: 0;
}

.qr-img {
  width: 98px;
  height: 98px;
  display: block;
  margin: 0 auto;
}

.qr-caption {
  font-size: 6.5pt;
  color: #475569;
  line-height: 1.2;
  margin-top: 2px;
}

.invoice-title {
  font-size: 13.5pt;
  font-weight: 700;
  border-bottom: 2px solid #000;
  padding-bottom: 5px;
  margin-bottom: 12px;
}

.parties-block {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-bottom: 12px;
  font-size: 9pt;
}

.party-row {
  display: flex;
  gap: 8px;
}

.p-lbl {
  width: 145px;
  flex-shrink: 0;
  color: #333;
}

.inv-items-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 8.5pt;
  margin-bottom: 10px;
}

.inv-items-table th,
.inv-items-table td {
  border: 1px solid #000;
  padding: 4px 6px;
}

.inv-items-table th {
  background: #f1f5f9;
  font-weight: 700;
  text-align: center;
}

.art-code {
  font-size: 7.5pt;
  color: #555;
}

.text-center { text-align: center; }
.text-right { text-align: right; }
.bold { font-weight: 700; }

.inv-totals-box {
  margin-left: auto;
  width: 260px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 12px;
  font-size: 9.5pt;
}

.tot-line {
  display: flex;
  justify-content: space-between;
}

.tot-line.grand {
  border-top: 1.5px solid #000;
  padding-top: 4px;
  font-size: 10.5pt;
}

.words-block {
  border-bottom: 2px solid #000;
  padding-bottom: 10px;
  margin-bottom: 18px;
  font-size: 9pt;
}

.words-bold {
  font-weight: 700;
  margin-top: 3px;
}

.due-note {
  margin-top: 6px;
  font-size: 8pt;
  color: #444;
}

.inv-sign-block {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding-top: 6px;
}

.inv-sign-row {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  font-size: 9.5pt;
}

.s-role {
  width: 150px;
  font-weight: 700;
}

.s-line {
  width: 150px;
  border-bottom: 1px solid #000;
}

.s-name {
  font-size: 9pt;
}

.org-stamp-svg {
  position: absolute;
  right: 40px;
  top: -8px;
  transform: rotate(-10deg);
  pointer-events: none;
}
</style>
