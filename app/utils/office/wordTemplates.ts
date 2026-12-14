// app/utils/office/wordTemplates.ts
export interface WordTemplateItem {
  id: string
  title: string
  category: string
  description: string
  html: string
}

export const WORD_SPECIAL_SYMBOLS: Array<{ char: string; label: string }> = [
  { char: '₽', label: 'Рубль' },
  { char: '€', label: 'Евро' },
  { char: '$', label: 'Доллар' },
  { char: '№', label: 'Номер' },
  { char: '§', label: 'Параграф' },
  { char: '—', label: 'Длинное тире' },
  { char: '«»', label: 'Кавычки-ёлочки' },
  { char: '©', label: 'Копирайт' },
  { char: '®', label: 'Товарный знак' },
  { char: '™', label: 'TM' },
  { char: '±', label: 'Плюс-минус' },
  { char: '×', label: 'Умножить' },
  { char: '÷', label: 'Разделить' },
  { char: '≤', label: 'Меньше или равно' },
  { char: '≥', label: 'Больше или равно' },
  { char: '≠', label: 'Не равно' },
  { char: '°', label: 'Градус' },
  { char: '→', label: 'Стрелка вправо' },
  { char: '✓', label: 'Галочка' },
  { char: '✕', label: 'Крестик' },
  { char: '•', label: 'Буллит' },
  { char: '…', label: 'Многоточие' },
]

export const WORD_SIGNATURE_BLOCK_HTML = `
<table data-table-style="borderless" class="molo-tbl-borderless">
  <tbody>
    <tr>
      <td>
        <p><strong>От Исполнителя / Поставщика:</strong></p>
        <p>Должность: _______________________</p>
        <p>Подпись: _____________ / _________________ /</p>
        <p><em>М.П.</em></p>
      </td>
      <td>
        <p><strong>От Заказчика / Покупателя:</strong></p>
        <p>Должность: _______________________</p>
        <p>Подпись: _____________ / _________________ /</p>
        <p><em>М.П.</em></p>
      </td>
    </tr>
  </tbody>
</table>
<p></p>
`

export function getWordTemplates(): WordTemplateItem[] {
  const today = new Date().toLocaleDateString('ru-RU')
  return [
    {
      id: 'service_contract',
      title: 'Договор оказания услуг',
      category: 'Юридические',
      description: 'Стандартный договор с предметом, стоимостью, сроками и блоком реквизитов сторон.',
      html: `
<h1 style="text-align: center">ДОГОВОР ОКАЗАНИЯ УСЛУГ № ___</h1>
<p style="text-align: right">г. Москва &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; «${today}»</p>
<p style="text-indent: 1.25cm"><strong>ООО «Исполнитель»</strong>, именуемое в дальнейшем «Исполнитель», в лице Генерального директора _____________________, действующего на основании Устава, с одной стороны, и <strong>ООО «Заказчик»</strong>, именуемое в дальнейшем «Заказчик», с другой стороны, заключили настоящий Договор о нижеследующем:</p>
<h2>1. Предмет Договора</h2>
<p style="text-indent: 1.25cm">1.1. Исполнитель обязуется оказать Заказчику услуги согласно Приложению № 1, а Заказчик обязуется принять и оплатить оказанные услуги в порядке и сроки, установленные настоящим Договором.</p>
<div data-callout="info" class="molo-callout molo-callout-info"><p>Подсказка: введите <strong>{@</strong> в любом месте документа, чтобы быстро подставить контрагента, сотрудника или товар из справочников MoloFlow.</p></div>
<h2>2. Стоимость и порядок расчётов</h2>
<table data-table-style="classic" class="molo-tbl-classic">
  <tbody>
    <tr>
      <th>№</th>
      <th>Наименование услуги / этапа</th>
      <th>Срок</th>
      <th>Стоимость, ₽</th>
    </tr>
    <tr>
      <td>1</td>
      <td>Проектирование и согласование ТЗ</td>
      <td>5 раб. дней</td>
      <td>50 000,00</td>
    </tr>
    <tr>
      <td>2</td>
      <td>Реализация и тестирование</td>
      <td>15 раб. дней</td>
      <td>150 000,00</td>
    </tr>
  </tbody>
</table>
<h2>3. Ответственность сторон и реквизиты</h2>
<p style="text-indent: 1.25cm">3.1. За неисполнение или ненадлежащее исполнение обязательств стороны несут ответственность в соответствии с законодательством РФ.</p>
${WORD_SIGNATURE_BLOCK_HTML}`,
    },
    {
      id: 'memo',
      title: 'Служебная записка',
      category: 'Внутренние',
      description: 'Внутреннее обращение руководителю с обоснованием и резолюцией.',
      html: `
<p style="text-align: right">Руководителю предприятия<br/>_______________________<br/>от _______________________</p>
<h1 style="text-align: center">СЛУЖЕБНАЯ ЗАПИСКА</h1>
<p style="text-align: center">от ${today}</p>
<p><strong>Тема:</strong> О выделении ресурсов / согласовании закупки</p>
<p style="text-indent: 1.25cm">Довожу до Вашего сведения, что для выполнения текущих задач подразделения необходимо согласовать следующие позиции:</p>
<ul>
  <li>Позиция 1 — обоснование и ожидаемый эффект;</li>
  <li>Позиция 2 — ориентировочный бюджет и сроки.</li>
</ul>
<p style="text-indent: 1.25cm">Прошу рассмотреть и утвердить данную служебную записку в срок до __________.</p>
<p><br/>Подпись: ___________________ &nbsp;&nbsp; Дата: ${today}</p>`,
    },
    {
      id: 'order',
      title: 'Приказ по предприятию',
      category: 'Кадры и управление',
      description: 'Официальный распорядительный документ с пунктами приказа и листом ознакомления.',
      html: `
<h2 style="text-align: center">ООО «НАЗВАНИЕ ПРЕДПРИЯТИЯ»</h2>
<h1 style="text-align: center">ПРИКАЗ № ___</h1>
<p style="text-align: center">от ${today} &nbsp;&nbsp;&nbsp; г. Москва</p>
<p><strong>О назначении ответственных лиц и регламенте работы</strong></p>
<p style="text-indent: 1.25cm">В целях повышения эффективности операционной деятельности предприятия <strong>ПРИКАЗЫВАЮ:</strong></p>
<ol>
  <li>Утвердить регламент работы с документами в системе MoloFlow с ${today}.</li>
  <li>Назначить ответственным за исполнение настоящего приказа _____________________.</li>
  <li>Контроль за исполнением настоящего приказа оставляю за собой.</li>
</ol>
<p><br/><strong>Генеральный директор</strong> _______________________ / _________________ /</p>
<hr/>
<h3>Лист ознакомления</h3>
<table data-table-style="zebra" class="molo-tbl-zebra">
  <tbody>
    <tr><th>ФИО сотрудника</th><th>Должность</th><th>Дата</th><th>Подпись</th></tr>
    <tr><td></td><td></td><td></td><td></td></tr>
    <tr><td></td><td></td><td></td><td></td></tr>
  </tbody>
</table>`,
    },
    {
      id: 'commercial_offer',
      title: 'Коммерческое предложение (КП)',
      category: 'Продажи',
      description: 'Продающее КП с описанием решения, тарифной сеткой и преимуществами.',
      html: `
<h1>КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ</h1>
<p><strong>Дата:</strong> ${today} &nbsp;|&nbsp; <strong>Действительно до:</strong> +14 дней</p>
<div data-callout="success" class="molo-callout molo-callout-success"><p><strong>Ключевое предложение:</strong> внедрение под ключ с гарантией сроков и фиксированным бюджетом.</p></div>
<h2>Что входит в поставку</h2>
<table data-table-style="accent" class="molo-tbl-accent">
  <tbody>
    <tr><th>Услуга / Продукт</th><th>Описание</th><th>Кол-во</th><th>Цена, ₽</th></tr>
    <tr><td>Базовый пакет</td><td>Настройка, запуск, обучение команды</td><td>1</td><td>90 000</td></tr>
    <tr><td>Техподдержка</td><td>Сопровождение и SLA 99.9%</td><td>3 мес.</td><td>30 000</td></tr>
  </tbody>
</table>
<h2>Преимущества работы с нами</h2>
<ul>
  <li>Прозрачная смета без скрытых доплат;</li>
  <li>Персональный менеджер проекта и еженедельные отчёты;</li>
  <li>Полный комплект закрывающих документов (УПД / Акт / Счёт).</li>
</ul>
<p><strong>Контакты для связи:</strong> +7 (___) ___-__-__ · info@company.ru</p>`,
    },
    {
      id: 'meeting_minutes',
      title: 'Протокол совещания',
      category: 'Операционка',
      description: 'Повестка дня, принятые решения и интерактивный чек-лист поручений.',
      html: `
<h1>ПРОТОКОЛ СОВЕЩАНИЯ № ___</h1>
<p><strong>Дата:</strong> ${today} &nbsp;|&nbsp; <strong>Участники:</strong> _________________________</p>
<h2>Повестка дня</h2>
<ol>
  <li>Итоги прошлой недели и ключевые метрики.</li>
  <li>Блокеры и риски по текущим проектам.</li>
  <li>План задач на следующий спринт.</li>
</ol>
<h2>Чек-лист поручений</h2>
<div data-checklist-item="true" data-checked="false" class="molo-checklist-item">Подготовить обновлённую смету и согласовать с заказчиком (Ответственный: ___, до ___)</div>
<div data-checklist-item="true" data-checked="false" class="molo-checklist-item">Проверить статусы задач в трекере и закрыть просроченные (Ответственный: ___, до ___)</div>
<div data-checklist-item="true" data-checked="true" class="molo-checklist-item is-checked">Разослать протокол всем участникам встречи</div>
<h2>Таблица решений</h2>
<table data-table-style="classic" class="molo-tbl-classic">
  <tbody>
    <tr><th>Вопрос</th><th>Принятое решение</th><th>Ответственный</th><th>Дедлайн</th></tr>
    <tr><td></td><td></td><td></td><td></td></tr>
  </tbody>
</table>`,
    },
    {
      id: 'tech_spec',
      title: 'Техническое задание (ТЗ)',
      category: 'Разработка',
      description: 'Структурированное ТЗ с целями, требованиями, архитектурой и критериями приёмки.',
      html: `
<h1>ТЕХНИЧЕСКОЕ ЗАДАНИЕ</h1>
<p><strong>Проект:</strong> ___________________ &nbsp;|&nbsp; <strong>Версия:</strong> 1.0 &nbsp;|&nbsp; <strong>Дата:</strong> ${today}</p>
<h2>1. Цель и бизнес-контекст</h2>
<p>Опишите, какую проблему решает продукт/модуль и какие метрики должны улучшиться.</p>
<h2>2. Функциональные требования</h2>
<ul>
  <li><strong>FR-1:</strong> Авторизация и разграничение ролей;</li>
  <li><strong>FR-2:</strong> Работа с данными и экспорт отчётов;</li>
  <li><strong>FR-3:</strong> Интеграция с внешними API и уведомлениями.</li>
</ul>
<div data-callout="warning" class="molo-callout molo-callout-warning"><p><strong>Ограничения и риски:</strong> указать требования к производительности, безопасности и срокам.</p></div>
<h2>3. Критерии приёмки</h2>
<div data-checklist-item="true" data-checked="false" class="molo-checklist-item">Все сценарии из раздела 2 покрыты тестами и проверены на стенде</div>
<div data-checklist-item="true" data-checked="false" class="molo-checklist-item">Подготовлена документация для пользователей и администраторов</div>`,
    },
  ]
}
