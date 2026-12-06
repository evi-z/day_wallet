import type { BudgetChipColor } from 'src/domain/budget/types'

export type ChipColorToken = {
    value: BudgetChipColor
    label: string
    background: string
    color: string
}

/**
 * Лаконичная палитра чипов: мягкий фон + тёмный текст.
 * Не произвольный пикер, чтобы сохранять контраст и единый вид.
 */
export const CHIP_COLORS: ChipColorToken[] = [
    { value: 'gray', label: 'Серый', background: '#f3f4f6', color: '#4b5563' },
    { value: 'green', label: 'Зелёный', background: '#ecfdf5', color: '#065f46' },
    { value: 'teal', label: 'Бирюзовый', background: '#f0fdfa', color: '#0f766e' },
    { value: 'blue', label: 'Синий', background: '#eff6ff', color: '#1d4ed8' },
    { value: 'violet', label: 'Фиолетовый', background: '#f5f3ff', color: '#6d28d9' },
    { value: 'amber', label: 'Янтарный', background: '#fffbeb', color: '#92400e' },
    { value: 'rose', label: 'Розовый', background: '#fff1f2', color: '#be123c' },
    { value: 'cyan', label: 'Голубой', background: '#ecfeff', color: '#0e7490' },
]

export const CHIP_COLOR_MAP = Object.fromEntries(
    CHIP_COLORS.map(token => [token.value, token]),
) as Record<BudgetChipColor, ChipColorToken>

export const chipColorToken = (value?: BudgetChipColor): ChipColorToken =>
    CHIP_COLOR_MAP[value ?? 'gray'] ?? CHIP_COLOR_MAP.gray

export const chipStyle = (value?: BudgetChipColor) => {
    const token = chipColorToken(value)
    return {
        backgroundColor: token.background,
        color: token.color,
    }
}
