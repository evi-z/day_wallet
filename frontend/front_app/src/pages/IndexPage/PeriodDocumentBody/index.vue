<template>
    <div class="pulse-body">
        <div v-if="estimateActive" class="estimate-banner" role="status">
            <q-icon name="sym_o_science" size="18px" />
            <strong>Прикидка · изменения не применены</strong>
            <q-space />
            <q-btn flat dense no-caps label="Отменить" :disable="busy" @click="cancelEstimate" />
            <q-btn flat dense no-caps color="primary" label="Сохранить как сценарий" :disable="busy || !!calcError" @click="saveEstimate" />
            <q-btn unelevated dense no-caps color="primary" :label="applyLabel" :disable="busy || !!calcError" @click="applyEstimate" />
        </div>
        <div class="page-container" :class="{ 'has-estimate': estimateActive }">
        <!-- Сегодня -->
        <section class="grid-item-today">
            <q-card flat bordered class="today-card">
                <q-card-section class="today-main">
                    <div class="today-head">
                        <div>
                            <div class="today-title">{{ cockpit.title }}</div>
                            <div class="today-date">{{ cockpit.subtitle }}</div>
                        </div>
                        <span class="today-status" :class="{ 'today-status--negative': cockpit.statusNegative }">
                            {{ cockpit.statusLabel }}
                        </span>
                    </div>

                    <div class="today-stats">
                        <div v-for="stat in cockpit.stats" :key="stat.label" class="today-stat">
                            <span class="today-stat__label">{{ stat.label }}</span>
                            <span class="today-stat__value"
                                :class="{ 'text-negative': stat.negative, 'money-blur': stat.money }">
                                {{ stat.value }}
                            </span>
                        </div>
                    </div>

                    <q-linear-progress :value="cockpit.progress" size="5px" rounded
                        :color="cockpit.progressNegative ? 'negative' : 'primary'" track-color="grey-3" />
                    <div class="today-progress-caption">
                        <span>{{ cockpit.progressCaption }}</span>
                        <span>{{ cockpit.progressRight }}</span>
                    </div>
                </q-card-section>

            </q-card>
        </section>

        <!-- Итоги периода -->
        <section class="grid-item-totals">
            <InfoCard v-model="totalsOpen" title="Итоги периода">
                <template #summary>
                    <q-chip dense class="summary-chip">
                        <span class="summary-chip__label">потрачено</span>
                        <span class="summary-chip__value money-blur">{{ formatMoney(totals.spent) }}</span>
                    </q-chip>
                    <q-chip dense class="summary-chip"
                        :class="totals.remaining < 0 ? 'summary-chip--negative' : 'summary-chip--positive'">
                        <span class="summary-chip__label">осталось</span>
                        <span class="summary-chip__value money-blur">{{ formatMoney(totals.remaining) }}</span>
                    </q-chip>
                </template>
                <div class="stat-grid">
                    <div class="stat-tile"><span>Потрачено</span>
                        <strong v-if="manual" class="money-blur">{{ formatMoney(totals.spent) }}</strong>
                        <router-link v-else class="source-link money-blur" :to="spendingLink()" aria-label="Состав расходов периода">
                            {{ formatMoney(totals.spent) }} ↗
                        </router-link>
                    </div>
                    <div class="stat-tile"><span>Осталось</span><strong class="money-blur">{{ formatMoney(totals.remaining) }}</strong></div>
                    <div class="stat-tile"><span>Дней</span><strong>{{ totals.days }}</strong></div>
                    <div class="stat-tile"><span>Выходных / будних</span><strong>{{ totals.weekends }} / {{ totals.weekdays }}</strong></div>
                    <div class="stat-tile"><span>Потрачено выходные</span><strong class="money-blur">{{ formatMoney(totals.spentWeekends) }}</strong></div>
                    <div class="stat-tile"><span>Потрачено будни</span><strong class="money-blur">{{ formatMoney(totals.spentWeekdays) }}</strong></div>
                    <div class="stat-tile"><span>Доступно</span><strong class="money-blur">{{ formatMoney(totals.available) }}</strong></div>
                    <div class="stat-tile"><span>Лимит</span><strong class="money-blur">{{ formatMoney(totals.limit) }}</strong></div>
                    <div v-if="totals.adjustments" class="stat-tile"><span>Поправки</span><strong class="money-blur">{{ formatMoney(totals.adjustments) }}</strong></div>
                    <div v-if="totals.reserve" class="stat-tile"><span>{{ totals.reserve < 0 ? 'Нехватка в лимите' : 'Запас вне лимита' }}</span><strong class="money-blur">{{ formatMoney(totals.reserve) }}</strong></div>
                </div>
            </InfoCard>
        </section>

        <!-- Календарь -->
        <section class="grid-item-result">
            <q-card class="full-height">
                <q-card-section class="card-title-section">
                    <div class="text-subtitle1 card-title-text">
                        <span>Календарь</span>
                        <router-link v-if="document.datesId" class="calendar-dates source-link" :to="budgetLink(document.datesId)"
                            title="Открыть период Распределений">{{ document.from_date }} – {{ document.to_date }} ↗</router-link>
                        <span v-else class="calendar-dates">{{ document.from_date }} – {{ document.to_date }}</span>
                        <q-select v-if="partOptions.length > 1" :model-value="selectedPartId" @update:model-value="selectedPartId = $event"
                            :options="partOptions" dense outlined emit-value map-options options-dense class="part-select" />
                        <q-space />
                        <q-btn v-if="manual && !estimateActive" flat dense no-caps size="sm" label="Сверить с Тратами" @click="compare" />
                        <q-btn v-if="!estimateActive" icon="calendar_month" flat round dense size="sm" aria-label="Изменить период" @click="emit('edit')" />
                    </div>
                </q-card-section>
                <q-card-section class="no-padding card-table-section">
                    <q-table square flat class="full-height page-table" :columns="PeriodDocCalendarDataColumns"
                        :row-key="rowKey" :rows="visibleCalendarRows" dense :rows-per-page="[0]"
                        v-model:pagination="initCurrentPagination" hide-bottom separator="none">
                        <template #body="props">
                            <q-tr :props="props" :class="{
                                'is-weekend': props.row.date.isWeekend(),
                                'is-today': props.row.date.iso === currentDate.iso,
                            }">
                                <q-td :key="PeriodDocCalendarColumn.date_friendly" :props="props">
                                    {{ props.row.date.friendly }}
                                </q-td>
                                <q-td :key="PeriodDocCalendarColumn.day_of_week" :props="props">
                                    {{ props.row.date.dayOfWeekString }}
                                </q-td>
                                <TableCell :td-key="PeriodDocCalendarColumn.plan" :td-props="props" cell-type="text"
                                    cell-format="currency" align-content="right" :model-value="props.row.plan" />

                                <q-td :key="PeriodDocCalendarColumn.fact" :props="props" class="text-right">
                                    <span v-if="manual && estimateActive" class="money-blur">{{ days[props.row.date.iso]?.manual == null ? '—' : formatMoney(days[props.row.date.iso]!.manual!) }}</span>
                                    <ManualFactInput v-else-if="manual" :date="props.row.date.iso"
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

        <!-- Параметры периода -->
        <section class="grid-item-params">
            <InfoCard v-model="paramsOpen" title="Параметры периода">
                <template #summary>
                    <q-chip dense class="summary-chip">
                        <span class="summary-chip__label">бюджет</span>
                        <span class="summary-chip__value money-blur">{{ formatMoney(params.budget) }}</span>
                    </q-chip>
                    <q-chip dense class="summary-chip">
                        <span class="summary-chip__label">выходные</span>
                        <span class="summary-chip__value money-blur">{{ formatMoney(params.weekend) }}</span>
                    </q-chip>
                </template>
                <div class="params-form">
                    <q-btn v-if="linkedBudget !== undefined && document.allocation" flat no-caps color="primary"
                        :to="budgetLink(document.allocation.periodId)" icon-right="sym_o_arrow_outward">
                        Из Распределений · <span class="money-blur">{{ formatMoney(linkedBudget) }}</span>
                    </q-btn>
                    <MoneyInput v-else :readonly="estimateActive" v-model="periodBudget" label="Бюджет периода" />
                    <MoneyInput :readonly="estimateActive" v-model="weekendPlan" label="План на выходные" />
                    <div class="params-summary">
                        <div>{{ summaryParts.length > 1 ? 'Равномерно по периоду' : 'Будни' }}: <span class="money-blur">{{ formatMoney(params.initialPlan) }}</span> / день</div>
                        <div>Выходные: <span class="money-blur">{{ formatMoney(params.weekend) }}</span> / день</div>
                        <div class="text-caption text-grey-7">
                            {{ params.totalDays }} {{ plural(params.totalDays, 'день', 'дня', 'дней') }} ·
                            {{ params.weekendDays }} {{ plural(params.weekendDays, 'выходной', 'выходных', 'выходных') }} ·
                            {{ params.weekdayDays }} {{ plural(params.weekdayDays, 'будний', 'будних', 'будних') }}
                        </div>
                    </div>
                    <div v-if="calcError" class="text-negative text-caption" role="alert">{{ calcError }}</div>
                    <div class="funds-breakdown">
                        <div><span>База</span><strong class="money-blur">{{ formatMoney(funds.base) }}</strong></div>
                        <div v-if="funds.adjustments"><span>Поправки</span><strong class="money-blur">{{ formatMoney(funds.adjustments) }}</strong></div>
                        <div><span>Доступно</span><strong class="money-blur">{{ formatMoney(funds.available) }}</strong></div>
                        <div><span>Лимит{{ funds.limitMode === 'available' ? ' · по доступной сумме' : ' · задан' }}</span><strong class="money-blur">{{ formatMoney(funds.limit) }}</strong></div>
                        <div v-if="funds.reserve"><span>{{ funds.reserve < 0 ? 'Нехватка в лимите' : 'Запас вне лимита' }}</span><strong class="money-blur">{{ formatMoney(funds.reserve) }}</strong></div>
                        <div v-if="reservedTotal"><span>Резервы на будущие даты</span><strong class="money-blur">{{ formatMoney(reservedTotal) }}</strong></div>
                    </div>
                    <div v-if="summaryParts.length > 1" class="parts-summary">
                        <div v-for="part in summaryParts" :key="part.id" class="row items-center q-gutter-xs">
                            <span class="text-caption">{{ part.title }} · {{ part.start }}–{{ part.end }}</span>
                            <q-space /><span class="text-caption money-blur">лимит {{ formatMoney(part.limit) }} · осталось {{ formatMoney(part.remaining) }}</span>
                        </div>
                    </div>
                    <div class="row items-center q-gutter-xs">
                        <q-btn dense no-caps unelevated color="primary" :label="estimateActive ? 'Прикидка активна' : 'Прикидка'" :disable="estimateActive" @click="startEstimate" />
                        <span v-if="!estimateActive && activeScenarioName" class="text-caption">Основной: {{ activeScenarioName }}</span>
                        <span v-else-if="!estimateActive && summaryParts.length <= 1" class="text-caption">Равномерный расчёт</span>
                    </div>
                    <q-btn v-if="!estimateActive && activeScenarioId" flat dense no-caps size="sm" align="left" label="Вернуться к доступной сумме" :disable="busy" @click="applyBaseScenario" />
                    <q-expansion-item v-if="!estimateActive && scenarios.length" default-opened dense label="Сохранённые варианты" class="scenario-section">
                        <div class="scenario-list">
                            <div class="scenario-row">
                                <span :class="{ 'scenario-active': !activeScenarioId }">По доступной сумме{{ !activeScenarioId ? ' · основной' : '' }}</span>
                                <q-btn v-if="activeScenarioId" flat dense no-caps size="sm" label="Сделать основным" :disable="busy" @click="applyBaseScenario" />
                            </div>
                            <div v-for="scenario in scenarios" :key="scenario._id" class="scenario-row">
                                <div class="row items-center q-gutter-xs">
                                    <span :class="{ 'scenario-active': scenarioId(scenario) === activeScenarioId }">{{ scenario.name }}{{ scenarioId(scenario) === activeScenarioId ? ' · основной' : '' }}</span>
                                    <span class="text-caption money-blur">{{ scenario.limit == null ? 'по доступной сумме' : formatMoney(scenario.limit) }}</span>
                                </div>
                                <div class="row q-gutter-xs">
                                    <q-btn flat dense no-caps size="sm" label="Показать" :disable="busy" @click="previewScenario(scenario)" />
                                    <q-btn v-if="scenarioId(scenario) !== activeScenarioId" flat dense no-caps size="sm" color="primary" label="Сделать основным" :disable="busy" @click="applyScenario(scenario)" />
                                    <q-btn flat dense no-caps size="sm" label="Изменить" :disable="busy" @click="previewScenario(scenario, true)" />
                                    <q-btn flat dense round size="sm" icon="sym_o_delete" aria-label="Удалить вариант" :disable="busy" @click="removeScenario(scenario)" />
                                </div>
                            </div>
                        </div>
                    </q-expansion-item>
                    <q-expansion-item v-if="estimateActive" default-opened dense label="Настройки прикидки" class="estimate-panel">
                        <div class="estimate-fields">
                            <q-input v-model="estimate.name" dense outlined label="Название варианта" maxlength="60" />
                            <div class="text-caption">Способ задать лимит</div>
                            <q-btn-toggle :model-value="estimate.targetMode" @update:model-value="setTargetMode" no-caps unelevated spread
                                color="grey-2" text-color="grey-9" toggle-color="primary"
                                :options="[{label:'Весь период', value:'limit'}, {label:'Ещё', value:'spend'}, {label:'Оставить', value:'leave'}]" />
                            <MoneyInput v-model="estimate.targetAmount" :label="estimate.targetMode === 'limit' ? 'Жить на сумму' : estimate.targetMode === 'spend' ? 'Потратить ещё' : 'Оставить к концу'" />
                            <div class="text-caption">Доступно {{ formatMoney(funds.available) }} · потрачено {{ formatMoney(spentTotal) }} · лимит {{ formatMoney(funds.limit) }}</div>
                            <q-checkbox :model-value="estimate.weekendPlan !== null" dense label="Свой план выходных" @update:model-value="toggleWeekendPlan" />
                            <MoneyInput v-if="estimate.weekendPlan !== null" :model-value="estimate.weekendPlan ?? 0" label="План на выходные" @update:model-value="estimate.weekendPlan = $event" />
                            <q-separator />
                            <div class="row items-center"><strong class="text-caption">Подпериоды</strong><q-space /><q-btn v-if="!estimate.parts.length" flat dense no-caps size="sm" color="primary" label="Разбить период" @click="splitPeriod" /></div>
                            <div v-for="(part, index) in estimate.parts" :key="part.id" class="part-editor">
                                <div class="row items-center q-gutter-xs"><span class="text-caption">Часть {{ index + 1 }}</span>
                                    <DateInput v-if="index" :model-value="part.start" label="Начало части" @update:model-value="setPartStart(index, $event)" />
                                    <span v-else class="text-caption">с {{ displayDate(part.start) }}</span><q-space /><q-btn flat dense round size="sm" icon="sym_o_close" aria-label="Убрать часть" @click="removePart(index)" /></div>
                                <q-input v-model="part.title" dense outlined label="Название части" />
                                <MoneyInput :model-value="part.limit" label="Лимит части" @update:model-value="setPartLimit(part, $event)" />
                                <q-select :model-value="partWeekendChoice(part)" @update:model-value="setPartWeekend(part, $event)" dense outlined emit-value map-options
                                    label="Выходные части" :options="partWeekendOptions" />
                                <MoneyInput v-if="partWeekendChoice(part) === 'custom'" :model-value="part.weekendPlan ?? 0" label="Свои выходные" @update:model-value="setPartWeekendValue(part, $event)" />
                            </div>
                            <div v-if="estimate.parts.length" class="row items-center q-gutter-xs">
                                <q-btn flat dense no-caps size="sm" label="Добавить часть" @click="addPart" />
                                <q-space /><span class="text-caption money-blur">Сумма частей: {{ formatMoney(partsTotal) }} / {{ formatMoney(funds.limit) }}</span>
                            </div>
                            <q-separator />
                            <div class="text-caption"><strong>Резервы на дату</strong></div>
                            <div v-for="reserve in estimate.reserves" :key="reserve.id" class="row items-center q-gutter-xs">
                                <span class="text-caption">{{ reserve.title }} · {{ reserve.date }}</span><span class="money-blur">{{ formatMoney(reserve.amount) }}</span><q-space />
                                <q-btn flat dense round size="sm" icon="sym_o_close" aria-label="Убрать резерв" @click="removeReserve(reserve.id)" />
                            </div>
                            <div class="row q-gutter-xs items-center">
                                <q-input v-model="newReserveTitle" dense outlined label="Резерв" class="col" />
                                <DateInput v-model="newReserveDate" label="Дата" />
                                <MoneyInput v-model="newReserveAmount" label="Сумма" style="max-width: 110px" />
                                <q-btn flat dense round icon="sym_o_add" aria-label="Добавить резерв" @click="addReserve" />
                            </div>
                            <q-separator />
                            <MoneyInput v-model="estimate.trialAmount" label="Пробная покупка сегодня" />
                            <div class="text-caption">Покупка не записывается в Траты и не меняет факты. Сегодняшний план не уменьшается её же суммой.</div>
                            <q-separator />
                            <MoneyInput v-model="reverseDailyPlan" label="Желаемый расход в день" />
                            <div class="text-caption">
                                Прогноз: {{ formatMoney(reverseEstimate.expectedTotal) }} ·
                                <span :class="{ 'text-negative': reverseEstimate.savings < 0 }">
                                    {{ reverseEstimate.savings >= 0 ? 'экономия ' : 'нехватка ' }}{{ formatMoney(Math.abs(reverseEstimate.savings)) }}
                                </span>
                            </div>
                            <q-separator />
                            <div class="row justify-end q-gutter-xs q-mt-sm">
                                <q-btn flat no-caps label="Отменить" :disable="busy" @click="cancelEstimate" />
                                <q-btn flat no-caps color="primary" label="Сохранить как сценарий" :disable="busy || !!calcError" @click="saveEstimate" />
                                <q-btn unelevated no-caps color="primary" :label="applyLabel" :disable="busy || !!calcError" @click="applyEstimate" />
                            </div>
                        </div>
                    </q-expansion-item>
                    <q-expansion-item v-if="!estimateActive" dense label="Поправки и перенос" class="adjustment-section">
                        <div class="adjustment-fields">
                            <div v-for="item in adjustments" :key="item._id" class="row items-center q-gutter-xs">
                                <span class="text-caption">{{ adjustmentLabel(item) }} · <span class="money-blur">{{ formatMoney(item.amount) }}</span></span>
                                <q-space /><q-btn flat dense round size="sm" icon="sym_o_close" aria-label="Удалить поправку" :disable="busy" @click="removeAdjustment(item)" />
                            </div>
                            <div v-if="previousPeriod && previousSuggestion" class="carry-box">
                                <div class="text-caption">Остаток «{{ previousPeriod.name }}»: {{ formatMoney(previousSuggestion.remaining) }}<template v-if="previousSuggestion.hasReserve"> · запас {{ formatMoney(previousSuggestion.reserve) }}</template></div>
                                <div v-if="carryAlready" class="text-caption text-grey-7">Остаток этого периода уже перенесён.</div>
                                <div v-else class="row q-gutter-xs items-center">
                                    <MoneyInput v-model="carryAmount" label="Сумма переноса" style="max-width: 150px" />
                                    <q-checkbox v-if="previousSuggestion.hasReserve" v-model="carryIncludeReserve" dense label="С запасом" @update:model-value="toggleCarryReserveFromBody" />
                                    <q-btn flat dense no-caps color="primary" label="Перенести" :disable="busy" @click="addCarryover" />
                                </div>
                            </div>
                            <q-separator />
                            <div class="row q-gutter-xs items-center">
                                <q-input v-model.number="manualAdjustmentAmount" type="number" dense outlined label="Поправка со знаком" style="max-width: 150px" />
                                <q-input v-model="manualAdjustmentNote" dense outlined label="Комментарий" class="col" />
                                <q-btn flat dense round icon="sym_o_add" aria-label="Добавить поправку" :disable="busy" @click="addManualAdjustment" />
                            </div>
                            <q-separator />
                            <div class="text-caption"><strong>Сверка по известному остатку</strong></div>
                            <div class="row q-gutter-xs items-center">
                                <q-input v-model.number="reconcileKnown" type="number" dense outlined label="Известный остаток" style="max-width: 160px" />
                                <span class="text-caption">Расчётный: <span class="money-blur">{{ formatMoney(funds.availableRemaining) }}</span></span>
                            </div>
                            <div v-if="reconcileKnown !== null" class="text-caption">
                                Разница: <span class="money-blur">{{ formatMoney(reconcileResult.adjustment) }}</span>
                                <q-btn v-if="!reconcileResult.matches" flat dense no-caps size="sm" color="primary" label="Добавить поправку" :disable="busy" @click="addReconcileAdjustment" />
                                <span v-else> · совпадает</span>
                            </div>
                        </div>
                    </q-expansion-item>
                </div>
            </InfoCard>
        </section>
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
        <q-dialog v-model="comparing" :persistent="copying">
            <q-card style="width: 490px">
                <q-card-section>
                    <div class="text-h6">Сверка с Тратами</div>
                    <div class="text-caption">Выбранные суммы заменят ручные записи. Источник периода останется ручным.</div>
                </q-card-section>
                <q-card-section class="q-pt-none" style="max-height: 52vh; overflow: auto">
                    <table class="comparison">
                        <thead><tr><th>Дата</th><th>Вручную</th><th>Из Трат</th></tr></thead>
                        <tbody><tr v-for="row in comparison" :key="row.date">
                            <td><q-checkbox dense v-model="checked" :val="row.date" :label="displayDate(row.date)"
                                :disable="copying || row.manual === row.spending" /></td>
                            <td class="money-blur">{{ row.manual === undefined ? '—' : formatMoney(row.manual) }}</td>
                            <td class="money-blur">{{ formatMoney(row.spending) }}
                                <q-icon v-if="row.pending" color="orange-9" name="sym_o_pending_actions">
                                    <q-tooltip>День разобран не полностью</q-tooltip>
                                </q-icon>
                            </td>
                        </tr></tbody>
                    </table>
                </q-card-section>
                <q-card-actions align="right">
                    <q-btn no-caps flat label="Отмена" :disable="copying" v-close-popup />
                    <q-btn no-caps color="primary" :label="'Скопировать · ' + checked.length" :loading="copying"
                        :disable="!checked.length" @click="copyDays" />
                </q-card-actions>
            </q-card>
        </q-dialog>
        </div>
    </div>
</template>

<script setup lang="ts">
import {
    PeriodDocCalendarDataColumns,
    PeriodDocCalendarColumn,
    PeriodDocInitCalcRowValues,
    PeriodDocCurrentRowValues,
    PeriodDocCalendarRow,
} from './models';
import { onBeforeUnmount, onMounted, ref, shallowRef, computed, triggerRef, watch } from 'vue';
import type { PeriodDocumentDBData, PeriodDocumentMainValuesDBData, PulseAdjustmentDBData, PulseScenarioDBData, PulseScenarioStateDBData, SpendingTransactionDBData } from 'src/models/database';
import { AppDate } from 'src/utils/date';
import { getPeriodDocumentCalendarDataRows } from './funs';
import TableCell from 'src/components/TableCell/index.vue';
import MoneyInput from 'src/components/MoneyInput/index.vue';
import InfoCard from 'src/components/InfoCard/index.vue';
import { useDocumentMainValuesRef } from 'src/services/database/wrappers/period_docs';
import { adaptPulseScenarioToPeriod, calculatePeriod, pulseTargetLimit, reconcilePulseBalance, reverseDailyEstimate, validatePulseScenario, type PeriodCalcPartResult, type PeriodCalcResult, type PulseReserve, type PulseScenarioConfig, type PulseScenarioPart, type PulseTargetMode } from 'src/domain/period_calc';
import ManualFactInput from './ManualFactInput.vue'
import { pulseValue, pulseIso, priorPeriod, type AllocationPeriod, type PulseDays, type PulseFact, type PulsePeriod } from 'src/domain/pulseFacts'
import { pulseScenarioDocId, scenarioConfigFromDoc, validateCarryover } from 'src/domain/pulseScenarios'
import { previousPulseBalance } from 'src/domain/pulseView'
import { roundMoney } from 'src/domain/budget/calc'
import DateInput from 'src/components/DateInput/DateInput.vue'
import { displayDate } from 'src/components/DateInput/date'
import { useRoute } from 'vue-router'
import { isIsoDate } from 'src/domain/budget/periods'
import { PAGES } from 'src/router/models'
import { useQuasar } from 'quasar';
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
    periods: PeriodDocumentDBData[]
    budgets: AllocationPeriod[]
    mains: Map<string, PeriodDocumentMainValuesDBData>
    facts: PulseFact[]
    transactions: SpendingTransactionDBData[]
    states: PulseScenarioStateDBData[]
}

const {
    document, days, linkedBudget, allAdjustments, allScenarios, activeScenarioId, scenarioState,
    budgets, mains, facts: periodFacts, transactions, periods, states,
} = defineProps<Props>()

const adjustments = computed(() => allAdjustments.filter(item => item.periodId === document._id))
const scenarios = computed(() => allScenarios.filter(item => item.periodId === document._id))
const emit = defineEmits<{ edit: [], refresh: [] }>()
const $q = useQuasar()
const totalsOpen = ref($q.screen.gt.sm)
const paramsOpen = ref($q.screen.gt.sm)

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

const comparing = ref(false)
const checked = ref<string[]>([])
const copying = ref(false)
const comparison = computed(() => calendarRows.value.map(({ date: { iso } }) => ({
    date: iso, manual: days[iso]?.manual, spending: days[iso]?.spending ?? 0, pending: days[iso]?.pending,
})))
const compare = () => { checked.value = []; comparing.value = true }
// Не копировать изменившиеся после выбора суммы без повторного просмотра.
watch(() => days, (next, previous) => {
    if (!comparing.value || copying.value) return
    const valid = checked.value.filter(date =>
        next[date]?.rev === previous[date]?.rev && next[date]?.spending === previous[date]?.spending)
    if (valid.length !== checked.value.length) {
        checked.value = valid
        $q.notify({ type: 'warning', message: 'Суммы изменились. Проверьте снятые отметки.' })
    }
})
const copyDays = async () => {
    copying.value = true
    const snapshot = days
    let saved = 0
    try {
        for (const date of checked.value) {
            await db.savePulseFact(document, date, snapshot[date]?.spending ?? 0, snapshot[date]?.rev)
            saved++
        }
        comparing.value = false
    } catch {
        checked.value = []
        $q.notify({ type: 'negative', message: `Сохранено дней: ${saved}. Проверьте оставшиеся даты.` })
    } finally { copying.value = false; emit('refresh') }
}

const calendarRows = shallowRef<PeriodDocCalendarRow[]>([])  // Строки календаря
const currentDate = ref<AppDate>(asOf ? AppDate.fromFriendlyFormat(displayDate(asOf)) : AppDate.today())  // Текущая дата

const documentMainDBValues = useDocumentMainValuesRef(document)  // Основные значения документа
/** Редактируемые значения периода для формы параметров */
const periodBudget = computed({
    get: () => linkedBudget ?? (Number(documentMainDBValues.value.total_budget) || 0),
    set: (value: number) => { if (!estimateActive.value) documentMainDBValues.value.total_budget = value },
})

const weekendPlan = computed({
    get: () => Number(documentMainDBValues.value.weekend_plan) || 0,
    set: (value: number) => { if (!estimateActive.value) documentMainDBValues.value.weekend_plan = value },
})

const calculation = shallowRef<PeriodCalcResult | null>(null)
const calcError = ref('')
const busy = ref(false)
const estimateActive = ref(false)
defineExpose({ estimateActive })
const editingScenarioId = ref<string | null>(null)
const applyLabel = computed(() => !editingScenarioId.value ? 'Применить'
    : editingScenarioId.value === activeScenarioId ? 'Обновить основной' : 'Сохранить изменения')
const selectedPartId = ref('all')
const reverseDailyPlan = ref(0)
const manualAdjustmentAmount = ref<number | null>(null)
const manualAdjustmentNote = ref('')
const reconcileKnown = ref<number | null>(null)
const carryAmount = ref(0)
const carryIncludeReserve = ref(false)
const newReserveTitle = ref('')
const newReserveDate = ref('')
const newReserveAmount = ref(0)
const partWeekendOptions = [
    { label: 'Наследовать', value: 'inherit' },
    { label: 'Ноль', value: 'zero' },
    { label: 'Своё значение', value: 'custom' },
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
    trialAmount: number
}
const estimate = ref<EstimateDraft>({
    name: '', limit: null, weekendPlan: null, parts: [], reserves: [],
    targetMode: 'limit', targetAmount: 0, trialAmount: 0,
})
const previewConfig = computed<PulseScenarioConfig>(() => estimateActive.value ? {
    limit: estimate.value.limit,
    weekendPlan: estimate.value.weekendPlan,
    parts: estimate.value.parts,
    reserves: estimate.value.reserves,
} : activeConfig.value)
const adjustmentAmounts = computed(() => adjustments.value.map(item => item.amount))
const summary = computed(() => calculation.value?.summary ?? null)
const funds = computed(() => summary.value?.funds ?? {
    base: 0, adjustments: 0, available: 0, limit: 0, limitMode: 'available' as const,
    limitRemaining: 0, availableRemaining: 0, reserve: 0,
})
const spentTotal = computed(() => summary.value?.spentTotal ?? 0)
const reservedTotal = computed(() => summary.value?.reservedTotal ?? 0)
const summaryParts = computed<PeriodCalcPartResult[]>(() => calculation.value?.parts ?? [])
const partsTotal = computed(() => roundMoney(estimate.value.parts.reduce((sum, part) => sum + (Number(part.limit) || 0), 0)))
const partOptions = computed(() => summaryParts.value.length > 1
    ? [{ label: 'Весь период', value: 'all' }, ...summaryParts.value.map(part => ({
        label: `${part.title} · ${part.start}—${part.end}`, value: part.id,
    }))]
    : [])
const visibleCalendarRows = computed(() => {
    if (selectedPartId.value === 'all' || !calculation.value) return calendarRows.value
    const part = calculation.value.parts.find(item => item.id === selectedPartId.value)
    return part ? calendarRows.value.filter(row => row.date.iso >= part.start && row.date.iso <= part.end)
        : calendarRows.value
})
watch(partOptions, options => {
    if (selectedPartId.value !== 'all' && !options.some(option => option.value === selectedPartId.value))
        selectedPartId.value = 'all'
})

const previousPeriod = computed(() => priorPeriod(periods, document.accountId, pulseIso(document.from_date)))
const previousSuggestion = computed(() => previousPulseBalance(previousPeriod.value, {
    budgets, mains, adjustments: allAdjustments, scenarios: allScenarios, states, facts: periodFacts, transactions,
}))
watch(() => [previousPeriod.value?._id, previousSuggestion.value?.remaining, previousSuggestion.value?.reserve] as const,
    ([id, amount, reserve], old) => {
        if (old && id === old[0] && amount === old[1] && reserve === old[2]) return
        carryIncludeReserve.value = false
        carryAmount.value = amount ?? 0
    }, { immediate: true })
const carryAlready = computed(() => !!previousPeriod.value?._id && adjustments.value.some(item =>
    item.kind === 'carryover' && item.sourcePeriodId === previousPeriod.value?._id))
const toggleCarryReserveFromBody = (value: boolean | null) => {
    if (!previousSuggestion.value) return
    carryAmount.value = value ? previousSuggestion.value.withReserve : previousSuggestion.value.remaining
}
const adjustmentLabel = (item: PulseAdjustmentDBData) => {
    if (item.kind === 'carryover') {
        const source = periods.find(period => period._id === item.sourcePeriodId)
        return source ? `Перенос из «${source.name}»` : 'Перенос остатка'
    }
    return item.kind === 'reconcile' ? 'Сверка остатка' : 'Поправка'
}
const reverseEstimate = computed(() => reverseDailyEstimate({
    limit: funds.value.limit,
    spentTotal: spentTotal.value,
    remainingWeekdays: summary.value?.weekdaysRemaining ?? 0,
    remainingWeekends: summary.value?.weekendsRemaining ?? 0,
    dailyPlan: reverseDailyPlan.value,
    weekendPlan: weekendPlan.value,
}))
const reconcileResult = computed(() => {
    const known = Number(reconcileKnown.value)
    if (reconcileKnown.value === null || !Number.isFinite(known)) {
        return { calculatedRemaining: funds.value.availableRemaining, knownRemaining: 0, adjustment: 0, matches: true }
    }
    return reconcilePulseBalance({ calculatedRemaining: funds.value.availableRemaining, knownRemaining: known })
})

const cloneConfig = (config: PulseScenarioConfig, name: string) => {
    estimate.value = {
        name,
        limit: config.limit ?? null,
        weekendPlan: config.weekendPlan ?? null,
        parts: (config.parts ?? []).map(part => ({ ...part })),
        reserves: (config.reserves ?? []).map(reserve => ({ ...reserve })),
        targetMode: 'limit',
        targetAmount: config.limit ?? roundMoney(funds.value.limit),
        trialAmount: 0,
    }
    editingScenarioId.value = null
    selectedPartId.value = 'all'
    reverseDailyPlan.value = 0
    newReserveTitle.value = ''
    newReserveAmount.value = 0
    newReserveDate.value = currentDate.value.iso >= pulseIso(document.from_date) && currentDate.value.iso <= pulseIso(document.to_date)
        ? currentDate.value.iso : pulseIso(document.from_date)
    estimateActive.value = true
}
const startEstimate = () => cloneConfig(activeConfig.value, activeScenarioName.value ? `${activeScenarioName.value} — копия` : '')
const previewScenario = (doc: PulseScenarioDBData, edit = false) => {
    cloneConfig(adaptPulseScenarioToPeriod({
        fromIso: pulseIso(document.from_date),
        toIso: pulseIso(document.to_date),
        scenario: scenarioConfigFromDoc(doc),
    }), doc.name)
    editingScenarioId.value = edit ? scenarioId(doc) : null
}
const cancelEstimate = () => {
    estimateActive.value = false
    editingScenarioId.value = null
    recalcDocumentCalcValues()
}
const uniquePartId = () => `part-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

const syncPartsToLimit = (limit: number) => {
    const parts = estimate.value.parts
    if (!parts.length) return
    const others = parts.slice(0, -1).reduce((sum, part) => sum + (Number(part.limit) || 0), 0)
    const last = parts[parts.length - 1]!
    last.limit = roundMoney(limit - others)
}
const applyTargetFromFields = () => {
    if (!estimateActive.value) return
    try {
        const limit = pulseTargetLimit({
            mode: estimate.value.targetMode,
            amount: Number(estimate.value.targetAmount) || 0,
            available: funds.value.available,
            spent: spentTotal.value,
        })
        estimate.value.limit = limit
        syncPartsToLimit(limit)
    } catch { /* ошибку покажет проверка прикидки */ }
}
watch(() => [estimateActive.value, estimate.value.targetMode, estimate.value.targetAmount], applyTargetFromFields)
const setTargetMode = (mode: PulseTargetMode) => { estimate.value.targetMode = mode }
const toggleWeekendPlan = (value: boolean | null) => {
    estimate.value.weekendPlan = value ? weekendPlan.value : null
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
    estimate.value.parts.push({ id: uniquePartId(), title: '', start: next.date.iso, limit: 0, weekendPlan: null })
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
const addReserve = () => {
    if (typeof newReserveAmount.value !== 'number' || newReserveAmount.value <= 0) {
        $q.notify({ type: 'warning', message: 'Укажите сумму резерва' })
        return
    }
    if (!newReserveDate.value || newReserveDate.value < pulseIso(document.from_date) || newReserveDate.value > pulseIso(document.to_date)) {
        $q.notify({ type: 'warning', message: 'Дата резерва должна быть внутри периода' })
        return
    }
    estimate.value.reserves.push({
        id: `reserve-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: newReserveTitle.value.trim() || 'Резерв',
        date: newReserveDate.value,
        amount: roundMoney(newReserveAmount.value),
    })
    newReserveTitle.value = ''
    newReserveAmount.value = 0
}
const removeReserve = (id: string) => {
    estimate.value.reserves = estimate.value.reserves.filter(reserve => reserve.id !== id)
}

const scenarioData = () => ({
    periodId: document._id,
    name: estimate.value.name.trim(),
    limit: estimate.value.limit,
    weekendPlan: estimate.value.weekendPlan,
    parts: estimate.value.parts,
    reserves: estimate.value.reserves,
})
const validateEstimate = () => {
    applyTargetFromFields()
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
const saveEstimateScenario = async (applyAfter: boolean) => {
    if (busy.value) return
    if ((!applyAfter || editingScenarioId.value) && !estimate.value.name.trim()) {
        $q.notify({ type: 'warning', message: 'Введите название сценария' })
        return
    }
    try {
        validateEstimate()
    } catch (error) {
        $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Проверьте сценарий' })
        return
    }
    busy.value = true
    try {
        const data = { ...scenarioData(), name: estimate.value.name.trim() || 'Вариант' }
        const existing = applyAfter && editingScenarioId.value
            ? scenarios.value.find(scenario => scenario._id === pulseScenarioDocId(document._id, editingScenarioId.value!))
            : undefined
        if (applyAfter && editingScenarioId.value && !existing) throw new Error('Сценарий больше недоступен')
        const saved = await db.savePulseScenario(data, existing)
        const newId = saved.id.slice(`pulse_scenario:${document._id}:`.length)
        if (applyAfter && !existing) {
            await db.applyPulseScenario(document._id, newId, scenarioState)
        }
        estimateActive.value = false
        editingScenarioId.value = null
        emit('refresh')
    } catch (error) {
        $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось сохранить сценарий' })
        emit('refresh')
    } finally { busy.value = false }
}
const saveEstimate = () => saveEstimateScenario(false)
const applyEstimate = () => saveEstimateScenario(true)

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
        title: 'Удалить вариант?',
        message: `«${doc.name}» будет удалён. Остальные варианты и факты сохранятся.`,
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
            $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось удалить вариант' })
            emit('refresh')
        } finally { busy.value = false }
    })
}

const addAdjustment = async (data: { amount: number, kind: 'manual' | 'carryover' | 'reconcile', sourcePeriodId?: string | null, note?: string }) => {
    if (busy.value) return
    busy.value = true
    try {
        await db.savePulseAdjustment({ periodId: document._id, ...data })
        emit('refresh')
    } catch (error) {
        $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось сохранить поправку' })
    } finally { busy.value = false }
}
const addCarryover = async () => {
    if (!previousPeriod.value?._id) return
    try {
        validateCarryover({ target: document as PulsePeriod, source: previousPeriod.value, amount: carryAmount.value })
    } catch (error) {
        $q.notify({ type: 'warning', message: error instanceof Error ? error.message : 'Проверьте сумму переноса' })
        return
    }
    await addAdjustment({
        amount: carryAmount.value, kind: 'carryover', sourcePeriodId: previousPeriod.value._id,
        note: `Остаток «${previousPeriod.value.name}»`,
    })
}
const addManualAdjustment = async () => {
    const amount = Number(manualAdjustmentAmount.value)
    if (!manualAdjustmentAmount.value || !Number.isFinite(amount) || amount === 0) {
        $q.notify({ type: 'warning', message: 'Укажите сумму поправки' })
        return
    }
    await addAdjustment({ amount, kind: 'manual', note: manualAdjustmentNote.value })
    manualAdjustmentAmount.value = null
    manualAdjustmentNote.value = ''
}
const removeAdjustment = (item: PulseAdjustmentDBData) => {
    $q.dialog({
        title: 'Удалить поправку?',
        message: 'Сумма перестанет влиять на доступные средства этого Пульса.',
        cancel: 'Отмена', ok: 'Удалить',
    }).onOk(async () => {
        busy.value = true
        try {
            await db.removePulseAdjustment(item)
            emit('refresh')
        } catch (error) {
            $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось удалить поправку' })
        } finally { busy.value = false }
    })
}
const addReconcileAdjustment = async () => {
    if (reconcileKnown.value === null || reconcileResult.value.matches) return
    await addAdjustment({
        amount: reconcileResult.value.adjustment, kind: 'reconcile',
        note: `Сверка остатка: ${formatMoney(reconcileResult.value.calculatedRemaining)} → ${formatMoney(reconcileResult.value.knownRemaining)}`,
    })
    reconcileKnown.value = null
}

const initDataCalcValues = ref<PeriodDocInitCalcRowValues>({} as PeriodDocInitCalcRowValues)  // Калькулируемые исходные данные
const currentDataCalcValues = ref<PeriodDocCurrentRowValues>({} as PeriodDocCurrentRowValues)  // Текущие данные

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
    if (estimateActive.value && estimate.value.trialAmount > 0) {
        const todayRow = calendarRows.value.find(row => row.date.iso === currentDate.value.iso)
        if (todayRow) {
            calcFacts[todayRow.date.friendly] = (Number(calcFacts[todayRow.date.friendly]) || 0) + estimate.value.trialAmount
        }
    }

    const daysInput = calendarRows.value.map(row => ({
        iso: row.date.iso,
        friendly: row.date.friendly,
        isWeekend: row.date.isWeekend(),
    }))
    const calculate = (scenario: PulseScenarioConfig) => calculatePeriod({
        days: daysInput,
        budget: periodBudget.value,
        weekendPlan: weekendPlan.value,
        facts: calcFacts,
        todayIso: currentDate.value.iso,
        adjustments: adjustmentAmounts.value,
        activeScenario: scenario,
    })
    let result: PeriodCalcResult
    try {
        result = calculate(previewConfig.value)
        calcError.value = ''
    } catch (error) {
        calcError.value = error instanceof Error ? error.message : 'Проверьте сценарий'
        try { result = calculate(activeConfig.value) }
        catch { result = calculate({ limit: null }) }
    }
    calculation.value = result

    result.plans.forEach((plan, index) => {
        const row = calendarRows.value[index]
        if (row) row.plan = plan
    })
    triggerRef(calendarRows)

    const calcSummary = result.summary

    initDataCalcValues.value = {
        total_days: calcSummary.totalDays,
        weekend_days: calcSummary.weekendDays,
        weekday_days: calcSummary.weekdayDays,
        total_weekends_budget: calcSummary.totalWeekendsBudget,
        total_weekdays_budget: calcSummary.totalWeekdaysBudget,
        initial_plan: calcSummary.initialPlan,
    }

    currentDataCalcValues.value = {
        current_date: currentDate.value.friendly,
        days_remaining: calcSummary.daysRemaining,
        weekends_remaining: calcSummary.weekendsRemaining,
        weekdays_remaining: calcSummary.weekdaysRemaining,
        total_spent_actual: calcSummary.spentTotal,
        spent_on_weekends: calcSummary.spentOnWeekends,
        spent_on_weekdays: calcSummary.spentOnWeekdays,
        total_remaining: calcSummary.totalRemaining,
        remaining_for_weekends: calcSummary.remainingForWeekends,
        remaining_for_weekdays: calcSummary.remainingForWeekdays,
        plan_for_today: calcSummary.planForToday,
        spent_today: calcSummary.spentToday,
        remaining_today: calcSummary.remainingToday,
    }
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

const todayStats = computed(() => ({
    plan: Number(currentDataCalcValues.value.plan_for_today) || 0,
    spent: Number(currentDataCalcValues.value.spent_today) || 0,
    remaining: Number(currentDataCalcValues.value.remaining_today) || 0,
}))

const totals = computed(() => ({
    spent: Number(currentDataCalcValues.value.total_spent_actual) || 0,
    remaining: Number(currentDataCalcValues.value.total_remaining) || 0,
    days: Number(currentDataCalcValues.value.days_remaining) || 0,
    weekends: Number(currentDataCalcValues.value.weekends_remaining) || 0,
    weekdays: Number(currentDataCalcValues.value.weekdays_remaining) || 0,
    spentWeekends: Number(currentDataCalcValues.value.spent_on_weekends) || 0,
    spentWeekdays: Number(currentDataCalcValues.value.spent_on_weekdays) || 0,
    available: funds.value.available,
    limit: funds.value.limit,
    adjustments: funds.value.adjustments,
    reserve: funds.value.reserve,
}))

const params = computed(() => ({
    budget: periodBudget.value,
    limit: funds.value.limit,
    weekend: weekendPlan.value,
    initialPlan: Number(initDataCalcValues.value.initial_plan) || 0,
    totalDays: Number(initDataCalcValues.value.total_days) || 0,
    weekendDays: Number(initDataCalcValues.value.weekend_days) || 0,
    weekdayDays: Number(initDataCalcValues.value.weekday_days) || 0,
}))

const progressRaw = computed(() => {
    if (params.value.limit <= 0) return 0
    return (totals.value.spent / params.value.limit) * 100
})

const periodStatus = computed<'before' | 'current' | 'after'>(() => {
    const today = currentDate.value.iso
    const from = AppDate.fromFriendlyFormat(document.from_date).iso
    const to = AppDate.fromFriendlyFormat(document.to_date).iso
    if (today < from) return 'before'
    if (today > to) return 'after'
    return 'current'
})

const cockpit = computed(() => {
    const progress = Math.min(100, Math.max(0, progressRaw.value)) / 100
    const progressNegative = progressRaw.value > 100

    if (periodStatus.value === 'current') {
        return {
            title: asOf ? 'На выбранную дату' : 'Сегодня',
            subtitle: currentDate.value.friendly,
            statusLabel: todayStats.value.remaining < 0 ? 'перерасход' : 'в рамках плана',
            statusNegative: todayStats.value.remaining < 0,
            stats: [
                { label: 'План', value: formatMoney(todayStats.value.plan), negative: false, money: true },
                { label: 'Потрачено', value: formatMoney(todayStats.value.spent), negative: false, money: true },
                {
                    label: 'Осталось',
                    value: formatMoney(todayStats.value.remaining),
                    negative: todayStats.value.remaining < 0,
                    money: true,
                },
            ],
            progress,
            progressNegative,
            progressCaption: `Потрачено ${Math.round(progressRaw.value)}% бюджета`,
            progressRight: `Осталось ${totals.value.days} дн.`,
        }
    }

    if (periodStatus.value === 'after') {
        return {
            title: 'Период завершён',
            subtitle: `${document.from_date} – ${document.to_date}`,
            statusLabel: totals.value.remaining < 0 ? 'перерасход' : 'в бюджете',
            statusNegative: totals.value.remaining < 0,
            stats: [
                { label: 'Потрачено', value: formatMoney(totals.value.spent), negative: false, money: true },
                {
                    label: 'Осталось',
                    value: formatMoney(totals.value.remaining),
                    negative: totals.value.remaining < 0,
                    money: true,
                },
                { label: 'Бюджет', value: formatMoney(params.value.budget), negative: false, money: true },
            ],
            progress,
            progressNegative,
            progressCaption: `Потрачено ${Math.round(progressRaw.value)}% бюджета`,
            progressRight: 'Период закрыт',
        }
    }

    return {
        title: 'Период ещё не начался',
        subtitle: `${document.from_date} – ${document.to_date}`,
        statusLabel: 'запланирован',
        statusNegative: false,
        stats: [
            { label: 'Бюджет', value: formatMoney(params.value.budget), negative: false, money: true },
            {
                label: 'Дней',
                value: `${params.value.totalDays} ${plural(params.value.totalDays, 'день', 'дня', 'дней')}`,
                negative: false,
                money: false,
            },
            {
                label: 'План будней',
                value: `${formatMoney(params.value.initialPlan)} / день`,
                negative: false,
                money: true,
            },
        ],
        progress: 0,
        progressNegative: false,
        progressCaption: 'Период ещё не начался',
        progressRight: 'До начала',
    }
})

</script>

<style lang="scss" scoped>
.source-link { color: $primary; text-decoration: none; font-weight: 600; }
.source-link:hover { text-decoration: underline; }
.daily-amount {
    border: 0; border-radius: 4px; font: inherit; text-align: right; color: #184b40;
    padding: 3px 6px; font-variant-numeric: tabular-nums;
}
.daily-readout { display: flex; align-items: center; justify-content: end; }
.daily-amount { background: transparent; cursor: pointer; }
.daily-amount:hover { text-decoration: underline; }
.comparison { width: 100%; text-align: right; font-size: 13px; }
.comparison td, .comparison th { padding: 5px; }
.comparison :first-child:is(td, th) { text-align: left; }

.page-container {
    display: grid;
    gap: 8px;
    height: 100%;
    min-height: 0;
    grid-template-columns: minmax(0, 1fr) 340px;
    grid-template-rows: auto auto minmax(0, 1fr);
    grid-template-areas:
        "result today"
        "result totals"
        "result params";
}

@media (min-width: 1440px) {
    .page-container {
        grid-template-columns: minmax(0, 1fr) 360px;
    }
}

@media (max-width: 1023px) {
    .page-container {
        height: auto;
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: auto auto auto auto;
        grid-template-areas:
            "today"
            "totals"
            "params"
            "result";
    }

    .grid-item-result {
        height: 56vh;
        min-height: 340px;
    }
}

.grid-item-result {
    grid-area: result;
    min-width: 0;
    min-height: 0;
}

.grid-item-today {
    grid-area: today;
    min-width: 0;
}

.grid-item-totals {
    grid-area: totals;
    min-width: 0;
}

.grid-item-params {
    grid-area: params;
    align-self: start;
    min-width: 0;
}

.card-title-section {
    height: 34px;
    padding: 0;
}

.card-title-text {
    display: flex;
    align-items: center;
    height: 100%;
    min-width: 0;
    padding-left: 12px;
    font-size: 13px;
}

.calendar-dates {
    margin-left: 8px;
    font-size: 11px;
    font-weight: 400;
    color: #6b7280;
    white-space: nowrap;
}

.card-table-section {
    height: calc(100% - 34px);
    min-height: 0;
    overflow: hidden;
}

.page-table {
    border-top: 1px solid #eef2f0;

    :deep(thead tr) {
        height: 28px;
    }

    :deep(thead th) {
        background: transparent;
        border-bottom: 1px solid #eef2f0;
        color: #6b7280;
        font-size: 10px;
        font-weight: 500;
        letter-spacing: 0.03em;
        text-transform: uppercase;
    }

    :deep(tbody td) {
        padding: 4px 8px;
        border-right: none;
        border-left: none;
        border-bottom: 1px solid #eef2f0;
    }

    :deep(tbody tr:last-child td) {
        border-bottom: none;
    }

    :deep(tbody tr.is-weekend) {
        background: rgba(185, 28, 28, 0.035);
    }

    :deep(tbody tr.is-today) {
        background: rgba(6, 95, 70, 0.07);
        box-shadow: inset 3px 0 0 #065f46;
    }

    :deep(tbody tr:hover) {
        background: rgba(6, 95, 70, 0.05);
    }

    :deep(td.cell-input .q-field__control) {
        background: transparent;
    }

    :deep(td.cell-input .q-field__control:hover) {
        background: rgba(6, 95, 70, 0.05);
    }
}

.today-card {
    border-radius: 10px;
}

.today-main {
    padding: 12px;
}

.today-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
}

.today-title {
    font-size: 14px;
    font-weight: 600;
    color: #111827;
}

.today-date {
    font-size: 11px;
    color: #6b7280;
}

.today-status {
    padding: 2px 8px;
    border-radius: 999px;
    background: rgba(6, 95, 70, 0.09);
    color: #065f46;
    font-size: 10px;
    white-space: nowrap;
}

.today-status--negative {
    background: rgba(185, 28, 28, 0.08);
    color: #b91c1c;
}

.today-stats {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    margin: 10px 0 8px;
}

.today-stat__label {
    display: block;
    margin-bottom: 2px;
    font-size: 10px;
    color: #6b7280;
}

.today-stat__value {
    display: block;
    font-size: 14px;
    font-weight: 600;
    color: #111827;
    white-space: nowrap;
}

.today-progress-caption {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    margin-top: 4px;
    font-size: 10px;
    color: #6b7280;
}

.summary-chip {
    height: 24px;
    margin: 0;
    padding: 0 8px;
    border-radius: 7px;
    background: #f3f6f4;
    color: #374151;
    font-size: 10px;
}

.summary-chip :deep(.q-chip__content) {
    display: flex;
    align-items: center;
    gap: 4px;
}

.summary-chip__label {
    color: #6b7280;
    font-size: 10px;
}

.summary-chip__value {
    color: #111827;
    font-size: 11px;
    font-weight: 600;
}

.summary-chip--positive {
    background: #e9f4ef;
}

.summary-chip--positive .summary-chip__value {
    color: #065f46;
}

.summary-chip--negative {
    background: #fdecec;
}

.summary-chip--negative .summary-chip__value {
    color: #b91c1c;
}

.stat-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
    padding: 10px 12px 12px;
}

.stat-tile {
    min-width: 0;
    padding: 6px 8px;
    background: #f8faf9;
    border: 1px solid #eef2f0;
    border-radius: 8px;
}

.stat-tile span {
    display: block;
    font-size: 9px;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    color: #6b7280;
}

.stat-tile strong {
    display: block;
    margin-top: 2px;
    overflow: hidden;
    color: #111827;
    font-size: 12px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.params-form {
    display: grid;
    gap: 8px;
    padding: 12px;
}

.params-summary {
    display: grid;
    gap: 2px;
    font-size: 12px;
    color: #374151;
}

.pulse-body { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.estimate-banner {
    display: flex; align-items: center; gap: 8px; flex: 0 0 auto; min-height: 38px;
    margin-bottom: 6px; padding: 4px 10px; border: 1px dashed #9a6b00; border-radius: 8px;
    background: #fff8e1; color: #5c4200; font-size: 13px;
}
.page-container.has-estimate { height: calc(100% - 44px); }
.funds-breakdown { display: grid; gap: 2px; padding: 8px; border-radius: 8px; background: #f8faf9; border: 1px solid #eef2f0; font-size: 12px; }
.funds-breakdown > div { display: flex; justify-content: space-between; gap: 8px; }
.funds-breakdown span { color: #6b7280; }
.parts-summary { display: grid; gap: 2px; padding: 6px 8px; border-radius: 8px; background: #f8faf9; }
.scenario-list, .estimate-fields, .adjustment-fields { display: grid; gap: 6px; padding: 4px 0; }
.scenario-row { display: grid; gap: 2px; padding: 5px 6px; border-radius: 6px; background: #f8faf9; font-size: 12px; }
.scenario-active { font-weight: 600; color: #065f46; }
.part-editor { display: grid; gap: 5px; padding: 6px; border: 1px solid #e5ece9; border-radius: 8px; }
.carry-box { display: grid; gap: 4px; padding: 6px; border-radius: 8px; background: #f8faf9; }
.part-select { min-width: 145px; max-width: 180px; margin-left: 8px; }
@media (max-width: 1023px) {
    .page-container.has-estimate { height: auto; }
}

</style>
