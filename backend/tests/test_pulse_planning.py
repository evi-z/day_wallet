from __future__ import annotations

from tests.conftest import register_and_login
from tests.test_writes_oauth import auth, create_token


def rpc(client, token, name, arguments):
    response = client.post("/mcp", headers=auth(token, "Bearer"), json={
        "jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": {"name": name, "arguments": arguments},
    })
    body = response.json()["result"]
    return response, body


def add_carryover_source(client, seeded):
    couch = client.app.state.fake_couch
    couch.create_doc(seeded["db_name"], {
        "_id": "pulse-doc-0", "type": "document", "accountId": "life", "source": "manual",
        "name": "Октябрь 2026", "from_date": "15.10.2026", "to_date": "12.11.2026",
    })
    couch.create_doc(seeded["db_name"], {
        "_id": "pulse-main-0", "type": "document_main_values", "document_id": "pulse-doc-0",
        "total_budget": 5000, "weekend_plan": 0,
    })
    couch.create_doc(seeded["db_name"], {
        "_id": "pulse_fact:life:2026-11-10", "type": "pulse_fact", "accountId": "life",
        "date": "2026-11-10", "amount": 2000,
    })


def test_carryover_and_manual_adjustments_preserve_budget_and_savings(client, seeded):
    headers = auth(seeded["auth_token"])
    add_carryover_source(client, seeded)
    budgets_before = client.get("/api/v1/budget/periods", headers=headers).json()
    savings_before = client.get("/api/v1/savings", headers=headers).json()
    pulse_before = client.get("/api/v1/pulse/pulse-doc-1", params={"as_of": "2026-11-15"}, headers=headers)
    assert pulse_before.status_code == 200, pulse_before.text
    assert pulse_before.json()["summary"]["funds"]["available"] == 42000

    preview = client.post("/api/v1/pulse/pulse-doc-1/adjustments", headers=headers, json={
        "amount": 3000, "kind": "carryover", "source_period_id": "pulse-doc-0",
        "expected_rev": None, "dry_run": True,
    })
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["preview"] is True and body["new_rev"] is None
    assert body["after"]["summary"]["funds"]["available"] == 45000
    assert body["adjustment"]["source_period_id"] == "pulse-doc-0"

    carried = client.post("/api/v1/pulse/pulse-doc-1/adjustments", headers=headers, json={
        "amount": 3000, "kind": "carryover", "source_period_id": "pulse-doc-0",
        "expected_rev": None,
    })
    assert carried.status_code == 200, carried.text
    rev = carried.json()["new_rev"]
    assert rev
    pulse = client.get("/api/v1/pulse/pulse-doc-1", params={"as_of": "2026-11-15"}, headers=headers).json()
    assert pulse["summary"]["funds"] == {
        "base": 42000, "adjustments": 3000, "available": 45000, "limit": 45000,
        "limitMode": "available", "limitRemaining": 42902, "availableRemaining": 42902, "reserve": 0,
    }
    assert [item["kind"] for item in pulse["adjustments"]] == ["carryover"]
    assert pulse["adjustments"][0]["source_period_id"] == "pulse-doc-0"

    # Повторный перенос без явной ревизии отклоняется, а не создаёт вторую сумму.
    duplicate = client.post("/api/v1/pulse/pulse-doc-1/adjustments", headers=headers, json={
        "amount": 3000, "kind": "carryover", "source_period_id": "pulse-doc-0", "expected_rev": None,
    })
    assert duplicate.status_code == 422

    manual = client.post("/api/v1/pulse/pulse-doc-1/adjustments", headers=headers, json={
        "amount": -500, "kind": "manual", "note": "Возврат",
    })
    assert manual.status_code == 200, manual.text
    pulse = client.get("/api/v1/pulse/pulse-doc-1", params={"as_of": "2026-11-15"}, headers=headers).json()
    assert pulse["summary"]["funds"]["adjustments"] == 2500
    assert pulse["summary"]["funds"]["available"] == 44500
    assert [item["kind"] for item in pulse["adjustments"]] == ["carryover", "manual"]

    assert client.get("/api/v1/budget/periods", headers=headers).json()["periods"] == budgets_before["periods"]
    assert client.get("/api/v1/savings", headers=headers).json()["totals"] == savings_before["totals"]
    # Исходный период не изменился.
    source = client.get("/api/v1/pulse/pulse-doc-0", params={"as_of": "2026-11-12"}, headers=headers).json()
    assert source["summary"]["funds"]["available"] == 5000
    assert source["summary"]["totalRemaining"] == 3000


def test_simulated_variants_and_saved_scenario_flow_through_rest_and_mcp(client, seeded):
    headers = auth(seeded["auth_token"])
    writer = create_token(client, seeded["auth_token"], ["pulse:read", "pulse:write"], "Planner")
    writer_headers = auth(writer)
    before = client.get("/api/v1/pulse/pulse-doc-1", params={"as_of": "2026-11-15"}, headers=headers).json()
    base_funds = before["summary"]["funds"]
    assert before["summary"]["spentTotal"] == 2098
    available = base_funds["available"]

    variants = []
    for mode, amount in [("limit", 17000), ("spend", 14902), ("leave", 25000)]:
        response = client.post("/api/v1/simulate/pulse", headers=headers, json={
            "pulse_id": "pulse-doc-1", "as_of": "2026-11-15", "mode": mode, "amount": amount,
        })
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["after"]["summary"]["funds"]["limit"] == 17000
        assert body["before"]["summary"]["funds"]["limit"] == available
        variants.append(body["after"]["summary"]["funds"]["limitRemaining"])
    assert variants == [14902, 14902, 14902]

    trial = client.post("/api/v1/simulate/pulse", headers=headers, json={
        "pulse_id": "pulse-doc-1", "as_of": "2026-11-15", "limit": 42000,
        "trial_expense": 500, "trial_expense_date": "2026-11-15",
    })
    assert trial.status_code == 200, trial.text
    assert trial.json()["after"]["current"]["spent"] == 2598
    assert client.get("/api/v1/pulse/pulse-doc-1", params={"as_of": "2026-11-15"}, headers=headers).json()["summary"]["spentTotal"] == 2098

    # Некорректная сумма лимитов частей отклоняется до записи.
    bad = client.post("/api/v1/pulse/pulse-doc-1/scenarios", headers=headers, json={
        "name": "Плохая разбивка", "limit": 42000,
        "parts": [
            {"id": "p1", "start": "2026-11-13", "limit": 20000, "weekendPlan": None},
            {"id": "p2", "start": "2026-11-20", "limit": 20000, "weekendPlan": None},
        ],
    })
    assert bad.status_code == 422, bad.text

    saved = client.post("/api/v1/pulse/pulse-doc-1/scenarios", headers=writer_headers, json={
        "name": "До праздников",
        "limit": 42000,
        "weekend_plan": 1500,
        "parts": [
            {"id": "p1", "title": "До", "start": "2026-11-13", "limit": 20000, "weekendPlan": None},
            {"id": "p2", "title": "После", "start": "2026-11-20", "limit": 22000, "weekendPlan": 0},
        ],
        "reserves": [{"id": "r1", "title": "Подарок", "date": "2026-11-25", "amount": 1000}],
        "apply": True,
        "idempotency_key": "save-holiday",
    })
    assert saved.status_code == 200, saved.text
    saved_body = saved.json()
    assert saved_body["applied"] is True
    scenario_id = saved_body["scenario_id"]
    state_rev = saved_body["scenario_state_rev"]
    assert state_rev

    pulse = client.get("/api/v1/pulse/pulse-doc-1", params={"as_of": "2026-11-15"}, headers=headers).json()
    assert pulse["active_scenario_id"] == scenario_id
    assert len(pulse["scenarios"]) == 1
    assert pulse["scenario_state_rev"] == state_rev
    assert pulse["summary"]["funds"]["limit"] == 42000
    assert [part["weekendPlan"] for part in pulse["parts"]] == [1500, 0]
    assert pulse["summary"]["reservedTotal"] == 1000

    daily = client.get("/api/v1/pulse/daily-budget", params={"as_of": "2026-11-15"}, headers=headers).json()
    assert daily["active_scenario_id"] == scenario_id
    assert daily["active_scenario_name"] == "До праздников"
    assert daily["summary"]["funds"]["limit"] == 42000
    mcp_daily = rpc(client, writer, "get_daily_budget", {"as_of": "2026-11-15"})[1]
    assert mcp_daily["isError"] is False
    assert mcp_daily["structuredContent"]["active_scenario_id"] == scenario_id

    listed = rpc(client, writer, "list_pulse_scenarios", {"pulse_id": "pulse-doc-1", "as_of": "2026-11-15"})[1]
    assert listed["isError"] is False
    assert listed["structuredContent"]["scenarios"][0]["name"] == "До праздников"
    simulated = rpc(client, writer, "simulate_pulse", {
        "pulse_id": "pulse-doc-1", "as_of": "2026-11-15", "mode": "leave", "amount": 5000,
        "reserves": [{"id": "r2", "title": "Новый год", "date": "2026-11-30", "amount": 2000}],
    })[1]
    assert simulated["isError"] is False, simulated
    assert simulated["structuredContent"]["after"]["summary"]["funds"]["limit"] == 37000
    assert simulated["structuredContent"]["after"]["summary"]["reservedTotal"] == 2000

    # Возврат к доступной сумме сохраняет сохранённый вариант.
    base = client.post("/api/v1/pulse/pulse-doc-1/scenarios/apply", headers=writer_headers, json={
        "scenario_id": None, "expected_rev": state_rev,
    })
    assert base.status_code == 200, base.text
    base_rev = base.json()["new_rev"]
    after_base = client.get("/api/v1/pulse/pulse-doc-1", params={"as_of": "2026-11-15"}, headers=headers).json()
    assert after_base["active_scenario_id"] is None
    assert after_base["summary"]["funds"]["limitMode"] == "available"
    assert len(after_base["scenarios"]) == 1

    # Повтор с устаревшей ревизией выбора отклоняется и не теряет вариант.
    stale = client.post("/api/v1/pulse/pulse-doc-1/scenarios/apply", headers=writer_headers, json={
        "scenario_id": scenario_id, "expected_rev": state_rev,
    })
    assert stale.status_code == 409
    applied = client.post("/api/v1/pulse/pulse-doc-1/scenarios/apply", headers=writer_headers, json={
        "scenario_id": scenario_id, "expected_rev": base_rev,
    })
    assert applied.status_code == 200, applied.text
    assert client.get("/api/v1/pulse/pulse-doc-1", params={"as_of": "2026-11-15"}, headers=headers).json()["active_scenario_id"] == scenario_id

    # MCP-запись поправки и dry-run сценария.
    adjusted = rpc(client, writer, "set_pulse_adjustment", {
        "pulse_id": "pulse-doc-1", "amount": 1000, "kind": "manual", "note": "MCP",
        "idempotency_key": "mcp-adjust-1",
    })[1]
    assert adjusted["isError"] is False, adjusted
    assert adjusted["structuredContent"]["after"]["summary"]["funds"]["adjustments"] == 1000
    mcp_saved = rpc(client, writer, "save_pulse_scenario", {
        "pulse_id": "pulse-doc-1", "name": "Проверка", "limit": 40000, "dry_run": True,
    })[1]
    assert mcp_saved["isError"] is False
    assert mcp_saved["structuredContent"]["preview"] is True

    # Ассистент сохраняет вариант с резервом и применяет его явным выбором.
    mcp_apply = rpc(client, writer, "save_pulse_scenario", {
        "pulse_id": "pulse-doc-1", "name": "Новый год", "limit": 37000,
        "reserves": [{"id": "r3", "title": "Подарки", "date": "2026-11-25", "amount": 1500}],
        "apply": True, "idempotency_key": "mcp-holiday-1",
    })[1]
    assert mcp_apply["isError"] is False, mcp_apply
    holiday2 = mcp_apply["structuredContent"]
    assert holiday2["applied"] is True and holiday2["active_scenario_id"]
    mcp_pulse = rpc(client, writer, "get_pulse_period", {
        "pulse_id": "pulse-doc-1", "as_of": "2026-11-15",
    })[1]["structuredContent"]
    assert mcp_pulse["active_scenario_id"] == holiday2["active_scenario_id"]
    assert len(mcp_pulse["scenarios"]) == 2
    assert mcp_pulse["summary"]["funds"]["limit"] == 37000
    assert mcp_pulse["summary"]["reservedTotal"] == 1500
    assert mcp_pulse["summary"]["funds"]["adjustments"] == 1000


def test_scenario_state_conflict_blocks_calculation(client, seeded, monkeypatch):
    couch = client.app.state.fake_couch
    db = couch.dbs[seeded["db_name"]]
    db["pulse_scenario:pulse-doc-1:holiday"] = {
        "_id": "pulse_scenario:pulse-doc-1:holiday", "_rev": "1-scenario",
        "type": "pulse_scenario", "periodId": "pulse-doc-1", "name": "Праздники",
        "limit": 42000, "weekendPlan": None, "parts": [], "reserves": [],
    }
    db["pulse_scenario_state:pulse-doc-1"] = {
        "_id": "pulse_scenario_state:pulse-doc-1", "_rev": "2-state",
        "type": "pulse_scenario_state", "periodId": "pulse-doc-1", "activeId": "holiday",
        "_conflicts": ["2-other"],
    }
    monkeypatch.setattr(couch, "get_doc_revision", lambda name, doc_id, rev: {
        **db[doc_id], "_rev": rev, "activeId": None,
    }, raising=False)
    headers = auth(seeded["auth_token"])
    listing = client.get("/api/v1/pulse/periods", headers=headers).json()
    assert listing["periods"][0]["sync_conflict"] is True
    for path in ["pulse-doc-1", "daily-budget"]:
        response = client.get("/api/v1/pulse/" + path, headers=headers, params={"as_of": "2026-11-15"})
        assert response.status_code == 409, response.text
    pair = client.get("/api/v1/pulse/pulse-doc-1/scenarios", headers=headers)
    assert pair.status_code == 409
    assert listing["periods"][0]["scenarios_count"] == 1
    assert listing["periods"][0]["active_scenario_id"] == "holiday"
