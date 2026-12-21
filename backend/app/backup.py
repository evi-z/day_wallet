from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.backup_storage import (
    BackupError,
    LocalStorage,
    PermanentBackupError,
    TransientBackupError,
    decrypt_snapshot,
    encrypt_snapshot,
    get_backup_key,
    storage_from_config,
)
from app.couchdb import CouchDBClient
from app.db import now_iso
from app.errors import ApiError, ConflictError, ForbiddenError, NotFoundError, ValidationError
from app.security import Principal, couchdb_db_name
from app.settings import settings
from app.snapshots import build_user_snapshot, snapshot_checksum, validate_snapshot

DEFAULT_SETTINGS = {
    "enabled": 0,
    "schedule_interval_hours": 1,
    "retention_hourly": 24,
    "retention_daily": 7,
    "retention_weekly": 4,
}


def require_admin(principal: Principal) -> None:
    if not principal.is_admin_session:
        raise ForbiddenError("Управление резервным копированием доступно только администратору после входа в приложение")


def _now_dt() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _parse_iso(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _audit(conn, principal: Principal | None, action: str, target: str, details: dict | None = None, *,
           actor_type: str | None = None, actor_id: str | None = None) -> None:
    conn.execute(
        "INSERT INTO audit_log(user_id, actor_type, actor_id, action, target, details_json, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
        (
            principal.user_id if principal else None,
            actor_type or (principal.actor_type if principal else "system"),
            actor_id or (principal.actor_id if principal else "backup"),
            action,
            target,
            json.dumps(details or {}, ensure_ascii=False),
            now_iso(),
        ),
    )


# --- Secret storage for destination credentials ---


def _secret_key() -> bytes:
    return hashlib.sha256(settings.secret_key.encode("utf-8")).digest()


def encrypt_secret(value: str) -> str:
    if not value:
        return ""
    nonce = __import__("os").urandom(12)
    ciphertext = AESGCM(_secret_key()).encrypt(nonce, value.encode("utf-8"), b"day-wallet-destination-secret-v1")
    return base64.urlsafe_b64encode(nonce + ciphertext).decode("ascii")


def decrypt_secret(value: str | None) -> str:
    if not value:
        return ""
    try:
        raw = base64.urlsafe_b64decode(value.encode("ascii"))
        return AESGCM(_secret_key()).decrypt(raw[:12], raw[12:], b"day-wallet-destination-secret-v1").decode("utf-8")
    except (InvalidTag, ValueError) as exc:
        raise PermanentBackupError("Не удалось расшифровать секрет назначения", code="destination_secret_invalid") from exc


# --- Settings ---


def get_backup_settings(conn) -> dict:
    row = conn.execute("SELECT * FROM backup_settings WHERE id = 1").fetchone()
    if row is None:
        conn.execute(
            "INSERT INTO backup_settings(id, enabled, schedule_interval_hours, retention_hourly, retention_daily, "
            "retention_weekly, updated_at) VALUES (1, 0, 1, 24, 7, 4, ?)",
            (now_iso(),),
        )
        row = conn.execute("SELECT * FROM backup_settings WHERE id = 1").fetchone()
    data = dict(row)
    data["enabled"] = bool(data["enabled"])
    return data


def update_backup_settings(conn, principal: Principal, payload: dict) -> dict:
    require_admin(principal)
    current = get_backup_settings(conn)
    enabled = payload.get("enabled", current["enabled"])
    if not isinstance(enabled, bool):
        raise ValidationError("enabled должен быть логическим значением")
    def int_field(name: str, minimum: int, maximum: int) -> int:
        value = payload.get(name, current[name])
        if isinstance(value, bool) or not isinstance(value, int) or value < minimum or value > maximum:
            raise ValidationError(f"{name} должен быть целым числом от {minimum} до {maximum}")
        return value
    interval = int_field("schedule_interval_hours", 1, 168)
    count = int_field("retention_count", 0, 10000)
    hourly = int_field("retention_hourly", 1, 720)
    daily = int_field("retention_daily", 1, 365)
    weekly = int_field("retention_weekly", 1, 260)
    conn.execute(
        "UPDATE backup_settings SET enabled = ?, schedule_interval_hours = ?, retention_hourly = ?, "
        "retention_daily = ?, retention_weekly = ?, retention_count = ?, updated_at = ? WHERE id = 1",
        (int(enabled), interval, hourly, daily, weekly, count, now_iso()),
    )
    _audit(conn, principal, "backup.settings.update", "backup_settings", {
        "enabled": enabled, "schedule_interval_hours": interval,
        "retention_hourly": hourly, "retention_daily": daily, "retention_weekly": weekly, "retention_count": count,
    })
    return get_backup_settings(conn)


# --- Destinations ---


def _validate_destination(kind: str, config: dict) -> dict:
    if kind not in {"local", "webdav"}:
        raise ValidationError("Тип назначения должен быть local или webdav")
    if not isinstance(config, dict):
        raise ValidationError("config должен быть объектом")
    if kind == "local":
        path = config.get("path")
        if not isinstance(path, str) or not path.strip():
            raise ValidationError("Укажите путь локального хранилища")
        path_obj = Path(path.strip())
        if not path_obj.is_absolute():
            raise ValidationError("Путь локального хранилища должен быть абсолютным")
        if path_obj == path_obj.parent:
            raise ValidationError("Корень файловой системы нельзя использовать как хранилище")
        root = Path(os.environ.get("BACKEND_BACKUP_ROOT", "/app/backups")).resolve()
        resolved = path_obj.resolve()
        if not resolved.is_relative_to(root):
            raise ValidationError("Выберите путь внутри каталога резервных копий оператора")
        return {"path": str(resolved)}
    url = config.get("url")
    if not isinstance(url, str) or not url.strip():
        raise ValidationError("Укажите URL WebDAV")
    try:
        parsed = urlsplit(url.strip())
        _ = parsed.port
    except ValueError as exc:
        raise ValidationError("Некорректный URL WebDAV") from exc
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username is not None
            or parsed.password is not None or parsed.query or parsed.fragment or config.get("verify_tls", True) is not True):
        raise ValidationError("Нужен HTTPS с проверкой TLS, без учётных данных и параметров в URL")
    result = {
        "url": url.strip(),
        "username": str(config.get("username") or ""),
        "remote_dir": str(config.get("remote_dir") or "").strip("/"),
        "verify_tls": bool(config.get("verify_tls", True)),
        "allow_private": bool(config.get("allow_private", False)),
    }
    return result


def _masked_destination(row) -> dict:
    data = dict(row)
    config = json.loads(data.pop("config_json") or "{}")
    has_secret = bool(data.pop("secret_encrypted", None))
    return {
        **data,
        "enabled": bool(data["enabled"]),
        "config": config,
        "has_secret": has_secret,
    }


def list_destinations(conn) -> list[dict]:
    rows = conn.execute("SELECT * FROM backup_destinations ORDER BY created_at, id").fetchall()
    return [_masked_destination(row) for row in rows]


def _destination_row(conn, destination_id: str):
    row = conn.execute("SELECT * FROM backup_destinations WHERE id = ?", (destination_id,)).fetchone()
    if not row:
        raise NotFoundError("Назначение резервного копирования не найдено", {"destination_id": destination_id})
    return row


def create_destination(conn, principal: Principal, payload: dict) -> dict:
    require_admin(principal)
    kind = payload.get("kind", "")
    name = str(payload.get("name") or "").strip()
    if not name:
        raise ValidationError("Укажите название назначения")
    config = _validate_destination(kind, payload.get("config") or {})
    secret = str(payload.get("secret") or "")
    if kind == "webdav" and not secret:
        raise ValidationError("Для WebDAV укажите пароль (secret)")
    dest_id = str(uuid.uuid4())
    now = now_iso()
    conn.execute(
        "INSERT INTO backup_destinations(id, kind, name, config_json, secret_encrypted, enabled, created_at, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (
            dest_id, kind, name, json.dumps(config, ensure_ascii=False),
            encrypt_secret(secret) if secret else None,
            1 if payload.get("enabled", True) else 0, now, now,
        ),
    )
    _audit(conn, principal, "backup.destination.create", dest_id, {"kind": kind, "name": name})
    return _masked_destination(_destination_row(conn, dest_id))


def update_destination(conn, principal: Principal, destination_id: str, payload: dict) -> dict:
    require_admin(principal)
    row = _destination_row(conn, destination_id)
    current_config = json.loads(row["config_json"] or "{}")
    kind = row["kind"]
    config = _validate_destination(kind, payload["config"]) if "config" in payload else current_config
    name = str(payload.get("name", row["name"])).strip()
    if not name:
        raise ValidationError("Укажите название назначения")
    enabled = payload.get("enabled", bool(row["enabled"]))
    if not isinstance(enabled, bool):
        raise ValidationError("enabled должен быть логическим значением")
    if config != current_config:
        _ensure_destination_unused(conn, destination_id)
        if kind == "webdav" and not payload.get("secret"):
            raise ValidationError("При изменении адреса или настроек WebDAV введите пароль заново")
    secret_encrypted = row["secret_encrypted"]
    if "secret" in payload and payload["secret"] is not None:
        secret = str(payload["secret"])
        if kind == "webdav" and not secret:
            raise ValidationError("Пароль WebDAV не может быть пустым")
        secret_encrypted = encrypt_secret(secret) if secret else None
    conn.execute(
        "UPDATE backup_destinations SET name = ?, config_json = ?, secret_encrypted = ?, enabled = ?, updated_at = ? "
        "WHERE id = ?",
        (name, json.dumps(config, ensure_ascii=False), secret_encrypted, int(enabled), now_iso(), destination_id),
    )
    _audit(conn, principal, "backup.destination.update", destination_id, {"kind": kind, "name": name, "enabled": enabled})
    return _masked_destination(_destination_row(conn, destination_id))


def _ensure_destination_unused(conn, destination_id: str):
    if conn.execute(
        "SELECT 1 FROM backup_artifacts WHERE destination_id = ? AND deleted_at IS NULL "
        "UNION ALL SELECT 1 FROM backup_jobs WHERE destination_id = ? AND status IN ('queued','running','retrying') LIMIT 1",
        (destination_id, destination_id),
    ).fetchone():
        raise ConflictError("У хранилища есть копии или задания. Отключите его и создайте новое назначение.")


def delete_destination(conn, principal: Principal, destination_id: str) -> dict:
    require_admin(principal)
    row = _destination_row(conn, destination_id)
    _ensure_destination_unused(conn, destination_id)
    conn.execute("DELETE FROM backup_destinations WHERE id = ?", (destination_id,))
    _audit(conn, principal, "backup.destination.delete", destination_id, {"kind": row["kind"], "name": row["name"]})
    return {"deleted": True, "id": destination_id}


def storage_for_row(row):
    try:
        config = _validate_destination(row["kind"], json.loads(row["config_json"] or "{}"))
    except ValidationError as exc:
        raise PermanentBackupError(exc.message, code="invalid_config") from exc
    secret = decrypt_secret(row["secret_encrypted"])
    return storage_from_config(row["kind"], config, secret)


def test_destination(conn, principal: Principal, destination_id: str) -> dict:
    require_admin(principal)
    row = _destination_row(conn, destination_id)
    try:
        storage = storage_for_row(row)
        result = storage.test_connection()
        _audit(conn, principal, "backup.destination.test", destination_id, {"ok": True})
        return {"ok": True, **result}
    except BackupError as exc:
        _audit(conn, principal, "backup.destination.test", destination_id, {"ok": False, "error_class": exc.kind})
        return {"ok": False, "error_class": exc.kind, "error": exc.message}


# --- Jobs ---


def _job_public(row) -> dict:
    data = dict(row)
    return data


def create_job(
    conn,
    *,
    user_id: int | None,
    destination_id: str,
    kind: str = "user_snapshot",
    interval_key: str | None = None,
    scheduled_for: str | None = None,
    max_attempts: int = 5,
) -> dict | None:
    job_id = str(uuid.uuid4())
    now = scheduled_for or now_iso()
    try:
        conn.execute(
            "INSERT INTO backup_jobs(id, user_id, destination_id, kind, interval_key, status, attempt, max_attempts, "
            "scheduled_for, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?, ?)",
            (job_id, user_id, destination_id, kind, interval_key, max_attempts, now, now, now),
        )
    except Exception as exc:
        if interval_key and "UNIQUE" in str(exc).upper():
            row = conn.execute(
                "SELECT * FROM backup_jobs WHERE user_id = ? AND destination_id = ? AND interval_key = ?",
                (user_id, destination_id, interval_key),
            ).fetchone()
            return _job_public(row) if row else None
        raise
    return _job_public(conn.execute("SELECT * FROM backup_jobs WHERE id = ?", (job_id,)).fetchone())


def dispatch_job(job_id: str) -> bool:
    try:
        from app.backup_tasks import run_backup_job
        run_backup_job(job_id)
        return True
    except Exception:
        # The periodic worker tick will pick up queued jobs even if enqueue is
        # unavailable in the current process (for example during tests).
        return False


def _user_principal(row) -> Principal:
    return Principal(
        user_id=row["id"],
        email=row["email"],
        name=row["name"],
        username=row["username"],
        db_name=couchdb_db_name(row["username"]),
        db_password=row["db_password"],
        is_active=bool(row["is_active"]),
        is_superuser=bool(row["is_superuser"]),
        actor_type="system",
        actor_id="backup-worker",
    )


def _artifact_name(job: dict) -> str:
    scheduled = _parse_iso(job["scheduled_for"])
    stamp = scheduled.strftime("%Y%m%dT%H%M%SZ")
    return f"user-{job['user_id']}-{stamp}-{job['id'][:8]}.dwbackup"


def _verify_remote_archive(storage, name: str, expected_sha256: str, key: bytes) -> dict:
    blob = storage.read(name)
    actual = hashlib.sha256(blob).hexdigest()
    if actual != expected_sha256:
        raise PermanentBackupError("Контрольная сумма прочитанного архива не совпала", code="archive_checksum_mismatch")
    snapshot = decrypt_snapshot(blob, key)
    return {"size": len(blob), "sha256": actual, "snapshot_checksum": snapshot_checksum(snapshot)}


def _finalize_success(conn, job_row, *, size: int, sha256: str, verified_at: str | None = None) -> dict:
    now = verified_at or now_iso()
    existing = conn.execute("SELECT id FROM backup_artifacts WHERE job_id = ?", (job_row["id"],)).fetchone()
    if not existing:
        conn.execute(
            "INSERT INTO backup_artifacts(id, job_id, user_id, destination_id, remote_name, created_at, size, sha256, verified_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                str(uuid.uuid4()), job_row["id"], job_row["user_id"], job_row["destination_id"],
                job_row["archive_name"], job_row["scheduled_for"], size, sha256, now,
            ),
        )
    conn.execute(
        "UPDATE backup_jobs SET status = 'succeeded', verified = 1, size = ?, checksum = ?, finished_at = ?, "
        "updated_at = ?, last_error = NULL, last_error_class = NULL WHERE id = ?",
        (size, sha256, now, now, job_row["id"]),
    )
    return dict(conn.execute("SELECT * FROM backup_jobs WHERE id = ?", (job_row["id"],)).fetchone())


def execute_job(
    conn,
    couch: CouchDBClient,
    job_id: str,
    *,
    raise_transient: bool = False,
    now: datetime | None = None,
) -> dict:
    now_dt = now or _now_dt()
    worker_token = str(uuid.uuid4())
    cur = conn.execute(
        "UPDATE backup_jobs SET status = 'running', attempt = attempt + 1, started_at = ?, updated_at = ?, "
        "worker_token = ?, enqueued_at = NULL "
        "WHERE id = ? AND (status = 'queued' OR (status = 'retrying' AND "
        "(next_attempt_at IS NULL OR next_attempt_at <= ?)))",
        (_iso(now_dt), _iso(now_dt), worker_token, job_id, _iso(now_dt)),
    )
    if cur.rowcount == 0:
        return {"skipped": True, "reason": "job_not_claimable", "job_id": job_id}
    job = dict(conn.execute("SELECT * FROM backup_jobs WHERE id = ?", (job_id,)).fetchone())
    try:
        if not job.get("destination_id"):
            raise PermanentBackupError("У задания не указано назначение", code="invalid_job")
        destination = conn.execute("SELECT * FROM backup_destinations WHERE id = ?", (job["destination_id"],)).fetchone()
        if not destination:
            raise PermanentBackupError("Назначение удалено", code="destination_missing")
        if not destination["enabled"]:
            raise PermanentBackupError("Назначение отключено", code="destination_disabled")
        if job.get("user_id") is None:
            raise PermanentBackupError("У задания не указан пользователь", code="invalid_job")
        user = conn.execute("SELECT * FROM users WHERE id = ?", (job["user_id"],)).fetchone()
        if not user or not user["is_active"]:
            raise PermanentBackupError("Пользователь не найден или неактивен", code="user_missing")
        key = get_backup_key()
        storage = storage_for_row(destination)
        archive_name = job.get("archive_name") or _artifact_name(job)
        conn.execute("UPDATE backup_jobs SET archive_name = ?, updated_at = ? WHERE id = ?",
                     (archive_name, _iso(now_dt), job_id))
        job["archive_name"] = archive_name
        principal = _user_principal(user)
        try:
            # A migrated Django operator may share CouchDB's reserved admin
            # login. Only skip an unprovisioned operator, never a lost budget.
            if (principal.is_superuser and principal.username == getattr(couch, "admin_user", None)
                    and not conn.execute("SELECT 1 FROM backup_artifacts WHERE user_id = ? LIMIT 1",
                                         (principal.user_id,)).fetchone()
                    and principal.db_name not in couch.list_databases()
                    and couch.get_couchdb_user(principal.username) is None):
                conn.execute(
                    "UPDATE backup_jobs SET status = 'skipped', finished_at = ?, updated_at = ?, "
                    "worker_token = NULL, archive_name = NULL, next_attempt_at = NULL, "
                    "last_error = NULL, last_error_class = NULL WHERE id = ?",
                    (_iso(now_dt), _iso(now_dt), job_id),
                )
                return {"skipped": True, "reason": "operator_without_budget", "job_id": job_id}
            snapshot = build_user_snapshot(couch, principal)
        except ApiError as exc:
            if exc.status_code >= 500 or exc.code == "snapshot_inconsistent":
                raise TransientBackupError("Не удалось получить согласованный снимок", code=exc.code) from exc
            raise
        blob = encrypt_snapshot(snapshot, key)
        sha256 = hashlib.sha256(blob).hexdigest()
        # Record intent before upload so reconciliation can verify a completed
        # upload even if the worker dies before confirmation.
        conn.execute("UPDATE backup_jobs SET checksum = ?, size = ?, updated_at = ? WHERE id = ?",
                     (sha256, len(blob), _iso(now_dt), job_id))
        job["checksum"] = sha256
        job["size"] = len(blob)
        storage.put_verified(archive_name, blob)
        verified = _verify_remote_archive(storage, archive_name, sha256, key)
        final_job = _finalize_success(conn, job, size=verified["size"], sha256=verified["sha256"])
        if job["kind"] == "pre_restore":
            # Do not prune the source archive while a restore is in progress.
            return {"job": final_job, "revisions": snapshot["basis"]["revisions"]}
        try:
            rotate_artifacts(conn, storage, job["user_id"], job["destination_id"], get_backup_settings(conn), now_dt)
        except BackupError:
            pass
        return {"job": final_job, "snapshot_checksum": verified["snapshot_checksum"], "skipped": False}
    except BackupError as exc:
        attempt = job.get("attempt", 1)
        if exc.retryable and attempt < job.get("max_attempts", 5):
            delay_seconds = min(3600, 60 * (2 ** max(0, attempt - 1)))
            next_at = _iso(now_dt + timedelta(seconds=delay_seconds))
            conn.execute(
                "UPDATE backup_jobs SET status = 'retrying', next_attempt_at = ?, last_error = ?, last_error_class = ?, "
                "updated_at = ?, worker_token = NULL, enqueued_at = NULL WHERE id = ?",
                (next_at, exc.message, exc.code, _iso(now_dt), job_id),
            )
            if raise_transient:
                raise
        else:
            conn.execute(
                "UPDATE backup_jobs SET status = 'failed', finished_at = ?, last_error = ?, last_error_class = ?, "
                "updated_at = ?, worker_token = NULL WHERE id = ?",
                (_iso(now_dt), exc.message, exc.code, _iso(now_dt), job_id),
            )
            if raise_transient and exc.retryable:
                # attempts exhausted: do not ask Huey for another retry
                return {"job": _job_public(conn.execute("SELECT * FROM backup_jobs WHERE id = ?", (job_id,)).fetchone())}
        return {"job": _job_public(conn.execute("SELECT * FROM backup_jobs WHERE id = ?", (job_id,)).fetchone())}
    except Exception as exc:
        conn.execute(
            "UPDATE backup_jobs SET status = 'failed', finished_at = ?, last_error = ?, last_error_class = 'internal', "
            "updated_at = ?, worker_token = NULL WHERE id = ?",
            (_iso(now_dt), str(exc)[:500], _iso(now_dt), job_id),
        )
        return {"job": _job_public(conn.execute("SELECT * FROM backup_jobs WHERE id = ?", (job_id,)).fetchone())}


# --- Retention / rotation ---


def _retention_keep_ids(artifacts: list[dict], *, hourly: int, daily: int, weekly: int) -> set[str]:
    ordered = sorted(artifacts, key=lambda item: item["created_at"], reverse=True)
    keep: set[str] = set()
    keep.update(item["id"] for item in ordered[:max(1, hourly)])
    days_seen: list[str] = []
    weeks_seen: list[str] = []
    for item in ordered:
        created = _parse_iso(item["created_at"])
        day_key = created.strftime("%Y-%m-%d")
        week_key = created.strftime("%G-%V")
        if day_key not in days_seen and len(days_seen) < daily:
            days_seen.append(day_key)
            keep.add(item["id"])
        if week_key not in weeks_seen and len(weeks_seen) < weekly:
            weeks_seen.append(week_key)
            keep.add(item["id"])
    if ordered:
        keep.add(ordered[0]["id"])
    return keep


def rotate_artifacts(conn, storage, user_id: int, destination_id: str, backup_settings: dict, now_dt: datetime | None = None) -> dict:
    rows = conn.execute(
        "SELECT a.*, j.kind FROM backup_artifacts a LEFT JOIN backup_jobs j ON j.id = a.job_id "
        "WHERE a.user_id = ? AND a.destination_id = ? AND a.deleted_at IS NULL "
        "ORDER BY a.created_at DESC, a.rowid DESC",
        (user_id, destination_id),
    ).fetchall()
    artifacts = [dict(row) for row in rows]
    regular = [item for item in artifacts if item["kind"] != "pre_restore"]
    count = backup_settings.get("retention_count", 0)
    keep = {item["id"] for item in regular[:count]} if count else _retention_keep_ids(
        regular,
        hourly=int(backup_settings["retention_hourly"]),
        daily=int(backup_settings["retention_daily"]),
        weekly=int(backup_settings["retention_weekly"]),
    )
    safety = next((item for item in artifacts if item["kind"] == "pre_restore"), None)
    if safety:
        keep.add(safety["id"])
    deleted = []
    errors = []
    for item in artifacts:
        if item["id"] in keep:
            continue
        try:
            storage.delete(item["remote_name"])
            conn.execute(
                "UPDATE backup_artifacts SET deleted_at = ?, delete_error = NULL WHERE id = ?",
                (now_iso(), item["id"]),
            )
            deleted.append(item["remote_name"])
        except BackupError as exc:
            conn.execute(
                "UPDATE backup_artifacts SET delete_error = ? WHERE id = ?",
                (exc.message[:500], item["id"]),
            )
            errors.append({"name": item["remote_name"], "error": exc.message})
    return {"kept": len(keep), "deleted": deleted, "errors": errors}


# --- Reconciliation and scheduling ---


def reconcile_jobs(conn, couch: CouchDBClient, *, startup: bool = False, now: datetime | None = None) -> dict:
    now_dt = now or _now_dt()
    lease = timedelta(seconds=settings.backup_job_lease_seconds)
    # Synchronous checkpoints must never be executed by a worker later.
    conn.execute(
        "UPDATE backup_jobs SET status='failed', finished_at=?, updated_at=?, last_error_class='interrupted' "
        "WHERE kind='pre_restore' AND status='queued' AND created_at < ?",
        (_iso(now_dt), _iso(now_dt), _iso(now_dt - lease)),
    )
    rows = conn.execute("SELECT * FROM backup_jobs WHERE status = 'running'").fetchall()
    resolved = {"completed": 0, "requeued": 0, "failed": 0, "skipped": 0}
    for row in rows:
        job = dict(row)
        started = _parse_iso(job["started_at"]) if job.get("started_at") else now_dt
        if (not startup or job["kind"] == "pre_restore") and now_dt - started < lease:
            resolved["skipped"] += 1
            continue
        try:
            if not job.get("archive_name") or not job.get("checksum"):
                raise TransientBackupError("Задание прервано до начала загрузки", code="interrupted_before_upload")
            destination = conn.execute("SELECT * FROM backup_destinations WHERE id = ?", (job["destination_id"],)).fetchone()
            if not destination:
                raise PermanentBackupError("Назначение удалено", code="destination_missing")
            storage = storage_for_row(destination)
            key = get_backup_key()
            if storage.exists(job["archive_name"]):
                verified = _verify_remote_archive(storage, job["archive_name"], job["checksum"], key)
                _finalize_success(conn, job, size=verified["size"], sha256=verified["sha256"], verified_at=_iso(now_dt))
                try:
                    rotate_artifacts(conn, storage, job["user_id"], job["destination_id"], get_backup_settings(conn), now_dt)
                except BackupError:
                    pass
                resolved["completed"] += 1
                continue
            raise TransientBackupError("Архив не найден после прерывания загрузки", code="interrupted_upload")
        except BackupError as exc:
            attempt = job.get("attempt", 1)
            if exc.retryable and attempt < job.get("max_attempts", 5):
                conn.execute(
                    "UPDATE backup_jobs SET status = 'retrying', next_attempt_at = ?, last_error = ?, "
                    "last_error_class = ?, updated_at = ?, worker_token = NULL, enqueued_at = NULL WHERE id = ?",
                    (_iso(now_dt), exc.message, exc.code, _iso(now_dt), job["id"]),
                )
                resolved["requeued"] += 1
            else:
                conn.execute(
                    "UPDATE backup_jobs SET status = 'failed', finished_at = ?, last_error = ?, last_error_class = ?, "
                    "updated_at = ?, worker_token = NULL WHERE id = ?",
                    (_iso(now_dt), exc.message, exc.code, _iso(now_dt), job["id"]),
                )
                resolved["failed"] += 1
    return resolved


def schedule_due_jobs(conn, *, now: datetime | None = None) -> list[dict]:
    now_dt = now or _now_dt()
    backup_settings = get_backup_settings(conn)
    if not backup_settings["enabled"]:
        return []
    destinations = conn.execute("SELECT * FROM backup_destinations WHERE enabled = 1 ORDER BY created_at").fetchall()
    if not destinations:
        return []
    users = conn.execute("SELECT id FROM users WHERE is_active = 1 ORDER BY id").fetchall()
    interval = timedelta(hours=int(backup_settings["schedule_interval_hours"]))
    created: list[dict] = []
    for user in users:
        for destination in destinations:
            last = conn.execute(
                "SELECT scheduled_for FROM backup_jobs WHERE user_id = ? AND destination_id = ? AND interval_key IS NOT NULL "
                "ORDER BY scheduled_for DESC LIMIT 1",
                (user["id"], destination["id"]),
            ).fetchone()
            if last and now_dt - _parse_iso(last["scheduled_for"]) < interval:
                continue
            bucket = int(now_dt.timestamp() // max(1, int(interval.total_seconds())))
            interval_key = f"schedule:{destination['id']}:{bucket}"
            job = create_job(
                conn,
                user_id=user["id"],
                destination_id=destination["id"],
                interval_key=interval_key,
                scheduled_for=_iso(now_dt),
            )
            if job:
                created.append(job)
    return created


def enqueue_due_jobs(conn, *, now: datetime | None = None) -> list[dict]:
    now_dt = now or _now_dt()
    stale_enqueue = _iso(now_dt - timedelta(minutes=5))
    due = conn.execute(
        "SELECT * FROM backup_jobs WHERE (kind != 'pre_restore' AND status = 'queued' AND (enqueued_at IS NULL OR enqueued_at <= ?)) OR "
        "(status = 'retrying' AND (next_attempt_at IS NULL OR next_attempt_at <= ?) AND "
        "(enqueued_at IS NULL OR enqueued_at <= ?)) ORDER BY created_at",
        (stale_enqueue, _iso(now_dt), stale_enqueue),
    ).fetchall()
    jobs = [dict(row) for row in due]
    for job in jobs:
        if dispatch_job(job["id"]):
            conn.execute("UPDATE backup_jobs SET enqueued_at = ?, updated_at = ? WHERE id = ?",
                         (_iso(now_dt), _iso(now_dt), job["id"]))
    return jobs


def record_heartbeat(conn, name: str = "worker", details: dict | None = None) -> None:
    conn.execute(
        "INSERT INTO worker_heartbeats(name, last_seen_at, details_json) VALUES (?, ?, ?) "
        "ON CONFLICT(name) DO UPDATE SET last_seen_at = excluded.last_seen_at, details_json = excluded.details_json",
        (name, now_iso(), json.dumps(details or {}, ensure_ascii=False)),
    )


def worker_status(conn) -> dict:
    row = conn.execute("SELECT * FROM worker_heartbeats WHERE name = 'worker'").fetchone()
    if not row:
        return {"running": False, "last_seen_at": None, "reason": "no_heartbeat"}
    last_seen = _parse_iso(row["last_seen_at"])
    age = (_now_dt() - last_seen).total_seconds()
    running = age <= settings.backup_heartbeat_timeout_seconds
    return {
        "running": running,
        "last_seen_at": row["last_seen_at"],
        "age_seconds": int(max(0, age)),
        "reason": None if running else "heartbeat_stale",
    }


# --- Status views ---


def _next_run_for_user(conn, user_id: int, backup_settings: dict) -> str | None:
    if not backup_settings["enabled"]:
        return None
    last = conn.execute(
        "SELECT scheduled_for FROM backup_jobs WHERE user_id = ? AND interval_key IS NOT NULL ORDER BY scheduled_for DESC LIMIT 1",
        (user_id,),
    ).fetchone()
    interval = timedelta(hours=int(backup_settings["schedule_interval_hours"]))
    if not last:
        return now_iso()
    return _iso(_parse_iso(last["scheduled_for"]) + interval)


def _user_error_message(error_class: str | None) -> str:
    messages = {
        "webdav_transient": "Хранилище временно недоступно; повтор запланирован",
        "network_error": "Хранилище временно недоступно; повтор запланирован",
        "webdav_auth_failed": "Ошибка доступа к хранилищу",
        "webdav_error": "Хранилище отклонило операцию",
        "redirect_forbidden": "Хранилище вернуло запрещённое перенаправление",
        "storage_write_failed": "Ошибка записи в хранилище",
        "storage_unavailable": "Хранилище недоступно",
        "storage_read_failed": "Ошибка чтения из хранилища",
        "storage_delete_failed": "Ошибка ротации старых копий",
        "readback_mismatch": "Проверка записанной копии не совпала",
        "archive_checksum_mismatch": "Проверка целостности копии не прошла",
        "corrupted_archive": "Повреждённый архив",
        "invalid_key_or_corrupted_archive": "Неверный ключ или повреждённый архив",
        "backup_key_missing": "Ключ шифрования не настроен",
        "backup_key_invalid": "Некорректный ключ шифрования",
        "destination_missing": "Назначение удалено",
        "destination_disabled": "Назначение отключено",
        "destination_secret_invalid": "Не удалось расшифровать секрет назначения",
        "invalid_config": "Некорректная настройка назначения",
        "invalid_job": "Некорректное задание",
        "user_missing": "Пользователь не найден или неактивен",
        "snapshot_inconsistent": "Данные менялись во время чтения снимка",
    }
    return messages.get(error_class or "", "Ошибка резервного копирования")


def get_user_backup_status(conn, principal: Principal) -> dict:
    backup_settings = get_backup_settings(conn)
    destinations = conn.execute(
        "SELECT id, name, kind FROM backup_destinations WHERE enabled = 1 ORDER BY created_at"
    ).fetchall()
    last_success = conn.execute(
        "SELECT finished_at, verified FROM backup_jobs WHERE user_id = ? AND status = 'succeeded' AND verified = 1 "
        "ORDER BY finished_at DESC LIMIT 1",
        (principal.user_id,),
    ).fetchone()
    last_attempt = conn.execute(
        "SELECT status, finished_at, updated_at, last_error, last_error_class FROM backup_jobs "
        "WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1",
        (principal.user_id,),
    ).fetchone()
    last_artifact = conn.execute(
        "SELECT created_at, size FROM backup_artifacts WHERE user_id = ? AND deleted_at IS NULL "
        "ORDER BY created_at DESC LIMIT 1",
        (principal.user_id,),
    ).fetchone()
    worker = worker_status(conn)
    return {
        "enabled": bool(backup_settings["enabled"]),
        "schedule_interval_hours": int(backup_settings["schedule_interval_hours"]),
        "worker_running": worker["running"],
        "worker_last_seen_at": worker["last_seen_at"],
        "last_success_at": last_success["finished_at"] if last_success else None,
        "last_attempt": {
            "status": last_attempt["status"],
            "at": last_attempt["finished_at"] or last_attempt["updated_at"],
            "error_class": last_attempt["last_error_class"],
            "error": _user_error_message(last_attempt["last_error_class"])
            if last_attempt["status"] in {"failed", "retrying"} else None,
        } if last_attempt else None,
        "next_run_at": _next_run_for_user(conn, principal.user_id, backup_settings),
        "destinations": [{"kind": row["kind"]} for row in destinations],
        "last_artifact": {
            "created_at": last_artifact["created_at"], "size": last_artifact["size"],
        } if last_artifact else None,
        "protection_warning": (
            "Фоновое копирование отключено" if not backup_settings["enabled"]
            else "Воркер резервного копирования не запущен" if not worker["running"]
            else "Нет включённых хранилищ" if not destinations
            else "Нет проверенной резервной копии" if not last_success or not last_artifact
            else "Пропущен срок резервного копирования" if (
                _now_dt() - _parse_iso(last_success["finished_at"])
                > timedelta(hours=backup_settings["schedule_interval_hours"], minutes=5)
            )
            else None
        ),
    }


def get_admin_backup_status(conn) -> dict:
    backup_settings = get_backup_settings(conn)
    jobs = conn.execute(
        "SELECT id, user_id, destination_id, kind, status, attempt, max_attempts, scheduled_for, next_attempt_at, "
        "started_at, finished_at, last_error, last_error_class, archive_name, size, verified, created_at "
        "FROM backup_jobs ORDER BY created_at DESC LIMIT 30"
    ).fetchall()
    artifacts = conn.execute(
        "SELECT a.id, a.user_id, a.destination_id, a.remote_name, a.created_at, a.size, a.verified_at, "
        "a.deleted_at, a.delete_error, d.name AS destination_name "
        "FROM backup_artifacts a LEFT JOIN backup_destinations d ON d.id = a.destination_id "
        "ORDER BY a.created_at DESC LIMIT 50"
    ).fetchall()
    return {
        "settings": backup_settings,
        "encryption_key_configured": bool(__import__("os").getenv("BACKEND_BACKUP_KEY")),
        "worker": worker_status(conn),
        "destinations": list_destinations(conn),
        "recent_jobs": [dict(row) for row in jobs],
        "artifacts": [dict(row) for row in artifacts],
    }


def enqueue_manual_backup(conn, principal: Principal, *, user_id: int | None = None) -> dict:
    require_admin(principal)
    destinations = conn.execute("SELECT id FROM backup_destinations WHERE enabled = 1").fetchall()
    if not destinations:
        raise ValidationError("Нет включённых назначений резервного копирования")
    if user_id is not None:
        user = conn.execute("SELECT id FROM users WHERE id = ?", (user_id,)).fetchone()
        if not user:
            raise NotFoundError("Пользователь не найден", {"user_id": user_id})
        users = [user]
    else:
        users = conn.execute("SELECT id FROM users WHERE is_active = 1 ORDER BY id").fetchall()
    jobs = []
    for user in users:
        for destination in destinations:
            job = create_job(conn, user_id=user["id"], destination_id=destination["id"])
            if job:
                jobs.append(job)
                dispatch_job(job["id"])
    _audit(conn, principal, "backup.run.manual", "backup", {"jobs": len(jobs), "user_id": user_id})
    return {"jobs": jobs, "count": len(jobs)}


def checkpoint_before_restore(conn, couch: CouchDBClient, principal: Principal) -> dict:
    destination = conn.execute(
        "SELECT id FROM backup_destinations WHERE enabled = 1 ORDER BY created_at, id LIMIT 1"
    ).fetchone()
    if not destination:
        raise ConflictError("Нет включённого хранилища для страховочной копии. Данные не изменены.")
    job = create_job(conn, user_id=principal.user_id, destination_id=destination["id"],
                     kind="pre_restore", max_attempts=1)
    result = execute_job(conn, couch, job["id"])
    if not result.get("job", {}).get("verified") or "revisions" not in result:
        raise ConflictError("Не удалось создать и проверить страховочную копию. Данные не изменены.")
    return result["revisions"]


def list_user_artifacts(conn, principal: Principal) -> dict:
    rows = conn.execute(
        "SELECT a.id, a.created_at, a.size, a.verified_at, j.kind "
        "FROM backup_artifacts a JOIN backup_jobs j ON j.id = a.job_id JOIN backup_destinations d ON d.id = a.destination_id "
        "WHERE a.user_id = ? AND a.deleted_at IS NULL ORDER BY a.created_at DESC",
        (principal.user_id,),
    ).fetchall()
    return {"items": [dict(row) for row in rows]}


def read_user_artifact(conn, principal: Principal, artifact_id: str) -> dict:
    row = conn.execute(
        "SELECT * FROM backup_artifacts WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
        (artifact_id, principal.user_id),
    ).fetchone()
    if not row:
        raise NotFoundError("Резервная копия не найдена")
    destination = _destination_row(conn, row["destination_id"])
    try:
        blob = storage_for_row(destination).read(row["remote_name"])
        if hashlib.sha256(blob).hexdigest() != row["sha256"]:
            raise PermanentBackupError("Повреждённый архив", code="archive_checksum_mismatch")
        snapshot = decrypt_snapshot(blob, get_backup_key())
        if (snapshot.get("user") or {}).get("id") != principal.user_id:
            raise PermanentBackupError("Неверный владелец копии", code="archive_owner_mismatch")
    except (BackupError, OSError) as exc:
        raise ApiError(502, "archive_unavailable", "Не удалось прочитать и проверить резервную копию") from exc
    return snapshot
