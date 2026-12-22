import { BasePeriodDocumentRelationDocument, PeriodDocumentDBData, PeriodDocumentMainValuesDBData } from "src/models/database"
import { useDatabaseDocumentRef } from "./base"
import app from "src/services/app"
import { DefaultPeriodDocumentMainValues } from "src/pages/IndexPage/PeriodDocumentBody/models"


const PERIOD_DOC_RELATION_METADATA_FIELDS = ['document_id', 'type'] as const satisfies readonly (keyof BasePeriodDocumentRelationDocument)[]
type PeriodDocRelationMetadataFields = typeof PERIOD_DOC_RELATION_METADATA_FIELDS

/** Используется для слежения за основными значениями документа */
export const useDocumentMainValuesRef = (document: PeriodDocumentDBData) => {
    const db = app.userDb!
    const bindToRemote = db.isSyncActive ? db : undefined
    return useDatabaseDocumentRef<PeriodDocumentMainValuesDBData, PeriodDocRelationMetadataFields>({
        initFn: async () => await db.fetchPeriodDocumentMainValues(document._id)
            ?? db.initPulseParameters(document._id, DefaultPeriodDocumentMainValues),
        saveFn: values => db.db.put(values),
        additionalMetadataFields: PERIOD_DOC_RELATION_METADATA_FIELDS,
        bindToRemote
    })
}
