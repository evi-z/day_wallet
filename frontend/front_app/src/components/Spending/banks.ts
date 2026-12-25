import type { SpendingBank } from 'src/domain/spending/types'
import { bankNames } from 'src/domain/spending/presentation'
import sber from 'src/assets/banks/sber.png'
import tbank from 'src/assets/banks/tbank.png'
import alfa from 'src/assets/banks/alfa.png'
import yandex from 'src/assets/banks/yandex.png'
import ozon from 'src/assets/banks/ozon.png'
import wb from 'src/assets/banks/wb.png'

const logos = { sber, tbank, alfa, yandex, ozon, wb }
export const banks = (Object.keys(bankNames) as SpendingBank[]).map(value => ({
    value, label: bankNames[value], logo: logos[value],
}))

export type BankChoice = { bankId?: SpendingBank, bankName?: string }

export function bankFields({ bankId, bankName }: BankChoice): BankChoice {
    if (bankId) return { bankId }
    const name = bankName?.trim()
    return name ? { bankName: name } : {}
}
