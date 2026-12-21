from __future__ import annotations

import sqlite3

from app.db import init_db
from app.migrate import migrate_django
from app.security import hash_token
from tests.conftest import FakeCouch, register_and_login


def test_register_login_token_and_user_info(client):
    user = register_and_login(client)
    assert user["db_name"].startswith("userdb-")
    assert client.app.state.fake_couch.users["user@example.com"]
    headers = {"Authorization": f"Token {user['auth_token']}"}
    info = client.get("/api/v1/auth/user-info/", headers=headers)
    assert info.status_code == 200
    assert info.json()["db_username"] == "user@example.com"
    assert "db_password" in info.json()
    # Bearer is accepted as well
    assert client.get("/api/v1/auth/user-info/", headers={"Authorization": f"Bearer {user['auth_token']}"}).status_code == 200
    bad = client.post("/api/v1/auth/login/", json={"email": "user@example.com", "password": "wrong"})
    assert bad.status_code == 401


def test_django_migration_preserves_users_passwords_and_tokens(tmp_path):
    db_path = tmp_path / "legacy.sqlite3"
    init_db(db_path)
    conn = sqlite3.connect(db_path)
    conn.executescript("""
        CREATE TABLE day_wallet_appuser (
            id INTEGER PRIMARY KEY, password TEXT, last_login TEXT, is_superuser INT, username TEXT,
            first_name TEXT, last_name TEXT, is_staff INT, is_active INT, date_joined TEXT, email TEXT, db_password TEXT
        );
        CREATE TABLE authtoken_token (key TEXT PRIMARY KEY, created TEXT, user_id INT);
    """)
    from app.security import hash_password
    old_hash = hash_password("old-secret", iterations=1000)
    conn.execute(
        "INSERT INTO day_wallet_appuser VALUES (7, ?, NULL, 0, 'legacy@example.com', 'Legacy', '', 0, 1, '2025-01-01T00:00:00Z', 'legacy@example.com', 'couch-secret')",
        (old_hash,),
    )
    conn.execute("INSERT INTO authtoken_token VALUES ('abcdef0123456789abcdef0123456789abcdef01', '2025-01-01T00:00:00Z', 7)")
    conn.commit()
    conn.close()

    from app.db import db_session
    with db_session(db_path) as migrated:
        summary = migrate_django(migrated)
        assert summary["users_migrated"] == 1
        assert summary["tokens_migrated"] == 1
        # idempotent
        second = migrate_django(migrated)
        assert second["users_migrated"] == 0 and second["tokens_migrated"] == 0

    from app.main import create_app
    from fastapi.testclient import TestClient
    fake = FakeCouch()
    fake.ensure_couchdb_user("legacy@example.com", "couch-secret")
    app = create_app(init_superuser=False, couch=fake, db_path=db_path)
    with TestClient(app) as test_client:
        info = test_client.get("/api/v1/auth/user-info/", headers={"Authorization": "Token abcdef0123456789abcdef0123456789abcdef01"})
        assert info.status_code == 200
        assert info.json() == {"db_username": "legacy@example.com", "db_password": "couch-secret"}
        login = test_client.post("/api/v1/auth/login/", json={"email": "legacy@example.com", "password": "old-secret"})
        assert login.status_code == 200, login.text
        assert login.json()["name"] == "Legacy"

    with db_session(db_path) as migrated:
        migrated.execute("DELETE FROM auth_tokens")
        assert migrate_django(migrated)["tokens_migrated"] == 0
        assert not migrated.execute("SELECT * FROM auth_tokens").fetchall()


def test_retry_superuser_bootstrap_preserves_binding(tmp_path, monkeypatch):
    from dataclasses import replace
    import pytest
    from app import migrate
    from app.db import db_session
    from app.errors import CouchDBError

    monkeypatch.setattr(migrate, "settings", replace(
        migrate.settings, superuser_username="owner@example.org", superuser_password="test-password",
    ))
    path = tmp_path / "bootstrap.sqlite3"
    init_db(path)
    couch = FakeCouch()
    with db_session(path) as conn:
        with monkeypatch.context() as patch:
            def unavailable(*args):
                raise CouchDBError("Not ready")
            patch.setattr(couch, "ensure_couchdb_user", unavailable)
            with pytest.raises(CouchDBError):
                migrate.ensure_superuser(conn, couch)
        password = conn.execute("SELECT db_password FROM users").fetchone()[0]
        assert not migrate.ensure_superuser(conn, couch)["created"]
        assert couch.users["owner@example.org"]["password"] == password
        assert conn.execute("SELECT count(*) FROM users").fetchone()[0] == 1


def test_worker_timeout_and_restart(tmp_path, monkeypatch):
    import pytest
    from app.core_worker import CoreWorker
    from app.errors import CoreError
    from app.settings import settings

    script = tmp_path / "worker.mjs"
    script.write_text("setInterval(() => {}, 1000)")
    worker = CoreWorker(script_path=script, timeout=0.3)
    monkeypatch.setenv("BACKEND_SECRET_KEY", "synthetic")
    try:
        with pytest.raises(CoreError) as error:
            worker.start()
        assert error.value.status_code == 503
        script.write_text("""
            if (process.env.BACKEND_SECRET_KEY) process.exit(1)
            process.stdin.on('data', data => {
                const {id, version} = JSON.parse(data)
                console.log(JSON.stringify({id, result: {contractVersion: version}}))
            })
        """)
        worker.timeout = 5
        assert worker.call("health", {})["contractVersion"] == settings.core_contract_version
    finally:
        worker.close()
