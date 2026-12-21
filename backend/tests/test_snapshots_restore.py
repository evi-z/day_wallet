from __future__ import annotations

import copy

import pytest
from app.backup_storage import generate_backup_key

from app import snapshots as snapshots_service
from app.db import db_session
from app.errors import ApiError, ConflictError
from tests.conftest import register_and_login


def auth(token: str, scheme: str = "Token"):
    return {"Authorization": f"{scheme} {token}"}


def create_token(client, session_token: str, scopes: list[str]) -> str:
    response = client.post("/api/v1/integrations/tokens", headers=auth(session_token), json={"name": "Agent", "scopes": scopes})
    assert response.status_code == 200, response.text
    return response.json()["token"]


@pytest.fixture
def storage(client, app, tmp_path, monkeypatch):
    monkeypatch.setenv("BACKEND_BACKUP_KEY", generate_backup_key())
    monkeypatch.setenv("BACKEND_BACKUP_ROOT", str(tmp_path))
    import json
    with db_session(app.state.db_path) as conn:
        conn.execute(
            "INSERT INTO backup_destinations(id,kind,name,config_json,enabled,created_at,updated_at) "
            "VALUES ('local','local','test',?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
            (json.dumps({"path": str(tmp_path / "copies")}),),
        )


@pytest.mark.usefixtures("storage")
def test_snapshot_export_validation_exclusions_and_safe_restore(client, seeded, app):
    session = auth(seeded["auth_token"])
    fake = app.state.fake_couch
    fake.seed(seeded["db_name"], [
        {"_id": "service-secret", "type": "token", "secret": "do-not-copy"},
        {"_id": "_design/ignored", "type": "design"},
    ])
    # Simulate a conflict marker on a normal document.
    doc = fake.get_doc(seeded["db_name"], "budget_settings")
    fake.dbs[seeded["db_name"]]["budget_settings"]["_conflicts"] = ["2-conflictbranch"]

    exported = client.get("/api/v1/backup/snapshot/export", headers=session)
    assert exported.status_code == 200, exported.text
    snapshot = exported.json()
    assert snapshot["format"] == "day-wallet-user-snapshot"
    assert snapshot["format_version"] == 1
    assert snapshot["consistency"]["verified"] is True
    ids = {item["_id"] for item in snapshot["documents"]}
    assert "service-secret" not in ids and "_design/ignored" not in ids
    assert "budget_settings" in ids
    assert snapshot["conflicts"] and snapshot["conflicts"][0]["document_id"] == "budget_settings"
    assert snapshots_service.validate_snapshot(snapshot)["checksums"]["documents_sha256"] == snapshot["checksums"]["documents_sha256"]

    # Token/OAuth cannot manage snapshots.
    token = create_token(client, seeded["auth_token"], ["savings:write", "budget:write"])
    assert client.get("/api/v1/backup/snapshot/export", headers=auth(token)).status_code == 403
    assert client.post("/api/v1/backup/snapshot/preview", headers=auth(token), json={"snapshot": snapshot}).status_code == 403

    # Mutate an existing document and add a new local document.
    rev = client.get("/api/v1/savings", headers=session).json()["source_revisions"]["budget_settings"]
    changed = client.patch("/api/v1/savings/placements/pl-yandex", headers=session, json={
        "rate": 9, "expected_rev": rev,
    })
    assert changed.status_code == 200, changed.text
    new_doc = {"_id": "local-new-doc", "type": "budget_settings", "note": "created after snapshot"}
    fake.create_doc(seeded["db_name"], new_doc)
    rev_after = changed.json()["new_rev"]

    preview = client.post("/api/v1/backup/snapshot/preview", headers=session, json={"snapshot": snapshot})
    assert preview.status_code == 200, preview.text
    preview_body = preview.json()
    by_id = {item["document_id"]: item for item in preview_body["documents"]}
    assert by_id["budget_settings"]["status"] == "changed"
    assert by_id["budget_settings"]["restore_default"] is True
    assert by_id["local-new-doc"]["status"] == "newer_local"
    assert by_id["local-new-doc"]["restore_default"] is False
    assert by_id["local-new-doc"]["action"] == "keep"
    assert "budget_settings" in preview_body["default_document_ids"]
    assert "local-new-doc" not in preview_body["default_document_ids"]

    dry = client.post("/api/v1/backup/snapshot/restore", headers=session, json={
        "confirm_overwrite": True,
        "snapshot": snapshot, "expected_revisions": {"budget_settings": rev_after}, "dry_run": True,
    })
    assert dry.status_code == 200 and dry.json()["preview"] is True
    assert client.get("/api/v1/savings", headers=session).json()["source_revisions"]["budget_settings"] == rev_after

    # Missing expected revision stops without writing.
    missing = client.post("/api/v1/backup/snapshot/restore", headers=session, json={
        "confirm_overwrite": True,
        "snapshot": snapshot, "expected_revisions": {},
    })
    assert missing.status_code == 200 and missing.json()["status"] == "failed"
    assert missing.json()["conflicts"][0]["reason"] == "expected_revision_not_provided"
    assert client.get("/api/v1/savings", headers=session).json()["source_revisions"]["budget_settings"] == rev_after

    assert client.get("/api/v1/backup/artifacts", headers=session).json()["items"] == []
    unconfirmed = client.post("/api/v1/backup/snapshot/restore", headers=session, json={
        "snapshot": snapshot, "expected_revisions": {"budget_settings": rev_after},
    })
    assert unconfirmed.status_code == 422
    # Apply default selection: restores changed doc, keeps newer local doc.
    applied = client.post("/api/v1/backup/snapshot/restore", headers=session, json={
        "confirm_overwrite": True,
        "snapshot": snapshot, "expected_revisions": {"budget_settings": rev_after},
    })
    assert applied.status_code == 200, applied.text
    result = applied.json()
    assert result["status"] == "succeeded"
    assert [item["document_id"] for item in result["applied"]] == ["budget_settings"]
    assert result["newer_local_kept"] == ["local-new-doc"]
    copies = client.get("/api/v1/backup/artifacts", headers=session).json()["items"]
    assert len(copies) == 1 and copies[0]["kind"] == "pre_restore"
    safety = client.get("/api/v1/backup/artifacts/" + copies[0]["id"], headers=session).json()
    assert safety["basis"]["revisions"]["budget_settings"] == rev_after
    assert "local-new-doc" in safety["basis"]["revisions"]
    from app import backup
    with db_session(app.state.db_path) as conn:
        assert backup.get_backup_settings(conn)["retention_count"] == 0
        conn.execute("UPDATE backup_settings SET retention_count=1")
        for _ in range(2):
            job = backup.create_job(conn, user_id=seeded["id"], destination_id="local")
            assert backup.execute_job(conn, fake, job["id"])["job"]["verified"]
    items = client.get("/api/v1/backup/artifacts", headers=session).json()["items"]
    assert len(items) == 2 and any(item["id"] == copies[0]["id"] for item in items)
    savings = client.get("/api/v1/savings", headers=session).json()
    placement = next(item for item in savings["placements"] if item["id"] == "pl-yandex")
    assert placement["rate"] == 14
    assert fake.get_doc(seeded["db_name"], "local-new-doc") is not None
    versions = client.get("/api/v1/versions", headers=session).json()["items"]
    assert any(item["operation"] == "snapshot.restore" and item["status"] == "committed" for item in versions)

    # Offline client reconnecting with a stale revision gets a conflict and cannot clobber restored data.
    stale_rev = rev_after
    stale_doc = copy.deepcopy(fake.get_doc(seeded["db_name"], "budget_settings"))
    stale_doc["_rev"] = stale_rev
    stale_doc["savingsBook"]["placements"][1]["rate"] = 1
    try:
        fake.put_doc(seeded["db_name"], stale_doc, expected_rev=stale_rev)
        raise AssertionError("stale write unexpectedly succeeded")
    except ConflictError:
        pass
    assert next(item for item in client.get("/api/v1/savings", headers=session).json()["placements"] if item["id"] == "pl-yandex")["rate"] == 14

    # Corrupted checksum is rejected before any write.
    corrupted = copy.deepcopy(snapshot)
    corrupted["documents"][0]["tampered"] = True
    rev_now = client.get("/api/v1/savings", headers=session).json()["source_revisions"]["budget_settings"]
    bad = client.post("/api/v1/backup/snapshot/restore", headers=session, json={
        "confirm_overwrite": True,
        "snapshot": corrupted, "expected_revisions": {"budget_settings": rev_now},
    })
    assert bad.status_code == 422
    assert client.get("/api/v1/savings", headers=session).json()["source_revisions"]["budget_settings"] == rev_now

    # Legacy export is accepted as a separate input with structure validation.
    legacy = {"docs": snapshot["documents"]}
    legacy_preview = client.post("/api/v1/backup/snapshot/preview", headers=session, json={"snapshot": legacy})
    assert legacy_preview.status_code == 200, legacy_preview.text
    assert legacy_preview.json()["source"] == "legacy_export"
    invalid_legacy = client.post("/api/v1/backup/snapshot/preview", headers=session, json={"docs": [{"not_id": 1}]})
    assert invalid_legacy.status_code == 422


@pytest.mark.usefixtures("storage")
def test_snapshot_partial_restore_resume_and_inconsistent_read(client, seeded, app, monkeypatch):
    session = auth(seeded["auth_token"])
    fake = app.state.fake_couch
    snapshot = client.get("/api/v1/backup/snapshot/export", headers=session).json()

    # Change two documents directly (simulating direct PouchDB sync).
    settings = fake.get_doc(seeded["db_name"], "budget_settings")
    settings["savingsBook"]["placements"][1]["rate"] = 5
    fake.put_doc(seeded["db_name"], settings, expected_rev=settings["_rev"])
    template = fake.get_doc(seeded["db_name"], "budget_template")
    template["categories"][0]["name"] = "Изменённая статья"
    fake.put_doc(seeded["db_name"], template, expected_rev=template["_rev"])
    settings_rev = fake.get_doc(seeded["db_name"], "budget_settings")["_rev"]
    template_rev = fake.get_doc(seeded["db_name"], "budget_template")["_rev"]

    # First doc applies, second has stale expected revision -> partial with persisted progress.
    partial = client.post("/api/v1/backup/snapshot/restore", headers=session, json={
        "confirm_overwrite": True,
        "snapshot": snapshot,
        "document_ids": ["budget_settings", "budget_template"],
        "expected_revisions": {
            "budget_settings": settings_rev,
            "budget_template": "1-stale",
        },
    })
    assert partial.status_code == 200, partial.text
    body = partial.json()
    assert body["status"] == "partial"
    assert [item["document_id"] for item in body["applied"]] == ["budget_settings"]
    assert body["conflicts"][0]["document_id"] == "budget_template"
    assert body["conflicts"][0]["reason"] == "current_revision_changed"
    assert body["pending"] == ["budget_template"]
    restore_id = body["restore_id"]
    with db_session(app.state.db_path) as conn:
        row = conn.execute("SELECT * FROM restore_operations WHERE id = ?", (restore_id,)).fetchone()
        assert row["status"] == "partial"
    assert fake.get_doc(seeded["db_name"], "budget_settings")["savingsBook"]["placements"][1]["rate"] == 14
    assert fake.get_doc(seeded["db_name"], "budget_template")["categories"][0]["name"] == "Изменённая статья"

    # Resume with fresh revision: settings is unchanged now, template is restored.
    resumed = client.post("/api/v1/backup/snapshot/restore", headers=session, json={
        "confirm_overwrite": True,
        "snapshot": snapshot,
        "document_ids": ["budget_settings", "budget_template"],
        "expected_revisions": {"budget_template": template_rev},
    })
    assert resumed.status_code == 200, resumed.text
    assert resumed.json()["status"] == "succeeded"
    assert [item["document_id"] for item in resumed.json()["applied"]] == ["budget_template"]
    assert fake.get_doc(seeded["db_name"], "budget_template")["categories"][0]["name"] == "Подушка"

    # Data changing while snapshot is read is detected instead of being silently marked complete.
    original = fake.get_all_docs
    calls = {"n": 0}

    def flaky(db_name, **kwargs):
        docs = original(db_name, **kwargs)
        calls["n"] += 1
        if docs:
            docs[0] = copy.deepcopy(docs[0])
            docs[0]["_rev"] = f"{calls['n']}-changing"
        return docs

    monkeypatch.setattr(fake, "get_all_docs", flaky)
    from app.security import Principal
    from app.security import couchdb_db_name
    with db_session(app.state.db_path) as conn:
        user = conn.execute("SELECT * FROM users WHERE id = ?", (seeded["id"],)).fetchone()
    principal = Principal(
        user_id=user["id"], email=user["email"], name=user["name"], username=user["username"],
        db_name=couchdb_db_name(user["username"]), db_password=user["db_password"],
        is_active=True, is_superuser=False,
    )
    try:
        snapshots_service.build_user_snapshot(fake, principal, max_attempts=2)
        raise AssertionError("inconsistent snapshot unexpectedly built")
    except ApiError as exc:
        assert exc.code == "snapshot_inconsistent"
    monkeypatch.setattr(fake, "get_all_docs", original)

def test_restore_stops_without_verified_copy(client, seeded, app, storage, monkeypatch):
    from app.backup_storage import LocalStorage
    session = auth(seeded["auth_token"])
    snapshot = client.get("/api/v1/backup/snapshot/export", headers=session).json()
    couch = app.state.fake_couch
    doc = couch.get_doc(seeded["db_name"], "budget_settings")
    doc["note"] = "keep this edit"
    couch.put_doc(seeded["db_name"], doc, expected_rev=doc["_rev"])
    before = couch.get_doc(seeded["db_name"], "budget_settings")
    monkeypatch.setattr(LocalStorage, "read", lambda *args: b"corrupt")
    for enabled in (1, 0):
        with db_session(app.state.db_path) as conn:
            conn.execute("UPDATE backup_destinations SET enabled=?", (enabled,))
        result = client.post("/api/v1/backup/snapshot/restore", headers=session, json={
            "confirm_overwrite": True, "snapshot": snapshot, "expected_revisions": {"budget_settings": before["_rev"]},
        })
        assert result.status_code == 409
        assert couch.get_doc(seeded["db_name"], "budget_settings") == before
    assert client.get("/api/v1/backup/artifacts", headers=session).json()["items"] == []
