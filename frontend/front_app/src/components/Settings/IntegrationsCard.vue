<template>
    <q-card flat bordered class="integrations-card">
        <q-card-section class="settings-card__title">Интеграции и API</q-card-section>
        <q-separator />
        <q-card-section class="column q-gutter-y-md">
            <div class="text-caption text-grey-7">
                Агенты работают через REST API и MCP с теми же расчётами, что и приложение.
                Сервер видит только документы, синхронизированные с CouchDB.
            </div>
            <div class="endpoint-grid">
                <div class="endpoint-row">
                    <span class="endpoint-label">MCP</span>
                    <code class="endpoint-value">{{ mcpUrl }}</code>
                    <q-btn flat dense round size="sm" icon="sym_o_content_copy" aria-label="Скопировать адрес MCP"
                        @click="copy(mcpUrl)" />
                </div>
                <div class="endpoint-row">
                    <span class="endpoint-label">REST API</span>
                    <span class="endpoint-value">{{ baseOrigin }}{{ info?.api_endpoint || '/api/v1' }}</span>
                    <q-btn flat dense no-caps size="sm" color="primary" label="OpenAPI"
                        :href="apiDocsUrl" target="_blank" rel="noopener" />
                </div>
            </div>

            <q-expansion-item dense header-class="integration-form-header" icon="sym_o_key" label="Новое подключение">
                <div class="column q-gutter-y-sm q-pt-sm">
                    <q-input v-model="form.name" dense outlined label="Название" placeholder="Felix, ChatGPT, скрипт…" />
                    <div class="text-caption text-grey-8">Разрешения</div>
                    <div class="scope-grid">
                        <q-checkbox v-for="scope in scopeOptions" :key="scope.value" dense
                            v-model="form.scopes" :val="scope.value" :label="scope.label" />
                    </div>
                    <div class="row q-gutter-sm items-center">
                        <q-select v-model="form.expires" dense outlined emit-value map-options
                            :options="expiresOptions" label="Срок действия" class="expires-select" />
                        <q-btn unelevated no-caps color="primary" icon="sym_o_add" label="Создать токен"
                            :loading="creating" :disable="!canCreate" @click="createToken" />
                    </div>
                    <div class="text-caption text-grey-7">
                        Токен показывается один раз. Для ChatGPT можно подключить MCP по OAuth.
                    </div>
                </div>
            </q-expansion-item>

            <div>
                <div class="section-caption">Подключённые клиенты</div>
                <div v-if="!tokens.length" class="text-caption text-grey-7">Пока нет подключений.</div>
                <q-list v-else dense separator class="token-list">
                    <q-item v-for="token in tokens" :key="token.id" class="token-item">
                        <q-item-section>
                            <q-item-label>
                                {{ token.name }}
                                <q-badge v-if="token.revoked_at" color="grey-6" label="отозван" />
                                <q-badge v-else-if="isExpired(token)" color="orange-8" label="истёк" />
                                <q-badge v-else color="teal-7" :label="token.actor_type === 'oauth' ? 'OAuth' : 'токен'" />
                            </q-item-label>
                            <q-item-label caption>{{ tokenScopes(token) }}</q-item-label>
                            <q-item-label caption>
                                {{ tokenPrefix(token) }}
                                <template v-if="token.last_used_at"> · использован {{ formatDate(token.last_used_at) }}</template>
                                <template v-else> · ещё не использован</template>
                            </q-item-label>
                        </q-item-section>
                        <q-item-section side>
                            <q-btn v-if="!token.revoked_at" flat dense no-caps color="negative" label="Отозвать"
                                @click="revoke(token)" />
                        </q-item-section>
                    </q-item>
                </q-list>
            </div>

            <div v-if="audit.length">
                <div class="section-caption">Последние действия через API</div>
                <q-list dense class="audit-list">
                    <q-item v-for="item in audit" :key="item.id" class="audit-item">
                        <q-item-section>
                            <q-item-label class="audit-action">{{ actionLabel(item.action) }}</q-item-label>
                            <q-item-label caption>{{ item.target }} · {{ formatDate(item.created_at) }}</q-item-label>
                        </q-item-section>
                    </q-item>
                </q-list>
            </div>
        </q-card-section>

        <q-dialog v-model="tokenDialog">
            <q-card class="token-dialog">
                <q-card-section class="text-subtitle1">Токен создан</q-card-section>
                <q-card-section class="column q-gutter-y-sm">
                    <div class="text-caption text-grey-8">
                        Скопируйте сейчас — повторно токен не показывается.
                    </div>
                    <code class="token-reveal">{{ createdToken }}</code>
                </q-card-section>
                <q-card-actions align="right">
                    <q-btn flat no-caps label="Скопировать" color="primary" @click="copy(createdToken)" />
                    <q-btn v-close-popup flat no-caps label="Готово" />
                </q-card-actions>
            </q-card>
        </q-dialog>
    </q-card>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { Notify, useQuasar } from 'quasar'
import api from 'src/api'
import type { AuditItem, IntegrationInfo, IntegrationToken } from 'src/api/integrations'

const $q = useQuasar()
const info = ref<IntegrationInfo | null>(null)
const tokens = ref<IntegrationToken[]>([])
const audit = ref<AuditItem[]>([])
const creating = ref(false)
const tokenDialog = ref(false)
const createdToken = ref('')

const scopeOptions = [
    { value: 'budget:read', label: 'Бюджет: чтение' },
    { value: 'budget:write', label: 'Бюджет: изменение' },
    { value: 'savings:read', label: 'Сбережения: чтение' },
    { value: 'savings:write', label: 'Сбережения: изменение' },
    { value: 'pulse:read', label: 'Пульс: чтение' },
    { value: 'pulse:write', label: 'Пульс: изменение' },
]
const expiresOptions = [
    { label: 'Без срока', value: 0 },
    { label: '30 дней', value: 30 },
    { label: '90 дней', value: 90 },
    { label: '365 дней', value: 365 },
]
const form = reactive({ name: '', scopes: ['budget:read', 'savings:read', 'pulse:read'], expires: 0 })
const baseOrigin = computed(() => window.location.origin)
const mcpUrl = computed(() => `${window.location.origin}/mcp`)
const apiDocsUrl = computed(() => `${window.location.origin}${info.value?.openapi_url || '/api/v1/openapi.json'}`)
const canCreate = computed(() => !!form.name.trim() && form.scopes.length > 0)

const load = async () => {
    try {
        const [nextInfo, nextTokens, nextAudit] = await Promise.all([
            api.integrations.fetchIntegrationsInfo(),
            api.integrations.fetchIntegrationTokens(),
            api.integrations.fetchAudit(12),
        ])
        info.value = nextInfo
        tokens.value = nextTokens.tokens
        audit.value = nextAudit.items
    } catch (error) {
        console.error('Не удалось загрузить интеграции:', error)
    }
}

const createToken = async () => {
    if (!canCreate.value || creating.value) return
    creating.value = true
    try {
        const result = await api.integrations.createIntegrationToken({
            name: form.name.trim(),
            scopes: form.scopes,
            expires_in_days: form.expires || null,
        })
        createdToken.value = result.token
        tokenDialog.value = true
        form.name = ''
        await load()
    } catch (error) {
        $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось создать токен' })
    } finally {
        creating.value = false
    }
}

const revoke = async (token: IntegrationToken) => {
    try {
        await api.integrations.revokeIntegrationToken(token.id)
        await load()
        Notify.create({ type: 'positive', message: 'Доступ отозван' })
    } catch (error) {
        $q.notify({ type: 'negative', message: error instanceof Error ? error.message : 'Не удалось отозвать доступ' })
    }
}

const copy = async (value: string) => {
    try {
        await navigator.clipboard.writeText(value)
        Notify.create({ type: 'positive', message: 'Скопировано' })
    } catch {
        $q.notify({ type: 'warning', message: 'Буфер обмена недоступен' })
    }
}

const isExpired = (token: IntegrationToken) => !!token.expires_at && token.expires_at <= new Date().toISOString()
const tokenScopes = (token: IntegrationToken) => token.scopes.join(', ')
const tokenPrefix = (token: IntegrationToken) => token.actor_type === 'oauth' && token.client_id ? token.client_id : token.token_prefix + '…'
const formatDate = (value: string) => new Date(value).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })
const actionLabels: Record<string, string> = {
    'savings.placement.update': 'Изменено размещение',
    'savings.holding.set': 'Изменена сумма размещения',
    'savings.adjustment.set': 'Изменена корректировка сбережений',
    'budget.period.create': 'Создан период бюджета',
    'budget.allocations.set': 'Изменены распределения',
    'pulse.daily_fact.set': 'Изменён дневной факт Пульса',
    'integration.token.create': 'Создан токен интеграции',
    'integration.token.revoke': 'Отозван токен интеграции',
}
const actionLabel = (action: string) => actionLabels[action] || action

onMounted(load)
</script>

<style lang="scss" scoped>
.integrations-card {
    border-radius: 10px;
    margin-top: 12px;
}
.integrations-card .settings-card__title {
    padding: 12px 16px;
    font-size: 13px;
    font-weight: 600;
    color: #374151;
}
.endpoint-grid {
    display: grid;
    gap: 6px;
}
.endpoint-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex-wrap: wrap;
}
.endpoint-label {
    width: 72px;
    color: #64748b;
    font-size: 12px;
}
.endpoint-value {
    font-size: 12px;
    overflow-wrap: anywhere;
    color: #172331;
}
.integration-form-header {
    font-size: 13px;
    font-weight: 500;
}
.scope-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 0 12px;
}
.expires-select {
    min-width: 150px;
}
.section-caption {
    margin-bottom: 4px;
    color: #64748b;
    font-size: 12px;
}
.token-reveal {
    display: block;
    padding: 10px;
    border-radius: 6px;
    background: #f1f5f9;
    overflow-wrap: anywhere;
    user-select: all;
}
.token-dialog {
    width: min(560px, 92vw);
}
.audit-action {
    font-size: 13px;
}
</style>
