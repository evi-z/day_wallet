<template>
    <q-card flat bordered class="admin-card">
        <q-card-section class="settings-card__title row items-center justify-between">
            <span>Резервное копирование экземпляра</span>
            <q-btn flat dense round icon="sym_o_refresh" aria-label="Обновить состояние" @click="load" />
        </q-card-section>
        <q-separator />
        <q-card-section class="column q-gutter-y-md">
            <div v-if="status" class="status-grid">
                <div class="status-item">
                    <span class="status-label">Воркер</span>
                    <q-badge :color="status.worker.running ? 'teal-7' : 'negative'"
                        :label="status.worker.running ? 'работает' : 'остановлен'" />
                </div>
                <div class="status-item">
                    <span class="status-label">Ключ шифрования</span>
                    <q-badge :color="status.encryption_key_configured ? 'teal-7' : 'negative'"
                        :label="status.encryption_key_configured ? 'настроен' : 'не задан'" />
                </div>
                <div class="status-item">
                    <span class="status-label">Последний heartbeat</span>
                    <span class="status-value">{{ status.worker.last_seen_at ? formatDate(status.worker.last_seen_at) : 'нет' }}</span>
                </div>
            </div>
            <q-banner v-if="status && !status.encryption_key_configured" dense rounded class="bg-orange-1 text-orange-9">
                Задайте BACKEND_BACKUP_KEY в окружении backend и worker — без ключа архивы не создаются.
            </q-banner>

            <div v-if="status" class="settings-form">
                <div class="section-caption">Расписание и хранение</div>
                <div class="row q-gutter-sm wrap items-center">
                    <q-toggle v-model="settingsForm.enabled" label="Фоновое копирование" />
                    <q-input v-model.number="settingsForm.schedule_interval_hours" dense outlined type="number"
                        label="Интервал, ч" class="num-input" />
                    <q-toggle v-model="limitByCount" label="Только последние N" />
                    <q-input v-if="limitByCount" v-model.number="settingsForm.retention_count"
                        dense outlined type="number" min="1" max="10000" label="Копий" class="num-input" />
                    <template v-else>
                        <q-input v-model.number="settingsForm.retention_hourly" dense outlined type="number"
                            label="Часовых" class="num-input" />
                        <q-input v-model.number="settingsForm.retention_daily" dense outlined type="number"
                            label="Дневных" class="num-input" />
                        <q-input v-model.number="settingsForm.retention_weekly" dense outlined type="number"
                            label="Недельных" class="num-input" />
                    </template>
                    <q-btn unelevated no-caps color="primary" label="Сохранить" :loading="savingSettings" @click="saveSettings" />
                </div>
                <div class="text-caption text-grey-7">
                    После следующей успешной копии лишние архивы удалятся отдельно для каждого пользователя и хранилища.
                    Последняя копия перед восстановлением сохраняется сверх лимита.
                </div>
            </div>

            <div>
                <div class="section-caption row items-center justify-between">
                    <span>Назначения</span>
                    <q-btn flat dense no-caps color="primary" icon="sym_o_add" label="Добавить" @click="destinationDialog = true" />
                </div>
                <div v-if="!status?.destinations?.length" class="text-caption text-grey-7">Назначения не настроены.</div>
                <q-list v-else dense separator>
                    <q-item v-for="dest in status.destinations" :key="dest.id">
                        <q-item-section>
                            <q-item-label class="dest-title">
                                {{ dest.name }}
                                <q-badge color="grey-7" :label="dest.kind === 'local' ? 'локальный том' : 'WebDAV'" />
                                <q-badge v-if="!dest.enabled" color="grey-5" label="выключено" />
                            </q-item-label>
                            <q-item-label caption class="dest-config">{{ destinationSummary(dest) }}</q-item-label>
                            <q-item-label v-if="testResults[dest.id]" caption
                                :class="testResults[dest.id]?.ok ? 'text-teal-8' : 'text-negative'">
                                {{ testResults[dest.id]?.ok ? 'Соединение проверено' : `Ошибка: ${testResults[dest.id]?.error}` }}
                            </q-item-label>
                        </q-item-section>
                        <q-item-section side>
                            <div class="row q-gutter-xs">
                                <q-btn flat dense no-caps size="sm" color="primary" label="Проверить"
                                    :loading="testingId === dest.id" @click="testDestination(dest)" />
                                <q-btn flat dense no-caps size="sm" :label="dest.enabled ? 'Выключить' : 'Включить'"
                                    @click="toggleDestination(dest)" />
                                <q-btn flat dense round size="sm" icon="sym_o_delete" color="negative"
                                    aria-label="Удалить назначение" @click="removeDestination(dest)" />
                            </div>
                        </q-item-section>
                    </q-item>
                </q-list>
            </div>

            <div class="row q-gutter-sm wrap items-center">
                <q-btn unelevated no-caps color="primary" icon="sym_o_backup" label="Создать копии сейчас"
                    :loading="running" @click="runBackup" />
                <span class="text-caption text-grey-7">Ручной запуск создаёт копии всех активных пользователей по включённым назначениям.</span>
            </div>

            <div v-if="status?.recent_jobs?.length">
                <div class="section-caption">Последние задания</div>
                <q-list dense separator class="jobs-list">
                    <q-item v-for="job in status.recent_jobs.slice(0, 10)" :key="String(job.id)">
                        <q-item-section>
                            <q-item-label class="job-title">
                                Пользователь #{{ job.user_id }}
                                <q-badge :color="jobStatusColor(String(job.status))" :label="jobStatusLabel(String(job.status))" />
                                <q-badge v-if="job.verified" color="teal-7" label="проверено" />
                            </q-item-label>
                            <q-item-label caption>
                                попытка {{ job.attempt }}/{{ job.max_attempts }} · {{ formatDate(String(job.scheduled_for)) }}
                                <template v-if="job.size"> · {{ formatSize(Number(job.size)) }}</template>
                            </q-item-label>
                            <q-item-label v-if="job.last_error" caption class="text-negative">{{ job.last_error }}</q-item-label>
                        </q-item-section>
                    </q-item>
                </q-list>
            </div>

            <div v-if="status?.artifacts?.length" class="text-caption text-grey-7">
                Артефактов в истории: {{ status.artifacts.length }},
                активных: {{ status.artifacts.filter(item => !item.deleted_at).length }}.
            </div>
        </q-card-section>

        <q-dialog v-model="destinationDialog">
            <q-card class="destination-dialog">
                <q-card-section class="text-subtitle1">Новое назначение</q-card-section>
                <q-card-section class="column q-gutter-y-sm">
                    <q-input v-model="destinationForm.name" dense outlined label="Название" />
                    <q-select v-model="destinationForm.kind" dense outlined emit-value map-options
                        :options="[{ label: 'Локальный том', value: 'local' }, { label: 'WebDAV', value: 'webdav' }]"
                        label="Тип" />
                    <template v-if="destinationForm.kind === 'local'">
                        <q-input v-model="destinationForm.path" dense outlined label="Абсолютный путь в контейнере"
                            placeholder="/app/backups" />
                    </template>
                    <template v-else>
                        <q-input v-model="destinationForm.url" dense outlined label="URL WebDAV" placeholder="https://dav.example/dir" />
                        <q-input v-model="destinationForm.username" dense outlined label="Логин" />
                        <q-input v-model="destinationForm.password" dense outlined type="password" label="Пароль" />
                        <q-input v-model="destinationForm.remote_dir" dense outlined label="Каталог (необязательно)" />
                        <div class="row q-gutter-md">
                            <q-toggle v-model="destinationForm.allow_private" label="Разрешить частный/локальный сервер" />
                        </div>
                    </template>
                </q-card-section>
                <q-card-actions align="right">
                    <q-btn flat no-caps label="Отмена" v-close-popup />
                    <q-btn unelevated no-caps color="primary" label="Добавить" :loading="creatingDestination"
                        :disable="!destinationForm.name.trim()" @click="createDestination" />
                </q-card-actions>
            </q-card>
        </q-dialog>
    </q-card>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { useQuasar } from 'quasar'
import api from 'src/api'
import type { AdminBackupStatus, BackupDestination } from 'src/api/backup'

const $q = useQuasar()
const status = ref<AdminBackupStatus | null>(null)
const savingSettings = ref(false)
const running = ref(false)
const destinationDialog = ref(false)
const creatingDestination = ref(false)
const testingId = ref<string | null>(null)
const testResults = reactive<Record<string, { ok: boolean, error?: string }>>({})
const limitByCount = ref(false)
const settingsForm = reactive({
    enabled: false,
    schedule_interval_hours: 1,
    retention_hourly: 24,
    retention_daily: 7,
    retention_weekly: 4,
    retention_count: 24,
})
const destinationForm = reactive({
    name: '',
    kind: 'local' as 'local' | 'webdav',
    path: '/app/backups',
    url: '',
    username: '',
    password: '',
    remote_dir: '',
    allow_private: false,
})

const load = async () => {
    try {
        const next = await api.backup.fetchAdminBackupStatus()
        status.value = next
        limitByCount.value = next.settings.retention_count > 0
        Object.assign(settingsForm, {
            enabled: next.settings.enabled,
            schedule_interval_hours: next.settings.schedule_interval_hours,
            retention_hourly: next.settings.retention_hourly,
            retention_daily: next.settings.retention_daily,
            retention_weekly: next.settings.retention_weekly,
            retention_count: next.settings.retention_count || 24,
        })
    } catch (error) {
        console.error('Не удалось загрузить настройки резервного копирования:', error)
    }
}

const saveSettings = async () => {
    const count = limitByCount.value ? settingsForm.retention_count : 0
    if (limitByCount.value && (!Number.isInteger(count) || count < 1 || count > 10000)) {
        $q.notify({ type: 'warning', message: 'Укажите целое число копий от 1 до 10 000' })
        return
    }
    savingSettings.value = true
    try {
        await api.backup.updateAdminBackupSettings({ ...settingsForm, retention_count: count })
        $q.notify({ type: 'positive', message: 'Настройки сохранены' })
        await load()
    } catch (error) {
        $q.notify({ type: 'negative', message: errorMessage(error, 'Не удалось сохранить настройки') })
    } finally {
        savingSettings.value = false
    }
}

const createDestination = async () => {
    if (creatingDestination.value) return
    creatingDestination.value = true
    try {
        const payload: Record<string, unknown> = {
            kind: destinationForm.kind,
            name: destinationForm.name.trim(),
        }
        if (destinationForm.kind === 'local') {
            payload.config = { path: destinationForm.path.trim() }
        } else {
            payload.config = {
                url: destinationForm.url.trim(),
                username: destinationForm.username.trim(),
                remote_dir: destinationForm.remote_dir.trim(),
                verify_tls: true,
                allow_private: destinationForm.allow_private,
            }
            payload.secret = destinationForm.password
        }
        await api.backup.createBackupDestination(payload)
        destinationDialog.value = false
        destinationForm.name = ''
        destinationForm.password = ''
        $q.notify({ type: 'positive', message: 'Назначение добавлено' })
        await load()
    } catch (error) {
        $q.notify({ type: 'negative', message: errorMessage(error, 'Не удалось добавить назначение') })
    } finally {
        creatingDestination.value = false
    }
}

const testDestination = async (dest: BackupDestination) => {
    testingId.value = dest.id
    try {
        testResults[dest.id] = await api.backup.testBackupDestination(dest.id)
    } catch (error) {
        testResults[dest.id] = { ok: false, error: errorMessage(error, 'Ошибка проверки') }
    } finally {
        testingId.value = null
    }
}

const toggleDestination = async (dest: BackupDestination) => {
    try {
        await api.backup.updateBackupDestination(dest.id, { enabled: !dest.enabled })
        await load()
    } catch (error) {
        $q.notify({ type: 'negative', message: errorMessage(error, 'Не удалось изменить назначение') })
    }
}

const removeDestination = (dest: BackupDestination) => {
    $q.dialog({
        title: 'Удалить назначение?',
        message: `«${dest.name}» перестанет получать новые копии. Уже загруженные файлы не удаляются.`,
        cancel: true,
        persistent: true,
    }).onOk(async () => {
        try {
            await api.backup.deleteBackupDestination(dest.id)
            await load()
            $q.notify({ type: 'positive', message: 'Назначение удалено' })
        } catch (error) {
            $q.notify({ type: 'negative', message: errorMessage(error, 'Не удалось удалить назначение') })
        }
    })
}

const runBackup = async () => {
    running.value = true
    try {
        const result = await api.backup.runAdminBackup()
        $q.notify({ type: 'positive', message: `Заданий создано: ${result.count}` })
        await load()
    } catch (error) {
        $q.notify({ type: 'negative', message: errorMessage(error, 'Не удалось запустить копирование') })
    } finally {
        running.value = false
    }
}

const destinationSummary = (dest: BackupDestination) => {
    if (dest.kind === 'local') return String(dest.config.path || '')
    const config = dest.config
    return `${config.url || ''}${config.remote_dir ? `/${config.remote_dir}` : ''} · ${config.allow_private ? 'частный сервер разрешён' : 'только публичный HTTPS'}`
}
const formatDate = (value: string) => new Date(value).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })
const formatSize = (size: number) => {
    if (size < 1024) return `${size} Б`
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} КБ`
    return `${(size / 1024 / 1024).toFixed(1)} МБ`
}
const jobStatusLabel = (status: string) => ({
    queued: 'в очереди',
    running: 'выполняется',
    retrying: 'повтор',
    succeeded: 'успешно',
    failed: 'ошибка',
    skipped: 'пропущено · служебный аккаунт без бюджета',
}[status] || status)
const jobStatusColor = (status: string) => ({
    queued: 'grey-6',
    running: 'blue-6',
    retrying: 'orange-8',
    succeeded: 'teal-7',
    failed: 'negative',
}[status] || 'grey-6')
const errorMessage = (error: unknown, fallback: string) => {
    const data = (error as { response?: { data?: { detail?: string } } })?.response?.data
    return data?.detail || (error instanceof Error ? error.message : fallback)
}

onMounted(load)
</script>

<style lang="scss" scoped>
.admin-card {
    border-radius: 10px;
    margin-top: 12px;
}
.admin-card .settings-card__title {
    padding: 12px 16px;
    font-size: 13px;
    font-weight: 600;
    color: #374151;
}
.status-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: 8px 16px;
}
.status-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 13px;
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
.num-input {
    width: 118px;
}
.dest-title,
.job-title {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    font-size: 13px;
}
.dest-config {
    overflow-wrap: anywhere;
}
.jobs-list {
    max-height: 280px;
    overflow-y: auto;
}
.destination-dialog {
    width: min(480px, 94vw);
    max-width: 94vw;
}
</style>
