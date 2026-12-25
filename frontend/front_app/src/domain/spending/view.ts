import { optionalColumns, type Column } from './table.ts'
import type { BankDisplay } from './presentation.ts'
import type { JournalFilter } from './types.ts'

export type JournalView = { desc: boolean, bankDisplay: BankDisplay, visible: Record<Column, boolean> }
export type JournalSettings = { view: JournalView, filter: JournalFilter | undefined, primary: string, rules?: import('./types.ts').SpendingRule[] }

export const viewKey = 'dw-spending-columns-v2'
export const defaultView = (): JournalView => ({
    desc: false, bankDisplay: 'icon', visible: { nature: true, article: true, date: true, comment: true },
})

export function readView() {
    const view = defaultView()
    try {
        const saved = JSON.parse(localStorage.getItem(viewKey) ?? '{}')
        view.desc = saved.desc === true
        if (saved.bankDisplay === 'both' || saved.bankDisplay === 'name') view.bankDisplay = saved.bankDisplay
        for (const key of Object.keys(optionalColumns) as Column[]) {
            if (typeof saved.visible?.[key] === 'boolean') view.visible[key] = saved.visible[key]
        }
    } catch { /* При повреждении настроек показать стандартный вид. */ }
    return view
}
