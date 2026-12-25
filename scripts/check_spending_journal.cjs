// Local Quasar dev server, fresh browser storage. Never signs in.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')

async function check() {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
    try {
        const page = await browser.newPage({ viewport: { width: 1366, height: 800 } })
        page.setDefaultTimeout(6000)
        await page.addInitScript(() => performance.setResourceTimingBufferSize(5000))
        await page.goto('http://127.0.0.1:9877/#/expenses')
        const click = name => page.getByRole('button', { name, exact: true }).click()
        const option = name => page.locator('.q-menu').getByText(name, { exact: true }).click()
        const dialog = page.locator('.manual-dialog')
        const rows = page.locator('tr.entry')

        async function fillSide(index, side) {
            const editor = dialog.locator('.side-editor').nth(index)
            if (side.role) {
                await editor.locator('.side-role').click()
                await option(side.role)
            }
            if (side.name) await editor.locator('.side-name input').fill(side.name)
            if (side.bank) {
                await editor.locator('.side-bank').click()
                await option(side.bank)
            }
        }

        async function addOperation({ nature = 'Покупка', title, amount, from, to }) {
            await click('Добавить операцию')
            await dialog.waitFor()
            if (nature !== 'Покупка') {
                await dialog.locator('.nature-field').click()
                await option(nature)
            }
            await dialog.locator('input[aria-label="Название или продавец"]').fill(title)
            await dialog.locator('.amount-field input').fill(amount)
            if (from || to) {
                const header = dialog.locator('.sides-expansion .q-item').first()
                if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click()
                const content = dialog.locator('.sides-expansion .q-expansion-item__content')
                await content.waitFor({ state: 'visible' })
                await page.waitForTimeout(350)
                await dialog.locator('.side-editor').first().waitFor({ state: 'visible' })
                if (from) await fillSide(0, from)
                if (to) await fillSide(1, to)
            }
            await click('Добавить')
            await dialog.waitFor({ state: 'hidden' })
        }

        // 1. Ручная покупка без банка и финансового счёта.
        await addOperation({ title: 'Кофейня', amount: '-320' })
        const coffee = rows.filter({ hasText: 'Кофейня' })
        await coffee.waitFor()
        assert.equal(await coffee.locator('.brand').count(), 0)
        await coffee.locator('.accounting').click()
        await option('Расход')
        await coffee.getByText('Расход', { exact: true }).waitFor()
        assert.equal(await rows.count(), 1)

        // 2. Внутренний перевод: обе стороны и метка правилом; можно оставить без влияния.
        await addOperation({
            nature: 'Перевод', title: 'ПейСейв → Карта Пэй', amount: '1000',
            from: { role: 'Мой счёт', name: 'Пейсейв' },
            to: { role: 'Мой счёт', name: 'Карта Пэй' },
        })
        const topup = rows.filter({ hasText: 'ПейСейв → Карта Пэй' }).first()
        await topup.waitFor()
        // Правило сравнивает точные названия сторон; исправим регистр названия стороны.
        await topup.locator('.name').click()
        await page.locator('.editor-dialog').waitFor()
        await page.locator('.editor-dialog .side-name input').nth(0).fill('ПейСейв')
        await click('Сохранить')
        await page.locator('.editor-dialog').waitFor({ state: 'hidden' })
        await topup.locator('.label-chip').filter({ hasText: 'Автопополнение' }).waitFor()
        assert.match(await topup.locator('.operation').innerText(), /ПейСейв\s*→\s*Карта Пэй/)
        assert.match(await topup.locator('.kind').innerText(), /Перевод/)
        await topup.locator('.accounting').click()
        await option('Без влияния')
        await topup.getByText('Без влияния', { exact: true }).waitFor()

        // 3. Направление перевода задают стороны, а не отдельные типы.
        await addOperation({
            nature: 'Перевод', title: 'Иван П.', amount: '-850',
            from: { role: 'Мой счёт', name: 'Карта Пэй' },
            to: { role: 'Внешний участник', name: 'Иван П.', bank: 'Т-Банк' },
        })
        await addOperation({
            nature: 'Перевод', title: 'Анна К.', amount: '1200',
            from: { role: 'Внешний участник', name: 'Анна К.', bank: 'Сбер' },
            to: { role: 'Мой счёт', name: 'Карта Пэй' },
        })
        const outgoing = rows.filter({ hasText: 'Иван П.' })
        const incoming = rows.filter({ hasText: 'Анна К.' })
        await outgoing.waitFor()
        await incoming.waitFor()
        assert.match(await outgoing.locator('.operation').innerText(), /Карта Пэй\s*→\s*Иван П\./)
        assert.match(await incoming.locator('.operation').innerText(), /Анна К\.\s*→\s*Карта Пэй/)
        assert.equal(await rows.locator('.kind').filter({ hasText: 'Внешний перевод' }).count(), 0)
        await incoming.locator('.name').click()
        const editor = page.locator('.editor-dialog')
        await editor.waitFor()
        assert.equal((await editor.locator('.mode-tab--active').innerText()).trim(), 'К разбору')
        await click('Отмена')
        await editor.waitFor({ state: 'hidden' })
        await incoming.locator('.accounting').click()
        await option('Доход')
        await incoming.getByText('Доход', { exact: true }).waitFor()

        // 4. Возврат предлагается компенсацией и уменьшает расходы.
        await addOperation({ nature: 'Возврат', title: 'Книжный', amount: '430' })
        const refund = rows.filter({ hasText: 'Книжный' })
        await refund.locator('.name').click()
        await editor.waitFor()
        assert.equal((await editor.locator('.mode-tab--active').innerText()).trim(), 'Компенсация')
        await click('Сохранить')
        await editor.waitFor({ state: 'hidden' })
        await refund.getByText('Компенсация', { exact: true }).waitFor()

        // 5. Неизвестная сторона не получает выдуманное имя.
        await addOperation({
            nature: 'Перевод', title: 'Неизвестный перевод', amount: '-100',
            to: { role: 'Мой счёт', name: 'Карта Пэй' },
        })
        const unknown = rows.filter({ hasText: 'Неизвестный перевод' })
        await unknown.waitFor()
        assert.match(await unknown.locator('.operation').innerText(), /\?\s*→\s*Карта Пэй/)
        await unknown.locator('.name').click()
        await editor.waitFor()
        assert.equal(await editor.locator('.side-name input').nth(0).inputValue(), '')
        await editor.locator('.sides-hint').waitFor()
        await click('Отмена')
        await editor.waitFor({ state: 'hidden' })

        // 6. Платёж за компанию делится на расход и компенсацию без изменения банковской суммы.
        await addOperation({ title: 'Платёж за компанию', amount: '-1000' })
        const company = rows.filter({ hasText: 'Платёж за компанию' })
        await company.locator('.more').click()
        await editor.waitFor()
        await editor.getByRole('tab', { name: 'Части', exact: true }).click()
        await editor.locator('.part-amount input').nth(0).fill('600')
        await editor.getByRole('button', { name: 'Добавить часть', exact: true }).click()
        await editor.locator('.part-action').nth(1).click()
        await option('Компенсация')
        assert.match(await editor.locator('.part-amount input').nth(1).inputValue(), /^400/)
        await click('Сохранить')
        await editor.waitFor({ state: 'hidden' })
        await company.locator('.accounting').filter({ hasText: 'Разделено · 2' }).waitFor()
        assert.match(await company.locator('.bank').innerText(), /1\s*000/)

        // 7. Комиссия для проверки фильтра.
        await addOperation({ nature: 'Комиссия', title: 'Обслуживание', amount: '-99' })
        await rows.filter({ hasText: 'Обслуживание' }).waitFor()
        assert.equal(await rows.count(), 8)
        // Не сравниваем конкретное число с прежним: проверяем, что фильтр не меняет итог.
        const totalBeforeFilter = await page.locator('.total').first().innerText()

        // 8. Настройки вида, фильтр по природе и сохранение после перезагрузки.
        const settings = page.locator('.journal-settings')
        const openSettings = () => click('Настройки трат')
        const apply = async () => {
            await click('Применить')
            await settings.waitFor({ state: 'hidden' })
        }
        const toggle = label => settings.getByText(label, { exact: true }).click()
        await openSettings()
        await toggle('Только названия')
        await apply()
        await page.reload()
        await incoming.getByText(/Сбер/).first().waitFor()
        assert.equal(await rows.locator('img').count(), 0)
        await openSettings()
        await click('Фильтрация')
        await settings.locator('.chips button').filter({ hasText: 'Комиссия' }).click()
        await settings.getByText('Всегда показывать неразобранные операции', { exact: true }).click()
        await settings.getByText(/Будет скрыто 1 из 8/).waitFor()
        await apply()
        await click('Скрыто 1')
        assert.equal(await rows.count(), 8)
        await click('Скрыть снова 1')
        assert.equal(await rows.count(), 7)
        assert.equal(await page.locator('.total').first().innerText(), totalBeforeFilter)
        await page.reload()
        await page.locator('.hidden-count').waitFor()
        assert.equal(await rows.count(), 7)
        await openSettings()
        await click('Фильтрация')
        await click('Сбросить раздел')
        await apply()
        assert.equal(await rows.count(), 8)
        await page.locator('.status button').last().click()
        assert.equal(await rows.count(), 3)
        await page.locator('.status button').first().click()
        assert.equal(await rows.count(), 8)
        await openSettings()
        await click('Правила')
        assert.equal(await settings.locator('.rule-label input').first().inputValue(), 'Автопополнение')
        await click('Отмена')
        await settings.waitFor({ state: 'hidden' })

        // 9. Правка стороны и банка в редакторе сохраняется.
        await outgoing.locator('.name').click()
        await editor.waitFor()
        await editor.locator('.side-name input').nth(1).fill('Иван Петров')
        await click('Сохранить')
        await editor.waitFor({ state: 'hidden' })
        assert.match(await outgoing.locator('.operation').innerText(), /Карта Пэй\s*→\s*Иван Петров/)

        // 10. Импорт старого формата сохраняет происхождение и читается новой моделью.
        const result = await page.evaluate(async () => {
            const { importUserData } = await import('/src/services/data_transfer.ts')
            const src = performance.getEntriesByType('resource').find(r => r.name.includes('/src/services/app/index.ts'))
            const { default: app } = await import(src.name)
            const db = app.userDb.db
            const today = new Date().toISOString().slice(0, 10)
            const legacy = {
                _id: 'spending_tx:legacy-import', type: 'spending_transaction',
                id: 'legacy-import', date: today, title: 'Старая операция', amount: -55, currency: 'RUB', kind: 'purchase',
                source: 'google-sheets', decision: { state: 'review' },
            }
            const period = { _id: 'test-period', type: 'document', source: 'manual' }
            await importUserData(new File([JSON.stringify({ docs: [legacy, period] })], 'legacy.json'))
            return [(await db.get(legacy._id)).source, (await db.get(period._id)).source, legacy.id]
        })
        assert.deepEqual(result.slice(0, 2), ['google-sheets', 'manual'])
        await page.reload()
        const legacyRow = rows.filter({ hasText: 'Старая операция' })
        await legacyRow.locator('.name').click()
        await editor.waitFor()
        await editor.locator('.origin').filter({ hasText: 'Google Таблицы' }).waitFor()
        assert.match(await editor.locator('.editor-meta').first().innerText(), /Покупка/)
        await click('Отмена')
        await editor.waitFor({ state: 'hidden' })

        assert.ok(await rows.evaluateAll(list => list.every(row => row.offsetHeight <= 34)))
        if (process.env.JOURNAL_SCREENSHOT) await page.screenshot({ path: process.env.JOURNAL_SCREENSHOT })
        console.log('Journal v2 OK')
    } finally {
        await browser.close()
    }
}
check().catch(error => { console.error(error); process.exitCode = 1 })
