#!/usr/bin/env node
/**
 * Мигратор «Траты v1 → v2» с dry-run, отчётом неоднозначностей, сравнением
 * расчётов и обратимым снимком.
 *
 * Режимы:
 *   --db <name> --copy-from <source> --apply --snapshot <file> --report <file>
 *   --db <name> --apply --snapshot <file> --report <file>
 *   --db <name> --restore <snapshot>
 *   --input <export.json> --output <migrated.json> --snapshot <file> --report <file>
 *
 * По умолчанию выполняется dry-run: база и файлы данных не изменяются.
 */
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import {
    compareSpendingMigration,
    isV2SpendingTransaction,
    migrateSpendingTransactions,
    summarizeMigrationIssues,
} from '../packages/day-wallet-core/src/spending/index.ts'

const args = process.argv.slice(2)
const hasFlag = (name) => args.includes(name)
const option = (name, fallback) => {
    const index = args.indexOf(name)
    return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : fallback
}

const apply = hasFlag('--apply')
const dryRun = !apply
const jsonInput = option('--input')
const jsonOutput = option('--output')
const reportPath = option('--report')
const snapshotPath = option('--snapshot') || (apply && !jsonInput ? `/tmp/spending-v2-snapshot-${new Date().toISOString().replace(/[:.]/g, '-')}.json` : undefined)
const restorePath = option('--restore')
const envFile = option('--env-file', fs.existsSync('.env') ? '.env' : undefined)
const env = { ...process.env }
if (envFile) {
    for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue
        const index = trimmed.indexOf('=')
        const key = trimmed.slice(0, index).trim()
        const value = trimmed.slice(index + 1).trim().replace(/^["']|["']$/g, '')
        if (!(key in env)) env[key] = value
    }
}

const database = option('--db', option('database'))
const copyFrom = option('--copy-from')
const couchUrl = option('--couch-url', env.COUCHDB_URL
    ?? `http://127.0.0.1:${env.COUCHDB_DEV_PORT ?? env.COUCHDB_PORT ?? '5984'}`)
const username = option('--username', env.COUCHDB_ADMIN_USERNAME)
const password = option('--password', env.COUCHDB_ADMIN_PASSWORD)
const authHeader = username !== undefined ? `Basic ${Buffer.from(`${username}:${password ?? ''}`).toString('base64')}` : undefined

async function couch(method, route, body) {
    const headers = {}
    if (authHeader) headers.Authorization = authHeader
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const response = await fetch(`${couchUrl.replace(/\/$/, '')}/${route}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    let parsed
    try { parsed = text ? JSON.parse(text) : undefined } catch { parsed = text }
    if (!response.ok) {
        const error = new Error(`${method} /${route} → ${response.status}: ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
        error.status = response.status
        throw error
    }
    return parsed
}

const encodeDb = (value) => encodeURIComponent(value)

async function ensureCopy(target, source) {
    try {
        await couch('GET', encodeDb(target))
        throw new Error(`Копия ${target} уже существует. Укажите новый --db, чтобы не перезаписать копию.`)
    } catch (error) {
        if (error.status !== 404) throw error
    }
    const sourceDocs = await couch('GET', `${encodeDb(source)}/_all_docs?include_docs=true`)
    await couch('PUT', encodeDb(target))
    const docs = sourceDocs.rows
        .map(row => row.doc)
        .filter(doc => doc && !doc._deleted)
        .map(doc => {
            const copy = { ...doc }
            delete copy._rev
            delete copy._conflicts
            delete copy._deleted
            return copy
        })
    const result = await couch('POST', `${encodeDb(target)}/_bulk_docs`, { docs })
    const failed = result.filter(item => item.error)
    if (failed.length) throw new Error(`Не удалось скопировать документы: ${JSON.stringify(failed.slice(0, 3))}`)
    return docs.length
}

async function loadCouchDocs(db) {
    const result = await couch('GET', `${encodeDb(db)}/_all_docs?include_docs=true`)
    return result.rows.map(row => row.doc).filter(doc => doc && !doc._deleted)
}

async function applyCouchDocs(db, docs) {
    const result = await couch('POST', `${encodeDb(db)}/_bulk_docs`, { docs })
    const failed = result.filter(item => item.error)
    if (failed.length) throw new Error(`Не удалось записать документы: ${JSON.stringify(failed.slice(0, 3))}`)
    return result
}

async function restoreCouch(db, snapshot) {
    const updated = []
    for (const original of snapshot.docs) {
        let current = null
        try {
            current = await couch('GET', `${encodeDb(db)}/${encodeURIComponent(original._id)}`)
        } catch (error) {
            if (error.status !== 404) throw error
        }
        const doc = { ...original }
        if (current?._rev) doc._rev = current._rev
        else delete doc._rev
        updated.push(doc)
    }
    await applyCouchDocs(db, updated)
    return updated.length
}

const loadJson = (file) => {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    return Array.isArray(parsed) ? parsed : parsed.docs ?? []
}

const writeJson = (file, value, mode) => {
    const target = path.resolve(file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, JSON.stringify(value, null, 2), mode ? { mode } : undefined)
    if (mode) fs.chmodSync(target, mode)
}

function buildReport({ docs, legacyDocs, results, comparisonAll, comparisonImported, extra = {} }) {
    const issues = summarizeMigrationIssues(results)
    const ambiguous = results
        .map((result, index) => ({ result, original: legacyDocs[index] }))
        .filter(({ result }) => result.issues.some(issue => issue.ambiguous))
        .map(({ result, original }) => ({
            id: original.id ?? original._id,
            title: original.title,
            date: original.date,
            source: original.source,
            legacyKind: original.kind ?? original.legacy?.kind,
            legacyState: original.decision?.state,
            reviewState: result.transaction.reviewState,
            issues: result.issues.filter(issue => issue.ambiguous),
        }))
    const incompleteSides = results
        .map((result, index) => ({ result, original: legacyDocs[index] }))
        .filter(({ result }) => {
            const doc = result.transaction
            return doc.nature === 'transfer' && (!doc.sides?.from || !doc.sides?.to
                || (doc.sides.from.role === 'unknown' && !doc.sides.from.name)
                || (doc.sides.to.role === 'unknown' && !doc.sides.to.name))
        })
        .map(({ result, original }) => ({
            id: original?.id ?? result.transaction.id,
            title: result.transaction.title,
            date: result.transaction.date,
            source: original?.source,
            legacyKind: result.transaction.legacy?.kind,
        }))
    const bySource = {}
    for (const doc of docs.filter(item => item.type === 'spending_transaction')) {
        const source = doc.source ?? '(без источника)'
        bySource[source] = (bySource[source] ?? 0) + 1
    }
    return {
        version: 2,
        generatedAt: new Date().toISOString(),
        dryRun,
        database: database ?? jsonInput ?? null,
        counts: {
            allDocs: docs.length,
            spendingTransactions: docs.filter(item => item.type === 'spending_transaction').length,
            bySource,
            legacyTransactions: legacyDocs.length,
            alreadyV2: docs.filter(item => item.type === 'spending_transaction' && isV2SpendingTransaction(item)).length,
            migrated: results.length,
        },
        issues: {
            ambiguousTransactions: issues.ambiguousTransactions,
            issuesByCode: issues.issuesByCode,
            ambiguous,
            incompleteSidesCount: incompleteSides.length,
            incompleteSides: incompleteSides.slice(0, 100),
        },
        comparison: {
            all: comparisonAll,
            importedGoogleSheets: comparisonImported,
        },
        ...extra,
    }
}

function prepareMigration(docs) {
    const spending = docs.filter(doc => doc.type === 'spending_transaction')
    const legacyDocs = spending.filter(doc => !isV2SpendingTransaction(doc))
    const results = migrateSpendingTransactions(legacyDocs)
    const migratedDocs = results.map(result => result.transaction)
    const accounts = docs.find(doc => doc.type === 'expense_accounts')?.accounts ?? []
    const facts = docs.filter(doc => doc.type === 'pulse_fact')
    const periods = docs.filter(doc => doc.type === 'document' && doc.from_date && doc.to_date)
    const comparisonAll = legacyDocs.length
        ? compareSpendingMigration(legacyDocs, migratedDocs, accounts, { facts, periods })
        : { ok: true, summary: { ok: true, differences: [], oldTotals: null, newTotals: null }, pulse: { ok: true, differences: [], accountsChecked: 0, periodsChecked: 0 } }
    const imported = legacyDocs.map((doc, index) => ({ doc, result: results[index] })).filter(({ doc }) => doc.source === 'google-sheets')
    const comparisonImported = imported.length
        ? compareSpendingMigration(
            imported.map(({ doc }) => doc),
            imported.map(({ result }) => result.transaction),
            accounts,
            { facts, periods },
        )
        : { ok: true, summary: { ok: true, differences: [], oldTotals: null, newTotals: null }, pulse: { ok: true, differences: [], accountsChecked: 0, periodsChecked: 0 } }
    return { legacyDocs, results, migratedDocs, comparisonAll, comparisonImported }
}

async function main() {
    if (restorePath) {
        const snapshot = JSON.parse(fs.readFileSync(restorePath, 'utf8'))
        if (!snapshot?.docs?.length) throw new Error('В снимке нет документов для восстановления')
        if (jsonInput || !database) throw new Error('Для восстановления укажите --db <копия> и --restore <snapshot>.')
        const count = await restoreCouch(database, snapshot)
        console.log(JSON.stringify({ restored: count, database, snapshot: restorePath }, null, 2))
        return
    }

    let docs
    let jsonMode = false
    if (jsonInput) {
        jsonMode = true
        docs = loadJson(jsonInput)
    } else {
        if (!database) throw new Error('Укажите --db <база> или --input <export.json>.')
        if (copyFrom) {
            const copied = await ensureCopy(database, copyFrom)
            console.log(`Копия ${copyFrom} → ${database}: ${copied} документов`)
        }
        docs = await loadCouchDocs(database)
    }

    const prepared = prepareMigration(docs)
    const report = buildReport({
        docs,
        legacyDocs: prepared.legacyDocs,
        results: prepared.results,
        comparisonAll: prepared.comparisonAll,
        comparisonImported: prepared.comparisonImported,
    })

    if (!dryRun && !prepared.comparisonAll.ok) {
        throw new Error('Расчёт до и после миграции не совпадает. Запись остановлена; см. отчёт сравнения.')
    }
    if (!dryRun && !prepared.comparisonImported.ok) {
        throw new Error('Расчёт импортированных операций до и после миграции не совпадает. Запись остановлена; см. отчёт сравнения.')
    }

    if (dryRun) {
        if (reportPath) writeJson(reportPath, report, 0o600)
        console.log(JSON.stringify({
            dryRun: true,
            counts: report.counts,
            issues: {
                ambiguousTransactions: report.issues.ambiguousTransactions,
                issuesByCode: report.issues.issuesByCode,
                incompleteSidesCount: report.issues.incompleteSidesCount,
            },
            comparison: {
                all: {
                    ok: report.comparison.all.ok,
                    summaryDifferences: report.comparison.all.summary.differences,
                    pulseDifferences: report.comparison.all.pulse.differences,
                    oldTotals: report.comparison.all.summary.oldTotals,
                    newTotals: report.comparison.all.summary.newTotals,
                },
                importedGoogleSheets: report.comparison.importedGoogleSheets.ok,
            },
        }, null, 2))
        return
    }

    if (!snapshotPath) throw new Error('Для --apply нужен обратимый снимок: укажите --snapshot <file>.')
    const snapshot = {
        version: 1,
        createdAt: new Date().toISOString(),
        database: database ?? jsonInput ?? null,
        docs: prepared.legacyDocs,
    }
    writeJson(snapshotPath, snapshot, 0o600)
    // Проверяем, что снимок читается обратно до записи данных.
    const snapshotCheck = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'))
    if (snapshotCheck.docs.length !== prepared.legacyDocs.length) throw new Error('Не удалось проверить снимок перед записью')

    if (jsonMode) {
        const output = option('--output')
        if (!output) throw new Error('Для --apply с --input укажите --output <file>.')
        const migratedById = new Map(prepared.results.map((result, index) => [
            prepared.legacyDocs[index]._id ?? prepared.legacyDocs[index].id,
            result.transaction,
        ]))
        const outputDocs = docs.map(doc => migratedById.get(doc._id) ?? doc)
        writeJson(output, { docs: outputDocs }, 0o600)
        report.snapshotPath = snapshotPath
        report.applied = { written: prepared.results.length, output }
    } else {
        const updatedDocs = prepared.results.map(result => result.transaction)
        await applyCouchDocs(database, updatedDocs)
        const fetched = await loadCouchDocs(database)
        const check = prepareMigration(fetched)
        if (check.legacyDocs.length !== 0 && docs.some(doc => doc.type === 'spending_transaction' && !isV2SpendingTransaction(doc))) {
            throw new Error(`После записи осталось legacy-операций: ${check.legacyDocs.length}`)
        }
        report.snapshotPath = snapshotPath
        report.applied = {
            written: updatedDocs.length,
            verifiedLegacyRemaining: check.legacyDocs.length,
            fetchedSpendingTransactions: fetched.filter(doc => doc.type === 'spending_transaction').length,
        }
    }
    if (reportPath) writeJson(reportPath, report, 0o600)
    console.log(JSON.stringify({
        dryRun: false,
        counts: report.counts,
        issues: {
            ambiguousTransactions: report.issues.ambiguousTransactions,
            issuesByCode: report.issues.issuesByCode,
            incompleteSidesCount: report.issues.incompleteSidesCount,
        },
        comparison: {
            all: {
                ok: report.comparison.all.ok,
                oldTotals: report.comparison.all.summary.oldTotals,
                newTotals: report.comparison.all.summary.newTotals,
            },
            importedGoogleSheets: report.comparison.importedGoogleSheets.ok,
        },
        snapshotPath,
        applied: report.applied,
        reportPath: reportPath ?? null,
    }, null, 2))
}

main().catch(error => {
    console.error(error?.stack ?? error)
    process.exitCode = 1
})
