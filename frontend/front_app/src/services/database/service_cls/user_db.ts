import { accountColors, type ExpenseAccount } from 'src/domain/accounts'
import { ExpenseAccountsDBData, BudgetPeriodDBData, BudgetSettingsDBData, BudgetTemplateDBData, PeriodDocumentCalendarFactValuesData, PeriodDocumentCalendarFactValuesDBData, PeriodDocumentDBData, PeriodDocumentFormData, PeriodDocumentMainValuesData, PeriodDocumentMainValuesDBData, SpendingSettingsDBData, SpendingTransactionDBData, UserDBDataType } from 'src/models/database'
import type { BudgetCategoryDefinition, BudgetPeriodData, BudgetSettingsData } from 'src/domain/budget/types'
import type { SpendingSettingsData, SpendingTransactionData } from 'src/domain/spending/types'
import { sortBudgetPeriods } from 'src/domain/budget/periods'
import { createBudgetId } from 'src/domain/budget/defaults'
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

    /** Создаёт новый документ периода */
    async createPeriodDocument(from: PeriodDocumentFormData) {
        return this._createAuditTypeDocument(UserDBDataType.document, from)
    }

    /** Обновляет название и границы существующего документа периода */
    async updatePeriodDocument(document: PeriodDocumentDBData, data: PeriodDocumentFormData) {
        return this.db.put({
            ...document,
            ...data,
            updated_at: new Date().toISOString(),
        })
    }

    /** Получает все документы периода */
    async fetchPeriodDocuments() {
        return this._findByType<PeriodDocumentDBData>(
            UserDBDataType.document,
            { sort: ['type', 'created_at'] }
        )
    }

    /** Удаляет документ периода и связанные документы */
    async removePeriodDocument(documentId: string) {
        return this.removeDocumentById(documentId).then(() => {  // Удаляем документ периода
            return this._removeDocumentsByFind({  // Удаляем связанные документы
                selector: {
                    document_id: documentId
                }
            })
        })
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

    /** Устанавливает (создаёт или обновляет) основные значения документа периода */
    async setPeriodDocumentMainValues(documentId: string, values: PeriodDocumentMainValuesData) {
        return this.fetchPeriodDocumentMainValues(documentId).then(doc => {
            return this._createOrUpdateTypeDocument(doc, UserDBDataType.document_main_values, {
                document_id: documentId,
                ...values,
            } as PeriodDocumentMainValuesData & { document_id: string })
        })
    }

    /** Получает значения фактов календаря документа периода */
    async fetchPeriodDocumentCalendarFactValues(documentId: string) {
        return this._findOneOrNull<PeriodDocumentCalendarFactValuesDBData>({
            selector: {
                type: UserDBDataType.document_calendar_fact_values,
                document_id: documentId
            }
        })
    }

    /** Устанавливает (создаёт или обновляет) значения фактов календаря документа периода */
    async setPeriodDocumentCalendarFactValues(documentId: string, values: PeriodDocumentCalendarFactValuesData) {
        return this.fetchPeriodDocumentCalendarFactValues(documentId).then(doc => {
            return this._createOrUpdateTypeDocument(doc, UserDBDataType.document_calendar_fact_values, {
                document_id: documentId,
                ...values,
            } as PeriodDocumentCalendarFactValuesData & { document_id: string })
        })
    }

    /** Получает все периоды бюджетирования в порядке следования */
    async fetchBudgetPeriods() {
        // Сортировка в памяти: pouchdb-find требует готового индекса,
        // а порядок периодов — предметное правило приложения, а не запроса.
        const docs = await this._findByType<BudgetPeriodDBData>(UserDBDataType.budget_period)
        return sortBudgetPeriods(docs)
    }

    /** Создаёт новый финансовый период бюджетирования */
    async createBudgetPeriod(data: BudgetPeriodData) {
        const now = new Date().toISOString()
        return this.db.put({
            _id: `budget_period:${createBudgetId()}`,
            type: UserDBDataType.budget_period,
            ...data,
            created_at: now,
            updated_at: now,
        })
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
                for (const part of doc.decision.parts ?? []) {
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
    async removeSpendingTransaction(documentId: string) {
        return this.removeDocumentById(documentId)
    }
}
