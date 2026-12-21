from __future__ import annotations

import copy
import hashlib
import json
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import unquote

import httpx
import pytest

from app import backup as backup_service
from app import snapshots as snapshots_service
from app.backup_storage import (
    LocalStorage,
    PermanentBackupError,
    TransientBackupError,
    WebDAVStorage,
    decrypt_snapshot,
    encrypt_snapshot,
    get_backup_key,
    generate_backup_key,
    serialize_snapshot,
)
from app.db import db_session
from app.security import couchdb_db_name
from tests.conftest import register_and_login


def auth(token: str, scheme: str = "Token"):
    return {"Authorization": f"{scheme} {token}"}


def make_admin(app, user_id: int):
    with db_session(app.state.db_path) as conn:
        conn.execute("UPDATE users SET is_superuser = 1 WHERE id = ?", (user_id,))


class FakeWebDAVTransport(httpx.BaseTransport):
    def __init__(self):
        self.files: dict[str, bytes] = {}
        self.collections: set[str] = set()
        self.put_statuses: list[int] = []
        self.redirect_once = False
        self.requests: list[tuple[str, str]] = []

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        method = request.method
        self.requests.append((method, url))
        if method == "MKCOL":
            self.collections.add(url)
            return httpx.Response(201)
        if method == "PUT":
            if self.redirect_once:
                self.redirect_once = False
                return httpx.Response(302, headers={"Location": "https://evil.example/steal"})
            if self.put_statuses:
                status = self.put_statuses.pop(0)
                if status != 200:
                    return httpx.Response(status)
            data = request.read()
            self.files[url] = data
            return httpx.Response(201)
        if method == "GET":
            if url not in self.files:
                return httpx.Response(404)
            return httpx.Response(200, content=self.files[url])
        if method == "MOVE":
            dest = request.headers.get("Destination")
            if not dest or url not in self.files:
                return httpx.Response(404)
            self.files[dest] = self.files.pop(url)
            return httpx.Response(201)
        if method == "DELETE":
            if url in self.files:
                del self.files[url]
                return httpx.Response(204)
            return httpx.Response(404)
        if method == "PROPFIND":
            prefix = url.rstrip("/") + "/"
            entries = [url.rstrip("/") + "/"] + [f for f in self.files if f.startswith(prefix) and "/" not in f[len(prefix):]]
            hrefs = "".join(f"<d:response><d:href>{httpx.URL(entry).raw_path.decode()}</d:href></d:response>" for entry in entries)
            body = f'<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">{hrefs}</d:multistatus>'
            return httpx.Response(207, content=body.encode())
        return httpx.Response(405)


def test_webdav_storage_verification_redirects_retries_and_listing():
    transport = FakeWebDAVTransport()
    storage = WebDAVStorage(
        "https://dav.example.test/root",
        username="u",
        password="p",
        remote_dir="backups/user",
        allow_private=True,
        transport=transport,
    )
    result = storage.test_connection()
    assert result == {"ok": True, "created": True, "read": True, "deleted": True}
    assert not transport.files

    name = "user-1-test.dwbackup"
    payload = b"encrypted-payload"
    stored = storage.put_verified(name, payload)
    assert stored["sha256"] == hashlib.sha256(payload).hexdigest()
    assert storage.exists(name) and storage.read(name) == payload
    assert name in storage.list_names()

    # Redirects are forbidden.
    transport.redirect_once = True
    with pytest.raises(PermanentBackupError) as exc:
        storage.put_verified("user-1-redirect.dwbackup", b"x")
    assert exc.value.code == "redirect_forbidden"

    # 429/5xx are transient and retryable.
    transport.put_statuses = [503]
    with pytest.raises(TransientBackupError) as exc:
        storage.put_verified("user-1-retry.dwbackup", b"y")
    assert exc.value.code == "webdav_transient" and exc.value.retryable is True
    transport.put_statuses = [429]
    with pytest.raises(TransientBackupError):
        storage.put_verified("user-1-retry.dwbackup", b"y")

    # Auth failures are permanent.
    transport.put_statuses = [401]
    with pytest.raises(PermanentBackupError) as exc:
        storage.put_verified("user-1-auth.dwbackup", b"z")
    assert exc.value.code == "webdav_auth_failed"

    # Non-private URL restrictions are enforced by configuration.
    with pytest.raises(PermanentBackupError) as exc:
        WebDAVStorage("http://127.0.0.1:8080/dav", allow_private=False)
    assert exc.value.code == "insecure_url"
    with pytest.raises(PermanentBackupError) as exc:
        WebDAVStorage("https://127.0.0.1:8443/dav", allow_private=False)
    assert exc.value.code == "private_network_forbidden"
    with pytest.raises(PermanentBackupError):
        WebDAVStorage("https://dav.example.test/root", remote_dir="../escape", allow_private=True)


def test_admin_destination_settings_manual_backup_and_status(client, seeded, app, tmp_path, monkeypatch):
    make_admin(app, seeded["id"])
    key = generate_backup_key()
    monkeypatch.setenv("BACKEND_BACKUP_KEY", key)
    session = auth(seeded["auth_token"])
    monkeypatch.setenv("BACKEND_BACKUP_ROOT", str(tmp_path))
    storage_root = tmp_path / "backup-volume"
    created = client.post("/api/v1/admin/backup/destinations", headers=session, json={
        "kind": "local", "name": "Локальный том", "config": {"path": str(storage_root)},
    })
    assert created.status_code == 200, created.text
    dest = created.json()
    assert dest["has_secret"] is False and "secret" not in dest

    webdav_created = client.post("/api/v1/admin/backup/destinations", headers=session, json={
        "kind": "webdav", "name": "WebDAV", "secret": "super-secret-password",
        "config": {"url": "https://dav.example.test/root", "username": "u", "remote_dir": "dw",
                   "verify_tls": True, "allow_private": False},
    })
    assert webdav_created.status_code == 200, webdav_created.text
    assert "super-secret-password" not in webdav_created.text
    assert webdav_created.json()["has_secret"] is True
    # Disable webdav destination for this test so manual backup uses local only.
    webdav_id = webdav_created.json()["id"]
    assert client.patch(f"/api/v1/admin/backup/destinations/{webdav_id}", headers=session, json={"enabled": False}).status_code == 200

    tested = client.post(f"/api/v1/admin/backup/destinations/{dest['id']}/test", headers=session)
    assert tested.status_code == 200 and tested.json()["ok"] is True

    settings_resp = client.put("/api/v1/admin/backup/settings", headers=session, json={
        "enabled": True, "schedule_interval_hours": 1,
        "retention_hourly": 24, "retention_daily": 7, "retention_weekly": 4,
    })
    assert settings_resp.status_code == 200, settings_resp.text
    assert settings_resp.json()["enabled"] is True

    status = client.get("/api/v1/admin/backup/status", headers=session).json()
    assert status["encryption_key_configured"] is True
    assert status["worker"]["running"] is False
    assert len(status["destinations"]) == 2
    assert "secret_encrypted" not in json.dumps(status)

    run = client.post("/api/v1/admin/backup/run", headers=session, json={})
    assert run.status_code == 200, run.text
    assert run.json()["count"] == 1
    job = run.json()["jobs"][0]
    assert job["status"] == "queued"

    with db_session(app.state.db_path) as conn:
        result = backup_service.execute_job(conn, app.state.fake_couch, job["id"])
        assert result["skipped"] is False
        final_job = result["job"]
        assert final_job["status"] == "succeeded" and final_job["verified"] == 1
        artifacts = conn.execute("SELECT * FROM backup_artifacts WHERE job_id = ?", (job["id"],)).fetchall()
        assert len(artifacts) == 1
        remote_name = artifacts[0]["remote_name"]
        assert (storage_root / remote_name).exists()
        blob = (storage_root / remote_name).read_bytes()
        parsed_key = get_backup_key()
        snapshot = decrypt_snapshot(blob, parsed_key)
        assert snapshots_service.validate_snapshot(snapshot)["document_count"] > 0
        assert any(doc["_id"] == "budget_settings" for doc in snapshot["documents"])
        assert hashlib.sha256(blob).hexdigest() == final_job["checksum"]

        # Wrong key or corrupted archive cannot be decrypted/validated.
        with pytest.raises(PermanentBackupError):
            decrypt_snapshot(blob, b"\x00" * 32)
        with pytest.raises(PermanentBackupError):
            decrypt_snapshot(blob[:-5] + b"broken", parsed_key)
        # Active data untouched.
        assert app.state.fake_couch.get_doc(seeded["db_name"], "budget_settings") is not None

        # Second execution is idempotent and skipped.
        again = backup_service.execute_job(conn, app.state.fake_couch, job["id"])
        assert again["skipped"] is True
        assert len(conn.execute("SELECT * FROM backup_artifacts WHERE job_id = ?", (job["id"],)).fetchall()) == 1

        # Worker heartbeat and user-visible status.
        user_status = client.get("/api/v1/backup/status", headers=session).json()
        assert user_status["enabled"] is True
        assert user_status["last_success_at"] == final_job["finished_at"]
        assert user_status["worker_running"] is False
        assert user_status["protection_warning"] == "Воркер резервного копирования не запущен"
        assert user_status["last_artifact"]["size"] == len(blob)
        backup_service.record_heartbeat(conn, "worker")
        user_status = client.get("/api/v1/backup/status", headers=session).json()
        assert user_status["worker_running"] is True and user_status["protection_warning"] is None
        # Stale heartbeat is shown as worker stopped.
        old = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat().replace("+00:00", "Z")
        conn.execute("UPDATE worker_heartbeats SET last_seen_at = ? WHERE name = 'worker'", (old,))
        user_status = client.get("/api/v1/backup/status", headers=session).json()
        assert user_status["worker_running"] is False
        assert user_status["protection_warning"] == "Воркер резервного копирования не запущен"
        artifacts_api = client.get("/api/v1/backup/artifacts", headers=session).json()
        assert len(artifacts_api["items"]) == 1
        url = "/api/v1/backup/artifacts/" + artifacts_api["items"][0]["id"]
        response = client.get(url, headers=session)
        assert response.status_code == 200 and response.json() == snapshot
        assert client.delete(f"/api/v1/admin/backup/destinations/{dest['id']}", headers=session).status_code == 409
        assert client.post("/api/v1/backup/snapshot/preview", headers=session, json=response.json()).status_code == 200
        (storage_root / remote_name).write_bytes(b"damaged")
        assert client.get(url, headers=session).status_code == 502
        (storage_root / remote_name).write_bytes(blob)
        # Non-admin user still cannot read admin status/settings.
        other = register_and_login(client, email="plain@example.com", password="secret123", name="Plain")
        assert client.get(url, headers=auth(other["auth_token"])).status_code == 404
        assert client.get("/api/v1/admin/backup/status", headers=auth(other["auth_token"])).status_code == 403
        assert client.get("/api/v1/admin/backup/destinations", headers=auth(other["auth_token"])).status_code == 403


def test_webdav_transient_retry_and_worker_interrupt_reconciliation(client, seeded, app, tmp_path, monkeypatch):
    make_admin(app, seeded["id"])
    key = generate_backup_key()
    monkeypatch.setenv("BACKEND_BACKUP_KEY", key)
    session = auth(seeded["auth_token"])
    transport = FakeWebDAVTransport()
    storage = WebDAVStorage(
        "https://dav.example.test/root", username="u", password="p",
        remote_dir="dw", allow_private=True, transport=transport,
    )
    created = client.post("/api/v1/admin/backup/destinations", headers=session, json={
        "kind": "webdav", "name": "WebDAV test", "secret": "pw",
        "config": {"url": "https://dav.example.test/root", "username": "u", "remote_dir": "dw",
                   "verify_tls": True, "allow_private": True},
    })
    assert created.status_code == 200, created.text
    dest_id = created.json()["id"]
    monkeypatch.setattr("app.backup.storage_for_row", lambda row: storage)

    with db_session(app.state.db_path) as conn:
        job = backup_service.create_job(conn, user_id=seeded["id"], destination_id=dest_id)
        transport.put_statuses = [503]
        now = datetime(2026, 12, 21, 12, 0, tzinfo=timezone.utc)
        first = backup_service.execute_job(conn, app.state.fake_couch, job["id"], now=now)
        assert first["job"]["status"] == "retrying"
        assert first["job"]["attempt"] == 1
        assert first["job"]["last_error_class"] == "webdav_transient"
        assert first["job"]["next_attempt_at"] is not None

        # Before next_attempt_at the job cannot be claimed.
        early = backup_service.execute_job(conn, app.state.fake_couch, job["id"], now=now + timedelta(seconds=10))
        assert early["skipped"] is True
        # After backoff it succeeds and produces exactly one verified artifact.
        later = now + timedelta(minutes=5)
        second = backup_service.execute_job(conn, app.state.fake_couch, job["id"], now=later)
        assert second["job"]["status"] == "succeeded" and second["job"]["attempt"] == 2
        assert len(conn.execute("SELECT * FROM backup_artifacts WHERE job_id = ?", (job["id"],)).fetchall()) == 1
        assert transport.files

        # Worker stopped during upload (after starting, before confirmation): retry safely.
        job2 = backup_service.create_job(conn, user_id=seeded["id"], destination_id=dest_id)
        original_put = storage.put_verified
        calls = {"n": 0}

        def fail_once(name, data):
            calls["n"] += 1
            if calls["n"] == 1:
                raise TransientBackupError("simulated stop during upload", code="network_error")
            return original_put(name, data)

        monkeypatch.setattr(storage, "put_verified", fail_once)
        now2 = datetime(2026, 12, 21, 13, 0, tzinfo=timezone.utc)
        interrupted = backup_service.execute_job(conn, app.state.fake_couch, job2["id"], now=now2)
        assert interrupted["job"]["status"] == "retrying"
        recovered = backup_service.execute_job(conn, app.state.fake_couch, job2["id"], now=now2 + timedelta(minutes=2))
        assert recovered["job"]["status"] == "succeeded"
        assert len(conn.execute("SELECT * FROM backup_artifacts WHERE job_id = ?", (job2["id"],)).fetchall()) == 1
        monkeypatch.setattr(storage, "put_verified", original_put)

        # Worker stopped after upload but before confirmation: reconciliation verifies archive.
        job3 = backup_service.create_job(conn, user_id=seeded["id"], destination_id=dest_id)
        row = conn.execute("SELECT * FROM backup_jobs WHERE id = ?", (job3["id"],)).fetchone()
        user = conn.execute("SELECT * FROM users WHERE id = ?", (seeded["id"],)).fetchone()
        principal = backup_service._user_principal(user)
        snapshot = snapshots_service.build_user_snapshot(app.state.fake_couch, principal)
        blob = encrypt_snapshot(snapshot, get_backup_key())
        archive_name = backup_service._artifact_name(dict(row))
        sha = hashlib.sha256(blob).hexdigest()
        now3 = datetime(2026, 12, 21, 14, 0, tzinfo=timezone.utc)
        conn.execute(
            "UPDATE backup_jobs SET status = 'running', attempt = 1, started_at = ?, archive_name = ?, "
            "checksum = ?, size = ?, updated_at = ? WHERE id = ?",
            (backup_service._iso(now3), archive_name, sha, len(blob), backup_service._iso(now3), job3["id"]),
        )
        storage.put_verified(archive_name, blob)
        reconciled = backup_service.reconcile_jobs(conn, app.state.fake_couch, startup=True, now=now3 + timedelta(minutes=1))
        assert reconciled["completed"] == 1
        final = conn.execute("SELECT * FROM backup_jobs WHERE id = ?", (job3["id"],)).fetchone()
        assert final["status"] == "succeeded" and final["verified"] == 1
        assert len(conn.execute("SELECT * FROM backup_artifacts WHERE job_id = ?", (job3["id"],)).fetchall()) == 1
        # Running reconciliation again does not duplicate.
        again = backup_service.reconcile_jobs(conn, app.state.fake_couch, startup=True, now=now3 + timedelta(minutes=2))
        assert again["completed"] == 0
        assert len(conn.execute("SELECT * FROM backup_artifacts WHERE job_id = ?", (job3["id"],)).fetchall()) == 1

        # Worker stopped before upload reached storage: reconciliation requeues same job.
        job4 = backup_service.create_job(conn, user_id=seeded["id"], destination_id=dest_id)
        row4 = conn.execute("SELECT * FROM backup_jobs WHERE id = ?", (job4["id"],)).fetchone()
        archive4 = backup_service._artifact_name(dict(row4))
        conn.execute(
            "UPDATE backup_jobs SET status = 'running', attempt = 1, started_at = ?, archive_name = ?, "
            "checksum = ?, updated_at = ? WHERE id = ?",
            (backup_service._iso(now3), archive4, "0" * 64, backup_service._iso(now3), job4["id"]),
        )
        requeued = backup_service.reconcile_jobs(conn, app.state.fake_couch, startup=True, now=now3 + timedelta(minutes=1))
        assert requeued["requeued"] == 1
        row4b = conn.execute("SELECT * FROM backup_jobs WHERE id = ?", (job4["id"],)).fetchone()
        assert row4b["status"] == "retrying" and row4b["archive_name"] == archive4
        # Execute retry with fresh content (reconcile left next_attempt_at now; claim at future time).
        retry = backup_service.execute_job(conn, app.state.fake_couch, job4["id"], now=now3 + timedelta(minutes=3))
        assert retry["job"]["status"] == "succeeded"
        assert len(conn.execute("SELECT * FROM backup_artifacts WHERE job_id = ?", (job4["id"],)).fetchall()) == 1


def test_retention_safe_rotation_and_schedule_without_redis(client, seeded, app, tmp_path, monkeypatch):
    make_admin(app, seeded["id"])
    monkeypatch.setenv("BACKEND_BACKUP_KEY", generate_backup_key())
    session = auth(seeded["auth_token"])
    monkeypatch.setenv("BACKEND_BACKUP_ROOT", str(tmp_path))
    storage_root = tmp_path / "retention"
    created = client.post("/api/v1/admin/backup/destinations", headers=session, json={
        "kind": "local", "name": "Local", "config": {"path": str(storage_root)},
    })
    dest_id = created.json()["id"]
    client.put("/api/v1/admin/backup/settings", headers=session, json={"enabled": True, "schedule_interval_hours": 1})

    with db_session(app.state.db_path) as conn:
        storage = LocalStorage(storage_root)
        base = datetime(2026, 11, 1, 0, 0, tzinfo=timezone.utc)
        # 10 hourly artifacts over several days/weeks.
        artifact_ids = []
        for index in range(10):
            created_at = base + timedelta(hours=index * 30)
            name = f"user-{seeded['id']}-{index:02d}.dwbackup"
            storage.put_verified(name, f"payload-{index}".encode())
            artifact_id = str(uuid.uuid4())
            artifact_ids.append((artifact_id, name, created_at))
            conn.execute(
                "INSERT INTO backup_artifacts(id, job_id, user_id, destination_id, remote_name, created_at, size, sha256, verified_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (artifact_id, f"job-{index}", seeded["id"], dest_id, name, backup_service._iso(created_at),
                 len(f"payload-{index}".encode()), hashlib.sha256(f"payload-{index}".encode()).hexdigest(),
                 backup_service._iso(created_at)),
            )
        settings = backup_service.get_backup_settings(conn)
        rotation = backup_service.rotate_artifacts(conn, storage, seeded["id"], dest_id, settings)
        remaining = conn.execute(
            "SELECT remote_name FROM backup_artifacts WHERE user_id = ? AND destination_id = ? AND deleted_at IS NULL",
            (seeded["id"], dest_id),
        ).fetchall()
        kept = {row["remote_name"] for row in remaining}
        # Newest is always kept; retention limits hourly/daily/weekly tiers.
        assert "user-1-09.dwbackup" in kept
        assert len(kept) <= 24 + 7 + 4 and len(kept) >= 1
        assert rotation["kept"] == len(kept)
        for _, name, _ in artifact_ids:
            assert (storage_root / name).exists() == (name in kept)

        assert settings["retention_count"] == 0
        response = client.put("/api/v1/admin/backup/settings", headers=session, json={"retention_count": 2})
        assert response.status_code == 200 and response.json()["retention_count"] == 2
        limited = backup_service.rotate_artifacts(
            conn, storage, seeded["id"], dest_id, backup_service.get_backup_settings(conn)
        )
        assert limited["kept"] == 2
        assert sorted(f.name for f in storage_root.glob("*.dwbackup")) == ["user-1-08.dwbackup", "user-1-09.dwbackup"]

        # Delete error keeps artifact record and last working copy safe.
        storage.put_verified("user-1-protected.dwbackup", b"protected")
        protected_id = str(uuid.uuid4())
        conn.execute(
            "INSERT INTO backup_artifacts(id, job_id, user_id, destination_id, remote_name, created_at, size, sha256, verified_at) "
            "VALUES (?, 'job-p', ?, ?, 'user-1-protected.dwbackup', ?, 9, 'x', ?)",
            (protected_id, seeded["id"], dest_id, backup_service._iso(base), backup_service._iso(base)),
        )
        original_delete = storage.delete
        monkeypatch.setattr(storage, "delete", lambda name: (_ for _ in ()).throw(PermanentBackupError("disk error", code="storage_delete_failed")))
        failed_rotation = backup_service.rotate_artifacts(
            conn, storage, seeded["id"], dest_id,
            {**settings, "retention_hourly": 1, "retention_daily": 1, "retention_weekly": 1},
        )
        assert failed_rotation["errors"]
        row = conn.execute("SELECT * FROM backup_artifacts WHERE id = ?", (protected_id,)).fetchone()
        # Newest artifact was kept anyway, so explicitly verify error path leaves file.
        assert (storage_root / "user-1-protected.dwbackup").exists()
        monkeypatch.setattr(storage, "delete", original_delete)

        # Scheduling creates one job per user/destination/interval and is idempotent.
        now = datetime(2026, 12, 21, 10, 0, tzinfo=timezone.utc)
        scheduled = backup_service.schedule_due_jobs(conn, now=now)
        assert len(scheduled) == 1
        repeat = backup_service.schedule_due_jobs(conn, now=now + timedelta(minutes=5))
        assert repeat == []
        later = backup_service.schedule_due_jobs(conn, now=now + timedelta(hours=2))
        assert len(later) == 1
        dispatched = []
        monkeypatch.setattr(backup_service, "dispatch_job", lambda job_id: dispatched.append(job_id))
        due = backup_service.enqueue_due_jobs(conn, now=now + timedelta(hours=3))
        assert dispatched and len(dispatched) == len(due)

        # Queue is SQLite-backed (Huey SqliteHuey), no Redis dependency.
        import app.backup_tasks as worker_module
        from huey import SqliteHuey
        assert isinstance(worker_module.huey, SqliteHuey)
        assert worker_module.huey.storage.__class__.__name__ == "SqliteStorage"
        assert callable(worker_module.run_backup_job)


def test_worker_process_starts_with_sqlite_huey_without_redis(tmp_path):
    import os
    import signal
    import sqlite3
    import subprocess
    import sys
    import time
    from pathlib import Path

    backend_dir = Path(__file__).resolve().parents[1]
    data_dir = tmp_path / "worker-data"
    env = os.environ.copy()
    env.update({
        "BACKEND_DATA_DIR": str(data_dir),
        "BACKEND_DB_PATH": str(data_dir / "db.sqlite3"),
        "BACKEND_HUEY_DB_PATH": str(data_dir / "huey.sqlite3"),
        "BACKEND_BACKUP_KEY": generate_backup_key(),
    })
    proc = subprocess.Popen(
        [sys.executable, "-m", "app.worker"],
        cwd=str(backend_dir),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    heartbeat_seen = False
    try:
        deadline = time.time() + 15
        while time.time() < deadline:
            if proc.poll() is not None:
                break
            db_file = data_dir / "db.sqlite3"
            if db_file.exists():
                try:
                    conn = sqlite3.connect(str(db_file))
                    row = conn.execute("SELECT last_seen_at FROM worker_heartbeats WHERE name = 'worker'").fetchone()
                    conn.close()
                    if row:
                        heartbeat_seen = True
                        break
                except sqlite3.Error:
                    pass
            time.sleep(0.1)
        assert heartbeat_seen, proc.stdout.read() if proc.poll() is not None else "worker did not write heartbeat"
        assert proc.poll() is None, "worker exited unexpectedly"
        assert (data_dir / "huey.sqlite3").exists(), "Huey SQLite queue file was not created"
        # Publish from another interpreter as the API would. A live consumer
        # alone does not prove that producer and consumer share task names.
        with sqlite3.connect(db_file) as conn:
            conn.execute(
                "INSERT INTO backup_jobs (id, scheduled_for, created_at, updated_at, enqueued_at) "
                "VALUES ('probe', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, '2999-01-01')"
            )
        subprocess.run(
            [sys.executable, "-c", "from app.backup import dispatch_job; assert dispatch_job('probe')"],
            cwd=backend_dir, env=env, check=True, timeout=10,
        )
        deadline = time.monotonic() + 10
        with sqlite3.connect(db_file) as conn:
            while time.monotonic() < deadline:
                row = conn.execute("SELECT attempt, last_error_class FROM backup_jobs WHERE id='probe'").fetchone()
                if row == (1, "invalid_job"):
                    break
                time.sleep(0.1)
            assert row == (1, "invalid_job"), "worker did not process the API task"
        proc.send_signal(signal.SIGINT)
        returncode = proc.wait(timeout=15)
        assert returncode == 0, proc.stdout.read()
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=5)


def test_worker_recovers_before_upload_and_after_lost_dispatch(app, seeded, monkeypatch):
    now = datetime.now(timezone.utc)
    with db_session(app.state.db_path) as conn:
        job = backup_service.create_job(conn, user_id=seeded["id"], destination_id="test", kind="manual")
        conn.execute("UPDATE backup_jobs SET status='running', attempt=1 WHERE id=?", (job["id"],))
        assert backup_service.reconcile_jobs(conn, app.state.fake_couch, startup=True, now=now)["requeued"] == 1
        conn.execute("UPDATE backup_jobs SET status='queued', enqueued_at=? WHERE id=?", (now.isoformat(), job["id"]))
        dispatched = []
        monkeypatch.setattr(backup_service, "dispatch_job", lambda job_id: dispatched.append(job_id) or True)
        backup_service.enqueue_due_jobs(conn, now=now + timedelta(minutes=6))
        assert dispatched == [job["id"]]


def test_destination_boundaries(tmp_path, monkeypatch):
    from app.errors import ValidationError
    monkeypatch.setenv("BACKEND_BACKUP_ROOT", str(tmp_path / "backups"))
    with pytest.raises(ValidationError):
        backup_service._validate_destination("local", {"path": str(tmp_path / "backups" / ".." / "data")})
    for config in (
        {"url": "https://dav.example", "verify_tls": False},
        {"url": "http://dav.example", "allow_private": True},
        {"url": "https://user:pass@dav.example"},
        {"url": "https://dav.example/?password=secret"},
    ):
        with pytest.raises(ValidationError):
            backup_service._validate_destination("webdav", config)


def test_legacy_operator_without_budget_is_not_a_successful_backup(client, seeded, app, tmp_path, monkeypatch):
    make_admin(app, seeded["id"])
    monkeypatch.setenv("BACKEND_BACKUP_KEY", generate_backup_key())
    monkeypatch.setenv("BACKEND_BACKUP_ROOT", str(tmp_path))
    dest = client.post("/api/v1/admin/backup/destinations", headers=auth(seeded["auth_token"]), json={
        "kind": "local", "name": "Test", "config": {"path": str(tmp_path)},
    }).json()
    with db_session(app.state.db_path) as conn:
        couch = app.state.fake_couch
        user = conn.execute("SELECT * FROM users WHERE id=?", (seeded["id"],)).fetchone()
        couch.admin_user = user["username"]
        couch.list_databases = lambda: []
        couch.get_couchdb_user = lambda username: None

        def run():
            job = backup_service.create_job(conn, user_id=user["id"], destination_id=dest["id"])
            backup_service.execute_job(conn, couch, job["id"])
            return conn.execute("SELECT status FROM backup_jobs WHERE id=?", (job["id"],)).fetchone()[0]

        assert run() == "skipped"
        assert not conn.execute("SELECT 1 FROM backup_artifacts").fetchone()
        couch.list_databases = lambda: [backup_service._user_principal(user).db_name]
        assert run() == "succeeded"
        couch.list_databases = lambda: []
        from app.errors import CouchDBError

        def missing(*args, **kwargs):
            raise CouchDBError("missing database")

        couch.get_all_docs = missing
        assert run() == "retrying"

def test_upgrade_existing_retention_settings(tmp_path):
    from app.db import init_db
    path = tmp_path / "old.sqlite3"
    with db_session(path) as conn:
        conn.execute("CREATE TABLE backup_settings(id INTEGER PRIMARY KEY, enabled, retention_hourly, retention_daily, retention_weekly)")
        conn.execute("INSERT INTO backup_settings VALUES(1,1,24,7,4)")
    init_db(path)
    init_db(path)
    with db_session(path) as conn:
        assert tuple(conn.execute("SELECT * FROM backup_settings").fetchone()) == (1, 1, 24, 7, 4, 0)
