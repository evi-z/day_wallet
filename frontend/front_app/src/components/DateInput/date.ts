export const displayDate = (iso: string) => iso.split('-').reverse().join('.')

export const parseDate = (text: string) => {
    if (!/^\d{2}\.\d{2}\.\d{4}$/.test(text)) return ''
    const iso = text.split('.').reverse().join('-')
    const date = new Date(iso + 'T00:00:00Z')
    return Number.isFinite(date.getTime()) && date.toISOString().startsWith(iso) ? iso : ''
}
