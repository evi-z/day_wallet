from __future__ import annotations

import copy
import hashlib
import os
import stat
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import instance_backup
from app.backup_storage import PermanentBackupError, generate_backup_key
from app.errors import ConflictError
from app.main import create_app
from tests.conftest import FakeCouch, register_and_login


def auth(token: str):
    return {"Authorization": f"Token {token}"}


def test_logical_instance_backup_restore_clean_instance_verification_and_partial(client, seeded, app, tmp_path):
    key = generate_backup_key()
    parsed_key = instance_backup.parse_backup_key(key)
    env_file = tmp_path / ".env"
    env_file.write_text("COUCHDB_ADMIN_PASSWORD=top-secret\nexport BACKEND_BACKUP_KEY = should-not-be-in-archive\nOTHER=1\n")
    snapshot_dir = tmp_path / "snapshots"
    snapshot_dir.mkdir()
    (snapshot_dir / "user-snapshot.json").write_text('{"ok": true}')

    user_db = app.state.fake_couch.dbs[seeded["db_name"]]
    user_db["pulse_adjustment:pulse-doc-1:carry:prev"] = {
        "_id": "pulse_adjustment:pulse-doc-1:carry:prev", "_rev": "1-seed-adjust",
        "type": "pulse_adjustment", "periodId": "pulse-doc-1", "amount": 1000,
        "kind": "manual", "note": "Проверка восстановления",
    }
    user_db["pulse_scenario:pulse-doc-1:holiday"] = {
        "_id": "pulse_scenario:pulse-doc-1:holiday", "_rev": "1-seed-scenario",
        "type": "pulse_scenario", "periodId": "pulse-doc-1", "name": "Праздники",
        "limit": 42000, "weekendPlan": None, "parts": [], "reserves": [],
    }
    user_db["pulse_scenario_state:pulse-doc-1"] = {
        "_id": "pulse_scenario_state:pulse-doc-1", "_rev": "1-seed-state",
        "type": "pulse_scenario_state", "periodId": "pulse-doc-1", "activeId": "holiday",
    }

    payload = instance_backup.build_instance_payload(
        couch=app.state.fake_couch,
        mode="logical",
        db_path=app.state.db_path,
        env_file=env_file,
        snapshot_dir=snapshot_dir,
        app_version="test-23c03b9",
    )
    assert payload["format"] == instance_backup.INSTANCE_FORMAT
    assert payload["app_version"] == "test-23c03b9"
    assert payload["components"]["env"]["backup_key_excluded"] is True
    assert "BACKEND_BACKUP_KEY" not in payload["components"]["env"]["content"]
    assert "COUCHDB_ADMIN_PASSWORD=top-secret" in payload["components"]["env"]["content"]
    dbs = payload["components"]["couchdb_databases"]["databases"]
    assert "_users" in dbs and seeded["db_name"] in dbs
    assert any(doc.get("_id") == "budget_settings" for doc in dbs[seeded["db_name"]])

    output = tmp_path / "operator-backups"
    written = instance_backup.write_instance_archive(payload, output, parsed_key)
    archive_path = Path(written["path"])
    assert archive_path.exists()
    assert stat.S_IMODE(os.stat(archive_path).st_mode) == 0o600
    blob = archive_path.read_bytes()

    # Wrong key and corrupted archive are rejected and do not touch existing target data.
    with pytest.raises(PermanentBackupError):
        instance_backup.validate_instance_archive(blob, b"\x00" * 32)
    tampered = blob[:-3] + b"bad"
    with pytest.raises(PermanentBackupError):
        instance_backup.validate_instance_archive(tampered, parsed_key)

    sentinel_dir = tmp_path / "sentinel-data"
    sentinel_dir.mkdir()
    sentinel_db = sentinel_dir / "db.sqlite3"
    sentinel_db.write_bytes(b"original-db-must-stay")
    with pytest.raises(PermanentBackupError):
        instance_backup.restore_instance_archive(
            tampered, parsed_key,
            target_data_dir=sentinel_dir, target_db_path=sentinel_db,
        )
    assert sentinel_db.read_bytes() == b"original-db-must-stay"

    # Restore into a completely clean instance.
    clean_data = tmp_path / "clean-data"
    clean_db = clean_data / "db.sqlite3"
    clean_env = clean_data / ".env"
    clean_couch = FakeCouch()
    original_db_password = app.state.fake_couch.users[seeded["email"]]["password"]
    result = instance_backup.restore_instance_archive(
        blob, parsed_key,
        target_data_dir=clean_data,
        target_db_path=clean_db,
        target_env_file=clean_env,
        couch=clean_couch,
    )
    assert set(result["restored"]) >= {"sqlite", "env", "couchdb_databases", "snapshots"}
    assert "BACKEND_BACKUP_KEY" not in clean_env.read_text()
    assert (clean_data / "snapshots" / "user-snapshot.json").exists()
    assert seeded["db_name"] in clean_couch.dbs
    assert seeded["email"] in clean_couch.users
    assert clean_couch.users[seeded["email"]]["password"] == original_db_password

    restored_app = create_app(init_superuser=False, couch=clean_couch, db_path=clean_db)
    with TestClient(restored_app) as restored:
        # Existing session token and password login both work on restored instance.
        info = restored.get("/api/v1/auth/user-info/", headers=auth(seeded["auth_token"]))
        assert info.status_code == 200, info.text
        assert info.json()["db_username"] == seeded["email"]
        assert info.json()["db_password"] == original_db_password
        login = restored.post("/api/v1/auth/login/", json={"email": seeded["email"], "password": "secret123"})
        assert login.status_code == 200, login.text
        headers = auth(login.json()["auth_token"])

        # Users, access, documents, budget calculations, placements and Pulse facts match.
        savings = restored.get("/api/v1/savings", headers=headers)
        assert savings.status_code == 200, savings.text
        savings_body = savings.json()
        placements = {item["id"]: item for item in savings_body["placements"]}
        assert placements["pl-yandex"]["rate"] == 14
        holdings = {item["id"]: item for item in savings_body["holdings"]}
        assert holdings["h-pillow-yandex"]["amount"] == 120000
        accounts = {item["id"]: item for item in savings_body["accounts"]}
        assert accounts["acc-pillow"]["actual"] == 200000
        assert accounts["acc-pillow"]["calculatedBalance"] == 100000 + 50000 + 30000 + 25000 + 1500 - 5000

        periods = restored.get("/api/v1/budget/periods", headers=headers)
        assert periods.status_code == 200
        assert len(periods.json()["periods"]) == 3
        period = restored.get("/api/v1/budget/periods/budget_period:demo-2026-11", headers=headers)
        assert period.status_code == 200
        assert period.json()["period"]["incomes"][0]["amount"] == 160000
        pulse = restored.get("/api/v1/pulse/periods", headers=headers)
        assert pulse.status_code == 200 and len(pulse.json()["periods"]) == 1
        pulse_view = restored.get("/api/v1/pulse/pulse-doc-1", headers=headers)
        assert pulse_view.status_code == 200, pulse_view.text
        restored_pulse = pulse_view.json()
        assert restored_pulse["document"]["name"] == "Ноябрь 2026"
        assert restored_pulse["active_scenario_id"] == "holiday"
        assert restored_pulse["scenarios"][0]["name"] == "Праздники"
        assert restored_pulse["adjustments"][0]["note"] == "Проверка восстановления"
        assert restored_pulse["summary"]["funds"]["adjustments"] == 1000
        assert restored_pulse["summary"]["funds"]["limit"] == 42000
        assert restored_pulse["summary"]["funds"]["reserve"] == 1000

        # Offline client reconnecting with an old revision cannot overwrite restored docs.
        settings = clean_couch.get_doc(seeded["db_name"], "budget_settings")
        stale = copy.deepcopy(settings)
        stale["_rev"] = "1-stale-offline"
        stale["savingsBook"]["placements"][1]["rate"] = 1
        with pytest.raises(ConflictError):
            clean_couch.put_doc(seeded["db_name"], stale, expected_rev="1-stale-offline")
        assert clean_couch.get_doc(seeded["db_name"], "budget_settings")["savingsBook"]["placements"][1]["rate"] == 14

    # Partial restore: only SQLite leaves CouchDB and env untouched.
    partial_data = tmp_path / "partial-data"
    partial_db = partial_data / "db.sqlite3"
    partial_couch = FakeCouch()
    partial = instance_backup.restore_instance_archive(
        blob, parsed_key,
        target_data_dir=partial_data,
        target_db_path=partial_db,
        couch=partial_couch,
        components={"sqlite"},
    )
    assert partial["restored"] == ["sqlite"]
    assert partial_db.exists() and not partial_couch.dbs
    assert not (partial_data / ".env").exists()

    # Cold filesystem backup/restore on a stopped instance layout.
    cold_source = tmp_path / "cold-source"
    cold_source.mkdir()
    couch_data_dir = cold_source / "couchdb-data"
    couch_data_dir.mkdir()
    (couch_data_dir / "shard-001.dat").write_bytes(b"couchdb-bytes")
    cold_payload = instance_backup.build_instance_payload(
        couch=None,
        mode="cold",
        db_path=app.state.db_path,
        env_file=env_file,
        couch_data_dir=couch_data_dir,
        app_version="cold-test",
    )
    cold_written = instance_backup.write_instance_archive(cold_payload, tmp_path / "cold-out", parsed_key)
    cold_restore_dir = tmp_path / "cold-restore-data"
    cold_result = instance_backup.restore_instance_archive(
        Path(cold_written["path"]).read_bytes(), parsed_key,
        target_data_dir=cold_restore_dir,
        target_db_path=cold_restore_dir / "db.sqlite3",
        couch=None,
    )
    assert "couchdb_files" in cold_result["restored"]
    restored_file = next(cold_restore_dir.rglob("shard-001.dat"))
    assert restored_file.read_bytes() == b"couchdb-bytes"


def test_instance_backup_cli_keygen_cold_backup_and_restore(tmp_path):
    import json
    import sqlite3
    import subprocess
    import sys

    backend_dir = Path(__file__).resolve().parents[1]
    keygen = subprocess.run(
        [sys.executable, "-m", "app.instance_backup", "keygen"],
        cwd=str(backend_dir), capture_output=True, text=True, check=True,
    )
    key = json.loads(keygen.stdout)["BACKEND_BACKUP_KEY"]
    env = {**os.environ, "BACKEND_BACKUP_KEY": key}

    source = tmp_path / "source"
    source.mkdir()
    db_path = source / "db.sqlite3"
    conn = sqlite3.connect(str(db_path))
    conn.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT)")
    conn.execute("INSERT INTO users(email) VALUES ('cli@example.com')")
    conn.commit()
    conn.close()
    env_file = source / ".env"
    env_file.write_text("COUCHDB_ADMIN_PASSWORD=secret\nBACKEND_BACKUP_KEY=ignored\n")
    couch_dir = source / "couchdb-data"
    couch_dir.mkdir()
    (couch_dir / "data.bin").write_bytes(b"couch")

    backup_cmd = subprocess.run(
        [sys.executable, "-m", "app.instance_backup", "backup", "--mode", "cold",
         "--output", str(tmp_path / "out"), "--data-dir", str(source), "--db", str(db_path),
         "--env-file", str(env_file), "--couch-data-dir", str(couch_dir), "--app-version", "cli-test"],
        cwd=str(backend_dir), env=env, capture_output=True, text=True, check=True,
    )
    written = json.loads(backup_cmd.stdout)
    assert Path(written["path"]).exists()

    target = tmp_path / "target"
    restore_cmd = subprocess.run(
        [sys.executable, "-m", "app.instance_backup", "restore",
         "--archive", written["path"], "--target-data-dir", str(target),
         "--target-db", str(target / "db.sqlite3"), "--target-env-file", str(target / ".env")],
        cwd=str(backend_dir), env=env, capture_output=True, text=True, check=True,
    )
    restored = json.loads(restore_cmd.stdout)
    assert "sqlite" in restored["restored"] and "couchdb_files" in restored["restored"]
    conn = sqlite3.connect(str(target / "db.sqlite3"))
    assert conn.execute("SELECT email FROM users").fetchone()[0] == "cli@example.com"
    conn.close()
    assert "BACKEND_BACKUP_KEY" not in (target / ".env").read_text()
    assert next(target.rglob("data.bin")).read_bytes() == b"couch"

    # Wrong key fails non-zero and leaves target files untouched.
    bad_env = {**os.environ, "BACKEND_BACKUP_KEY": generate_backup_key()}
    sentinel = tmp_path / "sentinel"
    sentinel.mkdir()
    sentinel_db = sentinel / "db.sqlite3"
    sentinel_db.write_bytes(b"keep")
    bad = subprocess.run(
        [sys.executable, "-m", "app.instance_backup", "restore",
         "--archive", written["path"], "--target-data-dir", str(sentinel),
         "--target-db", str(sentinel_db)],
        cwd=str(backend_dir), env=bad_env, capture_output=True, text=True,
    )
    assert bad.returncode != 0
    assert sentinel_db.read_bytes() == b"keep"
