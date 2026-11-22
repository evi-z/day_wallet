/** Перемещает элемент с указанным id на delta позиций в массиве. */
export const moveById = <T extends { id: string }>(items: T[], id: string, delta: number): boolean => {
    const index = items.findIndex(item => item.id === id)
    const target = index + delta
    if (index < 0 || target < 0 || target >= items.length) return false

    const [item] = items.splice(index, 1)
    items.splice(target, 0, item!)
    return true
}

/** Перемещает элемент к соседнему видимому элементу, не трогая скрытые. */
export const moveVisibleById = <T extends { id: string }>(
    items: T[],
    visibleIds: string[],
    id: string,
    delta: number,
): boolean => {
    const visibleIndex = visibleIds.indexOf(id)
    const targetId = visibleIds[visibleIndex + delta]
    if (visibleIndex < 0 || !targetId) return false

    const from = items.findIndex(item => item.id === id)
    const to = items.findIndex(item => item.id === targetId)
    if (from < 0 || to < 0) return false

    const [item] = items.splice(from, 1)
    items.splice(to, 0, item!)
    return true
}
