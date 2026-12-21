from __future__ import annotations

import copy
import json

from app import admin as admin_cli
from app.db import db_session
from tests.conftest import register_and_login


def auth(token: str, scheme: str = "Token"):
    return {"Authorization": f"{scheme} {token}"}


def create_token(client, session_token: str, scopes: list[str], name: str = "Agent") -> str:
    response = client.post("/api/v1/integrations/tokens", headers=auth(session_token), json={"name": name, "scopes": scopes})
    assert response.status_code == 200, response.text
    return response.json()["token"]


def make_admin(app, user_id: int):
    with db_session(app.state.db_path) as conn:
        conn.execute("UPDATE users SET is_superuser = 1 WHERE id = ?", (user_id,))


def test_operator_role_grant_preview_isolation_and_tokens(client, app):
    user = register_and_login(client, email="owner@example.com", password="secret123", name="Owner")
    other = register_and_login(client, email="other@example.com", password="secret123", name="Other")
    db_path = app.state.db_path

    with db_session(db_path) as conn:
        before = dict(conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone())
        admins_before = admin_cli.list_admins(conn)
        assert [item["id"] for item in admins_before] == []

        # Wrong email and missing confirmation do not change anything.
        wrong = admin_cli.preview_grant(conn, user["id"], "wrong@example.com")
        assert wrong["ok"] is False and wrong["reason"] == "email_mismatch"
        preview = admin_cli.grant_admin(conn, user["id"], "owner@example.com")
        assert preview["ok"] is True and preview["applied"] is False and preview["confirmation_required"] is True
        assert dict(conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()) == before

        granted = admin_cli.grant_admin(conn, user["id"], "OWNER@example.com", confirm=True)
        assert granted["ok"] is True and granted["applied"] is True
        after = dict(conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone())
        assert after["is_superuser"] == 1
        for field in ("password_hash", "name", "username", "db_password", "email", "is_active", "created_at"):
            assert after[field] == before[field]
        assert conn.execute("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'admin.grant'").fetchone()["n"] == 1

        # Repeat is safe and does not duplicate audit.
        repeated = admin_cli.grant_admin(conn, user["id"], "owner@example.com", confirm=True)
        assert repeated["applied"] is False and repeated["already_admin"] is True
        assert conn.execute("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'admin.grant'").fetchone()["n"] == 1

        # Last active administrator cannot be revoked.
        last = admin_cli.revoke_admin(conn, user["id"], "owner@example.com", confirm=True)
        assert last["ok"] is False and last["reason"] == "last_active_admin"
        assert conn.execute("SELECT is_superuser FROM users WHERE id = ?", (user["id"],)).fetchone()[0] == 1

        # Grant second admin, then revoke first.
        admin_cli.grant_admin(conn, other["id"], "other@example.com", confirm=True)
        revoked = admin_cli.revoke_admin(conn, user["id"], "owner@example.com", confirm=True)
        assert revoked["ok"] is True and revoked["applied"] is True
        assert conn.execute("SELECT is_superuser FROM users WHERE id = ?", (user["id"],)).fetchone()[0] == 0

    # CLI entrypoint works against the same SQLite file.
    exit_code = admin_cli.main(["preview-grant", "--id", str(user["id"]), "--email", "owner@example.com"], db_path=db_path)
    assert exit_code == 0

    # Existing session token reflects role from DB; re-grant and check admin API.
    with db_session(db_path) as conn:
        admin_cli.grant_admin(conn, user["id"], "owner@example.com", confirm=True)
    admin_headers = auth(user["auth_token"])
    assert client.get("/api/v1/capabilities", headers=admin_headers).json()["capabilities"]["admin_backup"] is True
    status = client.get("/api/v1/admin/backup/status", headers=admin_headers)
    assert status.status_code == 200, status.text
    assert "destinations" in status.json() and status.json()["settings"]["enabled"] is False

    # Token and OAuth actors, even belonging to the admin, cannot manage backups.
    token = create_token(client, user["auth_token"], ["budget:read", "savings:write", "budget:write", "pulse:write"])
    denied = client.get("/api/v1/admin/backup/status", headers=auth(token))
    assert denied.status_code == 403
    denied_write = client.put("/api/v1/admin/backup/settings", headers=auth(token), json={"enabled": True})
    assert denied_write.status_code == 403
    with db_session(db_path) as conn:
        conn.execute("UPDATE integration_tokens SET actor_type = 'oauth' WHERE token_hash IS NOT NULL")
    denied_oauth = client.get("/api/v1/admin/backup/status", headers=auth(token, "Bearer"))
    assert denied_oauth.status_code == 403

    # Normal user session has no admin access and cannot see admin settings.
    normal = register_and_login(client, email="normal@example.com", password="secret123", name="Normal")
    other_headers = auth(normal["auth_token"])
    assert client.get("/api/v1/capabilities", headers=other_headers).json()["capabilities"]["admin_backup"] is False
    assert client.get("/api/v1/admin/backup/status", headers=other_headers).status_code == 403
    assert client.put("/api/v1/admin/backup/settings", headers=other_headers, json={"enabled": True}).status_code == 403

    # Another user does not see foreign versions or snapshots.
    normal_versions = client.get("/api/v1/versions", headers=other_headers).json()["items"]
    assert normal_versions == []
    own_snapshot = client.get("/api/v1/backup/snapshot/export", headers=admin_headers).json()
    foreign_preview = client.post("/api/v1/backup/snapshot/preview", headers=other_headers, json={"snapshot": own_snapshot})
    assert foreign_preview.status_code == 403


def test_agent_version_human_amount_rollback_and_conflict(client, seeded):
    session = auth(seeded["auth_token"])
    agent_token = create_token(client, seeded["auth_token"], ["savings:write", "savings:read"])
    agent = auth(agent_token)

    settings_rev = client.get("/api/v1/savings", headers=session).json()["source_revisions"]["budget_settings"]
    # Agent changes the rate through REST and repeats the same idempotent call.
    headers_idem = {**agent, "Idempotency-Key": "agent-rate-1"}
    response = client.patch("/api/v1/savings/placements/pl-yandex", headers=headers_idem, json={
        "rate": 13, "expected_rev": settings_rev,
    })
    assert response.status_code == 200, response.text
    version_id = response.json()["version_id"]
    replay = client.patch("/api/v1/savings/placements/pl-yandex", headers=headers_idem, json={
        "rate": 13, "expected_rev": settings_rev,
    })
    assert replay.status_code == 200 and replay.json()["version_id"] == version_id

    history = client.get("/api/v1/versions", headers=session).json()["items"]
    rate_versions = [item for item in history if item["operation"] == "savings.placement.update"]
    assert len(rate_versions) == 1
    assert rate_versions[0]["actor_type"] == "integration"
    assert rate_versions[0]["before_rev"] == settings_rev
    assert rate_versions[0]["status"] == "committed"

    # Human changes a different field in the same document: holding amount.
    settings_rev_2 = response.json()["new_rev"]
    human = client.put("/api/v1/savings/holdings/h-pillow-yandex", headers=session, json={
        "amount": 100000, "expected_rev": settings_rev_2,
    })
    assert human.status_code == 200, human.text
    current_rev = human.json()["new_rev"]

    # Preview restores only the rate and keeps the later amount change.
    preview = client.post(f"/api/v1/versions/{version_id}/rollback", headers=session, json={
        "expected_rev": current_rev, "dry_run": True,
    })
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["can_apply"] is True and body["preserves_other_changes"] is True
    assert body["conflicts"] == []
    assert any(change["path"][-1] == "rate" and change["current"] == 13 and change["restored"] == 14 for change in body["changes"])

    applied = client.post(f"/api/v1/versions/{version_id}/rollback", headers={
        **session, "Idempotency-Key": "rollback-rate-1",
    }, json={"expected_rev": current_rev})
    assert applied.status_code == 200, applied.text
    new_rev = applied.json()["new_rev"]
    savings = client.get("/api/v1/savings", headers=session).json()
    assert savings["source_revisions"]["budget_settings"] == new_rev
    placement = next(item for item in savings["placements"] if item["id"] == "pl-yandex")
    assert placement["rate"] == 14
    holdings = savings["holdings"]
    holding = next(item for item in holdings if item["id"] == "h-pillow-yandex")
    assert holding["amount"] ==100000
    # Replay of rollback returns cached response and does not create another version.
    replay_rollback = client.post(f"/api/v1/versions/{version_id}/rollback", headers={
        **session, "Idempotency-Key": "rollback-rate-1",
    }, json={"expected_rev": current_rev})
    assert replay_rollback.status_code == 200 and replay_rollback.json()["new_rev"] == new_rev
    rollback_versions = [item for item in client.get("/api/v1/versions", headers=session).json()["items"] if item["operation"] == "version.rollback"]
    assert len(rollback_versions) == 1

    # Conflicting competing edit of the same rate: rollback must stop.
    current = client.get("/api/v1/savings", headers=session).json()["source_revisions"]["budget_settings"]
    second = client.patch("/api/v1/savings/placements/pl-yandex", headers=agent, json={
        "rate": 11, "expected_rev": current,
    })
    assert second.status_code == 200, second.text
    second_version = second.json()["version_id"]
    rev_after_second = second.json()["new_rev"]
    # Another writer changes the same rate to 10.
    competing = client.patch("/api/v1/savings/placements/pl-yandex", headers=session, json={
        "rate": 10, "expected_rev": rev_after_second,
    })
    assert competing.status_code == 200, competing.text
    competing_rev = competing.json()["new_rev"]

    conflict_preview = client.post(f"/api/v1/versions/{second_version}/rollback", headers=session, json={
        "expected_rev": competing_rev, "dry_run": True,
    }).json()
    assert conflict_preview["can_apply"] is False
    assert conflict_preview["conflicts"][0]["reason"] == "field_changed_after_operation"
    conflict_apply = client.post(f"/api/v1/versions/{second_version}/rollback", headers=session, json={
        "expected_rev": competing_rev,
    })
    assert conflict_apply.status_code == 409
    assert conflict_apply.json()["error"]["code"] == "conflict"
    # Competing edit is not lost.
    savings = client.get("/api/v1/savings", headers=session).json()
    placement = next(item for item in savings["placements"] if item["id"] == "pl-yandex")
    assert placement["rate"] == 10
    assert savings["source_revisions"]["budget_settings"] == competing_rev


def test_mcp_write_records_version_and_creation_rollback(client, seeded):
    session = auth(seeded["auth_token"])
    agent_token = create_token(client, seeded["auth_token"], ["budget:write", "budget:read", "savings:write", "savings:read"])
    settings_rev = client.get("/api/v1/savings", headers=session).json()["source_revisions"]["budget_settings"]

    rpc = client.post("/mcp", headers=auth(agent_token, "Bearer"), json={
        "jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": {"name": "update_placement", "arguments": {
            "placement_id": "pl-sber", "rate": 15, "expected_rev": settings_rev,
            "idempotency_key": "mcp-rate-1",
        }},
    })
    assert rpc.status_code == 200, rpc.text
    result = rpc.json()["result"]
    assert result["isError"] is False, result
    version_id = result["structuredContent"]["version_id"]
    versions = client.get("/api/v1/versions", headers=session).json()["items"]
    assert any(item["id"] == version_id and item["actor_type"] == "integration" for item in versions)

    # Token cannot see history or rollback (browser session required).
    assert client.get("/api/v1/versions", headers=auth(agent_token)).status_code == 403
    assert client.post(f"/api/v1/versions/{version_id}/rollback", headers=auth(agent_token), json={"dry_run": True}).status_code == 403

    # Create a period through the API, then roll back its creation safely.
    created = client.post("/api/v1/budget/periods", headers=session, json={
        "label": "Декабрь 2026", "date": "2026-12-15", "income_amount": 100000,
    })
    assert created.status_code == 200, created.text
    period_id = created.json()["document_id"]
    create_version_id = created.json()["version_id"]
    preview = client.post(f"/api/v1/versions/{create_version_id}/rollback", headers=session, json={"dry_run": True}).json()
    assert preview["action"] == "delete" and preview["can_apply"] is True
    deleted = client.post(f"/api/v1/versions/{create_version_id}/rollback", headers=session, json={
        "expected_rev": created.json()["new_rev"],
    })
    assert deleted.status_code == 200, deleted.text
    assert client.get(f"/api/v1/budget/periods/{period_id}", headers=session).status_code == 404


def test_pending_version_reconciliation_after_crash(client, seeded, app):
    from app import versions as versions_service
    from app.db import db_session

    fake = app.state.fake_couch
    with db_session(app.state.db_path) as conn:
        user = conn.execute("SELECT * FROM users WHERE id = ?", (seeded["id"],)).fetchone()
        from app.security import Principal, couchdb_db_name
        principal = Principal(
            user_id=user["id"], email=user["email"], name=user["name"], username=user["username"],
            db_name=couchdb_db_name(user["username"]), db_password=user["db_password"],
            is_active=True, is_superuser=False, actor_type="session", actor_id=f"session:{user['id']}",
        )
        before = fake.get_doc(seeded["db_name"], "budget_settings")
        after = copy.deepcopy(before)
        after["savingsBook"]["placements"][1]["rate"] = 7

        # Crash after CouchDB write but before the version was marked committed.
        pending_committed = versions_service.record_version_before(
            conn, principal, doc_id="budget_settings", operation="savings.placement.update",
            target="budget_settings/placement/pl-yandex", before_doc=before, after_doc=after,
        )
        write_after = {**after, "_rev": before["_rev"]}
        fake.put_doc(seeded["db_name"], write_after, expected_rev=before["_rev"])
        resolved = versions_service.reconcile_pending_versions(conn, fake, user_id=seeded["id"])
        assert resolved["committed"] == 1
        row = conn.execute("SELECT * FROM document_versions WHERE id = ?", (pending_committed,)).fetchone()
        assert row["status"] == "committed"
        assert row["after_rev"] == fake.get_doc(seeded["db_name"], "budget_settings")["_rev"]

        # Crash before CouchDB write reached the database -> failed, no phantom history.
        current = fake.get_doc(seeded["db_name"], "budget_settings")
        pending_failed = versions_service.record_version_before(
            conn, principal, doc_id="budget_settings", operation="savings.placement.update",
            target="budget_settings/placement/pl-yandex", before_doc=current,
            after_doc={**copy.deepcopy(current), "savingsBook": {"placements": [], "holdings": []}},
        )
        resolved = versions_service.reconcile_pending_versions(conn, fake, user_id=seeded["id"])
        assert resolved["failed"] == 1
        row = conn.execute("SELECT * FROM document_versions WHERE id = ?", (pending_failed,)).fetchone()
        assert row["status"] == "failed"


def test_keyed_write_has_durable_intent_if_confirmation_is_lost(client, seeded, app, monkeypatch):
    import pytest
    from app import versions
    headers = {**auth(seeded["auth_token"]), "Idempotency-Key": "crash-during-confirm"}
    path = "/api/v1/savings/placements/pl-yandex"
    rev = client.get("/api/v1/savings", headers=headers).json()["source_revisions"]["budget_settings"]
    payload = {"rate": 12, "expected_rev": rev}

    def interrupted(conn, version_id, after_rev):
        with db_session(app.state.db_path) as check:
            row = check.execute("SELECT * FROM document_versions WHERE id = ?", (version_id,)).fetchone()
            assert row and row["status"] == "pending" and row["before_rev"] == rev
        raise RuntimeError("lost confirmation")

    with monkeypatch.context() as patch:
        patch.setattr(versions, "mark_version_committed", interrupted)
        with pytest.raises(RuntimeError, match="lost confirmation"):
            client.patch(path, headers=headers, json=payload)
    with db_session(app.state.db_path) as conn:
        assert versions.reconcile_pending_versions(conn, app.state.fake_couch)["committed"] == 1
    assert client.patch(path, headers=headers, json=payload).status_code == 409


def test_snapshot_comparison_preserves_list_order():
    from app.versions import _diff
    rows = [{"id": "a"}, {"id": "b"}]
    for changed in (rows[::-1], rows[1:]):
        assert _diff({"rows": rows}, {"rows": changed}) == [
            {"path": ["rows"], "before": rows, "after": changed}
        ]
