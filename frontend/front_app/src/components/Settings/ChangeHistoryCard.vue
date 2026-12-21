<template>
    <q-card flat bordered class="history-card">
        <q-card-section class="settings-card__title row items-center justify-between">
            <span>История изменений</span>
            <q-btn flat dense round icon="sym_o_refresh" aria-label="Обновить историю" @click="load" />
        </q-card-section>
        <q-separator />
        <q-card-section>
            <div class="text-caption text-grey-7 q-mb-sm">
                Записи через API и MCP сохраняют версию до изменения. Откат возвращает только поля выбранной операции.
            </div>
            <div v-if="!versions.length && !loading" class="text-caption text-grey-7">Пока нет записанных изменений.</div>
            <q-list v-else dense separator class="history-list">
                <q-item v-for="item in versions" :key="item.id" class="history-item">
                    <q-item-section>
                        <q-item-label class="history-title">
                            {{ item.summary }}
                            <q-badge v-if="item.status === 'committed'" color="teal-7" label="применено" />
                            <q-badge v-else-if="item.status === 'failed'" color="grey-6" label="не применено" />
                            <q-badge v-else color="orange-8" :label="item.status" />
                        </q-item-label>
                        <q-item-label caption class="history-meta">
                            {{ item.actor_type === 'integration' ? 'Агент' : item.actor_type === 'oauth' ? 'OAuth' : 'Пользователь' }}
                            <template v-if="item.actor_label"> · {{ item.actor_label }}</template>
                            · {{ formatDate(item.created_at) }}
                        </q-item-label>
                        <q-item-label caption class="history-target">{{ item.target }}</q-item-label>
                    </q-item-section>
                    <q-item-section side>
                        <q-btn v-if="item.status === 'committed' && item.operation !== 'version.rollback.delete'" flat dense no-caps
                            color="primary" label="Откат" :loading="previewLoading === item.id" @click="openRollback(item)" />
                    </q-item-section>
                </q-item>
            </q-list>
        </q-card-section>

        <q-dialog v-model="dialog">
            <q-card class="rollback-dialog">
                <q-card-section class="text-subtitle1">Откат изменения</q-card-section>
                <q-card-section v-if="preview" class="column q-gutter-y-sm">
                    <div class="text-caption text-grey-8">{{ preview.operation }} · {{ preview.document_id }}</div>
                    <template v-if="preview.action === 'delete'">
                        <div class="text-body2">Будет удалён документ, созданный этой операцией, если он не менялся после создания.</div>
                    </template>
                    <template v-else>
                        <div v-for="change in preview.changes" :key="change.path.join('.')" class="change-row">
                            <code class="change-path">{{ formatPath(change.path) }}</code>
                            <span class="change-value">{{ formatValue(change.current) }} → {{ formatValue(change.restored) }}</span>
                            <q-badge v-if="change.already" color="grey-6" label="уже откачено" />
                        </div>
                    </template>
                    <q-banner v-if="!preview.can_apply" dense rounded class="bg-red-1 text-red-9">
                        Конфликт с последующими изменениями:
                        <div v-for="conflict in preview.conflicts" :key="conflict.path?.join('.') || conflict.reason">
                            {{ conflict.path ? formatPath(conflict.path) : 'документ' }} — {{ conflict.reason }}
                        </div>
                    </q-banner>
                    <div v-else class="text-caption text-grey-7">Последующие изменения в других полях сохранятся.</div>
                </q-card-section>
                <q-card-actions align="right">
                    <q-btn flat no-caps label="Закрыть" v-close-popup />
                    <q-btn unelevated no-caps color="primary" label="Откатить"
                        :disable="!preview?.can_apply" :loading="applying" @click="applyRollback" />
                </q-card-actions>
            </q-card>
        </q-dialog>
    </q-card>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useQuasar } from 'quasar'
import api from 'src/api'
import type { DocumentVersion, RollbackPreview } from 'src/api/backup'

const $q = useQuasar()
const versions = ref<DocumentVersion[]>([])
const loading = ref(false)
const dialog = ref(false)
const preview = ref<RollbackPreview | null>(null)
const currentVersion = ref<DocumentVersion | null>(null)
const previewLoading = ref<string | null>(null)
const applying = ref(false)

const load = async () => {
    loading.value = true
    try {
        versions.value = (await api.backup.fetchVersions(50)).items
    } catch (error) {
        console.error('Не удалось загрузить историю изменений:', error)
    } finally {
        loading.value = false
    }
}

const openRollback = async (item: DocumentVersion) => {
    previewLoading.value = item.id
    try {
        currentVersion.value = item
        preview.value = await api.backup.rollbackVersion(item.id, { dry_run: true })
        dialog.value = true
    } catch (error) {
        $q.notify({ type: 'negative', message: errorMessage(error, 'Не удалось подготовить откат') })
    } finally {
        previewLoading.value = null
    }
}

const applyRollback = async () => {
    if (!currentVersion.value || !preview.value?.can_apply || applying.value) return
    applying.value = true
    try {
        await api.backup.rollbackVersion(currentVersion.value.id, {
            expected_rev: preview.value.current_rev,
            idempotency_key: `ui-rollback-${currentVersion.value.id}-${preview.value.current_rev}`,
        })
        $q.notify({ type: 'positive', message: 'Изменение откачено' })
        dialog.value = false
        await load()
        setTimeout(() => window.location.reload(), 600)
    } catch (error) {
        $q.notify({ type: 'negative', message: errorMessage(error, 'Откат остановлен') })
    } finally {
        applying.value = false
    }
}

const formatDate = (value: string) => new Date(value).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })
const formatPath = (path: string[]) => path.map(token => token.startsWith('@id:') ? `[id=${token.slice(4)}]` : token).join('.')
const formatValue = (value: unknown) => {
    if (value && typeof value === 'object' && '__missing__' in (value as Record<string, unknown>)) return '—'
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    return text.length > 60 ? text.slice(0, 57) + '…' : text
}
const errorMessage = (error: unknown, fallback: string) => {
    const data = (error as { response?: { data?: { detail?: string } } })?.response?.data
    return data?.detail || (error instanceof Error ? error.message : fallback)
}

onMounted(load)
</script>

<style lang="scss" scoped>
.history-card {
    border-radius: 10px;
    margin-top: 12px;
}
.history-card .settings-card__title {
    padding: 12px 16px;
    font-size: 13px;
    font-weight: 600;
    color: #374151;
}
.history-list {
    max-height: 360px;
    overflow-y: auto;
}
.history-title {
    font-size: 13px;
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
}
.history-meta,
.history-target {
    overflow-wrap: anywhere;
}
.rollback-dialog {
    width: min(560px, 94vw);
    max-width: 94vw;
}
.change-row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    align-items: baseline;
    font-size: 12px;
}
.change-path {
    color: #475569;
    overflow-wrap: anywhere;
}
.change-value {
    color: #172331;
    overflow-wrap: anywhere;
}
</style>
