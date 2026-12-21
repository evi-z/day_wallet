import request from 'src/services/axios'

export type UserBackupStatus = {
    enabled: boolean
    schedule_interval_hours: number
    worker_running: boolean
    worker_last_seen_at: string | null
    last_success_at: string | null
    last_attempt: {
        status: string
        at: string
        error_class: string | null
        error: string | null
    } | null
    next_run_at: string | null
    destinations: Array<{ kind: string }>
    last_artifact: { created_at: string, size: number } | null
    protection_warning: string | null
}

export type SnapshotDocument = {
    document_id: string
    status: 'changed' | 'missing_in_current' | 'unchanged' | 'newer_local'
    restore_default: boolean
    current_rev: string | null
    snapshot_rev: string | null
    changes: Array<{ path: string[], before: unknown, after: unknown }>
    action?: string
}

export type SnapshotPreview = {
    preview: boolean
    snapshot_checksum: string
    snapshot_created_at: string | null
    source: string | null
    consistency: { verified?: boolean } | null
    summary: Record<string, number>
    documents: SnapshotDocument[]
    default_document_ids: string[]
}

export type SnapshotRestoreResult = {
    preview: boolean
    restore_id?: string
    status?: string
    applied?: Array<{ document_id: string, action: string, new_rev: string }>
    conflicts?: Array<{ document_id: string, reason: string, [key: string]: unknown }>
    pending?: string[]
    newer_local_kept?: string[]
}

export type DocumentVersion = {
    id: string
    doc_id: string
    operation: string
    target: string
    actor_type: string
    actor_label: string | null
    before_rev: string | null
    after_rev: string | null
    status: string
    error: string | null
    created_at: string
    committed_at: string | null
    summary: string
}

export type RollbackPreview = {
    version_id: string
    document_id: string
    operation: string
    action: string
    can_apply: boolean
    conflicts: Array<{ path?: string[], reason: string, [key: string]: unknown }>
    changes: Array<{ path: string[], current: unknown, restored: unknown, already?: boolean }>
    current_rev: string | null
    new_rev: string | null
    preview: boolean
}

export type BackupDestination = {
    id: string
    kind: 'local' | 'webdav'
    name: string
    enabled: boolean
    config: Record<string, unknown>
    has_secret: boolean
    created_at: string
    updated_at: string
}

export type AdminBackupStatus = {
    settings: {
        enabled: boolean
        schedule_interval_hours: number
        retention_hourly: number
        retention_daily: number
        retention_weekly: number
        retention_count: number
        updated_at: string
    }
    encryption_key_configured: boolean
    worker: { running: boolean, last_seen_at: string | null, age_seconds?: number, reason?: string | null }
    destinations: BackupDestination[]
    recent_jobs: Array<Record<string, unknown>>
    artifacts: Array<Record<string, unknown>>
}

export function fetchCapabilities() {
    return request<{ capabilities: Record<string, boolean> }>({ url: 'capabilities', method: 'get' })
}

export function fetchBackupStatus() {
    return request<UserBackupStatus>({ url: 'backup/status', method: 'get' })
}

export type BackupArtifact = { kind: string, id: string, created_at: string, size: number, verified_at: string }

export function listArtifacts() {
    return request<{ items: BackupArtifact[] }>({ url: 'backup/artifacts', method: 'get' })
}

export function readArtifact(id: string) {
    return request<Record<string, unknown>>({ url: `backup/artifacts/${encodeURIComponent(id)}`, method: 'get' })
}

export function exportSnapshot() {
    return request<Record<string, unknown>>({ url: 'backup/snapshot/export', method: 'get' })
}

export function previewSnapshot(snapshot: unknown) {
    return request<SnapshotPreview>({ url: 'backup/snapshot/preview', method: 'post', data: { snapshot } })
}

export function restoreSnapshot(data: {
    snapshot: unknown
    confirm_overwrite: boolean
    expected_revisions: Record<string, string | null>
    document_ids?: string[]
    dry_run?: boolean
}) {
    return request<SnapshotRestoreResult>({ url: 'backup/snapshot/restore', method: 'post', timeout: 120000, data })
}

export function fetchVersions(limit = 50) {
    return request<{ items: DocumentVersion[] }>({ url: 'versions', method: 'get', params: { limit } })
}

export function rollbackVersion(versionId: string, data: { expected_rev?: string | null, dry_run?: boolean, idempotency_key?: string }) {
    return request<RollbackPreview & { new_version_id?: string }>({
        url: `versions/${versionId}/rollback`, method: 'post', data,
    })
}

export function fetchAdminBackupStatus() {
    return request<AdminBackupStatus>({ url: 'admin/backup/status', method: 'get' })
}

export function updateAdminBackupSettings(data: Record<string, unknown>) {
    return request<AdminBackupStatus['settings']>({ url: 'admin/backup/settings', method: 'put', data })
}

export function createBackupDestination(data: Record<string, unknown>) {
    return request<BackupDestination>({ url: 'admin/backup/destinations', method: 'post', data })
}

export function updateBackupDestination(id: string, data: Record<string, unknown>) {
    return request<BackupDestination>({ url: `admin/backup/destinations/${id}`, method: 'patch', data })
}

export function deleteBackupDestination(id: string) {
    return request<{ deleted: boolean, id: string }>({ url: `admin/backup/destinations/${id}`, method: 'delete' })
}

export function testBackupDestination(id: string) {
    return request<{ ok: boolean, error?: string, error_class?: string }>({
        url: `admin/backup/destinations/${id}/test`, method: 'post',
    })
}

export function runAdminBackup(userId?: number) {
    return request<{ count: number, jobs: Array<Record<string, unknown>> }>({
        url: 'admin/backup/run', method: 'post', data: userId ? { user_id: userId } : {},
    })
}
