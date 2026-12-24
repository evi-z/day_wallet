// Run only with an isolated, disposable local backend and CouchDB. See docs/ARCHITECTURE.md.
const { chromium } = require('playwright')
const http = require('node:http')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { setTimeout: pause } = require('node:timers/promises')
const apiPort = Number(process.env.CHECK_API_PORT)
const couchPort = Number(process.env.COUCHDB_PORT)
assert.ok(apiPort && couchPort, 'Run scripts/check_pulse_sync.sh')
const api = 'http://127.0.0.1:' + apiPort
const rest = api + '/api/v1'
const date = '2026-11-18'
const account = 'pocket-life'
const pulse = 'demo-pulse-2026-11'
const period = 'budget_period:demo-2026-11'
const url = '/#/?pulse=' + pulse + '&asOf=' + date
const money = text => Number(text.replace(/[^0-9,.-]/g, '').replace(',', '.'))

// Route the dev client to disposable services without changing the developer's .env.
const proxy = http.createServer((req, res) => {
    const db = req.url.startsWith('/db/')
    const port = db ? couchPort : req.url.startsWith('/api/') ? apiPort : 9877
    const upstream = http.request({ host: '127.0.0.1', port, path: db ? req.url.slice(3) : req.url,
        method: req.method, headers: { ...req.headers, host: '127.0.0.1:' + port } }, response => {
        res.writeHead(response.statusCode, response.headers)
        response.pipe(res)
    })
    upstream.on('error', () => { res.writeHead(502); res.end() })
    res.on('close', () => upstream.destroy())
    req.pipe(upstream)
})
const request = async (path, body, authorization) => {
    const response = await fetch(path, {
        method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', ...(authorization ? { authorization } : {}) },
        body: body && JSON.stringify(body),
    })
    if (!response.ok) throw Error(path + ' HTTP ' + response.status)
    return response.json()
}
async function until(label, fn) {
    const end = Date.now() + 35000
    while (Date.now() < end) {
        if (await fn()) return
        await pause(200)
    }
    throw Error('Timeout: ' + label)
}
async function checkPeriodDialog(page) {
    const dialog = page.locator('.q-dialog .q-card')
    const field = index => dialog.locator('.q-select').nth(index)
    const pick = async (index, text) => {
        await page.bringToFront()
        await field(index).click()
        await page.locator('.q-menu .q-item').filter({ hasText: text }).first().click()
    }
    const close = async () => {
        await dialog.getByText('Отмена', { exact: true }).click()
        await dialog.waitFor({ state: 'hidden' })
    }
    const add = () => page.getByRole('button', { name: 'Добавить период', exact: true }).click()
    await add()
    await pick(0, 'Январь')
    assert.match(await field(1).innerText(), /Январь/)
    assert.ok(await dialog.getByRole('button', { name: 'Создать', exact: true }).isDisabled())
    await pick(0, 'Вручную')
    assert.match(await field(1).innerText(), /Вручную/)
    await pick(0, 'Январь')
    await pick(1, 'Вручную')
    await pick(0, 'Октябрь')
    assert.match(await field(1).innerText(), /Вручную/)
    await close()
    await add()
    await pick(0, 'Январь')
    await pick(2, 'Жизнь')
    await page.keyboard.press('Escape')
    await pick(0, 'Октябрь')
    assert.match(await field(1).innerText(), /Январь/)
    assert.match(await field(2).innerText(), /Жизнь/)
    await close()
    await page.getByRole('button', { name: 'Настройки периода', exact: true }).click()
    await pick(0, 'Январь')
    assert.match(await field(1).innerText(), /Ноябрь/)
    await close()
    console.log('PASS new and saved Pulse budget choices')
}

const docs = require('../demo/synthetic_data.json').docs.filter(d =>
    ['expense_accounts', 'document', 'document_main_values', 'budget_period', 'budget_settings', 'budget_template'].includes(d.type))
const doc = docs.find(d => d._id === pulse)
Object.assign(doc, { source: 'spending', datesId: period, allocation: { periodId: period, ids: ['cat-pillow', 'cat-health'] } })
const budget = docs.find(d => d._id === period)
budget.incomes[0].allocations = { 'cat-pillow': 25000, 'cat-health': 10000 }
docs.push({ ...budget, _id: 'budget_period:jan', label: 'Январь 2027', date: '2027-01-15', plannedEndDate: '2027-02-14' })
const purchase = {
    _id: 'spending_tx:split', id: 'split', type: 'spending_transaction', title: 'Покупка',
    amount: -2000, kind: 'purchase', currency: 'RUB', date, decision: { state: 'partial', parts: [
        { id: 'a', action: 'expense', amount: 1200, accountId: account, accrualDate: date },
        { id: 'b', action: 'expense', amount: 300, accountId: 'pocket-ops', accrualDate: date },
        { id: 'c', action: 'expense', amount: 100, accrualDate: date },
    ] },
}
const refund = { ...purchase, _id: 'spending_tx:late', id: 'late', title: 'Возврат', amount: 1300, kind: 'refund',
    date: '2027-01-15', decision: { state: 'resolved', parts: [
        { id: 'd', action: 'compensation', amount: 1300, accountId: account, accrualDate: date },
    ] } }
docs.push(purchase, refund)
async function main() {
    const credentials = { name: 'Sync check', email: randomUUID() + '@example.invalid', password: randomUUID() }
    await request(rest + '/auth/register/', credentials)
    // CouchDB creates the per-user database asynchronously on a fresh instance.
    let user
    await until('CouchDB user database', async () => {
        try {
            user = await request(rest + '/auth/login/', credentials)
            return true
        } catch (error) {
            if (!error.message.endsWith('HTTP 503')) throw error
            return false
        }
    })
    const session = 'Token ' + user.auth_token
    const { token } = await request(rest + '/integrations/tokens', { name: 'Check', scopes: ['pulse:read'] }, session)
    const mcp = async (name, args) => {
        const { result } = await request(api + '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call',
            params: { name, arguments: args } }, 'Bearer ' + token)
        assert.equal(result.isError, false, result.content?.[0]?.text)
        return result.structuredContent
    }
    const read = () => request(rest + '/pulse/' + pulse + '?as_of=' + date, null, session)
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
    try {
        await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve))
        const base = 'http://127.0.0.1:' + proxy.address().port
        async function client(seed) {
            const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
            const page = await context.newPage()
            page.setDefaultTimeout(8000)
            page.on('pageerror', err => console.error('Browser:', err.message))
            await page.goto(base)
            await page.locator('.pulse-toolbar').waitFor()
            await page.evaluate(async ({ user, seed }) => {
                const src = performance.getEntriesByType('resource').find(r => r.name.includes('/src/services/app/index.ts'))
                const { default: app } = await import(src.name)
                await app.login(user)
                if (!app.userDb.isSyncActive) throw Error(app.state.syncError)
                window.app = app
                window.db = app.userDb.db
                if (seed) {
                    const rows = await db.bulkDocs(seed)
                    if (rows.some(r => r.error)) throw Error('seed failed')
                }
            }, { user, seed })
            await page.goto(base + url)
            return page
        }
        const a = await client(docs)
        await until('seed', async () => {
            try { return (await read()).budget === 35000 } catch { return false }
        })
        const b = await client()
        a.context().setDefaultTimeout(4000)
        b.context().setDefaultTimeout(4000)
        const expenses = await a.context().newPage()
        const accounts = await b.context().newPage()
        await expenses.goto(base + '/#/expenses?pulse=' + pulse + '&asOf=' + date)
        await accounts.goto(base + '/#/accounts?asOf=' + date)
        const check = async (label, spent, total, pending = 1) => {
            await until(label, async () => {
                const view = await read()
                return view.current.spent === spent && view.summary.spentTotal === total && view.current.pending === pending
            })
            const view = await read()
            assert.equal(view.summary.funds.base, view.budget)
            assert.equal(view.summary.funds.limitMode, 'available')
            assert.equal(view.summary.funds.limitRemaining, view.summary.totalRemaining)
            assert.equal(view.summary.funds.availableRemaining, view.summary.totalRemaining)
            const remote = await mcp('get_pulse_period', { pulse_id: pulse, as_of: date })
            for (const key of ['document', 'days', 'summary', 'current', 'budget', 'weekendPlan'])
                assert.deepEqual(view[key], remote[key], key)
            const daily = await request(rest + '/pulse/daily-budget?as_of=' + date + '&account_id=' + account, null, session)
            const mcpDaily = await mcp('get_daily_budget', { as_of: date, account_id: account })
            for (const value of [daily, mcpDaily]) {
                assert.equal(value.spent_today, spent)
                assert.equal(value.pending, pending)
                assert.equal(value.plan_for_today, view.current.plan)
                assert.deepEqual(value.summary, view.summary)
            }
            for (const page of [a,b]) {
                await until(label + ' UI', async () => {
                    const stats = (await page.locator('.details-body details b.money-blur').allTextContents()).map(money)
                    const totals = (await page.locator('.metrics > div > :is(strong,a).money-blur').allTextContents()).map(money)
                    return stats[0] === view.current.plan && stats[1] === spent && stats[2] === view.current.remaining &&
                        totals[0] === view.budget && totals[1] === total && totals[2] === view.budget - total &&
                        await page.getByLabel('К разбору', { exact: true }).count() === pending
                })
            }
            if (view.document.source === 'spending') {
                await until(label + ' ledger', async () => {
                    const values = await expenses.locator('.breakdown header .money-blur').allTextContents()
                    return values.length && money(values[0]) === total
                })
            }
            await until(label + ' accounts', async () => {
                const values = await accounts.locator('.line').filter({ hasText: 'Жизнь' }).locator('.metric strong').allTextContents()
                return values.length === 4 && money(values[0]) === 35000 && money(values[1]) === total &&
                    money(values[2]) === 35000 - total && money(values[3]) === view.current.plan
            })
            console.log('PASS', label, { spent, total, pending })
        }
        await check('split and late refund', -100, -100)
        await checkPeriodDialog(a)
        await a.evaluate(async () => {
            const tx = await db.get('spending_tx:split')
            tx.decision.parts[0].accountId = 'pocket-ops'
            await db.put(tx)
        })
        await check('change account', -1300, -1300)
        await b.evaluate(async () => {
            const tx = await db.get('spending_tx:split')
            Object.assign(tx.decision.parts[0], { accountId: 'pocket-life', accrualDate: '2026-11-17' })
            await db.put(tx)
        })
        await check('change accrual date', -1300, -100)
        await b.context().setOffline(true)
        await b.evaluate(async () => {
            const tx = await db.get('spending_tx:split')
            tx.decision.parts[0].amount = 850
            await db.put(tx)
        })
        await a.evaluate(async () => db.remove(await db.get('spending_tx:late')))
        await pause(1600)
        assert.equal(await b.evaluate(() => app.state.syncStatus), 'error')
        assert.equal((await read()).summary.spentTotal, 1200)
        await b.context().setOffline(false)
        await check('offline edit and remote deletion', 0, 850)
        await b.evaluate(async () => {
            await app.userDb._replicateFromRemote()
            await app.userDb._replicateFromRemote()
        })
        await check('repeat pull', 0, 850)
        await b.context().setOffline(true)
        for (const [page, amount] of [[b, 600], [a, 700]]) {
            await page.evaluate(async amount => {
                const tx = await db.get('spending_tx:split')
                tx.decision.parts[0].amount = amount
                await db.put(tx)
            }, amount)
        }
        await until('first edit', async () => (await read()).summary.spentTotal === 700)
        await b.context().setOffline(false)
        for (const page of [a,b]) await until('conflicting revisions', () => page.evaluate(async () =>
            (await db.get('spending_tx:split', { conflicts: true }))._conflicts?.length === 1))
        for (const page of [a,b]) await page.getByText('Конфликт синхронизации.', { exact: false }).first().waitFor()
        await until('REST conflict', async () => (await fetch(rest + '/pulse/' + pulse,
            { headers: { authorization: session } })).status === 409)
        const rpc = await request(api + '/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/call',
            params: { name: 'get_pulse_period', arguments: { pulse_id: pulse, as_of: date } } }, 'Bearer ' + token)
        assert.equal(rpc.result.isError, true)
        console.log('PASS conflicting purchase blocked on UI, REST and MCP')
        await a.locator('.app-header__sync').click()
        await a.locator('.version').filter({ has: a.locator('strong', { hasText: '600' }) }).getByRole('button').click()
        await a.getByText('Подтвердить выбор', { exact: true }).click()
        await until('resolved transaction', async () => {
            try { return (await read()).summary.spentTotal === 600 } catch { return false }
        })
        await check('explicit choice', 0, 600)
        await a.evaluate(async () => db.remove(await db.get('spending_tx:split')))
        await check('delete last purchase', 0, 0, 0)
        await expenses.close()
        await a.evaluate(async id => {
            const p = await db.get(id)
            await db.put({ ...p, source: 'manual' })
        }, pulse)
        const field = page => page.getByLabel('Факт 18.11.2026', { exact: true })
        const input = async (page, amount) => {
            await field(page).fill(String(amount))
            await field(page).press('Enter')
        }
        await field(b).waitFor()
        await input(a, 0)
        await until('zero copied', async () => (await field(b).inputValue()).includes('0'))
        assert.equal((await read()).current.recorded, true)
        await check('manual zero', 0, 0, 0)
        await input(b, '')
        await until('empty copied', async () => (await field(a).inputValue()) === '')
        assert.equal((await read()).current.recorded, false)
        await check('cleared day', 0, 0, 0)
        await b.context().setOffline(true)
        await input(b, 1100)
        await input(a, 1500)
        await until('manual edit', async () => (await read()).current.spent === 1500)
        await b.context().setOffline(false)
        for (const page of [a,b]) await until('manual conflict in UI', async () =>
            await page.getByText('Конфликт синхронизации.', { exact: false }).count() === 1)
        await b.locator('.app-header__sync').click()
        await b.locator('.version').filter({ has: b.locator('.money-blur', { hasText: /1.100.*₽/ }) }).getByRole('button').click()
        await b.getByText('Подтвердить выбор', { exact: true }).click()
        await until('resolved day', async () => {
            try { return (await read()).current.spent === 1100 } catch { return false }
        })
        await check('resolved manual day', 1100, 1100, 0)
        // New parameters share a deterministic ID even when both devices initialise offline.
        await b.context().setOffline(true)
        const init = page => page.evaluate(async () => {
            const row = await app.userDb.initPulseParameters('fresh', { total_budget: 0, weekend_plan: 0 })
            return row._id
        })
        assert.equal(await init(a), await init(b))
        await b.context().setOffline(false)
        await until('parameters replicated', async () => {
            const results = await Promise.all([a,b].map(page => page.evaluate(async () => {
                const row = await db.get('pulse_params:fresh', { conflicts: true })
                return !row._conflicts && app.state.syncStatus === 'synced'
            })))
            return results.every(Boolean)
        })
        console.log('PASS simultaneous parameter initialisation')
        await b.reload()
        await field(b).waitFor()
        await b.evaluate(async () => {
            const src = performance.getEntriesByType('resource').find(r => r.name.includes('/src/services/app/index.ts'))
            const { default: app } = await import(src.name)
            window.app = app
        })
        await check('reopen after sync', 1100, 1100, 0)

        const click = (page, name) => page.getByRole('button', { name, exact: true }).click()
        const manage = async page => {
            await page.locator('.scenario-picker').click()
            await page.getByText('Управление сценариями', { exact: true }).click()
            await page.locator('.scenario-manager').waitFor()
        }
        const create = async (page, name) => {
            await page.getByLabel('Название сценария', { exact: true }).fill(name)
            await click(page, 'Создать')
            await page.locator('.q-dialog').waitFor({ state: 'hidden' })
        }
        const fieldInput = (page, label, scope = page) => scope.locator('.q-field').filter({ hasText: label })
            .locator('input').first()
        const fillMoney = async (page, label, value, scope = page) => {
            const input = fieldInput(page, label, scope)
            await input.click()
            await input.fill(String(value))
            await input.press('Tab')
        }
        const limitText = page => page.locator('.metrics strong').first().innerText()
        const scenarioRow = (page, name) => page.locator('.scenario-row').filter({ hasText: name })
        const openAdjustments = async page => {
            await click(page, 'Настройки периода')
            await page.getByText('Остаток и перенос', { exact: true }).click()
            await page.locator('.adjustments').waitFor()
        }

        await a.bringToFront()
        const savingsBefore = await request(rest + '/savings', null, session)
        const budgetBefore = await request(rest + '/budget/periods', null, session)

        // A trial replaces the day's amount only in the preview.
        const preview = async () => {
            await click(a, 'Лаборатория')
            await click(a, 'Оставить')
            await fillMoney(a, 'Оставить к концу', 5000)
            await until('preview limit on screen', async () => money(await limitText(a)) === 30000)
        }
        await preview()
        assert.ok(await a.locator('.pulse-toolbar').evaluate(el => el.inert))
        assert.equal(await field(a).count(), 0)
        assert.equal((await read()).summary.funds.limit, 35000)
        const trial = a.locator('tr.is-today input')
        await trial.fill('1600')
        await trial.press('Tab')
        await until('trial purchase on screen', async () =>
            money(await a.locator('.metrics strong').nth(1).innerText()) === 1600)
        assert.equal((await read()).summary.spentTotal, 1100)
        await click(a, 'Отменить')
        await until('cancel reverts preview', async () => money(await limitText(a)) === 35000)
        assert.equal(money(await field(a).inputValue()), 1100)

        await preview()
        await click(a, 'Настройки сценария')
        await click(a, 'Добавить резерв')
        const reserve = a.locator('.reserve-new')
        await fillMoney(a, 'На что', 'Подарок', reserve)
        await fillMoney(a, 'Сумма', 1000, reserve)
        await click(a, 'Добавить')
        await click(a, 'Разбить период')
        await a.locator('.part-editor .wallet-date').click()
        const boundary = a.locator('.date-panel input')
        await boundary.fill('01.01.2027')
        await boundary.press('Enter')
        await a.locator('.date-panel').waitFor({ state: 'hidden' })
        await fillMoney(a, 'Бюджет', 12000, a.locator('.part-editor').last())
        await until('redistribute without changing total', async () =>
            money(await fieldInput(a, 'Бюджет', a.locator('.part-editor').first()).inputValue()) === 18000 &&
            money(await limitText(a)) === 30000)
        await click(a, 'Готово')
        await a.locator('.part-tabs button').last().click()
        await until('calendar follows selected part', async () => await a.locator('.page-table tbody tr').count() === 14)
        await click(a, 'Создать сценарий')
        await create(a, 'Праздники')
        await until('saved scenario synced', async () => {
            const view = await read()
            return view.scenarios.length === 1 && view.scenarios[0].name === 'Праздники'
                && view.scenarios[0].parts.length === 2 && view.scenarios[0].reserves.length === 1
                && view.active_scenario_id === null
        })
        const holidayId = (await read()).scenarios[0].id.slice(('pulse_scenario:' + pulse + ':').length)
        assert.equal((await read()).summary.funds.limit, 35000)
        assert.deepEqual((await request(rest + '/savings', null, session)).totals, savingsBefore.totals)
        assert.deepEqual((await request(rest + '/budget/periods', null, session)).periods, budgetBefore.periods)

        // Второе устройство получает вариант и применяет его одной кнопкой.
        await b.bringToFront()
        await b.locator('.scenario-picker').click()
        await b.locator('.q-menu .q-item').filter({ hasText: 'Праздники' }).click()
        await until('applied scenario on REST', async () => {
            const view = await read()
            return view.active_scenario_id === holidayId && view.summary.funds.limit === 30000
                && view.parts.length === 2
        })
        for (const page of [a, b]) {
            await until('applied scenario in UI', async () => money(await limitText(page)) === 30000)
        }
        await until('accounts reflect scenario limit', async () => {
            const values = await accounts.locator('.line').filter({ hasText: 'Жизнь' }).locator('.metric strong').allTextContents()
            return values.length === 4 && money(values[0]) === 35000 && money(values[1]) === 1100
                && money(values[2]) === 28900
        })
        console.log('PASS preview, saved scenario, parts and cross-device apply')

        // Явная поправка и сверка остатка не меняют доходы/сбережения.
        await a.bringToFront()
        await openAdjustments(a)
        await a.getByText('Добавить или отложить деньги').click()
        await fillMoney(a, 'Сумма', 500, a.locator('.adjustments details[open]'))
        await fieldInput(a, 'Причина').fill('Начисление')
        await click(a, 'Добавить к бюджету')
        await until('manual adjustment synced', async () => (await read()).summary.funds.adjustments === 500)
        await until('available updated in UI', async () => money(await a.locator('.amounts b').last().innerText()) === 35500)
        assert.equal((await read()).summary.funds.limit, 30000)
        await a.getByText('Сверить остаток со счётом').click()
        await fillMoney(a, 'Сколько сейчас на счёте', 34000)
        await a.getByRole('button', { name: /Уменьшить бюджет на/ }).click()
        await a.keyboard.press('Escape')
        await until('reconcile adjustment synced', async () => {
            const view = await read()
            return view.adjustments.length === 2 && view.summary.funds.adjustments === 100
        })
        assert.equal((await read()).summary.funds.available, 35100)
        assert.deepEqual((await request(rest + '/savings', null, session)).totals, savingsBefore.totals)
        console.log('PASS adjustments and reconciliation')

        // Два устройства офлайн выбирают разные основные варианты: конфликт выбора
        // разрешается явно, а сохранённые варианты не теряются.
        await b.bringToFront()
        await click(b, 'Лаборатория')
        await fillMoney(b, 'Бюджет периода', 40000)
        await click(b, 'Сохранить как новый')
        await create(b, 'Второй')
        await until('second scenario synced', async () => (await read()).scenarios.length === 2)
        const copied = await read()
        assert.equal(copied.active_scenario_id, holidayId)
        assert.equal(copied.summary.funds.limit, 30000)
        assert.equal(copied.parts[1].start, '2027-01-01')
        const second = copied.scenarios.find(s => s.name === 'Второй')
        assert.equal(second.limit, 40000)
        await manage(b)
        await scenarioRow(b, 'Второй').getByText('Изменить', { exact: true }).click()
        await fillMoney(b, 'Бюджет периода', 39000)
        await b.locator('.estimate-banner').getByText('Сохранить изменения').click()
        await until('explicit edit preserves active selection', async () => {
            const v = await read()
            return v.scenarios.length === 2 && v.active_scenario_id === holidayId &&
                v.scenarios.find(s => s.id === second.id)?.limit === 39000 && v.summary.funds.limit === 30000
        })
        const secondId = second.id.slice(('pulse_scenario:' + pulse + ':').length)
        for (const page of [a,b]) {
            await page.bringToFront()
            await page.locator('.scenario-picker').click()
            await page.locator('.q-menu .q-item').filter({ hasText: 'Второй' }).waitFor()
        }
        await a.context().setOffline(true)
        await b.context().setOffline(true)
        await a.bringToFront()
        await a.locator('.q-menu .q-item').filter({ hasText: 'Второй' }).click()
        await until('local scenario choice A', async () => money(await limitText(a)) === 39000)
        await b.bringToFront()
        await b.locator('.q-menu .q-item').filter({ hasText: 'Весь бюджет' }).click()
        await until('local base choice B', async () => money(await limitText(b)) === 35100)
        await a.context().setOffline(false)
        await b.context().setOffline(false)
        await until('scenario state conflict', async () => {
            const response = await fetch(rest + '/pulse/' + pulse + '?as_of=' + date,
                { headers: { authorization: session } })
            return response.status === 409
        })
        for (const page of [a, b]) {
            await page.bringToFront()
            await page.getByText('Конфликт синхронизации.', { exact: false }).first().waitFor()
        }
        await a.bringToFront()
        await a.locator('.app-header__sync').click()
        const stateVersion = a.locator('.version').filter({ hasText: secondId })
        await stateVersion.getByRole('button').click()
        await a.getByText('Подтвердить выбор', { exact: true }).click()
        await until('scenario conflict resolved', async () => {
            try {
                const view = await read()
                return view.active_scenario_id === secondId && view.scenarios.length === 2
            } catch { return false }
        })
        console.log('PASS offline scenario conflict keeps both variants')

        // Удаление ненужного варианта возвращает базовый расчёт, не теряя остальные.
        await a.bringToFront()
        await manage(a)
        await click(a, 'Действия · Второй')
        await a.locator('.q-menu').getByText('Удалить', { exact: true }).click()
        await a.getByRole('button', { name: 'Удалить', exact: true }).click()
        await until('scenario deleted', async () => {
            const view = await read()
            return view.scenarios.length === 1 && view.scenarios[0].name === 'Праздники'
                && view.active_scenario_id === null && view.summary.funds.limitMode === 'available'
        })
        assert.equal((await read()).summary.funds.limit, 35100)
        console.log('PASS scenario delete keeps remaining variant and base limit')

        if (await a.locator('.scenario-manager').isVisible()) await click(a, 'Закрыть')
        // Новый период наследует остаток предыдущего через явное подтверждение.
        await a.bringToFront()
        await a.getByRole('button', { name: 'Добавить период', exact: true }).click()
        const periodDialog = a.locator('.q-dialog .q-card:visible')
        await periodDialog.waitFor()
        const chooseInPeriod = async (index, text) => {
            await periodDialog.locator('.q-select').nth(index).click()
            await a.locator('.q-menu:visible .q-item').filter({ hasText: text }).first().click()
        }
        await chooseInPeriod(0, 'Январь 2027')
        await chooseInPeriod(1, 'Вручную')
        const carryToggle = periodDialog.getByText('Перенести остаток предыдущего Пульса', { exact: true })
        await carryToggle.click()
        await until('carryover amount suggested', async () => {
            const input = periodDialog.locator('.q-field').filter({ hasText: 'Сумма переноса' }).locator('input')
            return money(await input.inputValue()) === 34000
        })
        await periodDialog.getByRole('button', { name: 'Создать', exact: true }).click()
        await periodDialog.waitFor({ state: 'hidden' })
        let nextPeriod
        await until('new period with carryover', async () => {
            const periods = await request(rest + '/pulse/periods', null, session)
            nextPeriod = periods.periods.find(item => item.from_date === '15.01.2027')
            return !!nextPeriod && nextPeriod.adjustments_count === 1
        })
        const nextView = await request(rest + '/pulse/' + encodeURIComponent(nextPeriod.id) + '?as_of=2027-01-15', null, session)
        assert.equal(nextView.adjustments.length, 1)
        assert.equal(nextView.adjustments[0].kind, 'carryover')
        assert.equal(nextView.adjustments[0].source_period_id, pulse)
        assert.equal(nextView.adjustments[0].amount, 34000)
        assert.equal(nextView.summary.funds.base, 0)
        assert.equal(nextView.summary.funds.available, 34000)
        assert.equal((await read()).summary.funds.adjustments, 100)
        assert.deepEqual((await request(rest + '/savings', null, session)).totals, savingsBefore.totals)
        await a.goto(base + '/#/?pulse=' + encodeURIComponent(nextPeriod.id))
        await a.reload()
        await openAdjustments(a)
        await until('previous Pulse adjustments included in existing period', async () =>
            (await a.locator('.adjustments .amounts').innerText()).replace(/\s/g, '').includes('34000₽'))
        console.log('PASS carryover from previous Pulse fixed in new period')
    } finally {
        await browser.close()
        proxy.close()
        proxy.closeAllConnections()
    }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
