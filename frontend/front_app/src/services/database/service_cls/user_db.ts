import { planPulseChange, resolvePulse, type AllocationPeriod, overlappingPeriod, pulseFactId, pulseIso, type PulseFact } from 'src/domain/pulseFacts'
import { pulseAdjustmentDocId, pulseScenarioDocId, pulseScenarioStateDocId, scenarioConfigFromDoc, type PulseAdjustmentData, type PulseScenarioData } from 'src/domain/pulseScenarios'
import { validatePulseScenario as validateScenario } from 'src/domain/period_calc'
import { roundMoney } from 'src/domain/budget/calc'
import { isIsoDate } from 'src/domain/budget/periods'
import { accountColors, expenseAccountInUse, type ExpenseAccountReference, type ExpenseAccount } from 'src/domain/accounts'
import { ExpenseAccountsDBData, BudgetPeriodDBData, BudgetSettingsDBData, BudgetTemplateDBData, PeriodDocumentDBData, PeriodDocumentFormData, PeriodDocumentMainValuesData, PeriodDocumentMainValuesDBData, PulseAdjustmentDBData, PulseScenarioDBData, PulseScenarioStateDBData, SpendingSettingsDBData, SpendingTransactionDBData, UserDBDataType } from 'src/models/database'
import type { BudgetCategoryDefinition, BudgetPeriodData, BudgetSettingsData } from 'src/domain/budget/types'
import type { SpendingSettingsData, SpendingTransactionData } from 'src/domain/spending/types'
import { sortBudgetPeriods } from 'src/domain/budget/periods'
import { createSpendingTransactionDocId } from 'src/domain/spending/defaults'
import { BaseTypeDatabaseService } from './base'
import { DBWithRemoteSync } from './mixins'

const LOCAL_USER_DATABASE_NAME = 'day-wallet-user-db-local'


export class UserDatabaseService extends DBWithRemoteSync(BaseTypeDatabaseService<UserDBDataType>) {
    /** База данных для пользователя */

    constructor(dbName: string | null) {
        /**
         * Тут потом надо будет принимать пользователя из ID юзера
         * */
        super(dbName ?? LOCAL_USER_DATABASE_NAME)
        this.db.createIndex({
            index: {
                fields: ['document_id']
            }
        })
    }

    async savePulsePeriod(data: PeriodDocumentFormData, original?: PeriodDocumentDBData) {
        const start = pulseIso(data.from_date)
        const end = pulseIso(data.to_date)
        if (!data.accountId || !isIsoDate(start) || !isIsoDate(end) || start > end ||
            !['manual', 'spending'].includes(data.source)) throw new Error('Некорректный период')
        if (original?.accountId && original.accountId !== data.accountId) throw new Error('Счёт изменился')
        const budgets = await this.fetchBudgetPeriods()
        const periods = (await this.fetchPeriodDocuments()).map(p => resolvePulse(p, budgets).period)
        const check = resolvePulse(data, budgets)
        if (check.error || check.period.from_date !== data.from_date || check.period.to_date !== data.to_date)
            throw new Error('Проверьте связь с Распределениями')
        if (overlappingPeriod(periods, { ...data, ...(original ? { _id: original._id } : {}) }))
            throw new Error('Периоды одного счёта пересекаются')
        if (!original) return this._createAuditTypeDocument(UserDBDataType.document, data)
        return this.db.put({ ...original, ...data, updated_at: new Date().toISOString() })
    }

    async fetchPeriodDocuments() {
        return this._findByType<PeriodDocumentDBData>(UserDBDataType.document, { limit: Number.MAX_SAFE_INTEGER })
    }

    async removePeriodDocument(period: PeriodDocumentDBData) {
        await this.db.remove(period)
        const main = await this.fetchPeriodDocumentMainValues(period._id)
        if (main) await this.db.remove(main)
    }

    async fetchPulseFacts() {
        const result = await this.db.allDocs<PulseFact>({
            include_docs: true, startkey: 'pulse_fact:', endkey: 'pulse_fact:\uffff',
        })
        return result.rows.flatMap(row => row.doc ? [row.doc] : [])
    }

    async savePulseFact(period: PeriodDocumentDBData, date: string, amount: number | null, rev?: string) {
        const budgets = await this.fetchBudgetPeriods()
        const periods = (await this.fetchPeriodDocuments()).map(p => resolvePulse(p, budgets).period)
        const current = periods.find(p => p._id === period._id)
        if (!current || resolvePulse(current, budgets).error || current._rev !== period._rev || current.source !== 'manual' ||
            !isIsoDate(date) || date < pulseIso(current.from_date) || date > pulseIso(current.to_date) ||
            overlappingPeriod(periods, current) || (amount !== null && !Number.isFinite(amount)))
            throw new Error('Проверьте источник и границы периода')
        return this.db.put({
            _id: pulseFactId(current.accountId, date), ...(rev ? { _rev: rev } : {}),
            type: UserDBDataType.pulse_fact, accountId: current.accountId,
            date, amount, updated_at: new Date().toISOString(),
        })
    }

    private _newId() {
        const cryptoApi = globalThis.crypto as { randomUUID?: () => string } | undefined
        return cryptoApi?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    }

    private async _pulsePeriodForScenario(periodId: string) {
        const period = await this.db.get<PeriodDocumentDBData>(periodId)
        if (!period || period.type !== UserDBDataType.document) throw new Error('Период Пульса не найден')
        return period
    }

    async fetchPulseAdjustments(periodId?: string) {
        const result = await this.db.allDocs<PulseAdjustmentDBData>({
            include_docs: true,
            startkey: 'pulse_adjustment:',
            endkey: 'pulse_adjustment:\uffff',
        })
        return result.rows.flatMap(row => row.doc && (!periodId || row.doc.periodId === periodId) ? [row.doc] : [])
    }

    async savePulseAdjustment(data: PulseAdjustmentData, existing?: PulseAdjustmentDBData) {
        if (!data.periodId) throw new Error('Не указан период поправки')
        if (typeof data.amount !== 'number' || !Number.isFinite(data.amount)) throw new Error('Проверьте сумму поправки')
        if (!['manual', 'carryover', 'reconcile'].includes(data.kind)) throw new Error('Неизвестный вид поправки')
        const period = await this._pulsePeriodForScenario(data.periodId)
        const now = new Date().toISOString()
        const id = existing?._id ?? (data.kind === 'carryover' && data.sourcePeriodId
            ? pulseAdjustmentDocId(data.periodId, `carry:${data.sourcePeriodId}`)
            : pulseAdjustmentDocId(data.periodId, this._newId()))
        const doc: PulseAdjustmentDBData = {
            ...(existing ?? {}),
            _id: id,
            ...(existing ? { _rev: existing._rev } : {}),
            type: UserDBDataType.pulse_adjustment,
            created_at: existing?.created_at ?? now,
            updated_at: now,
            periodId: period._id,
            amount: roundMoney(data.amount),
            kind: data.kind,
            ...(data.sourcePeriodId ? { sourcePeriodId: data.sourcePeriodId } : {}),
            ...(data.note?.trim() ? { note: data.note.trim() } : {}),
        } as PulseAdjustmentDBData
        return this.db.put(doc)
    }

    async removePulseAdjustment(doc: PulseAdjustmentDBData) {
        return this.db.remove(doc)
    }

    async fetchPulseScenarios(periodId?: string) {
        const result = await this.db.allDocs<PulseScenarioDBData>({
            include_docs: true,
            startkey: 'pulse_scenario:',
            endkey: 'pulse_scenario:\uffff',
        })
        return result.rows.flatMap(row => row.doc && (!periodId || row.doc.periodId === periodId) ? [row.doc] : [])
    }

    async renamePulseScenario(item: PulseScenarioDBData, name: string) {
        if (!name.trim()) throw new Error("Введите название сценария")
        return this.db.put({ ...item, name: name.trim(), updated_at: new Date().toISOString() })
    }

    async savePulseScenario(data: PulseScenarioData, existing?: PulseScenarioDBData) {
        const name = data.name?.trim()
        if (!data.periodId || !name) throw new Error('Введите название сценария')
        const period = await this._pulsePeriodForScenario(data.periodId)
        const budgets = await this.fetchBudgetPeriods()
        const resolvedPeriod = resolvePulse(period, budgets).period
        const validated = validateScenario({
            fromIso: pulseIso(resolvedPeriod.from_date),
            toIso: pulseIso(resolvedPeriod.to_date),
            scenario: scenarioConfigFromDoc(data),
        })
        const now = new Date().toISOString()
        const scenarioId = existing?._id ? existing._id.slice(`${'pulse_scenario:'}${period._id}:`.length) : this._newId()
        const id = existing?._id ?? pulseScenarioDocId(period._id, scenarioId)
        const doc: PulseScenarioDBData = {
            ...(existing ?? {}),
            _id: id,
            ...(existing?._rev ? { _rev: existing._rev } : {}),
            type: UserDBDataType.pulse_scenario,
            created_at: existing?.created_at ?? now,
            updated_at: now,
            periodId: period._id,
            name,
            limit: validated.limit,
            weekendPlan: validated.weekendPlan,
            parts: validated.parts,
            reserves: validated.reserves,
        } as PulseScenarioDBData
        return this.db.put(doc)
    }

    async removePulseScenario(doc: PulseScenarioDBData) {
        return this.db.remove(doc)
    }

    async fetchPulseScenarioStates() {
        const result = await this.db.allDocs<PulseScenarioStateDBData>({
            include_docs: true,
            startkey: 'pulse_scenario_state:',
            endkey: 'pulse_scenario_state:\uffff',
        })
        return result.rows.flatMap(row => row.doc ? [row.doc] : [])
    }

    async applyPulseScenario(periodId: string, activeId: string | null, existing?: PulseScenarioStateDBData) {
        const period = await this._pulsePeriodForScenario(periodId)
        if (activeId) {
            const scenarios = await this.fetchPulseScenarios(periodId)
            if (!scenarios.some(scenario => scenario._id === pulseScenarioDocId(period._id, activeId))) {
                throw new Error('Сценарий не найден. Обновите страницу и выберите вариант заново.')
            }
        }
        if (!existing && activeId == null) return null
        const now = new Date().toISOString()
        const doc: PulseScenarioStateDBData = {
            ...(existing ?? {}),
            _id: existing?._id ?? pulseScenarioStateDocId(period._id),
            ...(existing?._rev ? { _rev: existing._rev } : {}),
            type: UserDBDataType.pulse_scenario_state,
            created_at: existing?.created_at ?? now,
            updated_at: now,
            periodId: period._id,
            activeId,
        } as PulseScenarioStateDBData
        return this.db.put(doc)
    }

    async fetchPulseParameters() {
        const rows = await this._findByType<PeriodDocumentMainValuesDBData>(
            UserDBDataType.document_main_values, { limit: Number.MAX_SAFE_INTEGER })
        return new Map(rows.map(row => [row.document_id, row]))
    }

    /** Получает основные значения документа периода */
    async fetchPeriodDocumentMainValues(documentId: string) {
        return this._findOneOrNull<PeriodDocumentMainValuesDBData>({
            selector: {
                type: UserDBDataType.document_main_values,
                document_id: documentId
            }
        })
    }

    /** Два устройства при первом открытии должны создать один и тот же документ. */
    async initPulseParameters(documentId: string, values: PeriodDocumentMainValuesData) {
        const id = 'pulse_params:' + documentId
        try {
            await this.db.put({ _id: id, type: UserDBDataType.document_main_values, document_id: documentId, ...values })
        } catch (error) {
            if ((error as { status?: number }).status !== 409) throw error
        }
        return this.db.get<PeriodDocumentMainValuesDBData>(id)
    }

    /** Получает все периоды бюджетирования в порядке следования */
    async fetchBudgetPeriods() {
        // Сортировка в памяти: pouchdb-find требует готового индекса,
        // а порядок периодов — предметное правило приложения, а не запроса.
        const docs = await this._findByType<BudgetPeriodDBData>(UserDBDataType.budget_period, { limit: Number.MAX_SAFE_INTEGER })
        return sortBudgetPeriods(docs)
    }

    async pulseImpact(change: AllocationPeriod | null, id: string) {
        const [before, docs] = await Promise.all([this.fetchBudgetPeriods(), this.fetchPeriodDocuments()])
        const affected = docs.find(p => p.datesId === id || p.allocation?.periodId === id)
        if (!change && affected) throw new Error('Сначала отвяжите период в Пульсе «' + affected.name + '».')
        const after: AllocationPeriod[] = before.filter(b => b._id !== id)
        if (change) after.push(change)
        const created = change && !before.some(b => b._id === id) ? change : undefined
        const plan = planPulseChange(docs, after, created)
        if (plan.error) throw new Error(plan.error)
        const moved = docs.flatMap(d => {
            const old = resolvePulse(d, before).period
            const updated = resolvePulse(d, after).period
            return old.from_date === updated.from_date && old.to_date === updated.to_date ? [] : [{ old, updated }]
        })
        return { moved, next: plan.next }
    }

    async createBudgetPeriod(data: BudgetPeriodData, id: string) {
        const now = new Date().toISOString()
        const doc = { ...data, _id: id, type: UserDBDataType.budget_period, created_at: now, updated_at: now }
        const { next } = await this.pulseImpact(doc, id)
        const result = await this.db.put(doc)
        try {
            for (const pulse of next) await this._createAuditTypeDocument(UserDBDataType.document, pulse)
        } catch {
            throw new Error('Распределения сохранены. Проверьте в Пульсе, какие периоды не удалось создать.')
        }
        return result
    }

    /** Сохраняет существующий период бюджетирования */
    async saveBudgetPeriod(doc: BudgetPeriodDBData) {
        return this.db.put({
            ...doc,
            updated_at: new Date().toISOString(),
        })
    }

    /** Удаляет период бюджетирования */
    async removeBudgetPeriod(documentId: string) {
        await this.pulseImpact(null, documentId)
        return this.removeDocumentById(documentId)
    }

    /** Получает настройки бюджетирования */
    async fetchBudgetSettings() {
        return this.getByIdOrNull<BudgetSettingsDBData>('budget_settings')
    }

    /** Сохраняет настройки бюджетирования */
    async saveBudgetSettings(doc: BudgetSettingsDBData) {
        return this.db.put({
            ...doc,
            updated_at: new Date().toISOString(),
        })
    }

    /** Создаёт настройки бюджетирования по умолчанию */
    async createBudgetSettings(data: BudgetSettingsData = { savingsAccounts: [] }) {
        const now = new Date().toISOString()
        return this.db.put({
            _id: 'budget_settings',
            type: UserDBDataType.budget_settings,
            ...data,
            created_at: now,
            updated_at: now,
        })
    }

    /** Получает шаблон статей */
    async fetchBudgetTemplate() {
        return this.getByIdOrNull<BudgetTemplateDBData>('budget_template')
    }

    /** Сохраняет шаблон статей */
    async saveBudgetTemplate(doc: BudgetTemplateDBData) {
        return this.db.put({
            ...doc,
            updated_at: new Date().toISOString(),
        })
    }

    /** Создаёт шаблон статей */
    async createBudgetTemplate(categories: BudgetCategoryDefinition[]) {
        const now = new Date().toISOString()
        return this.db.put({
            _id: 'budget_template',
            type: UserDBDataType.budget_template,
            categories,
            created_at: now,
            updated_at: now,
        })
    }

    async loadExpenseAccounts(): Promise<ExpenseAccountsDBData> {
        const id = UserDBDataType.expense_accounts
        const doc = await this.getByIdOrNull<ExpenseAccountsDBData>(id)
        if (doc) return doc
        // Сохраняем ID уже разобранных операций локального прототипа.
        const old = await this.getByIdOrNull<{ pockets?: ExpenseAccount[] }>('spending_settings')
        const accounts = (old?.pockets ?? []).map((a, i) => ({
            ...a, color: a.color ?? accountColors[i % accountColors.length]!,
        }))
        const now = new Date().toISOString()
        try {
            await this.db.put({ _id: id, type: id, accounts, created_at: now, updated_at: now })
        } catch (error) {
            if ((error as { status?: number }).status !== 409) throw error
        }
        return this.db.get<ExpenseAccountsDBData>(id)
    }

    async accountRemovalBlocker(id: string) {
        // Проверяем всю историю, включая оставшиеся после удаления периода факты
        // и альтернативные версии документов, ещё не выбранные при синхронизации.
        const { rows } = await this.db.allDocs<ExpenseAccountReference>({ include_docs: true, conflicts: true })
        const docs = rows.flatMap(row => row.doc ? [row.doc] : [])
        if (docs.some(doc => doc._id === 'expense_accounts' && doc._conflicts?.length))
            return 'Сначала разрешите конфликт версий списка счетов.'
        const versions = await Promise.all(docs.flatMap(doc =>
            (doc._conflicts ?? []).map(rev => this.db.get<ExpenseAccountReference>(doc._id, { rev }))))
        if (expenseAccountInUse(id, [...docs, ...versions]))
            return 'У счёта есть связанные записи в Пульсе или Тратах. Счёт останется в архиве.'
        return ''
    }

    async saveExpenseAccounts(doc: ExpenseAccountsDBData) {
        return this.db.put({ ...doc, updated_at: new Date().toISOString() })
    }

    /** Получает настройки раздела «Траты» */
    async fetchSpendingSettings() {
        const doc = await this.getByIdOrNull<SpendingSettingsDBData & {
            selectedPocketIds?: string[], pockets?: unknown[]
        }>('spending_settings')
        if (!doc) return null
        const { selectedPocketIds, pockets, ...settings } = doc
        return { ...settings, selectedAccountIds: settings.selectedAccountIds ?? selectedPocketIds }
    }

    /** Сохраняет настройки раздела «Траты» */
    async saveSpendingSettings(doc: SpendingSettingsDBData) {
        return this.db.put({
            ...doc,
            updated_at: new Date().toISOString(),
        })
    }

    /** Создаёт настройки раздела «Траты» */
    async createSpendingSettings(data: SpendingSettingsData) {
        const now = new Date().toISOString()
        return this.db.put({
            _id: 'spending_settings',
            type: UserDBDataType.spending_settings,
            ...data,
            created_at: now,
            updated_at: now,
        })
    }

    /** Получает все операции раздела «Траты» */
    async fetchSpendingTransactions() {
        // allDocs, а не find: pouchdb-find по умолчанию ограничивает выборку 25 документами.
        const result = await this.db.allDocs({
            include_docs: true,
            startkey: 'spending_tx:',
            endkey: 'spending_tx:\uffff',
        })
        return result.rows
            .map(row => row.doc)
            .filter((doc): doc is SpendingTransactionDBData =>
                !!doc
                && !(doc as { _deleted?: boolean })._deleted
                && (doc as { type?: string }).type === UserDBDataType.spending_transaction)
            .map(doc => {
                for (const part of doc.parts ?? doc.decision?.parts ?? []) {
                    if ('pocketId' in part && typeof part.pocketId === 'string') {
                        part.accountId ??= part.pocketId
                        delete part.pocketId
                    }
                }
                return doc
            })
    }

    /** Создаёт операцию раздела «Траты» */
    async createSpendingTransaction(data: SpendingTransactionData) {
        const now = new Date().toISOString()
        return this.db.put({
            _id: createSpendingTransactionDocId(data.id),
            type: UserDBDataType.spending_transaction,
            ...data,
            created_at: now,
            updated_at: now,
        })
    }

    /** Сохраняет решение или исходные данные существующей операции */
    async saveSpendingTransaction(doc: SpendingTransactionDBData) {
        return this.db.put({
            ...doc,
            updated_at: new Date().toISOString(),
        })
    }

    /** Удаляет операцию раздела «Траты» */
    async removeSpendingTransaction(doc: SpendingTransactionDBData) {
        return this.db.remove(doc)
    }
}
