import { onMounted, ref, watch, type Ref } from 'vue'

const PREFIX = 'day-wallet:budget:v1'

export const budgetStateKey = (...parts: string[]) => [PREFIX, ...parts].join(':')

/** Ключ прежней версии: сохраняем уже накопленное состояние пользователя. */
export const legacyPeriodCollapsedKey = (periodId: string) =>
    `day-wallet:budget-collapsed:${periodId}`

export const legacyIncomeShowEmptyKey = (incomeId: string) =>
    `day-wallet:budget-show-empty:${incomeId}`

const readStorage = (key: string): string | null => {
    try { return localStorage.getItem(key) } catch { return null }
}

const writeStorage = (key: string, value: string) => {
    try { localStorage.setItem(key, value) } catch { /* приватный режим */ }
}

type PersistentStateOptions<T> = {
    key: () => string,
    fallbackKey?: () => string,
    defaultValue: () => T,
    parse: (raw: string) => T | undefined,
    serialize: (value: T) => string,
}

export type PersistentState<T> = {
    state: Ref<T>,
    stored: Ref<boolean>,
    /** Вернуть значение по умолчанию, если пользователь ещё не менял состояние. */
    resetIfUnset: () => void,
}

/** Единый механизм состояния страницы бюджета: период, приход, вкладки. */
export const usePersistentState = <T>(options: PersistentStateOptions<T>): PersistentState<T> => {
    const state = ref(options.defaultValue()) as Ref<T>
    const stored = ref(false)
    let skipWrite = false

    const read = () => {
        const key = options.key()
        const raw = readStorage(key)
            ?? (options.fallbackKey ? readStorage(options.fallbackKey()) : null)
        const parsed = raw === null ? undefined : options.parse(raw)
        if (parsed === undefined) {
            state.value = options.defaultValue()
            stored.value = false
            return
        }
        state.value = parsed
        stored.value = true
    }

    onMounted(read)

    watch(state, value => {
        if (skipWrite) return
        stored.value = true
        writeStorage(options.key(), options.serialize(value))
    })

    const resetIfUnset = () => {
        if (stored.value) return
        skipWrite = true
        state.value = options.defaultValue()
        skipWrite = false
    }

    return { state, stored, resetIfUnset }
}

export const usePersistentBoolean = (options: {
    key: () => string,
    fallbackKey?: () => string,
    defaultValue: () => boolean,
}) => usePersistentState<boolean>({
    ...options,
    parse: raw => raw === '1' ? true : raw === '0' ? false : undefined,
    serialize: value => value ? '1' : '0',
})

export const usePersistentString = <T extends string>(options: {
    key: () => string,
    defaultValue: () => T,
    values: readonly T[],
}) => usePersistentState<T>({
    ...options,
    parse: raw => options.values.includes(raw as T) ? raw as T : undefined,
    serialize: value => value,
})
