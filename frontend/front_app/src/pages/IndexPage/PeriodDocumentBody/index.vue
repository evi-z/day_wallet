<template>
    <div ref="pulseBody" class="pulse-body" :class="{ modelling: estimateActive }">
        <section v-if="estimateActive" class="estimate-banner">
            <div class="actions">
                <strong><q-icon name="sym_o_science" size="20px" /> Лаборатория</strong>
                <span class="lab-target">{{ editingScenarioId ? `«${estimate.name}»` : 'Новый сценарий' }}</span>
                <q-space />
                <q-btn flat dense no-caps label="Отменить" :disable="busy" @click="cancelEstimate" />
                <q-btn v-if="editingScenarioId" flat dense no-caps color="primary" label="Сохранить как новый"
                    :disable="busy || !!calcError" @click="openCreate" />
                <q-btn unelevated dense no-caps color="primary" :label="editingScenarioId ? 'Сохранить изменения' : 'Создать сценарий'"
                    :disable="busy || !!calcError" @click="editingScenarioId ? saveEstimateScenario('update') : openCreate()" />
            </div>
            <div class="estimate-fields">
                <LabFields :mode="estimate.targetMode" @mode="setTargetMode" @start-amount="startAmount" @end-amount="endAmount" v-model:amount="estimate.targetAmount"
                    v-model:weekend="estimate.weekendPlan" :default-weekend="weekendPlan" />
                <q-btn flat dense no-caps icon="sym_o_tune" label="Настройки сценария" @click="advancedOpen = true" />
            </div>
        </section>
        <div v-if="calcError" role="alert" class="text-negative">Показан прежний расчёт. {{ calcError }}</div>
        <section class="overview" v-if="summary">
            <div v-if="partOptions.length" class="part-tabs">
                <button v-for="option in partOptions" :key="option.value" :class="{ chosen: option.value === selectedPartId }"
                    :aria-pressed="option.value === selectedPartId" @click="selectedPartId = option.value">{{ option.label }}</button>
            </div>
            <div v-if="!estimateActive" class="context-row">
                <q-btn-dropdown flat no-caps dense color="primary" class="scenario-picker" :title="activeScenarioName || 'Весь бюджет'"
                    :label="($q.screen.lt.sm ? '' : 'Сценарий · ') + (activeScenarioName || 'Весь бюджет')" :disable="busy" aria-label="Основной сценарий">
                    <q-list style="min-width: 245px">
                        <q-item-label header>Основной сценарий</q-item-label>
                        <q-item clickable v-close-popup :active="!activeScenarioId" @click="activeScenarioId && applyBaseScenario()">
                            <q-item-section>Весь бюджет</q-item-section>
                        </q-item>
                        <q-item v-for="item in scenarios" :key="item._id" clickable v-close-popup
                            :active="scenarioId(item) === activeScenarioId" @click="scenarioId(item) !== activeScenarioId && applyScenario(item)">
                            <q-item-section>{{ item.name }}</q-item-section>
                            <q-item-section side class="money-blur">{{ formatMoney(item.limit ?? funds.available) }}</q-item-section>
                        </q-item>
                        <q-separator />
                        <q-item v-if="scenarios.length" clickable v-close-popup @click="managerOpen = true">
                            <q-item-section>Управление сценариями</q-item-section>
                        </q-item>
                        <q-item clickable v-close-popup @click="newScenario"><q-item-section>Новый сценарий</q-item-section></q-item>
                    </q-list>
                </q-btn-dropdown>
                <q-space />
                <q-btn unelevated no-caps color="primary" icon="sym_o_science" label="Лаборатория" :disable="copying" @click="startEstimate" />
            </div>
            <div class="metrics">
                <div>
                    <span>{{ part ? 'Бюджет части' : funds.reserve ? 'Бюджет сценария' : 'Бюджет' }}</span>
                    <strong class="money-blur"><PulseNumber :text="formatMoney(scope.limit)" /></strong>
                    <small v-if="part && part.limit !== part.effectiveLimit" class="money-blur">Задано {{ formatMoney(part.limit) }}</small>
                    <small v-else-if="!part && funds.reserve" class="money-blur">Доступно {{ formatMoney(funds.available) }}</small>
                    <small v-else>{{ part ? 'Подпериод' : linkedBudget != null ? 'Из Распределений' : 'Весь период' }}</small>
                </div>
                <div>
                    <span>{{ trialCount ? 'Пробные расходы' : 'Потрачено' }}</span>
                    <strong v-if="manual || part || estimateActive" class="money-blur"><PulseNumber :text="formatMoney(scope.spent)" /></strong>
                    <router-link v-else class="source-link money-blur" :to="spendingLink()" aria-label="Состав расходов периода"><PulseNumber :text="formatMoney(scope.spent)" /> ↗</router-link>
                    <small>{{ scope.limit > 0 ? Math.round(scope.spent / scope.limit * 100) + '% бюджета' : 'По записям' }}</small>
                </div>
                <div class="balance">
                    <span>Осталось</span>
                    <strong class="money-blur" :class="{ 'text-negative': scope.remaining < 0 }"><PulseNumber :text="formatMoney(scope.remaining)" /></strong>
                    <small v-if="estimateActive && !part && baseline && scope.remaining !== baseline.summary.totalRemaining" class="money-blur">Было {{ formatMoney(baseline.summary.totalRemaining) }}</small>
                    <small v-else>{{ scope.days ? 'На ' + scope.days + ' ' + plural(scope.days, 'день', 'дня', 'дней') : 'Период завершён' }}</small>
                </div>
                <div>
                    <span>{{ nextDay ? 'План на будний день' : 'Дней в периоде' }}</span>
                    <strong class="money-blur"><PulseNumber :text="nextDay ? formatMoney(weekdayPlan) : String(visibleCalendarRows.length)" /></strong>
                    <small v-if="nextDay && estimateActive && beforePlan != null && beforePlan !== weekdayPlan" class="money-blur">Было {{ formatMoney(beforePlan) }}</small>
                    <small v-else-if="nextDay" class="money-blur">В начале · {{ formatMoney(initialDayPlan) }}</small>
                    <small v-else>По календарю</small>
                </div>
            </div>
            <q-linear-progress v-if="scope.limit > 0" :value="Math.max(0, Math.min(scope.spent / scope.limit, 1))"
                size="3px" rounded :color="scope.remaining < 0 ? 'negative' : 'primary'" track-color="grey-3" />
        </section>
        <div class="workspace">
            <aside v-if="summary" class="details" :class="{ expanded: detailsOpen }">
                <button class="details-toggle" :aria-expanded="detailsOpen" @click="detailsOpen = !detailsOpen">
                    <strong>{{ part ? 'Итоги части' : 'Итоги периода' }}</strong>
                    <span>Осталось {{ scope.days }} из {{ visibleCalendarRows.length }} дн.</span>
                    <q-icon :name="detailsOpen ? 'expand_less' : 'expand_more'" size="20px" />
                </button>
                <div class="details-body">
                    <section class="timeline">
                        <h3>{{ part ? 'Подпериод' : 'Период' }}</h3>
                        <div class="day-counts">
                            <span>Прошло <b><PulseNumber :text="String(visibleCalendarRows.length - scope.days)" /></b></span>
                            <span>Осталось <b><PulseNumber :text="String(scope.days)" /></b></span>
                            <span>Всего <b><PulseNumber :text="String(visibleCalendarRows.length)" /></b></span>
                        </div>
                        <PeriodTimeline :rows="visibleCalendarRows" :parts="part ? [part] : summaryParts"
                            :today="currentDate.iso" :as-of="!!asOf" :days="days" :source="document.source"
                            :reserves="reservesByDate" :trial-days="estimateActive ? estimate.trialDays : undefined" />
                    </section>
                    <section class="breakdown">
                        <h3>Будни и выходные</h3>
                        <table>
                            <thead><tr><th></th><th>Будни</th><th>Пт и сб</th></tr></thead>
                            <tbody>
                                <tr><th>Осталось дней</th><td>{{ scope.days - scope.weekends }}</td><td>{{ scope.weekends }}</td></tr>
                                <tr><th>План на день</th><td class="money-blur">{{ nextDay ? formatMoney(weekdayPlan) : '—' }}</td><td class="money-blur">{{ weekendLabel }}</td></tr>
                                <tr><th>{{ trialCount ? 'В модели' : 'Потрачено' }}</th><td class="money-blur"><PulseNumber :text="formatMoney(scope.spentWeekday)" /></td><td class="money-blur"><PulseNumber :text="formatMoney(scope.spentWeekend)" /></td></tr>
                                <tr v-if="!part && scope.days && !trialCount"><th>Остаток</th><td class="money-blur"><PulseNumber :text="formatMoney(summary.remainingForWeekdays)" /></td><td class="money-blur"><PulseNumber :text="formatMoney(summary.remainingForWeekends)" /></td></tr>
                            </tbody>
                        </table>
                    </section>
                    <section class="budget-lines">
                        <h3>{{ trialCount ? 'Прогноз' : 'Бюджет' }}</h3>
                        <div><span>Потрачено</span><b class="money-blur"><PulseNumber :text="formatMoney(scope.spent)" /></b></div>
                        <div><span>Осталось</span><b class="money-blur" :class="scope.remaining < 0 ? 'text-negative' : 'text-primary'"><PulseNumber :text="formatMoney(scope.remaining)" /></b></div>
                        <template v-if="!part">
                            <div v-if="funds.adjustments"><span>Изменения бюджета</span><b class="money-blur">{{ formatMoney(funds.adjustments) }}</b></div>
                            <div v-if="funds.reserve"><span>{{ funds.reserve > 0 ? 'Вне бюджета сценария' : 'Не хватает на сценарий' }}</span><b class="money-blur">{{ formatMoney(Math.abs(funds.reserve)) }}</b></div>
                            <div v-if="reservedTotal"><span>В резерве</span><b class="money-blur">{{ formatMoney(reservedTotal) }}</b></div>
                        </template>
                    </section>
                    <section v-if="summaryParts.length > 1 && !part" class="budget-lines">
                        <h3>Остатки по частям</h3>
                        <button v-for="item in summaryParts" :key="item.id" @click="selectedPartId = item.id">
                            <span>{{ item.title }}</span><b class="money-blur">{{ formatMoney(item.remaining) }}</b>
                        </button>
                    </section>
                    <details v-if="visibleCalendarRows.some(row => row.date.iso === currentDate.iso)">
                        <summary>{{ asOf ? 'На дату' : 'Сегодня' }} · {{ currentDate.friendly }}</summary>
                        <div>План <b class="money-blur">{{ formatMoney(summary.planForToday) }}</b></div>
                        <div>Потрачено <b class="money-blur">{{ formatMoney(summary.spentToday) }}</b></div>
                        <div>Осталось <b class="money-blur">{{ formatMoney(summary.remainingToday) }}</b></div>
                    </details>
                </div>
            </aside>
            <!-- Календарь -->
            <section class="grid-item-result" :class="{ reconciling: comparing }">
                <q-card flat class="full-height">
                    <q-card-section v-if="!comparing" class="card-title-section">
                        <div class="calendar-heading">
                            <strong>Календарь</strong>
                            <router-link v-if="document.datesId" class="calendar-dates source-link" :to="budgetLink(document.datesId)"
                                title="Открыть период Распределений">{{ calendarRange }} ↗</router-link>
                            <span v-else class="calendar-dates">{{ calendarRange }}</span>
                        </div>
                        <div class="coverage">
                            <span v-if="asOf">Расчёт на {{ currentDate.friendly }}</span>
                            <template v-if="estimateActive">
                                <span>Пробные суммы не сохраняются</span>
                                <button v-if="trialCount" class="gap-action" @click="estimate.trialDays = {}">Сбросить суммы</button>
                            </template>
                            <span v-else-if="(visibleCalendarRows[0]?.date.iso ?? '') > currentDate.iso">Период ещё не начался</span>
                            <template v-else-if="manual">
                                <span>{{ coverage.through ? 'Заполнено по ' + displayDate(coverage.through) : 'Ручной ввод' }}</span>
                                <button v-if="coverage.firstGap" class="gap-action" @click="focusGap">
                                    Без записи: <b>{{ coverage.missing }}</b> · К {{ displayDate(coverage.firstGap).slice(0,5) }}
                                    <q-icon name="sym_o_arrow_forward" size="16px" />
                                </button>
                            </template>
                            <template v-else>
                                <span>Из Трат · {{ coverage.lastAccrual ? 'последний зачёт ' + displayDate(coverage.lastAccrual) : 'нет учтённых операций' }}</span>
                                <router-link v-if="coverage.pending.length" class="gap-action" :to="reviewLink(coverage.pending[0]!)">
                                    Дней к разбору <b>{{ coverage.pending.length }}</b> ↗
                                </router-link>
                            </template>
                        </div>
                        <q-btn v-if="manual && !estimateActive" outline dense no-caps class="compare-action" icon="sym_o_compare_arrows"
                            aria-label="Сверить с Тратами" title="Сверить с Тратами" @click="comparing = true"><span class="compare-label">Сверить с Тратами</span></q-btn>
                    </q-card-section>
                    <div v-if="comparing" class="compare-bar">
                        <div class="compare-heading">
                            <q-icon name="sym_o_compare_arrows" size="20px" />
                            <strong>Сверка с Тратами</strong>
                            <q-btn flat round dense size="sm" icon="sym_o_help" aria-label="Как работает сверка">
                                <q-menu class="q-pa-md" max-width="min(300px, 88vw)" :offset="[0, 6]">
                                    Сверка помогает сравнить ручные записи с Тратами и перенести нужные суммы в факт за день.
                                </q-menu>
                            </q-btn>
                        </div>
                        <q-btn flat dense no-caps icon="sym_o_close" label="Выйти" class="compare-exit"
                            :disable="copying" @click="comparing = false" />
                        <div class="compare-tools">
                            <q-btn v-if="checked.length || selectable.length" flat dense no-caps
                                :label="checked.length ? 'Снять выбор' : 'Выбрать все'"
                                :disable="copying" @click="checked = checked.length ? [] : [...selectable]" />
                            <q-btn v-if="checked.length" dense unelevated no-caps color="primary"
                                :label="'Перенести · ' + checked.length" :loading="copying" @click="copyDays(checked)" />
                            <span v-else-if="!selectable.length" class="compare-note">
                                {{ hasSpending ? 'Суммы совпадают' : 'Нет зачтённых операций' }}
                            </span>
                            <q-btn v-if="lastCopy.length" dense flat no-caps icon="sym_o_undo" label="Отменить перенос"
                                :disable="copying" @click="undoCopy" />
                        </div>
                    </div>
                    <q-card-section class="no-padding card-table-section">
                        <q-table square flat class="full-height page-table" :columns="columns"
                            :row-key="rowKey" :rows="visibleCalendarRows" dense :rows-per-page="[0]"
                            v-model:pagination="initCurrentPagination" hide-bottom separator="none">
                            <template #body="props">
                                <q-tr :data-date="props.row.date.iso" :props="props" :class="{
                                    'is-checked': comparing && checked.includes(props.row.date.iso),
                                    'is-weekend': props.row.date.isWeekend(),
                                    'is-today': props.row.date.iso === currentDate.iso,
                                    'is-missing': manual && !estimateActive && props.row.date.iso <= currentDate.iso && days[props.row.date.iso]?.manual == null,
                                }">
                                    <q-td :key="PeriodDocCalendarColumn.date_friendly" :props="props">
                                        <span class="compare-date">
                                            <template v-if="comparing">
                                                <q-checkbox v-if="canCopy(props.row.date.iso)" dense v-model="checked" :val="props.row.date.iso"
                                                    :disable="copying" :aria-label="'Выбрать ' + displayDate(props.row.date.iso)" />
                                                <span v-else class="check-space" />
                                            </template>
                                            {{ props.row.date.friendly.slice(0, 5) }}
                                        </span>
                                    </q-td>
                                    <q-td :key="PeriodDocCalendarColumn.day_of_week" :props="props">
                                        {{ props.row.date.dayOfWeekString }}
                                        <span v-for="reserve in reservesByDate.get(props.row.date.iso)" :key="reserve.id" class="reserve-chip">
                                            <q-icon name="sym_o_bookmark" size="14px" /> {{ reserve.title || 'Резерв' }}
                                            <b class="money-blur">{{ formatMoney(reserve.amount) }}</b>
                                        </span>
                                        <span v-if="props.row.date.iso === currentDate.iso" class="today-mark">{{ asOf ? 'На дату' : 'Сегодня' }}</span>
                                    </q-td>
                                    <q-td :key="PeriodDocCalendarColumn.plan" :props="props" class="money-blur">{{ formatMoney(props.row.plan) }}</q-td>
                                    <q-td v-if="comparing" key="spending" :props="props" class="compare-source">
                                        <div class="daily-readout">
                                            <q-btn v-if="days[props.row.date.iso]?.pending" flat dense round size="sm"
                                                color="orange-9" icon="sym_o_pending_actions" aria-label="К разбору"
                                                :to="reviewLink(props.row.date.iso)">
                                                <q-tooltip>Есть неразобранные операции. В сумме только зачтённые траты</q-tooltip>
                                            </q-btn>
                                            <button v-if="days[props.row.date.iso]?.parts.length" class="daily-amount money-blur"
                                                @click="detailDate = props.row.date.iso">
                                                {{ formatMoney(days[props.row.date.iso]!.spending) }}
                                            </button>
                                            <span v-else class="no-spending">—<q-tooltip>Нет зачтённых операций</q-tooltip></span>
                                            <q-btn v-if="canCopy(props.row.date.iso)" class="copy-day" dense flat
                                                icon="sym_o_arrow_forward" :disable="copying"
                                                :aria-label="'Перенести в факт за ' + displayDate(props.row.date.iso)"
                                                @click="copyDays([props.row.date.iso])">
                                                <q-tooltip>Заменить факт за день суммой из Трат</q-tooltip>
                                            </q-btn>
                                            <span v-else class="compare-status">
                                                <q-icon v-if="days[props.row.date.iso]?.parts.length" name="sym_o_check" size="17px" aria-label="Совпадает" />
                                            </span>
                                        </div>
                                    </q-td>
                                    <q-td :key="PeriodDocCalendarColumn.fact" :props="props" class="text-right">
                                        <ManualFactInput v-if="estimateActive" key="trial" trial :date="props.row.date.iso"
                                            :class="{ modified: estimate.trialDays[props.row.date.iso] != null }"
                                            :day="trialDay(props.row.date.iso)" @save="changeTrial" />
                                        <ManualFactInput v-else-if="manual" key="actual" :date="props.row.date.iso"
                                            :day="days[props.row.date.iso]" @save="changeDay" />
                                        <div v-else class="daily-readout">
                                            <q-btn v-if="days[props.row.date.iso]?.pending" flat dense round size="sm"
                                                color="orange-9" icon="sym_o_pending_actions" aria-label="К разбору"
                                                :to="reviewLink(props.row.date.iso)">
                                                <q-tooltip>За этот день есть неразобранные операции. Учитываются только разобранные части счёта.</q-tooltip>
                                            </q-btn>
                                            <button class="daily-amount money-blur" @click="detailDate = props.row.date.iso">
                                                {{ formatMoney(days[props.row.date.iso]?.spending ?? 0) }}
                                            </button>
                                        </div>
                                    </q-td>
                                </q-tr>
                            </template>
                        </q-table>
                    </q-card-section>
                </q-card>
            </section>

        </div>
        <q-dialog v-model="managerOpen">
            <q-card class="pulse-dialog scenario-manager">
                <div class="dialog-title">
                    <strong>Сценарии</strong><q-space />
                    <q-btn no-caps dense unelevated color="primary" icon="sym_o_add" :label="$q.screen.lt.sm ? 'Новый' : 'Новый сценарий'" aria-label="Новый сценарий" @click="managerOpen = false; newScenario()" />
                    <q-btn flat round dense icon="sym_o_close" aria-label="Закрыть" v-close-popup />
                </div>
                <div class="scenario-row">
                    <div><strong>Весь бюджет</strong><div class="scenario-meta">Следует за бюджетом периода</div></div>
                    <b class="money-blur">{{ formatMoney(funds.available) }}</b>
                    <span v-if="!activeScenarioId" class="main-tag">Основной</span>
                    <q-btn v-else flat dense no-caps color="primary" label="Сделать основным" :disable="busy" @click="applyBaseScenario" />
                </div>
                <div v-for="item in scenarios" :key="item._id" class="scenario-row">
                    <div>
                        <strong>{{ item.name }}</strong>
                        <div class="scenario-meta">Части · {{ item.parts?.length || 1 }}　Резервы · {{ item.reserves?.length || 0 }}</div>
                    </div>
                    <b class="money-blur">{{ formatMoney(item.limit ?? funds.available) }}</b>
                    <span v-if="scenarioId(item) === activeScenarioId" class="main-tag">Основной</span>
                    <q-btn v-else flat dense no-caps color="primary" label="Сделать основным" :disable="busy" @click="applyScenario(item)" />
                    <div class="row no-wrap items-center">
                        <q-btn dense no-caps outline color="primary" label="Изменить" :disable="busy" @click="editScenario(item)" />
                        <q-btn flat round dense icon="sym_o_more_vert" :aria-label="'Действия · ' + item.name" :disable="busy">
                            <q-menu><q-list dense>
                                <q-item clickable v-close-popup @click="openRename(item)"><q-item-section>Переименовать</q-item-section></q-item>
                                <q-item clickable v-close-popup class="text-negative" @click="removeScenario(item)"><q-item-section>Удалить</q-item-section></q-item>
                            </q-list></q-menu>
                        </q-btn>
                    </div>
                </div>
            </q-card>
        </q-dialog>
        <q-dialog v-model="advancedOpen" @hide="cancelReserve">
            <q-card class="pulse-dialog fine-settings">
                <div class="dialog-title"><strong>Настройки сценария</strong><q-space /><q-btn flat round dense icon="sym_o_close" aria-label="Закрыть" v-close-popup /></div>
                <div class="dialog-body">
                    <div class="estimate-fields">
                        <LabFields :mode="estimate.targetMode" @mode="setTargetMode" @start-amount="startAmount" @end-amount="endAmount" v-model:amount="estimate.targetAmount"
                            v-model:weekend="estimate.weekendPlan" :default-weekend="weekendPlan" />
                    </div>
                    <section class="settings-section">
                        <div class="settings-heading">
                            <strong>Подпериоды</strong>
                            <q-btn flat dense round size="sm" icon="sym_o_help" aria-label="Как работают подпериоды">
                                <q-menu class="q-pa-md" max-width="min(320px, 88vw)" :offset="[0, 6]">
                                    Подпериоды — части периода со своим бюджетом, например до и после Нового года.
                                </q-menu>
                            </q-btn>
                            <q-space />
                            <q-btn outline dense no-caps color="primary" icon="sym_o_add" class="section-add"
                                :label="estimate.parts.length ? 'Добавить часть' : 'Разбить период'"
                                :disable="!canAddPart" @click="addPart" />
                        </div>
                        <div v-if="!canAddPart" class="settings-note">
                            {{ estimate.parts.length ? 'Чтобы добавить часть, сдвиньте начало последней части на более раннюю дату.' : 'Для разбивки нужно хотя бы два дня.' }}
                        </div>
                        <div v-for="(part, index) in estimate.parts" :key="part.id" class="part-editor">
                            <q-input v-model="part.title" dense outlined :placeholder="'Часть ' + (index + 1)"
                                :label="'Часть · ' + partDates[index]!.days + ' дн.'" stack-label />
                            <DateInput v-if="index" :model-value="part.start" label="Начало"
                                :min-date="partDates[index]!.min" :max-date="partDates[index]!.max"
                                @update:model-value="setPartStart(index, $event)" />
                            <q-input v-else dense outlined readonly label="Начало" :model-value="displayDate(part.start)" class="fixed-start" tabindex="-1">
                                <template #prepend><q-icon name="sym_o_lock" size="16px"><q-tooltip>Начало первой части совпадает с началом периода</q-tooltip></q-icon></template>
                            </q-input>
                            <MoneyInput :model-value="part.limit" label="Бюджет" @update:model-value="setPartLimit(part, $event)" />
                            <div class="weekend-fields">
                                <q-select :model-value="partWeekendChoice(part)" @update:model-value="setPartWeekend(part, $event)" dense outlined emit-value map-options
                                    :label="partWeekendChoice(part) === 'custom' ? 'План' : 'Выходной'" :options="partWeekendOptions" />
                                <MoneyInput v-if="partWeekendChoice(part) === 'custom'" :model-value="part.weekendPlan ?? 0" label="На выходной" @update:model-value="setPartWeekendValue(part, $event)" />
                            </div>
                            <q-btn flat dense round icon="sym_o_delete" aria-label="Убрать часть" @click="removePart(index)" />
                        </div>
                    </section>
                    <section class="settings-section">
                        <div class="settings-heading">
                            <strong>Резервы на дату</strong>
                            <q-btn flat dense round size="sm" icon="sym_o_help" aria-label="Как работают резервы">
                                <q-menu class="q-pa-md" max-width="min(320px, 88vw)" :offset="[0, 6]">
                                    Резерв — часть бюджета, которую вы заранее откладываете на конкретный день.
                                </q-menu>
                            </q-btn>
                            <q-space />
                            <q-btn v-if="!addingReserve" outline dense no-caps color="primary" icon="sym_o_add" class="section-add"
                                label="Добавить резерв" @click="addingReserve = true" />
                        </div>
                        <div v-for="reserve in estimate.reserves" :key="reserve.id" class="reserve-line">
                            <q-input v-model="reserve.title" dense outlined label="На что" maxlength="60" />
                            <DateInput v-model="reserve.date" label="Дата" :min-date="startIso" :max-date="endIso" />
                            <MoneyInput v-model="reserve.amount" label="Сумма" />
                            <q-btn flat round dense icon="sym_o_delete" aria-label="Убрать резерв" @click="removeReserve(reserve.id)" />
                        </div>
                        <div v-if="addingReserve" class="reserve-new">
                            <div class="reserve-line">
                                <q-input v-model="newReserveTitle" autofocus dense outlined label="На что" placeholder="Необязательно" maxlength="60" />
                                <DateInput v-model="newReserveDate" label="Дата" :min-date="startIso" :max-date="endIso" />
                                <MoneyInput v-model="newReserveAmount" label="Сумма" />
                            </div>
                            <div class="draft-actions">
                                <span v-if="!validReserve" class="settings-note">Укажите сумму больше нуля</span>
                                <q-space />
                                <q-btn flat dense no-caps label="Отмена" @click="cancelReserve" />
                                <q-btn unelevated dense no-caps color="primary" label="Добавить" :disable="!validReserve" @click="addReserve" />
                            </div>
                        </div>
                    </section>
                    <div v-if="calcError" role="alert" class="text-negative">{{ calcError }}</div>
                </div>
                <div class="fine-footer">
                    <div class="settings-totals">
                        <span>Бюджет <b class="money-blur">{{ formatMoney(estimate.limit ?? funds.available) }}</b></span>
                        <span v-if="reservedTotal && !calcError">В резерве <b class="money-blur">{{ formatMoney(reservedTotal) }}</b></span>
                    </div>
                    <q-space />
                    <q-btn unelevated color="primary" no-caps label="Готово" :disable="addingReserve || !!calcError" @click="finishSettings" />
                </div>
            </q-card>
        </q-dialog>
        <q-dialog v-model="nameOpen" :persistent="busy">
            <q-card class="pulse-dialog" style="max-width: min(420px,94vw)">
                <div class="dialog-title"><strong>{{ renaming ? 'Переименовать сценарий' : 'Новый сценарий' }}</strong></div>
                <div class="dialog-body">
                    <q-input autofocus v-model="draftName" dense outlined label="Название сценария" maxlength="60" @keyup.enter="submitName" />
                    <q-checkbox v-if="!renaming" dense v-model="activateNew" label="Сделать основным для периода" />
                    <div class="row justify-end q-gutter-sm">
                        <q-btn flat no-caps label="Отмена" :disable="busy" v-close-popup />
                        <q-btn unelevated color="primary" no-caps :label="renaming ? 'Переименовать' : activateNew ? 'Создать и выбрать' : 'Создать'"
                            :disable="busy || !draftName.trim()" @click="submitName" />
                    </div>
                </div>
            </q-card>
        </q-dialog>
        <q-dialog :model-value="!!detailDate" @hide="detailDate = ''">
            <q-card class="q-pa-md" style="width: 430px">
                <div class="row items-center">
                    <strong>Из Трат · {{ displayDate(detailDate) }}</strong>
                    <q-space /><q-btn flat dense round icon="sym_o_close" v-close-popup />
                </div>
                <q-list separator>
                    <q-item v-for="(item,i) in days[detailDate]?.parts" :key="i" clickable
                        :to="spendingLink(item.id, detailDate)">
                        <q-item-section>{{ item.title }}
                            <q-item-label caption>По банку {{ displayDate(item.bankDate) }}</q-item-label>
                        </q-item-section>
                        <q-item-section side class="money-blur">{{ formatMoney(item.amount) }}</q-item-section>
                    </q-item>
                </q-list>
                <p v-if="!days[detailDate]?.parts.length" class="text-grey-7 q-mt-sm">Нет зачтённых частей по этому счёту.</p>
                <q-btn v-if="days[detailDate]?.pending" flat no-caps color="orange-9" label="К разбору за день"
                    :to="reviewLink(detailDate)" />
            </q-card>
        </q-dialog>
    </div>
</template>

<script setup lang="ts">
import {
    PeriodDocCalendarDataColumns,
    PeriodDocCalendarColumn,
    PeriodDocCalendarRow,
} from './models';
import { onBeforeUnmount, onMounted, ref, shallowRef, computed, watch } from 'vue';
import type { PeriodDocumentDBData, PulseAdjustmentDBData, PulseScenarioDBData, PulseScenarioStateDBData } from 'src/models/database';
import { AppDate } from 'src/utils/date';
import { getPeriodDocumentCalendarDataRows } from './funs';
import MoneyInput from 'src/components/MoneyInput/index.vue';
import { useDocumentMainValuesRef } from 'src/services/database/wrappers/period_docs';
import { adaptPulseScenarioToPeriod, calculatePeriod, pulseTargetLimit, validatePulseScenario, type PeriodCalcPartResult, type PeriodCalcResult, type PulseReserve, type PulseScenarioConfig, type PulseScenarioPart, type PulseTargetMode } from 'src/domain/period_calc';
import LabFields from './LabFields.vue'
import PeriodTimeline from './PeriodTimeline.vue'
import PulseNumber from './PulseNumber.vue'
import ManualFactInput from './ManualFactInput.vue'
import { pulseValue, pulseIso, type PulseDays } from 'src/domain/pulseFacts'
import { pulseScenarioDocId, scenarioConfigFromDoc } from 'src/domain/pulseScenarios'
import { roundMoney } from 'src/domain/budget/calc'
import DateInput from 'src/components/DateInput/DateInput.vue'
import { displayDate } from 'src/components/DateInput/date'
import { useRoute } from 'vue-router'
import { isIsoDate } from 'src/domain/budget/periods'
import { PAGES } from 'src/router/models'
import { useQuasar } from 'quasar';
import { pulseCoverage } from 'src/domain/pulseCoverage'
import app from 'src/services/app';

const initCurrentPagination = ref({ rowsPerPage: 0 })

interface Props {
    document: PeriodDocumentDBData
    days: PulseDays
    linkedBudget: number | undefined
    allAdjustments: PulseAdjustmentDBData[]
    allScenarios: PulseScenarioDBData[]
    activeScenarioId: string | null
    scenarioState?: PulseScenarioStateDBData
}

const {
    document, days, linkedBudget, allAdjustments, allScenarios, activeScenarioId, scenarioState,
} = defineProps<Props>()

const adjustments = computed(() => allAdjustments.filter(item => item.periodId === document._id))
const scenarios = computed(() => allScenarios.filter(item => item.periodId === document._id))
const emit = defineEmits<{ refresh: [] }>()
const $q = useQuasar()
const detailsOpen = ref(false)
const advancedOpen = ref(false)
const managerOpen = ref(false)
const nameOpen = ref(false)
const baseline = shallowRef<PeriodCalcResult | null>(null)

const manual = computed(() => document.source === 'manual')
const rowKey = (row: PeriodDocCalendarRow) => row.date.iso
const detailDate = ref('')
const route = useRoute()
const asOf = typeof route.query.asOf === 'string' && isIsoDate(route.query.asOf) ? route.query.asOf : ''
const context = { pulse: document._id, asOf: asOf || undefined, via: route.query.origin, returnPeriod: route.query.period }
const budgetLink = (period: string) => ({ name: PAGES.Plan, query: { period, ...context } })
const spendingLink = (transaction?: string, accrual?: string) => ({
    name: PAGES.Expenses, query: { ...context, transaction, accrual },
})
const reviewLink = (day: string) => ({ name: PAGES.Expenses, query: { day, review: '1', ...context } })
const db = app.userDb!
const changeDay = async (date: string, value: number | null, rev?: string) => {
    if (estimateActive.value) return
    try {
        await db.savePulseFact(document, date, value, rev)
    } catch {
        $q.notify({ type: 'negative', message: 'Сумма не сохранена. Проверьте актуальные данные дня.' })
    } finally { emit('refresh') }
}

const calendarRows = shallowRef<PeriodDocCalendarRow[]>([])  // Строки календаря
const currentDate = ref<AppDate>(asOf ? AppDate.fromFriendlyFormat(displayDate(asOf)) : AppDate.today())  // Текущая дата

const documentMainDBValues = useDocumentMainValuesRef(document)  // Основные значения документа
/** Редактируемые значения периода для формы параметров */
const periodBudget = computed(() => linkedBudget ?? (Number(documentMainDBValues.value.total_budget) || 0))

const weekendPlan = computed(() => Number(documentMainDBValues.value.weekend_plan) || 0)

const calculation = shallowRef<PeriodCalcResult | null>(null)
const calcError = ref('')
const busy = ref(false)
const estimateActive = ref(false)

const editingScenarioId = ref<string | null>(null)
const renaming = ref<PulseScenarioDBData>()
const draftName = ref('')
const activateNew = ref(false)
const selectedPartId = ref('all')
let partBeforeEstimate = 'all'
const addingReserve = ref(false)
const startIso = computed(() => pulseIso(document.from_date))
const endIso = computed(() => pulseIso(document.to_date))
const newReserveTitle = ref('')
const newReserveDate = ref('')
const newReserveAmount = ref(0)
const partWeekendOptions = [
    { label: 'Общий', value: 'inherit' },
    { label: '0 ₽', value: 'zero' },
    { label: 'Свой', value: 'custom' },
]

const scenarioId = (doc: PulseScenarioDBData) =>
    (doc._id ?? '').slice(`pulse_scenario:${document._id}:`.length)

const activeScenarioDoc = computed(() => scenarios.value.find(scenario =>
    scenario._id === pulseScenarioDocId(document._id, activeScenarioId ?? '')))
const activeScenarioName = computed(() => activeScenarioDoc.value?.name ?? '')
const activeConfig = computed<PulseScenarioConfig>(() => activeScenarioDoc.value
    ? adaptPulseScenarioToPeriod({
        fromIso: pulseIso(document.from_date),
        toIso: pulseIso(document.to_date),
        scenario: scenarioConfigFromDoc(activeScenarioDoc.value),
    })
    : { limit: null, weekendPlan: null, parts: [], reserves: [] })

type EstimateDraft = {
    name: string
    limit: number | null
    weekendPlan: number | null
    parts: PulseScenarioPart[]
    reserves: PulseReserve[]
    targetMode: PulseTargetMode
    targetAmount: number
    trialDays: Record<string, number>
}
const estimate = ref<EstimateDraft>({
    name: '', limit: null, weekendPlan: null, parts: [], reserves: [],
    targetMode: 'limit', targetAmount: 0, trialDays: {},
})
const trialCount = computed(() => estimateActive.value ? Object.keys(estimate.value.trialDays).length : 0)
const columns = computed(() => {
    if (comparing.value) {
        const result = [...PeriodDocCalendarDataColumns]
        result.splice(-1, 0, { name: 'spending', field: 'spending', label: 'Из Трат', align: 'right' })
        return result
    }
    return estimateActive.value ? PeriodDocCalendarDataColumns.map(column =>
        column.name === PeriodDocCalendarColumn.fact ? { ...column, label: 'Расход за день' } : column) : PeriodDocCalendarDataColumns
})
const trialDay = (iso: string) => ({
    spending: 0, parts: [], pending: 0,
    manual: estimate.value.trialDays[iso] ?? (iso <= currentDate.value.iso ? pulseValue(days[iso], document.source) : undefined),
})
const changeTrial = (iso: string, value: number | null) => {
    if (!estimateActive.value) return
    if (value == null || (iso <= currentDate.value.iso && value === pulseValue(days[iso], document.source)))
        delete estimate.value.trialDays[iso]
    else estimate.value.trialDays[iso] = value
}
const previewConfig = computed<PulseScenarioConfig>(() => estimateActive.value ? {
    limit: estimate.value.limit,
    weekendPlan: estimate.value.weekendPlan,
    parts: estimate.value.parts,
    reserves: estimate.value.reserves,
} : activeConfig.value)
const reservesByDate = computed(() => {
    const byDate = new Map<string, PulseReserve[]>()
    if (calcError.value) return byDate
    for (const item of previewConfig.value.reserves ?? []) {
        if (estimateActive.value && item.date > currentDate.value.iso && estimate.value.trialDays[item.date] != null) continue
        const list = byDate.get(item.date) ?? []
        list.push(item)
        byDate.set(item.date, list)
    }
    return byDate
})
const adjustmentAmounts = computed(() => adjustments.value.map(item => item.amount))
const summary = computed(() => calculation.value?.summary ?? null)
const funds = computed(() => summary.value?.funds ?? {
    base: 0, adjustments: 0, available: 0, limit: 0, limitMode: 'available' as const,
    limitRemaining: 0, availableRemaining: 0, reserve: 0,
})
defineExpose({ estimateActive, funds })
const spentTotal = computed(() => summary.value?.spentTotal ?? 0)
const reservedTotal = computed(() => summary.value?.reservedTotal ?? 0)
const summaryParts = computed<PeriodCalcPartResult[]>(() => calculation.value?.parts ?? [])
const partDates = computed(() => {
    const days = calendarRows.value.map(row => row.date.iso)
    const starts = estimate.value.parts.map(part => days.indexOf(part.start))
    return starts.map((start, index) => {
        const next = starts[index + 1] ?? days.length
        return { days: next - start, min: days[(starts[index - 1] ?? -1) + 1], max: days[next - 1] }
    })
})
const canAddPart = computed(() => (partDates.value.at(-1)?.days ?? calendarRows.value.length) > 1)
const partOptions = computed(() => summaryParts.value.length > 1
    ? [{ label: 'Весь период', value: 'all' }, ...summaryParts.value.map(part => ({
        label: part.title, value: part.id,
    }))]
    : [])
const visibleCalendarRows = computed(() => {
    if (selectedPartId.value === 'all' || !calculation.value) return calendarRows.value
    const part = calculation.value.parts.find(item => item.id === selectedPartId.value)
    return part ? calendarRows.value.filter(row => row.date.iso >= part.start && row.date.iso <= part.end)
        : calendarRows.value
})
const comparing = ref(false)
const checked = ref<string[]>([])
const copying = ref(false)
type FactEdit = { date: string; amount: number | null; rev: string }
const lastCopy = ref<FactEdit[]>([])
const canCopy = (date: string) => {
    const day = days[date]
    return !!day?.parts.length && day.manual !== day.spending
}
const selectable = computed(() => visibleCalendarRows.value.map(rowKey).filter(canCopy))
const hasSpending = computed(() => visibleCalendarRows.value.some(row => days[row.date.iso]?.parts.length))
watch(estimateActive, active => { if (active) comparing.value = false })
watch([comparing, selectedPartId], () => {
    checked.value = []
    lastCopy.value = []
})
const sameDay = (date: string, previous: PulseDays) => {
    const day = days[date]
    const before = previous[date]
    return day?.rev === before?.rev && day?.spending === before?.spending &&
        day?.pending === before?.pending && day?.parts.length === before?.parts.length
}
watch(() => days, (_, previous) => {
    if (!comparing.value) return
    const valid = checked.value.filter(date => sameDay(date, previous) && canCopy(date))
    if (valid.length !== checked.value.length) {
        checked.value = valid
        $q.notify({ type: 'warning', message: 'Суммы изменились. Проверьте снятые отметки.' })
    }
    if (!copying.value && lastCopy.value.some(item => days[item.date]?.rev !== item.rev)) lastCopy.value = []
})
const copyDays = async (dates: string[]) => {
    if (copying.value || !comparing.value || !dates.length) return
    const snapshot = days
    const partId = selectedPartId.value
    const targets = dates.filter(date => selectable.value.includes(date))
    checked.value = checked.value.filter(date => !targets.includes(date))
    copying.value = true
    const saved: FactEdit[] = []
    try {
        for (const date of targets) {
            if (!comparing.value || partId !== selectedPartId.value || !sameDay(date, snapshot))
                throw new Error('Изменились данные сверки')
            const day = snapshot[date]!
            const result = await db.savePulseFact(document, date, day.spending, day.rev)
            saved.push({ date, amount: day.manual ?? null, rev: result.rev })
        }
    } catch {
        $q.notify({ type: 'negative', message: `Сохранено дней: ${saved.length} из ${targets.length}. Проверьте оставшиеся даты.` })
    } finally {
        if (comparing.value && partId === selectedPartId.value) lastCopy.value = saved
        copying.value = false
        emit('refresh')
    }
}
const undoCopy = async () => {
    if (copying.value || !comparing.value) return
    copying.value = true
    const edits = lastCopy.value
    checked.value = checked.value.filter(date => !edits.some(item => item.date === date))
    try {
        for (const { date, amount, rev } of edits) await db.savePulseFact(document, date, amount, rev)
    } catch {
        $q.notify({ type: 'negative', message: 'Не удалось отменить весь перенос. Проверьте записи за выбранные дни.' })
    } finally {
        lastCopy.value = []
        copying.value = false
        emit('refresh')
    }
}
watch(partOptions, options => {
    if (selectedPartId.value !== 'all' && !options.some(option => option.value === selectedPartId.value))
        selectedPartId.value = 'all'
})

const cloneConfig = (config: PulseScenarioConfig, name: string) => {
    estimate.value = {
        name,
        limit: config.limit ?? null,
        weekendPlan: config.weekendPlan ?? null,
        parts: (config.parts ?? []).map(part => ({ ...part })),
        reserves: (config.reserves ?? []).map(reserve => ({ ...reserve })),
        targetMode: 'limit',
        targetAmount: config.limit ?? roundMoney(funds.value.available),
        trialDays: {},
    }
    editingScenarioId.value = null
    partBeforeEstimate = selectedPartId.value
    selectedPartId.value = 'all'
    cancelReserve()
    estimateActive.value = true
}
const newScenario = () => cloneConfig(activeConfig.value, '')
const startEstimate = () => {
    if (activeScenarioDoc.value) editScenario(activeScenarioDoc.value)
    else newScenario()
}
const editScenario = (doc: PulseScenarioDBData) => {
    managerOpen.value = false
    cloneConfig(adaptPulseScenarioToPeriod({
        fromIso: pulseIso(document.from_date),
        toIso: pulseIso(document.to_date),
        scenario: scenarioConfigFromDoc(doc),
    }), doc.name)
    editingScenarioId.value = scenarioId(doc)
}
const cancelEstimate = () => {
    estimateActive.value = false
    editingScenarioId.value = null
    selectedPartId.value = partBeforeEstimate
    recalcDocumentCalcValues()
}
const uniquePartId = () => `part-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

// Ввод по одной цифре не должен обнулять предыдущие части навсегда.
let partLimits: number[] | undefined
const startAmount = () => { partLimits = estimate.value.parts.map(part => part.limit) }
const endAmount = () => { partLimits = undefined }
const syncPartsToLimit = (limit: number) => {
    const parts = estimate.value.parts
    if (!parts.length) return
    // При уменьшении общего бюджета сокращаем последние части первыми.
    let left = limit
    for (const [index, part] of parts.entries()) {
        part.limit = index === parts.length - 1 ? left : Math.min(left, Math.max(0, partLimits?.[index] ?? part.limit))
        left = roundMoney(left - part.limit)
    }
}
const applyTargetFromFields = () => {
    if (!estimateActive.value) return
    try {
        const limit = pulseTargetLimit({
            mode: estimate.value.targetMode,
            amount: Number(estimate.value.targetAmount) || 0,
            available: funds.value.available,
            spent: baseline.value?.summary.spentTotal ?? spentTotal.value,
        })
        estimate.value.limit = limit
        syncPartsToLimit(limit)
    } catch { /* ошибку покажет проверка сценария */ }
}
watch([() => estimate.value.targetMode, () => estimate.value.targetAmount], () => {
    if (estimate.value.limit != null || estimate.value.targetMode !== 'limit' || estimate.value.targetAmount !== funds.value.available)
        applyTargetFromFields()
})
const setTargetMode = (mode: PulseTargetMode) => {
    estimate.value.targetAmount = mode === 'leave' ? funds.value.reserve
        : mode === 'spend' ? roundMoney(funds.value.limit - (baseline.value?.summary.spentTotal ?? spentTotal.value)) : funds.value.limit
    estimate.value.targetMode = mode
}
const splitPeriod = () => {
    if (calendarRows.value.length < 2) {
        $q.notify({ type: 'warning', message: 'Для разбивки нужно минимум два дня' })
        return
    }
    const total = roundMoney(funds.value.limit)
    const first = roundMoney(total / 2)
    const middle = calendarRows.value[Math.floor(calendarRows.value.length / 2)]!
    estimate.value.limit = total
    estimate.value.targetMode = 'limit'
    estimate.value.targetAmount = total
    estimate.value.parts = [
        { id: uniquePartId(), title: 'Часть 1', start: pulseIso(document.from_date), limit: first, weekendPlan: null },
        { id: uniquePartId(), title: 'Часть 2', start: middle.date.iso, limit: roundMoney(total - first), weekendPlan: null },
    ]
}
const addPart = () => {
    if (!estimate.value.parts.length) return splitPeriod()
    const last = estimate.value.parts[estimate.value.parts.length - 1]!
    const index = calendarRows.value.findIndex(row => row.date.iso === last.start)
    const next = index >= 0 ? calendarRows.value[index + 1] : undefined
    if (!next) {
        $q.notify({ type: 'warning', message: 'У последней части уже нет свободного дня для границы' })
        return
    }
    estimate.value.parts.push({ id: uniquePartId(), title: 'Часть ' + (estimate.value.parts.length + 1), start: next.date.iso, limit: 0, weekendPlan: null })
}
const setPartStart = (index: number, date: string) => {
    const parts = estimate.value.parts
    const next = parts[index + 1]
    if (!isIsoDate(date) || date <= parts[index - 1]!.start ||
        (next ? date >= next.start : date > pulseIso(document.to_date))) {
        $q.notify({ type: 'warning', message: 'Выберите день внутри периода, оставив каждой части хотя бы один день.' })
        return
    }
    parts[index]!.start = date
}
const setPartLimit = (part: PulseScenarioPart, value: number) => {
    const parts = estimate.value.parts
    // Переносим разницу в следующую часть, у последней — в предыдущую.
    const index = parts.indexOf(part)
    const other = parts[index + 1] ?? parts[index - 1]!
    const sum = roundMoney(part.limit + other.limit)
    part.limit = roundMoney(Number(value) || 0)
    other.limit = roundMoney(sum - part.limit)
}
const removePart = (index: number) => {
    const parts = estimate.value.parts.map(part => ({ ...part }))
    if (parts.length <= 1) { estimate.value.parts = []; return }
    const removed = parts[index]!
    const remaining = parts.filter((_, i) => i !== index)
    const recipient = remaining[Math.max(0, index - 1)]!
    if (index === 0) recipient.start = removed.start
    recipient.limit = roundMoney((Number(recipient.limit) || 0) + removed.limit)
    if (remaining.length <= 1) {
        estimate.value.parts = []
        estimate.value.targetMode = 'limit'
        estimate.value.targetAmount = estimate.value.limit ?? remaining[0]?.limit ?? 0
        return
    }
    estimate.value.parts = remaining
}
const partWeekendChoice = (part: PulseScenarioPart) =>
    part.weekendPlan === null ? 'inherit' : part.weekendPlan === 0 ? 'zero' : 'custom'
const setPartWeekend = (part: PulseScenarioPart, choice: string) => {
    if (choice === 'inherit') part.weekendPlan = null
    else if (choice === 'zero') part.weekendPlan = 0
    else part.weekendPlan = part.weekendPlan && part.weekendPlan !== 0 ? part.weekendPlan : 100
}
const setPartWeekendValue = (part: PulseScenarioPart, value: number) => {
    part.weekendPlan = roundMoney(Number(value) || 0)
}
const cancelReserve = () => {
    addingReserve.value = false
    newReserveTitle.value = ''
    newReserveAmount.value = 0
    newReserveDate.value = currentDate.value.iso >= startIso.value && currentDate.value.iso <= endIso.value
        ? currentDate.value.iso : startIso.value
}
const validReserve = computed(() => roundMoney(newReserveAmount.value) > 0 &&
    newReserveDate.value >= startIso.value && newReserveDate.value <= endIso.value)
const addReserve = () => {
    if (!validReserve.value) return
    estimate.value.reserves.push({
        id: `reserve-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: newReserveTitle.value.trim() || 'Резерв',
        date: newReserveDate.value,
        amount: roundMoney(newReserveAmount.value),
    })
    cancelReserve()
}
const finishSettings = () => {
    try { validateEstimate() }
    catch (error) {
        $q.notify({ type: 'warning', message: error instanceof Error ? error.message : 'Проверьте сценарий' })
        return
    }
    advancedOpen.value = false
}
const removeReserve = (id: string) => {
    estimate.value.reserves = estimate.value.reserves.filter(reserve => reserve.id !== id)
}

const scenarioData = () => ({
    periodId: document._id,
    limit: estimate.value.limit,
    weekendPlan: estimate.value.weekendPlan,
    parts: estimate.value.parts,
    reserves: estimate.value.reserves,
})
const validateEstimate = () => {
    return validatePulseScenario({
        fromIso: pulseIso(document.from_date),
        toIso: pulseIso(document.to_date),
        scenario: {
            limit: estimate.value.limit,
            weekendPlan: estimate.value.weekendPlan,
            parts: estimate.value.parts,
            reserves: estimate.value.reserves,
        },
    })
}
const openCreate = () => {
    draftName.value = ''
    renaming.value = undefined
    activateNew.value = false
    nameOpen.value = true
}
const openRename = (item: PulseScenarioDBData) => {
    renaming.value = item
    draftName.value = item.name
    nameOpen.value = true
}
const submitName = async () => {
    const name = draftName.value.trim()
    if (busy.value || !name) return
    const item = renaming.value
    const key = name.toLowerCase()
    if (key === 'весь бюджет' || scenarios.value.some(s => s._id !== item?._id && s.name.trim().toLowerCase() === key)) {
        $q.notify({ type: 'warning', message: 'Такой сценарий уже есть. Выберите другое название.' })
        return
    }
    if (!item) return saveEstimateScenario('create')
    busy.value = true
    try {
        await db.renamePulseScenario(item, name)
        nameOpen.value = false
        emit('refresh')
    } catch (error) {
        $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось переименовать сценарий' })
    } finally { busy.value = false }
}
const saveEstimateScenario = async (mode: 'create' | 'update') => {
    if (busy.value) return
    busy.value = true
    try {
        validateEstimate()
        const existing = mode === 'update' ? scenarios.value.find(s => scenarioId(s) === editingScenarioId.value) : undefined
        if (mode === 'update' && !existing) throw new Error('Сценарий больше недоступен')
        const saved = await db.savePulseScenario({ ...scenarioData(), name: existing?.name ?? draftName.value.trim() }, existing)
        if (!existing && activateNew.value) {
            try {
                const id = saved.id.slice(`pulse_scenario:${document._id}:`.length)
                await db.applyPulseScenario(document._id, id, scenarioState)
            } catch {
                $q.notify({ type: 'warning', message: 'Сценарий создан. Выбрать его основным не удалось.' })
            }
        } else if (!existing || scenarioId(existing) !== activeScenarioId) {
            $q.notify({ type: 'positive', message: 'Сценарий сохранён' })
        }
        nameOpen.value = false
        cancelEstimate()
        emit('refresh')
    } catch (error) {
        $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось сохранить сценарий' })
    } finally { busy.value = false }
}
const applyScenario = async (doc: PulseScenarioDBData) => {
    if (busy.value) return
    busy.value = true
    try {
        await db.applyPulseScenario(document._id, scenarioId(doc), scenarioState)
        emit('refresh')
    } catch (error) {
        $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось применить сценарий' })
        emit('refresh')
    } finally { busy.value = false }
}
const applyBaseScenario = async () => {
    if (busy.value) return
    busy.value = true
    try {
        await db.applyPulseScenario(document._id, null, scenarioState)
        emit('refresh')
    } catch (error) {
        $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось вернуть базовый расчёт' })
        emit('refresh')
    } finally { busy.value = false }
}
const removeScenario = (doc: PulseScenarioDBData) => {
    $q.dialog({
        title: 'Удалить сценарий?',
        message: `«${doc.name}» будет удалён. Остальные сценарии и факты сохранятся.`,
        cancel: 'Отмена', ok: 'Удалить',
    }).onOk(async () => {
        busy.value = true
        try {
            if (scenarioId(doc) === activeScenarioId) {
                await db.applyPulseScenario(document._id, null, scenarioState)
            }
            await db.removePulseScenario(doc)
            emit('refresh')
        } catch (error) {
            $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось удалить сценарий' })
            emit('refresh')
        } finally { busy.value = false }
    })
}

/** Слежение за основными значениями документа */
documentMainDBValues.bindValuesWatcher(async () => {
    recalcDocumentCalcValues()
})

watch(() => days, () => recalcDocumentCalcValues())
watch(() => [estimateActive.value, estimate.value, adjustmentAmounts.value], () => recalcDocumentCalcValues(), { deep: true })
watch(() => [scenarios.value, activeScenarioId, scenarioState], () => recalcDocumentCalcValues())

let dateCheckTimer: number | undefined

let disposed = false
onMounted(async () => {
    try {
        await initDocument()
    } catch {
        $q.notify({ type: 'negative', message: 'Не удалось загрузить параметры Пульса' })
        return
    }
    if (disposed) return

    // Дата и расчёт обновляются при возврате во вкладку и при наступлении нового дня
    dateCheckTimer = window.setInterval(refreshDateIfNeeded, 60_000)
    window.document.addEventListener('visibilitychange', handleVisibilityChange)
})

onBeforeUnmount(() => {
    disposed = true
    if (dateCheckTimer) window.clearInterval(dateCheckTimer)
    window.document.removeEventListener('visibilitychange', handleVisibilityChange)
})

/** Инициализация данных документа */
const initDocument = async () => {
    await documentMainDBValues.initFromDB()

    initCalendarRows()  // Инициализация строк календаря
    recalcDocumentCalcValues()
}

/** Строки календаря из дат документа */
const initCalendarRows = () => {
    calendarRows.value = getPeriodDocumentCalendarDataRows(document)
}

/** Пересчёт исходных данных, планов календаря и текущих данных */
const recalcDocumentCalcValues = () => {
    const calcFacts: Record<string, number | undefined> = {}
    calendarRows.value.forEach(row => {
        calcFacts[row.date.friendly] = pulseValue(days[row.date.iso], document.source)
    })
    const daysInput = calendarRows.value.map(row => ({
        iso: row.date.iso,
        friendly: row.date.friendly,
        isWeekend: row.date.isWeekend(),
    }))
    const calculate = (scenario: PulseScenarioConfig, trialDays?: Record<string, number>) => calculatePeriod({
        days: daysInput,
        budget: periodBudget.value,
        weekendPlan: weekendPlan.value,
        facts: calcFacts, trialDays,
        todayIso: currentDate.value.iso,
        adjustments: adjustmentAmounts.value,
        activeScenario: scenario,
    })
    let result: PeriodCalcResult
    try {
        result = calculate(previewConfig.value, estimateActive.value ? estimate.value.trialDays : undefined)
        calcError.value = ''
    } catch (error) {
        calcError.value = error instanceof Error ? error.message : 'Проверьте сценарий'
        try { result = calculate(activeConfig.value) }
        catch { result = calculate({ limit: null }) }
    }
    calculation.value = result

    if (estimateActive.value) {
        try { baseline.value = calculate(activeConfig.value) }
        catch { baseline.value = null }
    } else baseline.value = null
    calendarRows.value = calendarRows.value.map((row, index) => ({ date: row.date, plan: result.plans[index] ?? 0 }))
}

/** Пересчитывает период, если наступил новый день */
const refreshDateIfNeeded = () => {
    if (asOf) return
    const today = AppDate.today()
    if (today.iso === currentDate.value.iso) return

    currentDate.value = today
    recalcDocumentCalcValues()
}

const handleVisibilityChange = () => {
    if (!window.document.hidden) refreshDateIfNeeded()
}


const formatMoney = (value: number) => {
    return Intl.NumberFormat('ru-RU', {
        style: 'currency',
        currency: 'RUB',
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
    }).format(value)
}

const plural = (n: number, one: string, few: string, many: string) => {
    const mod10 = n % 10
    const mod100 = n % 100
    if (mod10 === 1 && mod100 !== 11) return one
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few
    return many
}

const coverage = computed(() => pulseCoverage(visibleCalendarRows.value.map(row => row.date.iso), days, currentDate.value.iso))
const pulseBody = ref<HTMLElement>()
watch(estimateActive, () => pulseBody.value?.parentElement?.scrollTo(0, 0), { flush: 'post' })
const focusGap = () => {
    pulseBody.value?.querySelector<HTMLInputElement>(`.pulse-body tr[data-date="${coverage.value.firstGap}"] .daily-input`)?.focus()
}
const part = computed(() => summaryParts.value.find(item => item.id === selectedPartId.value))
const calendarRange = computed(() => part.value
    ? displayDate(part.value.start) + ' – ' + displayDate(part.value.end)
    : document.from_date + ' – ' + document.to_date)
const remainingRows = computed(() => visibleCalendarRows.value.filter(row => row.date.iso >= currentDate.value.iso))
const nextDay = computed(() => remainingRows.value.find(row => row.date.iso > currentDate.value.iso && !row.date.isWeekend() && (!estimateActive.value || estimate.value.trialDays[row.date.iso] == null))
    ?? remainingRows.value.find(row => row.date.iso === currentDate.value.iso && !row.date.isWeekend()))
const weekendLabel = computed(() => {
    if (part.value) return formatMoney(part.value.weekendPlan)
    const values = [...new Set(summaryParts.value.map(item => item.weekendPlan))]
    if (values.length > 1) return 'По частям'
    return formatMoney(values[0] ?? previewConfig.value.weekendPlan ?? weekendPlan.value)
})
const weekdayPlan = computed(() => nextDay.value ? calculation.value?.ordinaryPlans[calendarRows.value.indexOf(nextDay.value)] ?? 0 : 0)
const initialDayPlan = computed(() => {
    const first = visibleCalendarRows.value.find(row => !row.date.isWeekend() && (!estimateActive.value || estimate.value.trialDays[row.date.iso] == null))
    return first ? calculation.value?.ordinaryPlans[calendarRows.value.indexOf(first)] ?? 0 : 0
})
const beforePlan = computed(() => baseline.value?.ordinaryPlans[calendarRows.value.findIndex(row => row.date.iso === nextDay.value?.date.iso)])
const scope = computed(() => {
    const selected = part.value
    const full = summary.value
    return {
        limit: selected?.effectiveLimit ?? funds.value.limit,
        remaining: selected?.remaining ?? funds.value.limitRemaining,
        spent: selected?.spent ?? full?.spentTotal ?? 0,
        days: selected?.daysRemaining ?? full?.daysRemaining ?? 0,
        weekends: remainingRows.value.filter(row => row.date.isWeekend()).length,
        spentWeekend: selected?.spentOnWeekends ?? full?.spentOnWeekends ?? 0,
        spentWeekday: selected?.spentOnWeekdays ?? full?.spentOnWeekdays ?? 0,
    }
})
</script>

<style lang="scss" scoped>
.source-link { color: $primary; text-decoration: none; font-weight: 600; }
.source-link:hover { text-decoration: underline; }
.daily-amount {
    border: 0; border-radius: 4px; font: inherit; text-align: right; color: #174f98;
    padding: 3px 6px; font-variant-numeric: tabular-nums;
}
.daily-readout { display: flex; align-items: center; justify-content: end; }
.daily-amount { background: transparent; cursor: pointer; }
.daily-amount:hover { text-decoration: underline; }

.lab-target { font-weight: 600; max-width: 26ch; overflow-wrap: anywhere; color: #533779; }
.pulse-dialog.scenario-manager, .pulse-dialog.fine-settings { width: 780px; max-width: 96vw; }
.scenario-row {
    display: grid; grid-template-columns: minmax(0,1fr) auto 150px 128px;
    align-items: center; gap: 14px; padding: 16px 20px; border-top: 1px solid #dee5eb;
    font-variant-numeric: tabular-nums; color: #192d43;
}
.scenario-row strong { font-size: 16px; overflow-wrap: anywhere; }
.scenario-meta { color: #58677b; font-size: 13px; }
.main-tag { justify-self: center; background: #def5ea; color: #086248; padding: 4px 12px; border-radius: 16px; font-weight: 600; font-size: 13px; }
.fine-footer { display: flex; align-items: center; background: white; border-top: 1px solid #dee5eb; position: sticky; z-index: 2; bottom: 0; padding: 12px 20px; }
.reserve-chip { display: inline-flex; vertical-align: middle; margin-left: 4px; max-width: min(32ch, 24vw); align-items: center; flex-wrap: wrap; gap: 3px; border-radius: 5px;
    padding: 2px 5px; margin-top: 3px; white-space: normal; overflow-wrap: anywhere; background: #ffedc7; color: #764108; font-size: 12px; line-height: 1.4; }
@media (max-width: 740px) {
    .scenario-row { grid-template-columns: minmax(0,1fr) auto; padding: 12px; gap: 8px; }
    .scenario-row > :nth-child(3) { justify-self: start; }
    .scenario-row > :last-child:not(:nth-child(3)) { justify-self: end; }
}

.pulse-body {
    height: 100%; display: flex; flex-direction: column; gap: 6px;
    color: #142239; font-variant-numeric: tabular-nums;
}
.context-row, .actions, .estimate-fields, .dialog-title {
    display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
}
.context-row { padding: 0; gap: 6px; }
@media (min-width: 951px) {
    .overview { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 24px; }
    .overview .part-tabs { grid-column: 1 / -1; }
    .overview .metrics, .overview .q-linear-progress { grid-column: 1; }
    .overview .context-row { grid-column: 2; grid-row: span 2; display: grid; align-content: center; width: 225px; grid-template-columns: 100%; }
    .overview .context-row .q-space { display: none; }
    .overview .context-row :deep(.q-btn-dropdown) { max-width: 100%; }
    .context-row :deep(.q-btn__content) { flex-wrap: nowrap; }
    .overview .context-row { grid-row: 1 / 3; }
    .overview .part-tabs + .context-row { grid-row: 2 / 4; }
    .modelling .overview { grid-template-columns: minmax(0, 1fr); }
}
.context-row .scenario-picker { color: #243650 !important; background: #f1f4f8; border: 1px solid #cbd5e1; border-radius: 6px; padding: 2px 10px; font-size: 13px; }
.context-row > .q-btn:last-child { min-height: 30px; font-size: 13px; }
.preview-note { font-size: 12px; color: #39645a; }
.estimate-banner .actions :deep(.q-btn), .estimate-fields :deep(.q-btn) { min-height: 28px; font-size: 13px; }
.estimate-fields :deep(.dw-money-field) { min-width: 155px; }
.context-row :deep(.q-btn-dropdown) { max-width: 48%; }
.context-row :deep(.q-btn-dropdown .block) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.overview, .details, .grid-item-result, .estimate-banner {
    background: white; border-radius: 12px; border: 1px solid #dfe7e4;
}
.overview { padding: 8px 16px; }
.metrics { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 12px; margin-bottom: 6px; }
.metrics > div { display: grid; align-content: start; gap: 0; }
.metrics > div > span, .metrics small, .coverage, .calendar-dates, .mode-note { color: #47566c; font-size: 12px; }
.metrics > div > span { font-size: 12px; }
.metrics strong, .metrics a { font-size: 20px; line-height: 1.3; font-weight: 600; overflow-wrap: anywhere; }
.balance strong { color: $primary; }
.workspace { display: grid; grid-template-columns: minmax(0,1fr) clamp(322px, 24vw, 375px); gap: 10px; min-height: 300px; flex: 1; }
.grid-item-result { grid-column: 1; grid-row: 1; min-width: 0; min-height: 0; overflow: hidden; }
.grid-item-result > .q-card { display: flex; flex-direction: column; }
.card-title-section {
    display: grid; grid-template-columns: minmax(0,1fr) auto; align-items: center;
    gap: 3px 12px; padding: 8px 14px; color: #12223b;
}
.calendar-heading, .coverage { display: flex; align-items: center; gap: 6px 12px; flex-wrap: wrap; }
.calendar-heading strong { font-size: 15px; }
.calendar-dates.source-link { color: #174f98; text-decoration: underline; text-underline-offset: 3px; }
.coverage { grid-column: 1; }
.compare-action { grid-area: 1 / 2 / 3 / 3; color: #254a78; padding: 3px 9px; font-size: 13px; }
.compare-action:before { border-color: #a8b9cd; }
:where(button:not(.q-btn)) { color: #174f98; font: inherit; background: none; cursor: pointer; border: 0; padding: 0; }
:where(button:not(.q-btn)):hover { text-decoration: underline; }
.gap-action {
    display: inline-flex; align-items: center; gap: 5px; padding: 2px 7px; border-radius: 5px;
    color: #80410a; background: #fff1d4; text-decoration: none; font-weight: 500;
}

.gap-action:hover { background: #ffe4a9; }
.card-table-section { min-height: 0; flex: 1; }
.page-table {
    color: #132038;
    :deep(thead th) {
        position: sticky; top: 0; z-index: 1; background: #edf1f7; color: #334866;
        font-size: 12px; font-weight: 600; border-block: 1px solid #d5deea;
    }
    :deep(tbody td) { border-bottom: 1px solid #e1e7ef; padding: 2px 10px; font-size: 13px; scroll-margin-top: 36px; }
    :deep(td:first-child), :deep(th:first-child) { width: 84px; padding-left: 16px; }
    :deep(td:last-child), :deep(th:last-child) { width: 26%; padding-right: 16px; }
    :deep(th:last-child) { padding-right: 24px; }
    :deep(td:nth-child(3)), :deep(th:nth-child(3)) { padding-right: 18px; }
    :deep(tbody tr.is-weekend) { background: #ffefeb; }
    :deep(tr.is-weekend .daily-input:not(:focus):not(.modified)) { background: #f8e3df; }
    :deep(tr.is-today .daily-input:not(:focus):not(.modified)) { background: #f7fffc; }
    :deep(tr.is-weekend td:nth-child(2)) { color: #923d2c; font-weight: 600; }
    :deep(tbody tr.is-today) { background: #d9eee6; box-shadow: inset 4px 0 0 $primary; }
    :deep(tr.is-today td:first-child) { font-weight: 700; }
    :deep(tr.is-missing .daily-input:not(:focus)) { background: #fff5de; box-shadow: inset 3px 0 #db9218; }
}
.today-mark { margin-left: 10px; font-size: 12px; font-weight: 600; color: #005943; }
.details { grid-area: 1 / 2; min-width: 0; overflow: auto; font-size: 13px; }
.details-toggle { display: none; }
.details-toggle:hover { background: #f3f6fa; text-decoration: none; border-radius: 12px; }
.details-body { padding: 0 15px; }
.details-body > * { padding: 15px 0; }
.details-body > * + * { border-top: 1px solid #dce3ed; }
.details h3 { font-size: 14px; font-weight: 600; line-height: 1.4; margin: 0 0 10px; }
.day-counts { display: flex; justify-content: space-between; gap: 6px; margin-bottom: 4px; }
.day-counts > span { color: #445470; font-size: 12px; }
.day-counts b { color: #13233c; margin-left: 2px; font-size: 15px; }
.breakdown table { border-collapse: collapse; width: 100%; font-size: 13px; }
.breakdown th, .breakdown td { text-align: right; padding: 8px 5px; }
.breakdown th:first-child { text-align: left; color: #384b67; font-weight: 400; }
.breakdown thead th { background: #edf1f7; color: #324866; font-size: 12px; }
.breakdown thead th:last-child { background: #ffefeb; color: #873924; }
.breakdown tbody tr + tr { border-top: 1px solid #e1e7ef; }
.breakdown td { font-weight: 600; }
.budget-lines div, .budget-lines button, details div {
    display: flex; align-items: baseline; justify-content: space-between; gap: 8px;
    width: 100%; padding: 4px 0; text-align: left;
}
.budget-lines > div > span { overflow-wrap: anywhere; }
.details b { font-weight: 600; }
summary { cursor: pointer; color: #214c84; font-weight: 500; }
summary:after {
    content: ''; float: right; width: 8px; height: 8px; margin: 4px 5px;
    border-right: 2px solid; border-bottom: 2px solid; transform: rotate(45deg);
}
details[open] summary:after { transform: rotate(225deg); margin-top: 7px; }
@media (min-width: 651px) and (max-width: 950px) {
    .details-body { display: grid; grid-template-columns: 1fr 1fr; column-gap: 26px; }
    .details-body > .breakdown { grid-column: 2; grid-row: 1 / span 2; border-top: none; }
}
.estimate-banner { padding: 4px 12px; background: #e4f3f0; border-color: #91c9bc; }
.modelling .overview { border-color: #91c9bc; }
.estimate-fields { margin-top: 0; }
.estimate-fields :deep(.dw-money-field) { background: white; flex: 1 1 155px; min-width: 0; max-width: 205px; }
.fine-settings .estimate-fields :deep(.q-btn-toggle) { border: 1px solid #d4dce4; }
.part-tabs { display: flex; flex-wrap: wrap; gap: 4px; margin: 0 0 5px; }
.part-tabs button { max-width: 100%; overflow-wrap: anywhere; padding: 5px 12px; font-size: 13px; border-radius: 6px; }
.chosen { background: #e2f2eb; font-weight: 600; }
.pulse-dialog { width: 610px; max-width: 96vw; }
.dialog-title { position: sticky; top: 0; background: white; z-index: 2; padding: 14px 20px; font-size: 17px; }
.extra-fields { display: grid; gap: 10px; padding-top: 12px; }
.dialog-body { padding: 0 20px 20px; display: grid; gap: 12px; }
@media (min-width: 1800px) {
    .estimate-banner { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .actions { display: contents; }
    .actions .q-space { display: none; }
    .actions > :not(strong) { order: 2; }
    .estimate-banner .estimate-fields { order: 1; flex: 1; }
    .actions > .lab-target { order: 0; }
}
@media (max-width: 950px) {
    .workspace { display: flex; flex-direction: column; flex: none; }
    .pulse-body { height: auto; }
    .details-toggle { display: flex; width: 100%; align-items: center; padding: 11px 14px; gap: 8px; color: #13233c; }
    .details-toggle span { margin-left: auto; font-size: 12px; color: #42546b; }
    .details:not(.expanded) .details-body { display: none; }
    .details-body { border-top: 1px solid #dce3ed; }
    .details-body .timeline h3 { display: none; }
    .grid-item-result, .page-table, .page-table :deep(.q-table__middle), .card-table-section { overflow: visible; }
    .grid-item-result > .q-card, .page-table { height: auto !important; }
    .page-table :deep(.q-table__middle) { flex: none; }
    .card-table-section { flex: none; }
    .workspace { gap: 7px; }

    .overview { padding: 8px 12px; }
    .context-row { margin-bottom: 8px; }
    .details { overflow: visible; }
    .page-table :deep(.daily-input) { min-height: 30px; }
}
@media (max-width: 650px) {
    .metrics { grid-template-columns: 1fr 1fr; gap: 10px; }
    .metrics > div > span { font-size: 12px; }
    .metrics small { font-size: 11px; }
    .context-row, .actions, .estimate-fields { gap: 4px; }
    .context-row :deep(.q-btn-dropdown) { max-width: 55%; }
    .actions .lab-target { flex: 1 1 45%; text-align: right; }
    .actions { margin-bottom: 6px; }
    .actions .q-space { display: none; }
    .actions { justify-content: space-between; }
    .actions :deep(.q-btn) { font-size: 11px; padding: 4px; }
    .estimate-fields :deep(.q-btn-toggle .q-btn) { flex: auto; }
    .context-row :deep(.q-btn-dropdown .q-btn__content) { flex-wrap: nowrap; }
    .context-row :deep(.q-btn), .actions :deep(.q-btn), .estimate-fields :deep(.q-btn) { font-size: 12px; padding: 4px 7px; }
    .estimate-banner, .card-title-section { padding: 8px; }
    .estimate-fields :deep(.q-btn-toggle) { width: 100%; }
    .estimate-fields :deep(.dw-money-field) { flex: 1 1 115px; }
    .scenario-manager .dialog-title { padding: 10px 12px; gap: 4px; font-size: 16px; }
    .scenario-row > .q-btn { font-size: 12px; }
    .estimate-fields :deep(.q-btn-toggle .q-btn) { padding-inline: 3px; }
    .reserve-chip { display: flex; margin-left: 0; max-width: 25vw; }
    .estimate-fields { gap: 6px; }
    .page-table :deep(tbody td) { font-size: 13px; padding: 4px; }
    .card-title-section { gap: 6px; }
    .calendar-heading { flex-wrap: wrap; gap: 2px 8px; }
    .calendar-dates { font-size: 11px; }
    .compare-action { font-size: 12px; }
    .compare-action :deep(.q-icon) { display: none; }
    .coverage { grid-column: 1 / -1; }
    .compare-action { grid-row: 1; }
    .coverage { gap: 4px 7px; }
    .gap-action { gap: 3px; }
    .today-mark { display: none; }
    .page-table :deep(td:last-child), .page-table :deep(th:last-child) { padding-right: 8px; min-width: 94px !important; }
    .details-body { padding: 0 12px; }
    .breakdown table { font-size: 12px; }
    .breakdown th, .breakdown td { padding: 8px 3px; }
    .page-table :deep(td:first-child), .page-table :deep(th:first-child) { width: 62px; padding-left: 8px; }
}
@media (max-width: 365px) {
    .compare-action :deep(.q-icon) { display: inline-flex; margin: 0; }
    .compare-label { display: none; }
    .details-toggle { padding-inline: 9px; font-size: 12px; gap: 4px; }
    .details-toggle span { font-size: 11px; }
    .metrics > div > span { font-size: 11px; }
}

.pulse-dialog.fine-settings { width: 840px; border-radius: 12px; color: #192d43; }
.fine-settings .dialog-body { grid-template-columns: minmax(0, 1fr); gap: 16px; padding-bottom: 16px; }
.fine-settings .estimate-fields :deep(.dw-money-field) { max-width: none; }
.settings-section { display: grid; gap: 10px; border-top: 1px solid #e0e7ec; padding-top: 14px; }
.settings-heading, .draft-actions, .settings-totals { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.settings-heading > .q-btn:first-of-type, .settings-note { color: #617186; }
.settings-note { font-size: 12px; }
.section-add, .draft-actions .q-btn { padding: 4px 10px; font-size: 13px; border-radius: 6px; }
.section-add :deep(.q-icon) { font-size: 18px; margin-right: 4px; }
.part-editor, .reserve-line, .weekend-fields { display: grid; gap: 8px; align-items: center; }
.part-editor { grid-template-columns: minmax(0, 1fr) 140px minmax(110px, .8fr) minmax(165px, 1.25fr) 34px; }
.part-editor > *, .reserve-line > *, .weekend-fields > * { min-width: 0; }
.part-editor > .q-btn, .reserve-line > .q-btn { color: #617186; font-size: 12px; }
.part-editor > .q-btn:hover, .reserve-line > .q-btn:hover { color: #ac3226; }
.fixed-start :deep(.q-field__prepend) { padding-right: 8px; }
.fixed-start { background: #f5f7f9; border-radius: 4px; }
.fixed-start :deep(.q-field__native) { font-size: 13px; color: #506073; }
.weekend-fields:has(.dw-money-field) { grid-template-columns: 1fr 1fr; }
.reserve-line { grid-template-columns: minmax(0,1fr) 140px 155px 34px; }
.reserve-new { display: grid; gap: 10px; padding: 12px; background: #f3f8f6; border-radius: 8px; }
.reserve-new .reserve-line { grid-template-columns: minmax(0,1fr) 140px 155px; }
.reserve-new :deep(.q-field) { background: white; border-radius: 4px; }
.settings-totals { column-gap: 18px; font-size: 13px; }
@media (max-width: 810px) {
    .fine-settings .estimate-fields :deep(.q-btn-toggle) { width: 100%; }
    .fine-settings .estimate-fields :deep(.q-btn-toggle .q-btn) { flex: auto; }
    .part-editor, .reserve-line, .reserve-new .reserve-line {
        grid-template-columns: minmax(0, 1fr) minmax(130px, 1fr) 30px;
    }
    .part-editor > .q-btn, .reserve-line > .q-btn { grid-area: 1 / 3; }
    .reserve-line > :first-child { grid-column: 1 / 3; }
    .reserve-new .reserve-line { grid-template-columns: minmax(130px, 1fr) minmax(0, 1fr); }
    .part-editor:has(.weekend-fields .dw-money-field) > .dw-money-field,
    .weekend-fields:has(.dw-money-field) { grid-column: 1 / 3; }
    .part-editor + .part-editor, .reserve-line + .reserve-line { border-top: 1px solid #e0e7ec; padding-top: 10px; }
}
@media (max-width: 540px) {
    :global(.q-dialog__inner:has(> .fine-settings)) { padding: 8px; }
    .fine-settings .dialog-title, .fine-footer { padding: 10px 12px; }
    .fine-settings .dialog-title { font-size: 16px; flex-wrap: nowrap; }
    .fine-settings .dialog-body { padding: 0 12px 12px; gap: 12px; }
    .fine-settings .estimate-fields :deep(.q-btn-toggle .q-btn) { font-size: 11px; padding-inline: 2px; }
    .settings-heading { gap: 2px; font-size: 13px; }
    .section-add { font-size: 12px; padding: 4px 6px; }
    .settings-totals { display: grid; gap: 2px; }
    .reserve-new { padding: 8px; }

    .part-editor { grid-template-columns: minmax(0, 1fr) minmax(119px, 1fr) 30px; }
    .fine-settings .wallet-date { padding: 0 6px; gap: 4px; }
    .fine-settings :deep(.q-field__control) { padding-inline: 8px; }
    .draft-actions .settings-note { width: 100%; }
    .fine-settings .estimate-fields:has(> .q-btn) :deep(.dw-money-field) { flex-basis: 100px; }
}
.compare-bar, .compare-heading, .compare-tools { display: flex; align-items: center; gap: 6px; }
.compare-bar {
    flex-wrap: wrap; padding: 8px 12px; background: #edf3ff; color: #254a78;
    .q-btn { font-size: 12px; padding: 4px 8px; }
    .q-btn :deep(.q-icon) { font-size: 17px; margin-right: 4px; }
    .compare-heading .q-btn { padding: 0; }
    .compare-heading :deep(.q-icon) { margin: 0; }
}
.compare-tools { flex-wrap: wrap; margin-left: auto; }
.compare-note { color: #47566c; font-size: 12px; }
.compare-exit { order: 1; border-left: 1px solid #cedbf0; border-radius: 0; }
.compare-date { display: inline-flex; align-items: center; gap: 6px; }
.compare-date .q-checkbox, .compare-date .check-space { width: 20px; }
.compare-source .daily-readout { gap: 4px; }
.copy-day, .compare-status {
    display: inline-flex; justify-content: center; align-items: center;
    width: 28px; min-height: 26px; font-size: 11px; border-radius: 6px;
}
.copy-day { background: #e1ebfc; color: #194f92; }
.copy-day:hover { background: #c8ddff; }
.compare-status { color: #08755e; }
.no-spending { padding-inline: 6px; color: #78889b; }
.reconciling {
    container: calendar / inline-size;
    .page-table :deep(.daily-input) { min-width: 0; }
    .page-table :deep(td:first-child), .page-table :deep(th:first-child) { width: 92px; padding-left: 10px; }
    .page-table :deep(.compare-source) { padding-right: 0; }
    .page-table :deep(th:nth-child(4)) { padding-right: 40px; }
    .page-table :deep(tr.is-checked td) { background: #e4efff; }
    .page-table :deep(tr.is-checked td:first-child) { box-shadow: inset 3px 0 #356cbc; }
}
@media (max-width: 950px) {
    .reconciling .page-table :deep(.q-table__middle) { max-height: 62dvh; overflow: auto; }
}
@container calendar (max-width: 640px) {
    .compare-bar { padding: 6px 8px; gap: 4px; }
    .compare-tools { order: 2; width: 100%; gap: 3px; }
    .compare-exit { margin-left: auto; }
    .compare-heading { font-size: 13px; gap: 4px; }
    .compare-bar .q-btn { padding-inline: 4px; }
    .reconciling .page-table {
        :deep(th:nth-child(2)), :deep(td:nth-child(2)) { display: none; }
        :deep(th), :deep(tbody td) { padding-inline: 3px; font-size: 12px; }
        :deep(th:first-child), :deep(td:first-child) { padding-left: 5px; width: 69px; }
        :deep(th:nth-child(3)), :deep(td:nth-child(3)) { padding-right: 3px; }
        :deep(th:nth-child(4)) { padding-right: 33px; }
        :deep(th:last-child), :deep(td:last-child) { min-width: 74px !important; width: 24%; padding-right: 5px; }
        :deep(.daily-input) { padding-inline: 3px; }
        .daily-amount, .no-spending { padding-inline: 1px; }
        .daily-readout { gap: 2px; }
        .compare-date { gap: 2px; }
    }
}
</style>
