import { extendRef, watchIgnorable } from "@vueuse/core"
import { ref, shallowRef } from "vue"
import type { InstanceOfDBWithRemoteSync } from "../service_cls/mixins.ts"
import { omitObject, pickObject } from "../../../utils/js-utils.ts"



/** Поля метаданных, исключаемые из основных значений */
const DEFAULT_METADATA_FIELDS = ['_id', '_rev'] as const satisfies readonly (keyof PouchDB.Core.ExistingDocument<object>)[]
type MetadataFields<A extends readonly string[] = readonly []> = [...typeof DEFAULT_METADATA_FIELDS, ...A][number]
type ObjectWithoutMetadataFields<T extends object, A extends readonly string[] = readonly []> = Omit<T, MetadataFields<A>>
type ObjectMetadataFields<T extends object, A extends readonly string[] = readonly []> = Pick<T, Extract<keyof T, MetadataFields<A>>>

export type UseDatabaseDocumentRefOptions<T extends object, A extends readonly string[] = readonly []> = {
    initFn: () => Promise<T>,  /** Колбек инициализации значений из БД (должен вернуть объект сохранённого в БД документа) */
    saveFn: (val: T) => Promise<PouchDB.Core.Response>,  /** Колбек сохранения значений в БД (должен вернуть ответ от БД для обновления ревизии) */
    autoSaveToDB?: boolean,  /** Привязывать ли вотчер слежения за изменениями основных значений к сохранению в БД (Def: true) */
    additionalMetadataFields?: A  /** Дополнительные поля метаданных, исключаемые из основных значений (Def: []) */
    bindToRemote?: InstanceOfDBWithRemoteSync | undefined
    saveDebounceMs?: number  /** Объединять частые изменения в одну запись (Def: без задержки) */
}

const UseDatabaseDocumentRefDefaultOptions: Partial<UseDatabaseDocumentRefOptions<object, readonly []>> = {
    autoSaveToDB: true,
} as const

type ValuesWatcherCallback<T extends object, A extends readonly string[] = readonly []> = (values: ObjectWithoutMetadataFields<T, A>) => Promise<void>

export type DatabaseDocumentRef<T extends object, A extends readonly string[] = readonly []> = {
    value: ObjectWithoutMetadataFields<T, A>
    initFromDB: () => Promise<void>
    saveToDB: () => Promise<void>
    /** Немедленно записать накопленные изменения, не дожидаясь debounce */
    flush: () => Promise<void>
    ignoreValuesUpdates: (updater: () => void) => void
    bindValuesWatcher: (callback: ValuesWatcherCallback<T, A>) => void
    unbindValuesWatcher: (callback: ValuesWatcherCallback<T, A>) => void
}

export const useDatabaseDocumentRef = <T extends object, A extends readonly string[] = readonly []>(options: UseDatabaseDocumentRefOptions<T, A>): DatabaseDocumentRef<T, A> => {
    options = { ...UseDatabaseDocumentRefDefaultOptions, ...options } as UseDatabaseDocumentRefOptions<T, A>
    const metadataFields = [...DEFAULT_METADATA_FIELDS, ...(options.additionalMetadataFields || [])] as const

    const valueRef = ref<ObjectWithoutMetadataFields<T, A>>({} as ObjectWithoutMetadataFields<T, A>)
    const metadata = shallowRef<ObjectMetadataFields<T, A>>({} as ObjectMetadataFields<T, A>)

    // Работа с коллбэками слежения за изменениями значений (привязываются снаружи после инициализации)
    const valuesWatchers: ValuesWatcherCallback<T, A>[] = []
    const bindValuesWatcher = (callback: ValuesWatcherCallback<T, A>) => {
        if (valuesWatchers.includes(callback)) return  // Если коллбэк уже привязан, то не привязываем его снова
        valuesWatchers.push(callback)
    }

    const unbindValuesWatcher = (callback: ValuesWatcherCallback<T, A>) => {
        const index = valuesWatchers.indexOf(callback)
        if (index === -1) {
            console.warn('Values watcher not found:', callback)
            return
        }
        valuesWatchers.splice(index, 1)
    }

    const callValuesWatchers = async () => {
        for (const watcher of valuesWatchers) {
            try {
                await watcher(valueRef.value)
            } catch (error) {
                console.error('Error calling values watcher:', error)
            }
        }
    }

    /** Вотчер слежения за изменениями основных значений (инициализируется при bindSaveToDBWatcher = true) */
    const { ignoreUpdates: ignoreValuesUpdate } = watchIgnorable(
        valueRef,
        async () => {
            if (options.autoSaveToDB) await saveToDB()
            await callValuesWatchers()
        },
        { deep: true }
    )

    const updateFromDocValues = (values: T) => {
        /** Обновляет значения из документа  */

        lastSaveError = undefined
        ignoreValuesUpdate(() => {
            valueRef.value = omitObject(values, ...metadataFields as any) as ObjectWithoutMetadataFields<T, A>
        })

        metadata.value = pickObject(values, ...metadataFields as any) as ObjectMetadataFields<T, A>
        baseValues = cloneValue(valueRef.value)
    }

    const initFromDB = async () => {
        const values = await options.initFn()  // Вызываем колбек инициализации значений из БД

        updateFromDocValues(values)

        if (options.bindToRemote) {
            /** Привязываем коллбэк на изменение документа в удалённой БД (pull) */
            options.bindToRemote.addRemoteDBChangeListener(metadata.value._id, async (doc) => {
                // Несохранённые правки пройдут через проверку ревизии при записи.
                if (saving || changedKeys(baseValues, valueRef.value).length) return
                updateFromDocValues(doc as T)  // Обновляем значения для ref-ов (в БД уже сохранены новые значения)
                // Вызываем коллбэк на изменение значений (если привязан)
                await callValuesWatchers()
            })
        }
    }

    /** Сохранения одного документа идут строго по очереди: иначе быстрые правки
     *  двух полей используют одну и ту же _rev и одна из них теряется с 409. */
    let saving = false
    let saveChain: Promise<void> = Promise.resolve()
    let lastSaveError: unknown
    /** Последнее состояние, согласованное с БД: основа для безопасного слияния. */
    let baseValues: ObjectWithoutMetadataFields<T, A> = {} as ObjectWithoutMetadataFields<T, A>

    const cloneValue = <V>(value: V): V => JSON.parse(JSON.stringify(value ?? null)) as V
    const sameValue = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
    const changedKeys = (
        before: Record<string, unknown>,
        after: Record<string, unknown>,
    ): string[] => {
        const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])
        return [...keys].filter(key => !sameValue(before[key], after[key]))
    }

    const saveOnce = async () => {
        const snapshot = cloneValue(valueRef.value)
        saving = true
        try {
            const response = await options.saveFn({ ...snapshot, ...metadata.value } as T)
            metadata.value._rev = response.rev
            baseValues = snapshot
            lastSaveError = undefined
        } finally {
            saving = false
        }
    }

    const saveNow = () => {
        saveChain = saveChain.then(async () => {
            try {
                await saveOnce()
            } catch (error) {
                if ((error as { status?: number } | null)?.status !== 409) throw error

                // Конфликт ревизий: нельзя молча перезаписывать чужие изменения.
                // Если локально и на сервере изменены разные поля верхнего уровня,
                // переносим только локальные изменения на свежую ревизию. Если те же
                // поля — останавливаемся и сообщаем о конфликте.
                const fresh = await options.initFn()
                const freshValues = omitObject(fresh, ...metadataFields as any) as ObjectWithoutMetadataFields<T, A>
                const serverChanged = changedKeys(baseValues as Record<string, unknown>, freshValues as Record<string, unknown>)
                const localChanged = changedKeys(baseValues as Record<string, unknown>, valueRef.value as Record<string, unknown>)
                const overlapping = localChanged.filter(key => serverChanged.includes(key))
                if (overlapping.length) {
                    const conflict = {
                        status: 409,
                        code: 'conflict',
                        message: 'Документ изменён другим клиентом. Перезагрузите изменения перед повторным редактированием.',
                        details: { fields: overlapping },
                    }
                    lastSaveError = conflict
                    console.error('Document save conflict:', metadata.value._id, overlapping)
                    throw conflict
                }
                const merged = { ...freshValues } as Record<string, unknown>
                for (const key of localChanged) {
                    const value = (valueRef.value as Record<string, unknown>)[key]
                    if (value === undefined) delete merged[key]
                    else merged[key] = cloneValue(value)
                }
                baseValues = cloneValue(freshValues)
                ignoreValuesUpdate(() => {
                    valueRef.value = merged as ObjectWithoutMetadataFields<T, A>
                })
                metadata.value = pickObject(fresh, ...metadataFields as any) as ObjectMetadataFields<T, A>
                await saveOnce()
            }
        }).catch((error) => {
            lastSaveError = error
            console.error('Error saving document to DB:', error)
        })

        return saveChain
    }

    let saveTimer: ReturnType<typeof setTimeout> | undefined
    let pendingSaveResolvers: Array<() => void> = []

    const saveToDB = () => {
        if (!options.saveDebounceMs) return saveNow()

        return new Promise<void>((resolve) => {
            pendingSaveResolvers.push(resolve)
            if (saveTimer) clearTimeout(saveTimer)
            saveTimer = setTimeout(async () => {
                saveTimer = undefined
                await saveNow()
                const resolvers = pendingSaveResolvers
                pendingSaveResolvers = []
                resolvers.forEach(callback => callback())
            }, options.saveDebounceMs)
        })
    }

    /** Сбрасывает отложенную запись сразу: используется при уходе со страницы и
     *  в операциях, где важно сохранить один документ раньше другого. */
    const flush = async () => {
        if (saveTimer) {
            clearTimeout(saveTimer)
            saveTimer = undefined
            const resolvers = pendingSaveResolvers
            pendingSaveResolvers = []
            try {
                await saveNow()
            } finally {
                resolvers.forEach(callback => callback())
            }
        } else {
            await saveChain
        }

        if (lastSaveError) throw lastSaveError
    }

    return extendRef(valueRef, {
        initFromDB,
        saveToDB,
        flush,
        ignoreValuesUpdates: ignoreValuesUpdate,
        bindValuesWatcher,
        unbindValuesWatcher,
    }) as any as DatabaseDocumentRef<T, A>
}
