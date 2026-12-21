import request from 'src/services/axios'

export type IntegrationInfo = {
    mcp_endpoint: string
    api_endpoint: string
    openapi_url: string
    oauth_authorization_server: string
    oauth_protected_resource: string
    read_scopes: string[]
    allowed_scopes: string[]
}

export type IntegrationToken = {
    id: string
    name: string
    token_prefix: string
    scopes: string[]
    created_at: string
    expires_at: string | null
    revoked_at: string | null
    last_used_at: string | null
    actor_type: string
    client_id: string | null
}

export type AuditItem = {
    id: number
    action: string
    target: string
    details: Record<string, unknown>
    created_at: string
}

export function fetchIntegrationsInfo() {
    return request<IntegrationInfo>({ url: 'integrations', method: 'get' })
}

export function fetchIntegrationTokens() {
    return request<{ tokens: IntegrationToken[], allowed_scopes: string[] }>({
        url: 'integrations/tokens', method: 'get',
    })
}

export function createIntegrationToken(data: { name: string, scopes: string[], expires_in_days?: number | null }) {
    return request<IntegrationToken & { token: string }>({
        url: 'integrations/tokens', method: 'post', data,
    })
}

export function revokeIntegrationToken(id: string) {
    return request<{ revoked: boolean, id: string }>({
        url: `integrations/tokens/${id}`, method: 'delete',
    })
}

export function fetchAudit(limit = 20) {
    return request<{ items: AuditItem[] }>({ url: 'audit', method: 'get', params: { limit } })
}
