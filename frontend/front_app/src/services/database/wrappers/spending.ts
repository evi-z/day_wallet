import { useDatabaseDocumentRef } from './base'
import app from 'src/services/app'
import type { SpendingSettingsDBData } from 'src/models/database'
import { createDefaultSpendingSettings, normalizeSpendingSettings } from 'src/domain/spending/defaults'

const remoteBinding = () => (app.userDb!.isSyncActive ? app.userDb! : undefined)

/** Настройки «Трат»: карманы, выбранные карманы и режим просмотра. */
export const useSpendingSettingsRef = () => {
    return useDatabaseDocumentRef<SpendingSettingsDBData>({
        initFn: async () => {
            let doc = await app.userDb!.fetchSpendingSettings()
            if (!doc) {
                await app.userDb!.createSpendingSettings(createDefaultSpendingSettings())
                doc = await app.userDb!.fetchSpendingSettings()
            } else {
                const normalized = normalizeSpendingSettings(doc)
                const changed = JSON.stringify(normalized) !== JSON.stringify({
                    pockets: doc.pockets,
                    articles: doc.articles ?? [],
                    selectedPocketIds: doc.selectedPocketIds,
                    viewMode: doc.viewMode,
                })
                if (changed) {
                    await app.userDb!.saveSpendingSettings({ ...doc, ...normalized })
                    doc = await app.userDb!.fetchSpendingSettings()
                }
            }
            return doc!
        },
        saveFn: (doc) => app.userDb!.saveSpendingSettings(doc),
        bindToRemote: remoteBinding(),
        saveDebounceMs: 300,
    })
}
