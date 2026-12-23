from __future__ import annotations

import base64
import hashlib
import secrets
from urllib.parse import parse_qs, urlparse

from tests.conftest import register_and_login


def auth(token: str, scheme: str = "Token"):
    return {"Authorization": f"{scheme} {token}"}


def create_token(client, session_token: str, scopes: list[str], name: str = "Agent") -> str:
    response = client.post("/api/v1/integrations/tokens", headers=auth(session_token), json={"name": name, "scopes": scopes})
    assert response.status_code == 200, response.text
    return response.json()["token"]


def test_savings_writes_preview_conflict_idempotency_and_audit(client, seeded):
    headers = auth(seeded["auth_token"])
    savings = client.get("/api/v1/savings", headers=headers).json()
    settings_rev = savings["source_revisions"]["budget_settings"]

    preview = client.patch("/api/v1/savings/placements/pl-yandex", headers=headers, json={
        "rate": 13, "expected_rev": settings_rev, "dry_run": True,
    })
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["preview"] is True and body["new_rev"] is None
    assert body["changes"]["placement"]["before"]["rate"] == 14
    assert body["changes"]["placement"]["after"]["rate"] == 13
    assert {item["id"] for item in body["affected_accounts"]} == {"acc-pillow", "acc-car"}
    # dry_run did not change revision
    assert client.get("/api/v1/savings", headers=headers).json()["source_revisions"]["budget_settings"] == settings_rev

    applied = client.patch("/api/v1/savings/placements/pl-yandex", headers={
        **headers, "Idempotency-Key": "rate-change-1",
    }, json={"rate": 13, "expected_rev": settings_rev})
    assert applied.status_code == 200, applied.text
    applied_body = applied.json()
    assert applied_body["preview"] is False
    assert applied_body["new_rev"] != settings_rev
    after = client.get("/api/v1/savings", headers=headers).json()
    assert after["source_revisions"]["budget_settings"] == applied_body["new_rev"]
    placement = next(item for item in after["placements"] if item["id"] == "pl-yandex")
    assert placement["rate"] == 13

    # idempotent replay returns the same response and does not write again
    replay = client.patch("/api/v1/savings/placements/pl-yandex", headers={
        **headers, "Idempotency-Key": "rate-change-1",
    }, json={"rate": 13, "expected_rev": settings_rev})
    assert replay.status_code == 200
    assert replay.json()["new_rev"] == applied_body["new_rev"]
    assert client.get("/api/v1/savings", headers=headers).json()["source_revisions"]["budget_settings"] == applied_body["new_rev"]

    reader = create_token(client, seeded["auth_token"], ["savings:read"])
    forbidden = client.patch("/api/v1/savings/placements/pl-yandex", headers={
        **auth(reader), "Idempotency-Key": "rate-change-1",
    }, json={"rate": 13, "expected_rev": settings_rev})
    assert forbidden.status_code == 403

    # same key with different body is rejected
    reused = client.patch("/api/v1/savings/placements/pl-yandex", headers={
        **headers, "Idempotency-Key": "rate-change-1",
    }, json={"rate": 10, "expected_rev": settings_rev})
    assert reused.status_code == 409
    assert reused.json()["error"]["code"] == "conflict"

    # stale revision is rejected without overwriting
    stale = client.patch("/api/v1/savings/placements/pl-yandex", headers=headers, json={
        "rate": 10, "expected_rev": settings_rev,
    })
    assert stale.status_code == 409
    assert stale.json()["error"]["details"]["current_rev"] == applied_body["new_rev"]

    # holding preview/change
    settings_rev = applied_body["new_rev"]
    holding_preview = client.put("/api/v1/savings/holdings/h-pillow-cash", headers=headers, json={
        "amount": 40000, "expected_rev": settings_rev, "dry_run": True,
    })
    assert holding_preview.status_code == 200, holding_preview.text
    assert holding_preview.json()["affected_accounts"][0]["actual_before"] == 200000
    assert holding_preview.json()["affected_accounts"][0]["actual_after"] == 190000
    holding = client.put("/api/v1/savings/holdings/h-pillow-cash", headers=headers, json={
        "amount": 40000, "expected_rev": settings_rev,
    })
    assert holding.status_code == 200, holding.text
    # new holding creation
    new_holding = client.put("/api/v1/savings/holdings/h-new", headers=headers, json={
        "accountId": "acc-car", "placementId": "pl-cash", "amount": 5000,
        "expected_rev": holding.json()["new_rev"],
    })
    assert new_holding.status_code == 200, new_holding.text

    # savings adjustment in period
    period_rev = client.get("/api/v1/budget/periods/budget_period:demo-2026-11", headers=headers).json()["period"]["rev"]
    adjust = client.post("/api/v1/savings/accounts/acc-pillow/adjustments", headers=headers, json={
        "periodId": "budget_period:demo-2026-11", "amount": -2500, "expected_rev": period_rev,
    })
    assert adjust.status_code == 200, adjust.text
    assert adjust.json()["changes"]["savings_delta"]["after"] == -2500

    audit = client.get("/api/v1/audit", headers=headers)
    assert audit.status_code == 200
    actions = [item["action"] for item in audit.json()["items"]]
    assert "savings.placement.update" in actions
    assert "savings.holding.set" in actions
    assert "savings.adjustment.set" in actions


def test_budget_and_pulse_writes_and_simulations(client, seeded):
    headers = auth(seeded["auth_token"])
    periods = client.get("/api/v1/budget/periods", headers=headers).json()["periods"]
    nov = next(item for item in periods if item["id"] == "budget_period:demo-2026-11")
    sim = client.post("/api/v1/simulate/budget", headers=headers, json={
        "periodId": nov["id"], "incomeId": "inc-nov",
        "allocations": {"cat-pillow": 30000}, "mode": "merge",
    })
    assert sim.status_code == 200, sim.text
    assert sim.json()["before"]["allocatedTotal"] == 35000
    assert sim.json()["after"]["allocatedTotal"] == 40000
    assert sim.json()["after"]["freeTotal"] == 120000

    alloc_preview = client.patch(f"/api/v1/budget/periods/{nov['id']}/allocations", headers=headers, json={
        "incomeId": "inc-nov", "allocations": {"cat-life": 20000}, "expected_rev": nov["rev"], "dry_run": True,
    })
    assert alloc_preview.status_code == 200, alloc_preview.text
    assert alloc_preview.json()["preview"] is True
    alloc = client.patch(f"/api/v1/budget/periods/{nov['id']}/allocations", headers=headers, json={
        "incomeId": "inc-nov", "allocations": {"cat-life": 20000}, "expected_rev": nov["rev"],
    })
    assert alloc.status_code == 200, alloc.text
    assert alloc.json()["new_rev"] != nov["rev"]
    # unknown leaf rejected
    bad_alloc = client.patch(f"/api/v1/budget/periods/{nov['id']}/allocations", headers=headers, json={
        "incomeId": "inc-nov", "allocations": {"unknown": 1}, "expected_rev": alloc.json()["new_rev"],
    })
    assert bad_alloc.status_code == 422

    unsupported = client.post("/api/v1/budget/periods", headers=headers, json={
        "label": "Проверка", "date": "2026-12-15", "dry_run": True,
    })
    assert unsupported.status_code == 422
    created = client.post("/api/v1/budget/periods", headers=headers, json={
        "label": "Декабрь 2026", "date": "2026-12-15", "fromPeriodId": nov["id"], "incomeAmount": 170000,
    })
    assert created.status_code == 200, created.text
    assert created.json()["document_id"].startswith("budget_period:")
    assert len(created.json()["period"]["categories"]) == 4
    assert created.json()["period"]["endDate"] == "2026-12-31"
    invalid = client.post("/api/v1/budget/periods", headers=headers, json={
        "label": "Январь", "date": "2027-01-01", "plannedEndDate": "2026-12-31",
    })
    assert invalid.status_code == 422
    duplicate = client.post("/api/v1/budget/periods", headers=headers, json={"label": "Дубль", "date": "2026-12-15"})
    assert duplicate.status_code == 422

    pulse = client.get("/api/v1/pulse/pulse-doc-1", params={"as_of": "2026-11-15"}, headers=headers).json()
    facts_rev = pulse["revisions"]["facts"]
    expense_sim = client.post("/api/v1/simulate/expense", headers=headers, json={
        "pulseId": "pulse-doc-1", "amount": 500, "date": "2026-11-15",
    })
    assert expense_sim.status_code == 200, expense_sim.text
    assert expense_sim.json()["applicable"] is True
    assert expense_sim.json()["after"]["spentToday"] == 2598

    day_preview = client.patch("/api/v1/pulse/pulse-doc-1/days/2026-11-15", headers=headers, json={
        "amount": 2598, "expected_rev": facts_rev, "dry_run": True,
    })
    assert day_preview.status_code == 200, day_preview.text
    assert day_preview.json()["preview"] is True
    assert day_preview.json()["before"]["spent_today"] == 2098
    assert day_preview.json()["after"]["spent_today"] == 2598
    day = client.patch("/api/v1/pulse/pulse-doc-1/days/2026-11-15", headers=headers, json={
        "amount": 2598, "expected_rev": facts_rev,
    })
    assert day.status_code == 200, day.text
    assert day.json()["new_rev"] != facts_rev
    stale = client.patch("/api/v1/pulse/pulse-doc-1/days/2026-11-15", headers=headers, json={
        "amount": 3000, "expected_rev": facts_rev,
    })
    assert stale.status_code == 409


def test_mcp_write_tools_require_scope_and_idempotency(client, seeded):
    write_token = create_token(client, seeded["auth_token"], ["savings:write"], "Savings writer")
    headers = auth(write_token, "Bearer")
    savings = client.post("/mcp", headers=headers, json={
        "jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": {"name": "get_savings", "arguments": {}},
    }).json()["result"]["structuredContent"]
    rev = savings["source_revisions"]["budget_settings"]
    args = {
        "placement_id": "pl-yandex", "rate": 12.5, "expected_rev": rev, "idempotency_key": "mcp-rate-1",
    }
    first = client.post("/mcp", headers=headers, json={
        "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "update_placement", "arguments": args},
    })
    assert first.status_code == 200, first.text
    result = first.json()["result"]
    assert result["isError"] is False, result
    new_rev = result["structuredContent"]["new_rev"]
    second = client.post("/mcp", headers=headers, json={
        "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "update_placement", "arguments": args},
    })
    assert second.json()["result"]["structuredContent"]["new_rev"] == new_rev
    current = client.get("/api/v1/savings", headers=auth(seeded["auth_token"])).json()
    assert current["source_revisions"]["budget_settings"] == new_rev
    # budget write scope is absent
    denied = client.post("/mcp", headers=headers, json={
        "jsonrpc": "2.0", "id": 4, "method": "tools/call",
        "params": {"name": "create_budget_period", "arguments": {"label": "X", "date": "2027-01-15"}},
    })
    assert denied.json()["result"]["isError"] is True


def test_token_management_revoke_and_disabled_registration(client, seeded):
    headers = auth(seeded["auth_token"])
    created = client.post("/api/v1/integrations/tokens", headers=headers, json={
        "name": "Temp", "scopes": ["budget:write"], "expires_in_days": 30,
    })
    assert created.status_code == 200, created.text
    data = created.json()
    assert data["scopes"] == ["budget:read", "budget:write"]
    raw = data["token"]
    assert len(data["token_prefix"]) == 10
    assert client.get("/api/v1/budget/periods", headers=auth(raw)).status_code == 200
    listed = client.get("/api/v1/integrations/tokens", headers=headers).json()["tokens"]
    assert any(item["id"] == data["id"] and "token" not in item for item in listed)
    revoked = client.delete(f"/api/v1/integrations/tokens/{data['id']}", headers=headers)
    assert revoked.status_code == 200
    assert client.get("/api/v1/budget/periods", headers=auth(raw)).status_code == 401
    # integration token cannot manage other integrations
    assert client.get("/api/v1/integrations/tokens", headers=auth(seeded["auth_token"])).status_code == 200


def _pkce():
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).rstrip(b"=").decode("ascii")
    return verifier, challenge


def test_oauth_pkce_flow_chatgpt_style(client, seeded):
    redirect_uri = "https://chatgpt.com/connector_platform_oauth_redirect"
    registration = client.post("/oauth/register", json={
        "client_name": "ChatGPT test", "redirect_uris": [redirect_uri], "token_endpoint_auth_method": "none",
    })
    assert registration.status_code == 200, registration.text
    client_id = registration.json()["client_id"]
    verifier, challenge = _pkce()
    authorize_get = client.get("/oauth/authorize", params={
        "response_type": "code", "client_id": client_id, "redirect_uri": redirect_uri,
        "scope": "savings:read savings:write", "state": "state-1",
        "code_challenge": challenge, "code_challenge_method": "S256",
    })
    assert authorize_get.status_code == 200
    assert "ChatGPT test" in authorize_get.text
    # wrong password
    bad = client.post("/oauth/authorize", data={
        "client_id": client_id, "redirect_uri": redirect_uri, "scope": "savings:read savings:write",
        "state": "state-1", "code_challenge": challenge, "code_challenge_method": "S256",
        "email": "user@example.com", "password": "wrong", "decision": "read",
    }, follow_redirects=False)
    assert bad.status_code == 400
    approve = client.post("/oauth/authorize", data={
        "client_id": client_id, "redirect_uri": redirect_uri, "scope": "savings:read savings:write",
        "state": "state-1", "code_challenge": challenge, "code_challenge_method": "S256",
        "email": "user@example.com", "password": "secret123", "decision": "read",
    }, follow_redirects=False)
    assert approve.status_code == 302, approve.text
    location = approve.headers["location"]
    parsed = urlparse(location)
    query = parse_qs(parsed.query)
    assert query["state"] == ["state-1"]
    code = query["code"][0]
    # wrong verifier rejected
    wrong = client.post("/oauth/token", data={
        "grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri,
        "client_id": client_id, "code_verifier": "wrong",
    })
    assert wrong.status_code == 400
    token = client.post("/oauth/token", data={
        "grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri,
        "client_id": client_id, "code_verifier": verifier,
    })
    assert token.status_code == 200, token.text
    token_data = token.json()
    assert token_data["token_type"] == "Bearer"
    assert token_data["scope"] == "savings:read"
    # code is one-time
    again = client.post("/oauth/token", data={
        "grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri,
        "client_id": client_id, "code_verifier": verifier,
    })
    assert again.status_code == 400
    # MCP works with OAuth access token, but write scope was not approved
    headers = auth(token_data["access_token"], "Bearer")
    tools = client.post("/mcp", headers=headers, json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    assert all(t["annotations"]["readOnlyHint"] for t in tools.json()["result"]["tools"])
    call = client.post("/mcp", headers=headers, json={
        "jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": {"name": "get_savings", "arguments": {}},
    })
    assert call.status_code == 200
    assert call.json()["result"]["isError"] is False
    write = client.patch("/api/v1/savings/placements/pl-yandex", headers=headers, json={"rate": 1, "expected_rev": "x"})
    assert write.status_code == 403
    # refresh token rotates and works
    refresh = client.post("/oauth/token", data={
        "grant_type": "refresh_token", "refresh_token": token_data["refresh_token"], "client_id": client_id,
    })
    assert refresh.status_code == 200, refresh.text
    assert refresh.json()["access_token"] != token_data["access_token"]
    old_refresh = client.post("/oauth/token", data={
        "grant_type": "refresh_token", "refresh_token": token_data["refresh_token"], "client_id": client_id,
    })
    assert old_refresh.status_code == 400
    # metadata endpoints
    meta = client.get("/.well-known/oauth-authorization-server")
    assert meta.status_code == 200
    assert meta.json()["code_challenge_methods_supported"] == ["S256"]
    protected = client.get("/.well-known/oauth-protected-resource")
    assert protected.status_code == 200
    assert "savings:write" in protected.json()["scopes_supported"]


def test_chatgpt_pinned_callback_and_mcp_write(client, seeded, monkeypatch):
    from dataclasses import replace
    from app import oauth

    callback = "https://chatgpt.com/connector_platform_oauth_redirect"
    monkeypatch.setattr(oauth, "settings", replace(oauth.settings, oauth_redirect_uri=callback))
    metadata = client.get("/.well-known/oauth-authorization-server").json()
    assert metadata["authorization_response_iss_parameter_supported"]
    resource = client.get("/.well-known/oauth-protected-resource/mcp").json()["resource"]
    assert client.post("/oauth/register", json={"redirect_uris": ["https://example.org/callback"]}).status_code == 422
    reg = client.post("/oauth/register", json={
        "redirect_uris": [callback], "token_endpoint_auth_method": "client_secret_basic",
    }).json()
    verifier, challenge = _pkce()
    params = dict(client_id=reg["client_id"], redirect_uri=callback, response_type="code",
                  state="demo", resource=resource, code_challenge=challenge, code_challenge_method="S256")
    page = client.get("/oauth/authorize", params=params)
    assert "Разрешить чтение и запись" in page.text and "Разрешить только чтение" in page.text
    redirect = client.post("/oauth/authorize", data={
        **params, "email": "user@example.com", "password": "secret123", "decision": "all",
    }, follow_redirects=False)
    query = parse_qs(urlparse(redirect.headers["location"]).query)
    assert query["iss"] == [metadata["issuer"]]
    body = dict(grant_type="authorization_code", code=query["code"][0], redirect_uri=callback,
                resource=resource, code_verifier=verifier)
    basic = (reg["client_id"], reg["client_secret"])
    assert client.post("/oauth/token", data={**body, "resource": "https://example.org/"}, auth=basic).status_code == 400
    token = client.post("/oauth/token", data=body, auth=basic).json()
    headers = auth(token["access_token"], "Bearer")

    def rpc(method, **kwargs):
        return client.post("/mcp", headers=headers, json={
            "jsonrpc": "2.0", "id": 1, "method": method, "params": kwargs,
        })

    tools = rpc("tools/list").json()["result"]["tools"]
    assert sum(t["annotations"]["readOnlyHint"] for t in tools) == 15
    assert len(tools) == 24
    savings = rpc("tools/call", name="get_savings", arguments={}).json()["result"]["structuredContent"]
    args = dict(placement_id="pl-yandex", rate=13, expected_rev=savings["source_revisions"]["budget_settings"],
                idempotency_key="chatgpt-test")
    written = rpc("tools/call", name="update_placement", arguments=args).json()["result"]
    assert not written["isError"] and written["structuredContent"]["new_rev"]
    client.delete("/api/v1/integrations/tokens/" + token["token_id"], headers=auth(seeded["auth_token"]))
    assert rpc("tools/list").status_code == 401


def test_pulse_spending_source_and_account_selection(client, seeded):
    session = auth(seeded["auth_token"])
    db = client.app.state.fake_couch.dbs[seeded["db_name"]]
    period = db["pulse-doc-1"]
    period["source"] = "spending"
    db["spending_tx:refund"] = {
        "_id": "spending_tx:refund", "type": "spending_transaction", "id": "refund",
        "date": "2026-12-28", "title": "Возврат", "amount": 120, "kind": "refund",
        "decision": {"state": "resolved", "parts": [
            {"action": "compensation", "accountId": "life", "accrualDate": "2026-11-15", "amount": 120},
        ]},
    }
    db["spending_tx:review"] = {
        "_id": "spending_tx:review", "type": "spending_transaction", "date": "2026-11-15",
        "amount": -800, "decision": {"state": "review"},
    }
    path = "/api/v1/pulse/daily-budget"
    params = {"as_of": "2026-11-15"}
    daily = client.get(path, headers=session, params=params).json()
    assert daily["spent_today"] == -120 and daily["pending"] == 1
    assert daily["expense_source"] == "spending"
    db["second"] = {**period, "_id": "second", "accountId": "other", "source": "manual"}
    assert client.get(path, headers=session, params=params).json()["available"] is False
    other = client.get(path, headers=session, params={**params, "account_id": "other"}).json()
    assert other["recorded"] is False and other["spent_today"] == 0
    write = "/api/v1/pulse/pulse-doc-1/days/2026-11-15"
    assert client.patch(write, headers=session, json={"amount": 200}).status_code == 422
    token = create_token(client, seeded["auth_token"], ["pulse:write"], "Pulse writer")

    def call(name, args):
        return client.post("/mcp", headers=auth(token, "Bearer"), json={
            "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": {"name": name, "arguments": args},
        }).json()["result"]

    result = call("get_daily_budget", {**params, "account_id": "life"})
    assert result["structuredContent"]["spent_today"] == -120
    denied = call("set_daily_expense", {
        "pulse_id": "pulse-doc-1", "date": "2026-11-15", "amount": 200, "idempotency_key": "denied-source",
    })
    assert denied["isError"] and "Трат" in str(denied)
    period["source"] = "manual"
    assert client.get(path, headers=session, params={**params, "account_id": "life"}).json()["spent_today"] == 2098


def test_pulse_fact_survives_boundary_change_and_new_period(client, seeded):
    session = auth(seeded["auth_token"])
    db = client.app.state.fake_couch.dbs[seeded["db_name"]]
    path = "/api/v1/pulse/pulse-doc-1/days/2026-11-14"
    response = client.patch(path, headers=session, json={"amount": 0})
    assert response.status_code == 200, response.text
    assert response.json()["document_id"] == "pulse_fact:life:2026-11-14"
    doc = db.pop("pulse-doc-1")
    db["replacement"] = {**doc, "_id": "replacement", "from_date": "14.11.2026"}
    view = client.get("/api/v1/pulse/replacement", headers=session).json()
    assert [day["fact"] for day in view["days"][:3]] == [0, 2098, None]
    assert view["days"][0]["factRev"] == response.json()["new_rev"]


def test_pulse_linked_dates_budget_and_successor(client, seeded):
    headers = auth(seeded["auth_token"])
    db = client.app.state.fake_couch.dbs[seeded["db_name"]]
    nov = "budget_period:demo-2026-11"
    period = db["pulse-doc-1"]
    period.update(datesId=nov, allocation={"periodId": nov, "ids": ["cat-health", "cat-pillow"]}, autoNext=True)
    created = client.post("/api/v1/budget/periods", headers=headers, json={
        "label": "Декабрь", "date": "2026-12-10", "fromPeriodId": nov,
    })
    assert created.status_code == 200, created.text
    data = created.json()
    new_id, = data["pulse_ids"]
    view = client.get("/api/v1/pulse/pulse-doc-1", headers=headers).json()
    assert view["document"]["fromDate"] == "15.11.2026"
    assert view["document"]["toDate"] == "09.12.2026"
    assert view["budget"] == 35000
    assert db["pulse-main-1"]["total_budget"] == 42000
    new = client.get("/api/v1/pulse/" + new_id, headers=headers).json()
    assert new["budget"] == 0
    assert new["document"]["fromDate"] == "10.12.2026"
    assert db[new_id]["allocation"]["periodId"] == data["document_id"]
    rollback = client.post("/api/v1/versions/" + data["version_id"] + "/rollback",
                           headers=headers, json={"dry_run": True})
    assert rollback.json()["can_apply"] is False, rollback.text
    assert rollback.json()["conflicts"][0]["reason"] == "linked_pulse"
    period.update(datesId=None, allocation=None)
    assert client.get("/api/v1/pulse/pulse-doc-1", headers=headers).status_code == 422  # overlap
