import type { PulsePeriod } from 'src/domain/pulseFacts'
import type { PulseAdjustmentData, PulseScenarioData, PulseScenarioStateData } from 'src/domain/pulseScenarios'
import type { ExpenseAccount } from 'src/domain/accounts'
import { PeriodDocInitDataFieldsMap } from "./period_doc"
import type { BudgetPeriodData, BudgetSettingsData, BudgetTemplateData } from "src/domain/budget/types"
import type { SpendingSettingsData, SpendingTransactionData } from "src/domain/spending/types"

export type DatabaseTypeDocumentBaseData<T extends string = string, D extends object = object> = D & PouchDB.Core.ExistingDocument<{
    /** Базовый тип документа с типом */

    type: T,
}>

export type DatabaseTypeDocumentAuditData<T extends string = string, D extends object = object> = DatabaseTypeDocumentBaseData<T, D> & {
    /** Базовый тип документа с типом и датами создания и обновления */

    created_at: string,
    updated_at: string
}

export const UserDBDataType = {  /** Типы данных для БД пользователя */
    document: 'document',  // Документ периода
    document_main_values: 'document_main_values',  // Основные значения документа периода
    pulse_fact: 'pulse_fact',
    pulse_adjustment: 'pulse_adjustment',
    pulse_scenario: 'pulse_scenario',
    pulse_scenario_state: 'pulse_scenario_state',
    budget_period: 'budget_period',  // Финансовый период бюджетирования
    budget_settings: 'budget_settings',  // Настройки бюджетирования (сберегательные счета)
    budget_template: 'budget_template',  // Шаблон статей для новых периодов
    expense_accounts: 'expense_accounts',
    spending_settings: 'spending_settings',  // Настройки раздела «Траты»
    spending_transaction: 'spending_transaction',  // Банковское движение и решение в «Тратах»
} as const

export type UserDBDataType = typeof UserDBDataType[keyof typeof UserDBDataType]

/** Базовый тип данных для БД пользователя */
export type UserDBBaseData<D extends object = object> = DatabaseTypeDocumentBaseData<UserDBDataType, D>

/** Базовый тип данных для БД пользователя с датами создания и обновления */
export type UserDBAuditData<D extends object = object> = DatabaseTypeDocumentAuditData<UserDBDataType, D>

/** Базовый тип данных для связи с документом периода */
export type BasePeriodDocumentRelationDocument<D extends object = object> = UserDBBaseData<D> & {
    document_id: string,
}

/** Форма данных документа периода (создание) */
export type PeriodDocumentFormData = Omit<PulsePeriod, '_id'>

// Данные документа периода (из БД)
export type PeriodDocumentDBData = UserDBAuditData<PeriodDocumentFormData>

/** Основные значения для инициализации документа периода */
export type PeriodDocumentMainValuesData = Record<Extract<PeriodDocInitDataFieldsMap, 'total_budget' | 'weekend_plan'>, number> & {

}

export type PeriodDocumentMainValuesDBData = BasePeriodDocumentRelationDocument<PeriodDocumentMainValuesData>

/** Финансовый период бюджетирования: приходы, статьи и сбережения */
export type BudgetPeriodDBData = UserDBAuditData<BudgetPeriodData>

/** Настройки бюджетирования — один документ на пользователя */
export type BudgetSettingsDBData = UserDBAuditData<BudgetSettingsData>

/** Шаблон статей — один документ на пользователя */
export type BudgetTemplateDBData = UserDBAuditData<BudgetTemplateData>

/** Настройки раздела «Траты» — один документ на пользователя */
export type SpendingSettingsDBData = UserDBAuditData<SpendingSettingsData>

/** Операция раздела «Траты»: банковское движение и решение */
export type SpendingTransactionDBData = UserDBAuditData<SpendingTransactionData>

export type ExpenseAccountsDBData = UserDBAuditData<{ accounts: ExpenseAccount[] }>

/** Поправка конкретного Пульса: перенос, ручная правка или сверка остатка. */
export type PulseAdjustmentDBData = UserDBAuditData<PulseAdjustmentData>

/** Сохранённый сценарий периода: лимит, части и резервы. */
export type PulseScenarioDBData = UserDBAuditData<PulseScenarioData>

/** Выбранный основной сценарий периода (один документ на период). */
export type PulseScenarioStateDBData = UserDBAuditData<PulseScenarioStateData>
