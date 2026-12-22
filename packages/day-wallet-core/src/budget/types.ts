/**
 * Модель бюджетирования Day Wallet.
 *
 * Финансовый период объединяет приходы. Распределение принадлежит приходу:
 * для каждого прихода пользователь решает, сколько направить по статьям.
 * Статьи и подстатьи — пользовательские направления, а не банковские операции.
 */

/** Общая часть подстатьи: и в каталоге, и в периоде. */
export type BudgetSubcategoryBase = {
    id: string
    name: string
    /** Если задан, распределения по подстатье пополняют этот сберегательный счёт */
    savingsAccountId?: string | undefined
}

/** Общая часть статьи: и в каталоге, и в периоде. */
export type BudgetCategoryBase = {
    id: string
    name: string
    /** Если задан, распределения по статье пополняют этот сберегательный счёт */
    savingsAccountId?: string | undefined
}

/** Структурная статья с детьми: используется общими функциями дерева. */
export type BudgetCategoryLike = BudgetCategoryBase & {
    children: BudgetSubcategoryBase[]
}

/** Постоянная подстатья в каталоге. */
export type BudgetSubcategoryDefinition = BudgetSubcategoryBase & {
    archived?: boolean
}

/** Постоянная статья в каталоге. */
export type BudgetCategoryDefinition = BudgetCategoryBase & {
    archived?: boolean
    /** Предлагать ли статью по умолчанию при создании нового периода */
    inDefault?: boolean
    children: BudgetSubcategoryDefinition[]
}

/** Подстатья внутри конкретного периода. */
export type BudgetSubcategory = BudgetSubcategoryBase & {
    /** Определение в каталоге, из которого создана эта подстатья */
    originId?: string | undefined
}

/** Статья внутри конкретного периода. Живёт самостоятельно, даже если связана с каталогом. */
export type BudgetCategory = BudgetCategoryBase & {
    /** Определение в каталоге, из которого создана эта статья */
    originId?: string | undefined
    children: BudgetSubcategory[]
}

export type BudgetCategoryNode = BudgetCategory | BudgetCategoryDefinition
export type BudgetSubcategoryNode = BudgetSubcategory | BudgetSubcategoryDefinition

export type RowLabel = {
    id: string
    name: string
    color: string
    style: 'amount' | 'dot' | 'row'
}

export type BudgetIncome = {
    comments?: Record<string, string>
    labelIds?: Record<string, string>
    id: string
    name: string
    amount: number
    /** Суммы по листовым статьям: id статьи или подстатьи → рубли */
    allocations: Record<string, number>
}

export type BudgetPeriodData = {
    label: string
    /** Первый день периода. Формат YYYY-MM-DD */
    date: string
    /** Включительно. Пока есть следующий период, его начало определяет границу. */
    plannedEndDate?: string
    /** Устаревший порядковый номер; нужен только для чтения старых документов */
    seq?: number
    incomes: BudgetIncome[]
    categories: BudgetCategory[]
    /** Корректировки сбережений со знаком: accountId → рубли */
    savingsDeltas: Record<string, number>
    notes: string
}

export type SavingsPlacement = {
    id: string
    name: string
    rate?: number
}

/** Текущая сумма конкретного счёта в размещении. */
export type SavingsHolding = {
    id: string
    accountId: string
    placementId: string
    amount: number
}

export type SavingsBook = {
    placements: SavingsPlacement[]
    holdings: SavingsHolding[]
}

export type BudgetSavingsAccount = {
    id: string
    name: string
    /** Остаток на момент начала учёта в приложении */
    initialBalance: number
    createdAt: string
}

/** Токены цветов чипов периода; значения не зависят от темы оформления. */
export type BudgetChipColor =
    | 'gray'
    | 'green'
    | 'teal'
    | 'blue'
    | 'violet'
    | 'amber'
    | 'rose'
    | 'cyan'

export type BudgetPeriodChipKind = 'savingsAccount' | 'category'

/** Настраиваемый чип в шапке периода. */
export type BudgetPeriodChip = {
    id: string
    kind: BudgetPeriodChipKind
    /** id сберегательного счёта или определения каталога */
    targetId: string
    color: BudgetChipColor
}

/** Цвета служебных чипов шапки периода. */
export type BudgetPeriodChipColors = {
    income?: BudgetChipColor
    unallocated?: BudgetChipColor
}

/** Что показывает колонка сводки. */
export type BudgetSummaryColumnKind =
    | 'income'
    | 'allocated'
    | 'free'
    | 'category'
    | 'savingsAllocated'
    | 'savingsDelta'
    | 'savingsFlow'
    | 'savingsBalance'

export type BudgetSummaryColumnDisplay = 'amount' | 'percent' | 'both'

/**
 * Настраиваемая колонка сводки. Периоды идут строками, а колонка привязывается
 * к служебному показателю, постоянной статье/подстатье или сберегательному счёту.
 */
export type BudgetSummaryColumn = {
    hidden?: boolean
    id: string
    kind: BudgetSummaryColumnKind
    /** id определения каталога или сберегательного счёта */
    targetId?: string
    /** Пользовательское название вместо названия источника */
    label?: string
    /** Сумма или доля от дохода периода */
    display?: BudgetSummaryColumnDisplay
}

export type BudgetSummaryRuleId = 'compact' | 'savings' | 'articles'

/** Пользовательские порядок и вывод для готового вида-правила. */
export type BudgetSummaryRuleOverride = {
    hidden?: string[]
    order?: string[]
    display?: Record<string, BudgetSummaryColumnDisplay>
}

/** Ручной вид сводки: сохранённый снимок конкретных колонок. */
export type BudgetSummaryView = {
    id: string
    name: string
    columns: BudgetSummaryColumn[]
    createdAt: string
    updatedAt: string
}

export type BudgetSettingsData = {
    cycleStartDay?: number
    rowLabels?: RowLabel[]
    savingsAccounts: BudgetSavingsAccount[]
    savingsBook?: SavingsBook
    /** Старые записи с названием и ставкой в каждой строке. */
    savingsPlacements?: Array<Omit<SavingsHolding, 'placementId'> & { location: string, rate?: number }>
    showSavingsDifference?: boolean
    showSavingsInitialBalance?: boolean
    /** Показывать долю статьи от дохода текущего прихода */
    showCategoryPercents?: boolean
    /** Показывать долю подстатьи от дохода текущего прихода */
    showSubcategoryPercents?: boolean
    /** Настраиваемые чипы в шапке периода (до трёх) */
    periodChips?: BudgetPeriodChip[]
    /** Единый порядок служебных и пользовательских чипов */
    periodChipOrder?: string[]
    /** Цвета служебных чипов «Доход» и «Не распределено» */
    periodChipColors?: BudgetPeriodChipColors
    /** Настраиваемые колонки сводки; отсутствие означает набор по умолчанию */
    summaryColumns?: BudgetSummaryColumn[]
    /** Выбранный вид сводки: working, rule:<id> или view:<id> */
    summaryViewId?: string
    /** Сохранённые ручные виды сводки */
    summaryViews?: BudgetSummaryView[]
    /** Порядок и вывод для готовых видов-правил */
    summaryViewOverrides?: Partial<Record<BudgetSummaryRuleId, BudgetSummaryRuleOverride>>
}

export type BudgetTemplateData = {
    categories: BudgetCategoryDefinition[]
}

/** Лист дерева статей — то, по чему вводится сумма */
export type BudgetLeaf = {
    id: string
    name: string
    categoryId: string
    categoryName: string
    subcategoryId?: string | undefined
    savingsAccountId?: string | undefined
}
