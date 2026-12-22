from __future__ import annotations

import json

from tests.conftest import seed_synthetic


def auth(token: str, scheme: str = "Token"):
    return {"Authorization": f"{scheme} {token}"}


def create_token(client, session_token: str, scopes: list[str], name: str = "Agent") -> str:
    response = client.post(
        "/api/v1/integrations/tokens",
        headers=auth(session_token),
        json={"name": name, "scopes": scopes},
    )
    assert response.status_code == 200, response.text
    return response.json()["token"]


def test_savings_contract_and_unknown_vs_zero_fact(client, seeded):
    headers = auth(seeded["auth_token"])
    response = client.get("/api/v1/savings", params={"as_of": "2026-12-21"}, headers=headers)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["today"] == "2026-12-21"
    assert data["currency"] == "RUB"
    assert data["source"]["scope"] == "synced_documents"
    assert "budget_settings" in data["source_revisions"]
    accounts = {item["id"]: item for item in data["accounts"]}
    assert accounts["acc-pillow"]["allocatedFromIncome"] == 105000
    assert accounts["acc-pillow"]["calculatedBalance"] == 201500
    assert accounts["acc-pillow"]["actual"] == 200000
    assert accounts["acc-pillow"]["difference"] == -1500
    assert accounts["acc-car"]["actual"] == 10000
    assert accounts["acc-health"]["actual"] == 15000
    assert data["totals"] == {
        "allocatedFromIncome": 130000,
        "calculatedBalance": 226500,
        "actual": 225000,
        "difference": -1500,
    }
    assert len(accounts["acc-pillow"]["placements"]) == 3
    assert accounts["acc-pillow"]["placements"][1]["placementName"] == "Яндекс Сейв"
    # unknown fact differs from zero: remove all holdings of health account
    couch = client.app.state.fake_couch
    settings = couch.get_doc(seeded["db_name"], "budget_settings")
    settings["savingsBook"]["holdings"] = [h for h in settings["savingsBook"]["holdings"] if h["accountId"] != "acc-health"]
    couch.dbs[seeded["db_name"]]["budget_settings"] = settings
    response = client.get("/api/v1/savings", params={"as_of": "2026-12-21"}, headers=headers)
    data = response.json()
    accounts = {item["id"]: item for item in data["accounts"]}
    assert accounts["acc-health"]["actual"] is None
    assert accounts["acc-health"]["actualKnown"] is False
    assert data["data_completeness"]["allAccountsHaveActual"] is False
    assert data["data_completeness"]["unknownActualAccountIds"] == ["acc-health"]
    assert data["totals"]["actual"] is None


def test_budget_reads_and_pulse_reads(client, seeded):
    headers = auth(seeded["auth_token"])
    periods = client.get("/api/v1/budget/periods", params={"as_of": "2026-12-21"}, headers=headers)
    assert periods.status_code == 200, periods.text
    body = periods.json()
    assert body["current_period_id"] is None
    assert body["periods"][-1]["endDate"] == "2026-12-14"
    assert body["periods"][-1]["plannedEndDate"] == "2026-12-14"
    assert [item["label"] for item in body["periods"]] == ["Сентябрь 2026", "Октябрь 2026", "Ноябрь 2026"]
    detail = client.get("/api/v1/budget/periods/budget_period:demo-2026-11", headers=headers)
    assert detail.status_code == 200, detail.text
    assert detail.json()["totals"]["freeTotal"] == 125000
    summary = client.get("/api/v1/budget/summary", headers=headers)
    assert summary.status_code == 200, summary.text
    assert len(summary.json()["rows"]) == 3
    catalog = client.get("/api/v1/budget/catalog", headers=headers)
    assert catalog.status_code == 200
    assert len(catalog.json()["categories"]) == 3
    pulses = client.get("/api/v1/pulse/periods", headers=headers)
    assert pulses.status_code == 200
    assert pulses.json()["periods"][0]["id"] == "pulse-doc-1"
    daily = client.get("/api/v1/pulse/daily-budget", params={"as_of": "2026-11-15"}, headers=headers)
    assert daily.status_code == 200, daily.text
    assert daily.json()["available"] is True
    assert daily.json()["spent_today"] == 2098
    pulse = client.get("/api/v1/pulse/pulse-doc-1", params={"as_of": "2026-11-15"}, headers=headers)
    assert pulse.status_code == 200
    assert pulse.json()["current"]["spent"] == 2098
    overview = client.get("/api/v1/financial-overview", params={"as_of": "2026-11-15"}, headers=headers)
    assert overview.status_code == 200, overview.text
    data = overview.json()
    assert data["budget"]["current_period_id"] == "budget_period:demo-2026-11"
    assert data["savings"]["accounts"][0]["id"] == "acc-pillow"
    assert data["daily_budget"]["available"] is True
    assert data["savings"]["totals"]["actual"] is None
    assert all(not account["actualKnown"] for account in data["savings"]["accounts"])
    placements = client.get("/api/v1/savings/placements", params={"as_of": "2026-11-15"}, headers=headers)
    assert placements.json()["holdings"] == placements.json()["placements"] == []


def test_mcp_auth_tools_resources_and_read_scope(client, seeded):
    unauthenticated = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
    assert unauthenticated.status_code == 401
    assert "oauth-protected-resource" in unauthenticated.headers["www-authenticate"]

    token = create_token(client, seeded["auth_token"], ["savings:read"], "Read agent")
    headers = auth(token, "Bearer")
    init = client.post("/mcp", headers=headers, json={
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}},
    })
    assert init.status_code == 200, init.text
    assert init.json()["result"]["protocolVersion"] == "2025-06-18"
    tools = client.post("/mcp", headers=headers, json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    names = {item["name"] for item in tools.json()["result"]["tools"]}
    assert {"get_savings", "get_financial_overview", "get_daily_budget", "update_placement"} <= names

    call = client.post("/mcp", headers=headers, json={
        "jsonrpc": "2.0", "id": 3, "method": "tools/call",
        "params": {"name": "get_savings", "arguments": {"as_of": "2026-12-21"}},
    })
    assert call.status_code == 200, call.text
    result = call.json()["result"]
    assert result["isError"] is False
    assert result["structuredContent"]["totals"]["difference"] == -1500
    assert json.loads(result["content"][0]["text"])["totals"]["actual"] == 225000

    resources = client.post("/mcp", headers=headers, json={"jsonrpc": "2.0", "id": 4, "method": "resources/list"})
    uris = {item["uri"] for item in resources.json()["result"]["resources"]}
    assert "daywallet://docs/savings" in uris
    read_resource = client.post("/mcp", headers=headers, json={
        "jsonrpc": "2.0", "id": 5, "method": "resources/read", "params": {"uri": "daywallet://docs/savings"},
    })
    assert "Факт счёта" in read_resource.json()["result"]["contents"][0]["text"]

    forbidden = client.post("/mcp", headers=headers, json={
        "jsonrpc": "2.0", "id": 6, "method": "tools/call",
        "params": {"name": "update_placement", "arguments": {"placement_id": "pl-yandex", "rate": 11, "expected_rev": "1-x"}},
    })
    assert forbidden.json()["result"]["isError"] is True
    assert "savings:write" in forbidden.json()["result"]["content"][0]["text"]

    # read-only token cannot use REST writes or read another domain
    rest_write = client.patch("/api/v1/savings/placements/pl-yandex", headers=headers, json={"rate": 11, "expected_rev": "x"})
    assert rest_write.status_code == 403
    budget_read = client.get("/api/v1/budget/periods", headers=headers)
    assert budget_read.status_code == 403
    capabilities = client.get("/api/v1/capabilities", headers=headers)
    assert capabilities.status_code == 200
    assert capabilities.json()["scopes"] == ["savings:read"]
    assert capabilities.json()["capabilities"]["savings_write"] is False


def test_openapi_and_health(client):
    health = client.get("/api/v1/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"
    schema = client.get("/api/v1/openapi.json")
    assert schema.status_code == 200
    paths = schema.json()["paths"]
    assert "/api/v1/savings" in paths
    assert "/api/v1/savings/placements/{placement_id}" in paths


def test_integration_cannot_read_sync_credentials_and_disabled_user_loses_access(client, seeded):
    from app.db import db_session
    session = auth(seeded["auth_token"])
    agent = auth(create_token(client, seeded["auth_token"], ["savings:read"]), "Bearer")
    assert client.get("/api/v1/auth/user-info/", headers=agent).status_code == 403
    with db_session(client.app.state.db_path) as conn:
        conn.execute("UPDATE users SET is_active = 0")
    for headers in (session, agent):
        assert client.get("/api/v1/capabilities", headers=headers).status_code == 401
        assert client.post("/mcp", headers=headers, json={}).status_code == 401


def test_budget_boundaries_are_shared_by_detail_list_and_summary(client, seeded):
    headers = auth(seeded["auth_token"])
    db = client.app.state.fake_couch.dbs[seeded["db_name"]]
    db["budget_period:demo-2026-11"]["date"] = "2026-11-13"
    db["budget_period:demo-2026-11"]["plannedEndDate"] = "2026-12-17"
    path = "/api/v1/budget/periods"
    result = client.get(path, headers=headers, params={"as_of": "2026-12-17"}).json()
    assert result["current_period_id"] == "budget_period:demo-2026-11"
    assert result["periods"][1]["endDate"] == "2026-11-12"
    detail = client.get(f"{path}/budget_period:demo-2026-10", headers=headers).json()
    assert detail["period"]["endDate"] == "2026-11-12"
    summary = client.get("/api/v1/budget/summary", headers=headers, params={"as_of": "2026-12-18"}).json()
    assert summary["currentPeriodId"] is None


def test_pulse_conflict_exposes_marker_and_rejects_ambiguous_calculations(client, seeded, monkeypatch):
    couch = client.app.state.fake_couch
    db = couch.dbs[seeded["db_name"]]
    day = db["pulse_fact:life:2026-11-15"]
    day["_conflicts"] = ["2-remote"]
    monkeypatch.setattr(couch, "get_doc_revision",
                        lambda name, doc_id, rev: {**db[doc_id], "_rev": rev, "amount": 3000}, raising=False)
    headers = auth(seeded["auth_token"])
    params = {"as_of": "2026-11-15"}
    listing = client.get("/api/v1/pulse/periods", headers=headers).json()
    assert listing["periods"][0]["sync_conflict"] is True
    for path in ["pulse-doc-1", "daily-budget"]:
        response = client.get("/api/v1/pulse/" + path, headers=headers, params=params)
        assert response.status_code == 409, response.text
    write = client.patch("/api/v1/pulse/pulse-doc-1/days/2026-11-15", headers=headers,
                         json={"amount": 800, "expected_rev": day["_rev"]})
    assert write.status_code == 409
    assert day["amount"] == 2098
    db["pulse-doc-1"]["source"] = "spending"
    assert client.get("/api/v1/pulse/daily-budget", headers=headers, params=params).status_code == 200
