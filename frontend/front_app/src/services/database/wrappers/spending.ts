import { useDatabaseDocumentRef } from './base'
import app from 'src/services/app'
import type { SpendingSettingsDBData } from 'src/models/database'
import { createDefaultSpendingSettings, normalizeSpendingSettings } from 'src/domain/spending/defaults'

const remoteBinding = () => (app.userDb!.isSyncActive ? app.userDb! : undefined)

/** Настройки «Трат»: статьи, фильтр и режим просмотра. */
export const useSpendingSettingsRef = () => {
    return useDatabaseDocumentRef<SpendingSettingsDBData>({
        initFn: async () => {
            let doc = await app.userDb!.fetchSpendingSettings()
            if (!doc) {
                await app.userDb!.createSpendingSettings(createDefaultSpendingSettings())
                doc = await app.userDb!.fetchSpendingSettings()
            }
            return { ...doc!, ...normalizeSpendingSettings(doc) }
        },
        saveFn: (doc) => app.userDb!.saveSpendingSettings(doc),
        bindToRemote: remoteBinding(),
        saveDebounceMs: 300,
    })
}
