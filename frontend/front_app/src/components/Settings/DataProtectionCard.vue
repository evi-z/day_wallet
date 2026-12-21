<template>
    <q-card flat bordered class="protection-card">
        <q-card-section class="settings-card__title">
            <span>Защита данных</span>
            <div class="backup-actions">
                <q-btn flat dense color="primary" no-caps icon="sym_o_download" label="Скачать снимок"
                    :loading="exporting" @click="downloadSnapshot" />
                <q-btn flat dense color="primary" no-caps icon="sym_o_upload" label="Открыть снимок"
                    :disable="loadingCopy || restoring" @click="fileInput?.click()" />
                <q-btn flat dense round icon="sym_o_refresh" aria-label="Обновить статус" @click="load" />
            </div>
        </q-card-section>
        <q-separator />
        <q-card-section class="backup-content">
            <div v-if="status" class="status-grid">
                <div class="status-item">
                    <span class="status-label">Фоновое копирование</span>
                    <q-badge :color="status.enabled ? 'teal-7' : 'grey-6'"
                        :label="status.enabled ? 'включено' : 'выключено'" />
                </div>
                <div class="status-item">
                    <span class="status-label">Воркер</span>
                    <q-badge :color="status.worker_running ? 'teal-7' : 'negative'"
                        :label="status.worker_running ? 'работает' : 'остановлен'" />
                </div>
                <div class="status-item">
                    <span class="status-label">Последняя копия</span>
                    <span class="status-value">{{ status.last_success_at ? formatDate(status.last_success_at) : 'ещё не создавалась' }}</span>
                </div>
                <div class="status-item">
                    <span class="status-label">Следующая</span>
                    <span class="status-value">{{ status.next_run_at ? formatDate(status.next_run_at) : 'по расписанию' }}</span>
                </div>
                <span v-if="status.destinations.length" class="status-label">
                    {{ status.destinations.map(item => item.kind === 'local' ? 'Локальный том' : 'WebDAV').join(', ') }}
                </span>
            </div>
            <q-banner v-if="status?.protection_warning" dense rounded class="bg-orange-1 text-orange-9">
                {{ status.protection_warning }}
            </q-banner>
            <div v-if="status?.last_attempt?.error" class="text-caption text-negative">
                Последняя ошибка: {{ status.last_attempt.error }}
            </div>
            <div v-if="artifacts.length" class="backup-picker">
                <q-select v-model="artifactId" outlined dense emit-value map-options
                    class="backup-select" label="Резервная копия"
                    :disable="loadingCopy || restoring" @update:model-value="clearPreview"
                    :options="artifacts.map(a => ({ value: a.id, label: (a.kind === 'pre_restore' ? 'До восстановления · ' : '') + formatDate(a.created_at) + ' · ' + formatSize(a.size) }))" />
                <q-btn outline color="primary" no-caps label="Сравнить с текущими данными"
                    :loading="loadingCopy" :disable="!artifactId || restoring" @click="openCopy" />
            </div>
            <input ref="fileInput" type="file" accept=".json,application/json" class="hidden" @change="handleFile" />

            <div v-if="preview" class="preview-block">
                <div class="section-caption">Предпросмотр восстановления</div>
                <div class="text-caption text-grey-8">
                    Изменено: {{ preview.summary.changed || 0 }},
                    отсутствует: {{ preview.summary.missing_in_current || 0 }},
                    без изменений: {{ preview.summary.unchanged || 0 }},
                    новые локальные (сохранятся): {{ preview.summary.newer_local || 0 }}.
                    <template v-if="preview.consistency && preview.consistency.verified === false">
                        Снимок из старого экспорта — согласованность не подтверждена.
                    </template>
                </div>
                <q-list dense separator class="preview-list">
                    <q-item v-for="doc in selectableDocuments" :key="doc.document_id" tag="label" dense>
                        <q-item-section side top>
                            <q-checkbox v-model="selectedIds" :disable="restoring" :val="doc.document_id" dense />
                        </q-item-section>
                        <q-item-section>
                            <q-item-label class="doc-id">{{ doc.document_id }}</q-item-label>
                            <q-item-label caption>
                                {{ doc.status === 'changed' ? `Изменений: ${doc.changes.length}` : 'Будет создан заново' }}
                            </q-item-label>
                            <q-item-label v-for="change in doc.changes" :key="JSON.stringify(change.path)"
                                caption class="doc-id">
                                <code>{{ change.path.join('.') }}</code>
                                {{ formatChange(change.before) }} → {{ formatChange(change.after) }}
                            </q-item-label>
                        </q-item-section>
                    </q-item>
                </q-list>
                <div v-if="preview.documents.some(doc => doc.status === 'newer_local')" class="text-caption text-grey-7">
                    Новые документы, которых нет в снимке, останутся без изменений.
                </div>
                <div class="row q-gutter-sm q-mt-sm">
                    <q-btn unelevated color="primary" no-caps label="Восстановить выбранное"
                        :loading="restoring" :disable="!selectedIds.length" @click="confirmRestore" />
                    <q-btn flat no-caps label="Отмена" :disable="restoring" @click="clearPreview" />
                </div>
                <div v-if="restoreResult" class="text-caption q-mt-sm">
                    Статус: {{ restoreStatusLabel(restoreResult.status) }}.
                    Применено: {{ restoreResult.applied?.length || 0 }}.
                    <template v-if="restoreResult.conflicts?.length">
                        Конфликты: {{ restoreResult.conflicts.map(item => item.document_id).join(', ') }}.
                    </template>
                    <template v-if="restoreResult.pending?.length">
                        Осталось: {{ restoreResult.pending.join(', ') }}.
                    </template>
                </div>
            </div>
        </q-card-section>
    </q-card>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useQuasar } from 'quasar'
import api from 'src/api'
import type { BackupArtifact, SnapshotDocument, SnapshotPreview, SnapshotRestoreResult, UserBackupStatus } from 'src/api/backup'

const $q = useQuasar()
const status = ref<UserBackupStatus | null>(null)
const artifacts = ref<BackupArtifact[]>([])
const artifactId = ref<string | null>(null)
const loadingCopy = ref(false)
const exporting = ref(false)
const restoring = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const snapshot = ref<unknown>(null)
const preview = ref<SnapshotPreview | null>(null)
const selectedIds = ref<string[]>([])
const restoreResult = ref<SnapshotRestoreResult | null>(null)

const selectableDocuments = computed<SnapshotDocument[]>(() => {
    if (!preview.value) return []
    return preview.value.documents.filter(doc => doc.status === 'changed' || doc.status === 'missing_in_current')
})

const formatChange = (value: unknown) => {
    if (value && typeof value === 'object' && '__missing__' in value) return 'нет значения'
    return JSON.stringify(value)
}

const load = async () => {
    try {
        status.value = await api.backup.fetchBackupStatus()
        artifacts.value = (await api.backup.listArtifacts()).items
        if (!artifacts.value.some(a => a.id === artifactId.value)) {
            artifactId.value = artifacts.value[0]?.id ?? null
        }
    } catch (error) {
        console.error('Не удалось загрузить статус защиты:', error)
    }
}

const formatDate = (value: string) => new Date(value).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })
const formatSize = (size: number) => {
    if (size < 1024) return `${size} Б`
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} КБ`
    return `${(size / 1024 / 1024).toFixed(1)} МБ`
}

const downloadSnapshot = async () => {
    if (exporting.value) return
    exporting.value = true
    try {
        const data = await api.backup.exportSnapshot()
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = `day_wallet_snapshot_${new Date().toISOString().slice(0, 10)}.json`
        link.click()
        URL.revokeObjectURL(url)
        $q.notify({ type: 'positive', message: 'Снимок скачан' })
    } catch (error) {
        $q.notify({ type: 'negative', message: errorMessage(error, 'Не удалось скачать снимок') })
    } finally {
        exporting.value = false
    }
}

const handleFile = async (event: Event) => {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    artifactId.value = null
    await previewCopy(async () => JSON.parse(await file.text()))
}

const openCopy = async () => {
    const id = artifactId.value
    if (id) await previewCopy(() => api.backup.readArtifact(id))
}

const previewCopy = async (read: () => Promise<unknown>) => {
    if (loadingCopy.value || restoring.value) return
    loadingCopy.value = true
    clearPreview()
    restoreResult.value = null
    try {
        const data = await read()
        const result = await api.backup.previewSnapshot(data)
        snapshot.value = data
        preview.value = result
        selectedIds.value = [...result.default_document_ids]
    } catch (error) {
        $q.notify({ type: 'negative', message: errorMessage(error, 'Не удалось проверить снимок') })
    } finally {
        loadingCopy.value = false
    }
}

const confirmRestore = () => {
    if (!selectedIds.value.length || restoring.value) return
    $q.dialog({
        title: 'Заменить выбранные документы?',
        message: `Выбрано документов: ${selectedIds.value.length}. Они будут заменены целиком. Более поздние правки в них будут потеряны. Сначала сервер сохранит и проверит копию текущего бюджета. Если это не удастся, восстановление не начнётся.`,
        cancel: { label: 'Отмена', flat: true, noCaps: true },
        ok: { label: 'Заменить данные', color: 'negative', noCaps: true },
        focus: 'cancel',
        persistent: true,
    }).onOk(() => { void applyRestore() })
}

const applyRestore = async () => {
    if (!preview.value || !snapshot.value || restoring.value) return
    const expected: Record<string, string | null> = {}
    for (const doc of selectableDocuments.value) {
        if (selectedIds.value.includes(doc.document_id)) {
            expected[doc.document_id] = doc.current_rev
        }
    }
    restoring.value = true
    try {
        restoreResult.value = await api.backup.restoreSnapshot({
            snapshot: snapshot.value,
            confirm_overwrite: true,
            expected_revisions: expected,
            document_ids: selectedIds.value,
        })
        if (restoreResult.value.status === 'succeeded') {
            $q.notify({ type: 'positive', message: 'Данные восстановлены' })
            clearPreview()
            setTimeout(() => window.location.reload(), 600)
        } else if (restoreResult.value.status === 'partial') {
            $q.notify({ type: 'warning', message: 'Восстановлено частично; обновите предпросмотр и повторите' })
            preview.value = await api.backup.previewSnapshot(snapshot.value)
            selectedIds.value = []
        } else {
            $q.notify({ type: 'negative', message: 'Восстановление остановлено: конфликт или устаревшая ревизия' })
        }
    } catch (error) {
        $q.notify({ type: 'negative', message: errorMessage(error, 'Не удалось восстановить снимок') })
    } finally {
        restoring.value = false
        void load()
    }
}

const clearPreview = () => {
    snapshot.value = null
    preview.value = null
    selectedIds.value = []
}

const restoreStatusLabel = (value?: string) => ({
    succeeded: 'успешно',
    partial: 'частично',
    failed: 'остановлено',
}[value || ''] || value || 'неизвестно')

const errorMessage = (error: unknown, fallback: string) => {
    const data = (error as { response?: { data?: { detail?: string } } })?.response?.data
    return data?.detail || (error instanceof Error ? error.message : fallback)
}

onMounted(load)
</script>

<style lang="scss" scoped>
.protection-card {
    border-radius: 10px;
    margin-top: 12px;
}
.protection-card .settings-card__title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 12px;
    padding: 6px 12px;
    font-size: 13px;
    font-weight: 600;
    color: #374151;
}
.backup-content {
    display: grid;
    gap: 10px;
    padding: 10px 12px 12px;
}
.backup-actions, .backup-picker, .status-grid, .status-item {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    min-width: 0;
}
.status-grid {
    gap: 6px 20px;
    font-size: 13px;
}
.status-item {
    gap: 6px;
}
.backup-select {
    flex: 1 1 230px;
    min-width: 0;
}
@media (max-width: 600px) {
    .backup-picker > * { width: 100%; }
    .backup-actions { gap: 2px; }
    .backup-actions :deep(.q-btn) { font-size: 12px; }
    .status-grid { justify-content: space-between; }
}
.status-label {
    color: #64748b;
}
.status-value {
    color: #172331;
}
.section-caption {
    font-size: 12px;
    font-weight: 600;
    color: #475569;
    margin-bottom: 4px;
}
.preview-block {
    border-top: 1px solid #e5e7eb;
    padding-top: 10px;
}
.preview-list {
    max-height: 240px;
    overflow-y: auto;
}
.doc-id {
    font-size: 12px;
    overflow-wrap: anywhere;
}
.hidden {
    display: none;
}
</style>
