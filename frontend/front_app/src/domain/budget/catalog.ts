import { createBudgetId } from './defaults.ts'
import type {
    BudgetCategory,
    BudgetCategoryDefinition,
    BudgetPeriodData,
    BudgetSubcategory,
    BudgetSubcategoryDefinition,
} from './types'

export type DefinitionLookup = {
    definition: BudgetCategoryDefinition | BudgetSubcategoryDefinition
    parent?: BudgetCategoryDefinition
}

export const findRootDefinition = (
    definitions: BudgetCategoryDefinition[],
    id: string,
): BudgetCategoryDefinition | undefined => definitions.find(definition => definition.id === id)

export const findDefinitionDeep = (
    definitions: BudgetCategoryDefinition[],
    id: string,
): DefinitionLookup | undefined => {
    for (const definition of definitions) {
        if (definition.id === id) return { definition }
        const child = definition.children.find(item => item.id === id)
        if (child) return { definition: child, parent: definition }
    }
    return undefined
}

/**
 * Какое определение каталога соответствует статье периода.
 * Для старых данных originId нет, но id совпадает с шаблоном — считаем это связью.
 */
export const resolveCategoryDefinition = (
    category: BudgetCategory,
    definitions: BudgetCategoryDefinition[],
): BudgetCategoryDefinition | undefined => {
    if (category.originId) return findRootDefinition(definitions, category.originId)
    return findRootDefinition(definitions, category.id)
}

/** То же для подстатьи: ищем только среди детей связанной статьи каталога. */
export const resolveSubcategoryDefinition = (
    child: BudgetSubcategory,
    parent: BudgetCategory,
    definitions: BudgetCategoryDefinition[],
): BudgetSubcategoryDefinition | undefined => {
    const parentDefinition = resolveCategoryDefinition(parent, definitions)
    if (!parentDefinition) return undefined
    if (child.originId) return parentDefinition.children.find(item => item.id === child.originId)
    return parentDefinition.children.find(item => item.id === child.id)
}

export const collectDefinitionIds = (
    definition: BudgetCategoryDefinition | BudgetSubcategoryDefinition,
): Set<string> => {
    const ids = new Set<string>([definition.id])
    if ('children' in definition) {
        for (const child of definition.children) ids.add(child.id)
    }
    return ids
}

export const periodUsesDefinitionIds = (
    period: BudgetPeriodData,
    definitionIds: Set<string>,
    definitions: BudgetCategoryDefinition[],
): boolean => {
    for (const category of period.categories) {
        const categoryDefinition = resolveCategoryDefinition(category, definitions)
        if (categoryDefinition && definitionIds.has(categoryDefinition.id)) return true

        for (const child of category.children) {
            const childDefinition = resolveSubcategoryDefinition(child, category, definitions)
            if (childDefinition && definitionIds.has(childDefinition.id)) return true
        }
    }
    return false
}

/** Сколько периодов ссылаются на определение или любую его подстатью. */
export const countPeriodsUsingDefinition = (
    periods: BudgetPeriodData[],
    definitionId: string,
    definitions: BudgetCategoryDefinition[],
): number => {
    const found = findDefinitionDeep(definitions, definitionId)
    if (!found) return 0
    const ids = collectDefinitionIds(found.definition)
    return periods.filter(period => periodUsesDefinitionIds(period, ids, definitions)).length
}

/** Есть ли уже эта статья каталога в наборе статей периода. */
export const hasCategoryDefinition = (
    categories: BudgetCategory[],
    definitionId: string,
    definitions: BudgetCategoryDefinition[],
): boolean => categories.some(category =>
    resolveCategoryDefinition(category, definitions)?.id === definitionId,
)

/** Дети определения, которых ещё нет в статье периода: для «добавить из каталога». */
export const missingCatalogChildren = (
    category: BudgetCategory,
    definitions: BudgetCategoryDefinition[],
): BudgetSubcategoryDefinition[] => {
    const parentDefinition = resolveCategoryDefinition(category, definitions)
    if (!parentDefinition) return []

    const present = new Set<string>()
    for (const child of category.children) {
        const definition = resolveSubcategoryDefinition(child, category, definitions)
        if (definition) present.add(definition.id)
    }
    return parentDefinition.children.filter(child =>
        child.archived !== true && !present.has(child.id),
    )
}

const createDefinitionFromSubcategory = (child: BudgetSubcategory): BudgetSubcategoryDefinition => {
    const definition: BudgetSubcategoryDefinition = {
        id: createBudgetId(),
        name: child.name,
        savingsAccountId: child.savingsAccountId,
        archived: false,
    }
    child.originId = definition.id
    return definition
}

const createDefinitionFromPeriod = (
    category: BudgetCategory,
    options: { inDefault: boolean },
): BudgetCategoryDefinition => {
    const definition: BudgetCategoryDefinition = {
        id: createBudgetId(),
        name: category.name,
        savingsAccountId: category.savingsAccountId,
        archived: false,
        inDefault: options.inDefault,
        children: [],
    }
    category.originId = definition.id
    for (const child of category.children) {
        definition.children.push(createDefinitionFromSubcategory(child))
    }
    return definition
}

const sameName = (left: string, right: string) =>
    left.trim().toLowerCase() === right.trim().toLowerCase()

export const findSameNameCategory = (
    category: BudgetCategory,
    definitions: BudgetCategoryDefinition[],
): BudgetCategoryDefinition | undefined => definitions.find(definition =>
    definition.archived !== true && sameName(definition.name, category.name),
)

export const findSameNameChild = (
    child: BudgetSubcategory,
    parentDefinition: BudgetCategoryDefinition,
): BudgetSubcategoryDefinition | undefined => parentDefinition.children.find(item =>
    item.archived !== true && sameName(item.name, child.name),
)

/**
 * Сохраняет статью периода в каталог. Если статья уже связана, добавляет в каталог
 * только её новые локальные подстатьи. Одноимённое определение переиспользуется.
 */
export const promotePeriodCategory = (
    category: BudgetCategory,
    definitions: BudgetCategoryDefinition[],
    options: { reuseSameName?: boolean } = {},
): { definition: BudgetCategoryDefinition, created: boolean } => {
    let definition = resolveCategoryDefinition(category, definitions)
    let created = false

    if (!definition && options.reuseSameName) {
        const candidate = findSameNameCategory(category, definitions)
        if (candidate) {
            definition = candidate
            category.originId = candidate.id
        }
    }

    if (!definition) {
        definition = createDefinitionFromPeriod(category, { inDefault: false })
        definitions.push(definition)
        created = true
    }

    for (const child of category.children) {
        if (resolveSubcategoryDefinition(child, category, definitions)) continue
        if (options.reuseSameName) {
            const sameChild = findSameNameChild(child, definition)
            if (sameChild) {
                child.originId = sameChild.id
                continue
            }
        }
        definition.children.push(createDefinitionFromSubcategory(child))
        created = true
    }

    return { definition, created }
}

/** Сохраняет подстатью периода в каталог; при необходимости сначала сохраняет родителя. */
export const promotePeriodSubcategory = (
    child: BudgetSubcategory,
    parent: BudgetCategory,
    definitions: BudgetCategoryDefinition[],
    options: { reuseSameName?: boolean } = {},
): { definition: BudgetSubcategoryDefinition, created: boolean } => {
    const parentResult = promotePeriodCategory(parent, definitions, options)
    const existing = resolveSubcategoryDefinition(child, parent, definitions)
    if (existing) return { definition: existing, created: parentResult.created }

    if (options.reuseSameName) {
        const sameChild = findSameNameChild(child, parentResult.definition)
        if (sameChild) {
            child.originId = sameChild.id
            return { definition: sameChild, created: parentResult.created }
        }
    }

    const definition = createDefinitionFromSubcategory(child)
    parentResult.definition.children.push(definition)
    return { definition, created: true }
}

export const setDefinitionArchived = (
    definitions: BudgetCategoryDefinition[],
    definitionId: string,
    archived: boolean,
): boolean => {
    const found = findDefinitionDeep(definitions, definitionId)
    if (!found) return false
    found.definition.archived = archived
    return true
}

export const setDefinitionInDefault = (
    definitions: BudgetCategoryDefinition[],
    definitionId: string,
    inDefault: boolean,
): boolean => {
    const definition = findRootDefinition(definitions, definitionId)
    if (!definition) return false
    definition.inDefault = inDefault
    return true
}

export const removeDefinition = (
    definitions: BudgetCategoryDefinition[],
    definitionId: string,
): BudgetCategoryDefinition | BudgetSubcategoryDefinition | undefined => {
    const rootIndex = definitions.findIndex(definition => definition.id === definitionId)
    if (rootIndex !== -1) return definitions.splice(rootIndex, 1)[0]

    for (const definition of definitions) {
        const childIndex = definition.children.findIndex(child => child.id === definitionId)
        if (childIndex !== -1) return definition.children.splice(childIndex, 1)[0]
    }
    return undefined
}
