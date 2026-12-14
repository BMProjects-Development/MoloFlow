<!-- app/components/apps/sheets/torg/ServiceActSheet.vue -->
<script setup lang="ts">
defineProps<{
  doc: any
  computedRows: any[]
  totals: any
  totalWords: string
  positionsCountWords: string
  showStamp?: boolean
}>()
</script>

<template>
  <div class="a4-portrait-page printable-sheet act-sheet">
    <div class="act-title">
      Акт № {{ doc.docNumber }} от {{ doc.docDate }}
      <div class="act-subtitle">о приёмке выполненных работ (оказанных услуг)</div>
    </div>

    <div class="parties-block">
      <div class="party-row">
        <span class="p-lbl">Исполнитель:</span>
        <span class="p-val">
          <strong>{{ doc.supplier.name }}</strong>, ИНН {{ doc.supplier.inn }}, КПП {{ doc.supplier.kpp }}, {{ doc.supplier.address }}
        </span>
      </div>
      <div class="party-row">
        <span class="p-lbl">Заказчик:</span>
        <span class="p-val">
          <strong>{{ doc.payer.name }}</strong>, ИНН {{ doc.payer.inn }}, КПП {{ doc.payer.kpp }}, {{ doc.payer.address }}
        </span>
      </div>
      <div class="party-row">
        <span class="p-lbl">Основание:</span>
        <span class="p-val">
          Договор № {{ doc.contractNumber || 'б/н' }} от {{ doc.contractDate || doc.docDate }}
        </span>
      </div>
    </div>

    <table class="act-table">
      <thead>
        <tr>
          <th style="width: 30px;">№</th>
          <th>Наименование работ, услуг</th>
          <th style="width: 55px;">Кол-во</th>
          <th style="width: 45px;">Ед.</th>
          <th style="width: 82px;">Цена</th>
          <th v-if="totals.hasDiscount" style="width: 54px;">Скидка</th>
          <th style="width: 60px;">НДС</th>
          <th style="width: 92px;">Сумма</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, idx) in computedRows" :key="row.id">
          <td class="text-center">{{ idx + 1 }}</td>
          <td>{{ row.name }}</td>
          <td class="text-right">{{ row.quantity }}</td>
          <td class="text-center">{{ row.unitName }}</td>
          <td class="text-right">{{ row.price.toFixed(2) }}</td>
          <td v-if="totals.hasDiscount" class="text-center">{{ row.discount ? row.discount + '%' : '—' }}</td>
          <td class="text-center">{{ row.ndsRate > 0 ? row.ndsRate + '%' : (row.ndsRate === 0 ? '0%' : 'Без НДС') }}</td>
          <td class="text-right bold">{{ row.totalWithNds.toFixed(2) }}</td>
        </tr>
      </tbody>
    </table>

    <div class="act-totals">
      <div class="tot-row"><span>Итого без НДС:</span><strong>{{ totals.sumWithoutNds.toFixed(2) }} ₽</strong></div>
      <div class="tot-row">
        <span>{{ totals.ndsAmount > 0 ? 'В том числе НДС:' : 'Без налога (НДС):' }}</span>
        <strong>{{ totals.ndsAmount > 0 ? totals.ndsAmount.toFixed(2) + ' ₽' : '—' }}</strong>
      </div>
      <div class="tot-row grand"><span>Всего оказано услуг на сумму:</span><strong>{{ totals.totalWithNds.toFixed(2) }} ₽</strong></div>
    </div>

    <div class="act-words">
      <div>Всего оказано услуг {{ computedRows.length }}, на сумму {{ totals.totalWithNds.toFixed(2) }} руб.</div>
      <div class="words-bold">{{ totalWords }}</div>
      <p class="legal-clause">
        Вышеперечисленные услуги (работы) выполнены полностью и в установленные сроки.
        Заказчик претензий по объёму, качеству и срокам оказания услуг не имеет.
      </p>
    </div>

    <div class="act-signatures">
      <div class="sig-side">
        <div class="sig-title">ИСПОЛНИТЕЛЬ</div>
        <div class="sig-org">{{ doc.supplier.name }}</div>
        <div class="sig-line-row">
          <span class="s-line"></span>
          <span>/ {{ doc.signers.directorName }} /</span>
        </div>
        <div class="sig-mp">М.П.</div>

        <svg v-if="showStamp" class="org-stamp-svg" viewBox="0 0 130 130" width="106" height="106">
          <circle cx="65" cy="65" r="58" fill="none" stroke="#1d4ed8" stroke-width="2.5" opacity="0.82" />
          <circle cx="65" cy="65" r="46" fill="none" stroke="#1d4ed8" stroke-width="1.2" stroke-dasharray="3 2" opacity="0.75" />
          <text x="65" y="50" text-anchor="middle" fill="#1d4ed8" font-size="7.5" font-weight="700" opacity="0.85">
            {{ (doc.supplier.name || '').slice(0, 22) }}
          </text>
          <text x="65" y="67" text-anchor="middle" fill="#1d4ed8" font-size="8" font-weight="800" opacity="0.9">
            ДЛЯ ДОКУМЕНТОВ
          </text>
          <text x="65" y="82" text-anchor="middle" fill="#1d4ed8" font-size="7.5" opacity="0.85">
            ИНН {{ doc.supplier.inn || '—' }}
          </text>
        </svg>
      </div>

      <div class="sig-side">
        <div class="sig-title">ЗАКАЗЧИК</div>
        <div class="sig-org">{{ doc.payer.name }}</div>
        <div class="sig-line-row">
          <span class="s-line"></span>
          <span>/ _____________________ /</span>
        </div>
        <div class="sig-mp">М.П.</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.a4-portrait-page {
  width: 210mm;
  min-height: 297mm;
  background: #ffffff;
  color: #000000;
  padding: 15mm;
  box-shadow: 0 4px 24px rgba(0, 0, 0, 0.35);
  box-sizing: border-box;
  font-family: Arial, sans-serif;
  font-size: 9.5pt;
  line-height: 1.4;
}

.act-title {
  font-size: 13.5pt;
  font-weight: 700;
  border-bottom: 2px solid #000;
  padding-bottom: 6px;
  margin-bottom: 14px;
}

.act-subtitle {
  font-size: 9.5pt;
  font-weight: 400;
  color: #333;
  margin-top: 2px;
}

.parties-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 14px;
  font-size: 9pt;
}

.party-row {
  display: flex;
  gap: 8px;
}

.p-lbl {
  width: 110px;
  flex-shrink: 0;
  color: #333;
}

.act-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 8.5pt;
  margin-bottom: 12px;
}

.act-table th,
.act-table td {
  border: 1px solid #000;
  padding: 5px 6px;
}

.act-table th {
  background: #f1f5f9;
  font-weight: 700;
  text-align: center;
}

.text-center { text-align: center; }
.text-right { text-align: right; }
.bold { font-weight: 700; }

.act-totals {
  margin-left: auto;
  width: 290px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 14px;
}

.tot-row {
  display: flex;
  justify-content: space-between;
}

.tot-row.grand {
  border-top: 1.5px solid #000;
  padding-top: 4px;
  font-size: 10pt;
}

.act-words {
  border-bottom: 1.5px solid #000;
  padding-bottom: 12px;
  margin-bottom: 22px;
  font-size: 9pt;
}

.words-bold {
  font-weight: 700;
  margin-top: 3px;
}

.legal-clause {
  margin-top: 10px;
  font-size: 9pt;
}

.act-signatures {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 28px;
}

.sig-side {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sig-title {
  font-weight: 700;
  font-size: 9.5pt;
}

.sig-org {
  font-size: 8.5pt;
  min-height: 24px;
}

.sig-line-row {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  margin-top: 12px;
  font-size: 8.5pt;
}

.s-line {
  flex: 1;
  border-bottom: 1px solid #000;
}

.sig-mp {
  font-size: 8pt;
  color: #444;
  margin-top: 4px;
}

.org-stamp-svg {
  position: absolute;
  left: 24px;
  top: 24px;
  transform: rotate(-12deg);
  pointer-events: none;
}
</style>
