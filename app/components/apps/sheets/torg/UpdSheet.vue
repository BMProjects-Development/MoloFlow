<!-- app/components/apps/sheets/torg/UpdSheet.vue -->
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
  <div class="a4-landscape-page printable-sheet upd-sheet">
    <!-- Шапка УПД со статусом 1 / 2 -->
    <div class="upd-top">
      <div class="upd-status-col">
        <div class="upd-main-label">Универсальный передаточный документ</div>
        <div class="upd-status-row">
          <span>Статус:</span>
          <span class="status-box">{{ doc.extra?.updStatus || '1' }}</span>
        </div>
        <div class="upd-status-legend">
          1 — счёт-фактура и передаточный документ (акт)<br />
          2 — передаточный документ (акт)
        </div>
      </div>

      <div class="upd-meta-col">
        <div class="upd-sf-title">
          Счёт-фактура № <strong>{{ doc.docNumber }}</strong> от <strong>{{ doc.docDate }}</strong>
          <span class="upd-note">(Приложение № 1 к Постановлению Правительства РФ № 1137)</span>
        </div>

        <div class="upd-grid-2">
          <div>
            <div class="u-line"><span>Продавец:</span> <strong>{{ doc.supplier.name }}</strong></div>
            <div class="u-line"><span>Адрес:</span> {{ doc.supplier.address }}</div>
            <div class="u-line"><span>ИНН/КПП продавца:</span> {{ doc.supplier.inn }} / {{ doc.supplier.kpp }}</div>
            <div class="u-line"><span>Грузоотправитель:</span> он же</div>
          </div>
          <div>
            <div class="u-line"><span>Покупатель:</span> <strong>{{ doc.payer.name }}</strong></div>
            <div class="u-line"><span>Адрес:</span> {{ doc.payer.address }}</div>
            <div class="u-line"><span>ИНН/КПП покупателя:</span> {{ doc.payer.inn }} / {{ doc.payer.kpp }}</div>
            <div class="u-line"><span>Валюта:</span> Российский рубль, 643</div>
          </div>
        </div>
      </div>
    </div>

    <!-- Таблица УПД -->
    <table class="upd-table">
      <thead>
        <tr>
          <th style="width: 26px;">№</th>
          <th style="width: 68px;">Код товара</th>
          <th>Наименование товара (описание выполненных работ, оказанных услуг)</th>
          <th style="width: 44px;">ОКЕИ</th>
          <th style="width: 42px;">Ед.</th>
          <th style="width: 56px;">Кол-во</th>
          <th style="width: 74px;">Цена без НДС</th>
          <th style="width: 82px;">Стоимость без НДС</th>
          <th style="width: 54px;">Ставка НДС</th>
          <th style="width: 74px;">Сумма НДС</th>
          <th style="width: 86px;">Стоимость с НДС</th>
        </tr>
        <tr class="col-nums">
          <th>А</th><th>Б</th><th>1</th><th>2</th><th>2а</th><th>3</th><th>4</th><th>5</th><th>7</th><th>8</th><th>9</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, idx) in computedRows" :key="row.id">
          <td class="text-center">{{ idx + 1 }}</td>
          <td class="text-center">{{ row.code || '—' }}</td>
          <td>{{ row.name }}</td>
          <td class="text-center">{{ row.unitOkei || '796' }}</td>
          <td class="text-center">{{ row.unitName }}</td>
          <td class="text-right">{{ row.quantity }}</td>
          <td class="text-right">{{ (row.quantity ? row.sumWithoutNds / row.quantity : row.price).toFixed(2) }}</td>
          <td class="text-right">{{ row.sumWithoutNds.toFixed(2) }}</td>
          <td class="text-center">{{ row.ndsRate > 0 ? row.ndsRate + '%' : (row.ndsRate === 0 ? '0%' : 'без НДС') }}</td>
          <td class="text-right">{{ row.ndsAmount.toFixed(2) }}</td>
          <td class="text-right bold">{{ row.totalWithNds.toFixed(2) }}</td>
        </tr>
        <tr class="total-row">
          <td colspan="7" class="text-right bold">Всего к оплате (9):</td>
          <td class="text-right bold">{{ totals.sumWithoutNds.toFixed(2) }}</td>
          <td class="text-center">X</td>
          <td class="text-right bold">{{ totals.ndsAmount.toFixed(2) }}</td>
          <td class="text-right bold">{{ totals.totalWithNds.toFixed(2) }}</td>
        </tr>
      </tbody>
    </table>

    <!-- Блок счёта-фактуры (подписи) -->
    <div class="upd-sf-signs">
      <div>Руководитель организации: <u>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</u> ({{ doc.signers.directorName }})</div>
      <div>Главный бухгалтер: <u>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</u> ({{ doc.signers.accountantName }})</div>
    </div>

    <!-- Передаточная часть УПД -->
    <div class="upd-transfer-section">
      <div class="u-line">
        <span>Основание передачи (сдачи) / получения (приёмки):</span>
        <strong>Договор № {{ doc.contractNumber || 'б/н' }} от {{ doc.contractDate || doc.docDate }}</strong>
      </div>
      <div class="u-line">
        <span>Всего передано на сумму:</span>
        <strong>{{ totalWords }}</strong>
      </div>

      <div class="upd-bottom-signs">
        <div class="b-col">
          <div class="b-head">Товар (груз) передал / услуги, результаты работ сдал</div>
          <div class="b-line">Подпись: ___________________ / {{ doc.signers.releasedByName || doc.signers.directorName }} /</div>
          <div class="b-line">Дата отгрузки (передачи): {{ doc.docDate }} &nbsp;&nbsp; М.П.</div>

          <svg v-if="showStamp" class="org-stamp-svg" viewBox="0 0 130 130" width="94" height="94">
            <circle cx="65" cy="65" r="58" fill="none" stroke="#1d4ed8" stroke-width="2.5" opacity="0.8" />
            <circle cx="65" cy="65" r="46" fill="none" stroke="#1d4ed8" stroke-width="1.2" stroke-dasharray="3 2" opacity="0.7" />
            <text x="65" y="54" text-anchor="middle" fill="#1d4ed8" font-size="7.5" font-weight="700" opacity="0.85">
              {{ (doc.supplier.name || '').slice(0, 22) }}
            </text>
            <text x="65" y="70" text-anchor="middle" fill="#1d4ed8" font-size="8" font-weight="800" opacity="0.9">УПД · М.П.</text>
            <text x="65" y="84" text-anchor="middle" fill="#1d4ed8" font-size="7.5" opacity="0.85">ИНН {{ doc.supplier.inn || '—' }}</text>
          </svg>
        </div>

        <div class="b-col">
          <div class="b-head">Товар (груз) получил / услуги, результаты работ принял</div>
          <div class="b-line">Подпись: ___________________ / ______________________ /</div>
          <div class="b-line">Дата получения (приёмки): «____» ___________ 202___ г. &nbsp;&nbsp; М.П.</div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.a4-landscape-page {
  width: 297mm;
  min-height: 210mm;
  background: #ffffff;
  color: #000000;
  padding: 10mm 12mm;
  box-shadow: 0 4px 24px rgba(0, 0, 0, 0.35);
  box-sizing: border-box;
  font-family: Arial, sans-serif;
  font-size: 8pt;
  line-height: 1.3;
}

.upd-top {
  display: flex;
  border-bottom: 2px solid #000;
  padding-bottom: 8px;
  margin-bottom: 8px;
  gap: 12px;
}

.upd-status-col {
  width: 175px;
  flex-shrink: 0;
  border-right: 1.5px solid #000;
  padding-right: 10px;
}

.upd-main-label {
  font-weight: 700;
  font-size: 9pt;
  margin-bottom: 6px;
}

.upd-status-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
  font-weight: 700;
}

.status-box {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 2px solid #000;
  font-size: 11pt;
}

.upd-status-legend {
  font-size: 6.8pt;
  color: #333;
}

.upd-meta-col {
  flex: 1;
}

.upd-sf-title {
  font-size: 10pt;
  margin-bottom: 6px;
}

.upd-note {
  font-size: 6.8pt;
  color: #555;
  margin-left: 8px;
}

.upd-grid-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}

.u-line {
  margin-bottom: 2px;
}

.u-line span {
  color: #333;
}

.upd-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 7.5pt;
  margin-bottom: 8px;
}

.upd-table th,
.upd-table td {
  border: 1px solid #000;
  padding: 3px 4px;
}

.upd-table th {
  background: #f1f5f9;
  font-weight: 700;
  text-align: center;
}

.col-nums th {
  font-size: 6.8pt;
  background: #f8fafc;
}

.total-row td {
  background: #f8fafc;
}

.text-center { text-align: center; }
.text-right { text-align: right; }
.bold { font-weight: 700; }

.upd-sf-signs {
  display: flex;
  justify-content: space-between;
  padding: 6px 0 8px;
  border-bottom: 1.5px solid #000;
  margin-bottom: 8px;
}

.upd-bottom-signs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 24px;
  margin-top: 10px;
}

.b-col {
  position: relative;
  border-top: 1px solid #999;
  padding-top: 6px;
}

.b-head {
  font-weight: 700;
  margin-bottom: 8px;
}

.b-line {
  margin-bottom: 6px;
}

.org-stamp-svg {
  position: absolute;
  right: 12px;
  top: 4px;
  transform: rotate(-10deg);
  pointer-events: none;
}
</style>
