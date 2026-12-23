from __future__ import annotations

import json
import sqlite3

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse

from app import backup as backup_service
from app import versions as versions_service
from app import snapshots as snapshots_service
from app.couchdb import CouchDBClient
from app.core_worker import CoreWorker
from app.dependencies import get_conn, get_couch, get_principal, get_worker
from app.db import now_iso
from app.errors import ForbiddenError
from app.security import Principal
from app.services import (
    adjust_savings,
    apply_pulse_scenario,
    create_budget_period,
    create_integration_token_service,
    get_budget_catalog,
    get_budget_period,
    get_budget_summary,
    get_capabilities,
    get_daily_budget,
    get_financial_overview,
    get_pulse_period,
    get_pulse_periods,
    get_savings,
    get_savings_history,
    integration_info,
    list_budget_periods,
    list_integration_tokens,
    list_pulse_scenarios,
    login_user,
    register_user,
    revoke_integration_token,
    run_idempotent,
    set_allocations,
    save_pulse_scenario,
    set_daily_expense,
    set_holding,
    set_pulse_adjustment,
    simulate_budget_service,
    simulate_expense_service,
    simulate_pulse_service,
    update_placement,
    user_info,
    _UNSET,
)
from app.settings import settings

router = APIRouter(prefix=settings.api_path)


def _idempotency_key(request: Request, payload: dict) -> str | None:
    key = request.headers.get("Idempotency-Key") or payload.get("idempotency_key")
    return str(key) if key else None


# --- Auth (paths kept compatible with the old client) ---

@router.post("/auth/register/")
def auth_register(payload: dict, conn: sqlite3.Connection = Depends(get_conn), couch: CouchDBClient = Depends(get_couch)):
    register_user(conn, couch, email=payload.get("email", ""), password=payload.get("password", ""), name=payload.get("name", ""))
    return {}


@router.post("/auth/login/")
def auth_login(payload: dict, conn: sqlite3.Connection = Depends(get_conn), couch: CouchDBClient = Depends(get_couch)):
    data, _ = login_user(conn, couch, email=payload.get("email", ""), password=payload.get("password", ""))
    return data


@router.get("/auth/user-info/")
def auth_user_info(principal: Principal = Depends(get_principal)):
    _require_session(principal)
    return user_info(principal)


# --- Capabilities & reads ---

@router.get("/capabilities")
def capabilities(principal: Principal = Depends(get_principal), worker: CoreWorker = Depends(get_worker)):
    return get_capabilities(principal, worker)


@router.get("/financial-overview")
def financial_overview(
    as_of: str | None = Query(default=None),
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    return get_financial_overview(conn, couch, worker, principal, as_of)


@router.get("/savings")
def savings(
    as_of: str | None = Query(default=None),
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    return get_savings(conn, couch, worker, principal, as_of)


@router.get("/savings/placements")
def savings_placements(
    as_of: str | None = Query(default=None),
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    data = get_savings(conn, couch, worker, principal, as_of)
    return {
        "read_at": data["read_at"], "today": data["today"], "currency": data["currency"],
        "placements": data["placements"], "holdings": data["holdings"],
        "source": data["source"], "source_revisions": data["source_revisions"],
    }


@router.get("/savings/history")
def savings_history(
    as_of: str | None = Query(default=None),
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    return get_savings_history(conn, couch, worker, principal, as_of)


@router.get("/budget/periods")
def budget_periods(
    as_of: str | None = Query(default=None),
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    return list_budget_periods(couch, worker, principal, as_of)


@router.get("/budget/periods/{period_id:path}")
def budget_period(
    period_id: str,
    as_of: str | None = Query(default=None),
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    return get_budget_period(couch, worker, principal, period_id, as_of)


@router.get("/budget/catalog")
def budget_catalog(principal: Principal = Depends(get_principal), couch: CouchDBClient = Depends(get_couch)):
    return get_budget_catalog(couch, principal)


@router.get("/budget/summary")
def budget_summary(
    view: str | None = Query(default=None),
    as_of: str | None = Query(default=None),
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    return get_budget_summary(couch, worker, principal, view, as_of)


@router.get("/pulse/periods")
def pulse_periods(
    worker: CoreWorker = Depends(get_worker),
    as_of: str | None = Query(default=None),
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
):
    return get_pulse_periods(couch, worker, principal, as_of)


@router.get("/pulse/daily-budget")
def pulse_daily_budget(
    account_id: str | None = Query(default=None),
    as_of: str | None = Query(default=None),
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    return get_daily_budget(couch, worker, principal, as_of, account_id)


@router.get("/pulse/{pulse_id:path}/scenarios")
def pulse_scenarios(
    pulse_id: str,
    as_of: str | None = Query(default=None),
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    return list_pulse_scenarios(couch, worker, principal, pulse_id, as_of)


@router.get("/pulse/{pulse_id:path}")
def pulse_period(
    pulse_id: str,
    as_of: str | None = Query(default=None),
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    return get_pulse_period(couch, worker, principal, pulse_id, as_of)


# --- Simulations ---

@router.post("/simulate/budget")
def simulate_budget_route(
    request: Request, payload: dict,
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    return simulate_budget_service(
        couch, worker, principal,
        period_id=payload.get("periodId") or payload.get("period_id", ""),
        income_id=payload.get("incomeId") or payload.get("income_id", ""),
        allocations=payload.get("allocations") or {},
        mode=payload.get("mode", "merge"),
    )


@router.post("/simulate/expense")
def simulate_expense_route(
    request: Request, payload: dict,
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    return simulate_expense_service(
        couch, worker, principal,
        pulse_id=payload.get("pulseId") or payload.get("pulse_id", ""),
        amount=payload.get("amount"),
        date_iso=payload.get("date"),
    )


@router.post("/simulate/pulse")
def simulate_pulse_route(
    request: Request, payload: dict,
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    return simulate_pulse_service(
        couch, worker, principal,
        pulse_id=payload.get("pulseId") or payload.get("pulse_id", ""),
        as_of=payload.get("asOf") or payload.get("as_of") or payload.get("date"),
        mode=payload.get("mode"),
        amount=payload.get("amount"),
        limit=payload.get("limit"),
        weekend_plan=payload.get("weekend_plan") if "weekend_plan" in payload else payload.get("weekendPlan"),
        parts=payload.get("parts"),
        reserves=payload.get("reserves"),
        trial_expense=payload.get("trial_expense") if "trial_expense" in payload else payload.get("trialExpense"),
        trial_expense_date=payload.get("trial_expense_date") or payload.get("trialExpenseDate"),
    )


# --- Controlled writes ---

@router.patch("/savings/placements/{placement_id}")
def patch_placement(
    placement_id: str, request: Request, payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    key = _idempotency_key(request, payload)
    def action():
        return update_placement(
            conn, couch, worker, principal, placement_id,
            name=payload.get("name") if "name" in payload else None,
            rate=payload["rate"] if "rate" in payload else _UNSET,
            expected_rev=payload.get("expected_rev"),
            dry_run=bool(payload.get("dry_run", False)),
        )
    return run_idempotent(conn, principal, key, "PATCH", request.url.path, payload, action, scope="savings:write")


@router.put("/savings/holdings/{holding_id}")
def put_holding(
    holding_id: str, request: Request, payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    key = _idempotency_key(request, payload)
    def action():
        return set_holding(conn, couch, worker, principal, holding_id, payload=payload, expected_rev=payload.get("expected_rev"), dry_run=bool(payload.get("dry_run", False)))
    return run_idempotent(conn, principal, key, "PUT", request.url.path, payload, action, scope="savings:write")


@router.post("/savings/accounts/{account_id}/adjustments")
def post_adjustment(
    account_id: str, request: Request, payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    key = _idempotency_key(request, payload)
    def action():
        return adjust_savings(
            conn, couch, worker, principal, account_id,
            period_id=payload.get("periodId") or payload.get("period_id", ""),
            amount=payload.get("amount"),
            expected_rev=payload.get("expected_rev"),
            dry_run=bool(payload.get("dry_run", False)),
        )
    return run_idempotent(conn, principal, key, "POST", request.url.path, payload, action, scope="savings:write")


@router.post("/budget/periods")
def post_period(
    request: Request, payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    key = _idempotency_key(request, payload)
    def action():
        return create_budget_period(
            conn, couch, worker, principal,
            label=payload.get("label", ""),
            date_iso=payload.get("date", ""),
            planned_end_date=payload.get("plannedEndDate", payload.get("planned_end_date")),
            from_period_id=payload.get("fromPeriodId") or payload.get("from_period_id"),
            dry_run=payload.get("dry_run", False),
            income_name=payload.get("incomeName") or payload.get("income_name") or "Зарплата",
            income_amount=payload.get("incomeAmount", payload.get("income_amount", 0)),
        )
    return run_idempotent(conn, principal, key, "POST", request.url.path, payload, action, scope="budget:write")


@router.patch("/budget/periods/{period_id:path}/allocations")
def patch_allocations(
    period_id: str, request: Request, payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    key = _idempotency_key(request, payload)
    def action():
        return set_allocations(
            conn, couch, worker, principal, period_id,
            income_id=payload.get("incomeId") or payload.get("income_id", ""),
            allocations=payload.get("allocations") or {},
            expected_rev=payload.get("expected_rev"),
            mode=payload.get("mode", "merge"),
            dry_run=bool(payload.get("dry_run", False)),
        )
    return run_idempotent(conn, principal, key, "PATCH", request.url.path, payload, action, scope="budget:write")


@router.post("/pulse/{pulse_id:path}/adjustments")
def post_pulse_adjustment(
    pulse_id: str, request: Request, payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    key = _idempotency_key(request, payload)
    def action():
        return set_pulse_adjustment(
            conn, couch, worker, principal, pulse_id,
            amount=payload.get("amount"),
            kind=payload.get("kind", "manual"),
            adjustment_id=payload.get("adjustment_id"),
            source_period_id=payload.get("source_period_id") or payload.get("sourcePeriodId"),
            note=payload.get("note", ""),
            expected_rev=payload.get("expected_rev"),
            dry_run=bool(payload.get("dry_run", False)),
        )
    return run_idempotent(conn, principal, key, "POST", request.url.path, payload, action, scope="pulse:write")


@router.post("/pulse/{pulse_id:path}/scenarios/apply")
def post_apply_pulse_scenario(
    pulse_id: str, request: Request, payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    key = _idempotency_key(request, payload)
    def action():
        return apply_pulse_scenario(
            conn, couch, worker, principal, pulse_id,
            active_scenario_id=payload.get("scenario_id") if "scenario_id" in payload
                else payload.get("active_scenario_id"),
            expected_rev=payload.get("expected_rev"),
            dry_run=bool(payload.get("dry_run", False)),
        )
    return run_idempotent(conn, principal, key, "POST", request.url.path, payload, action, scope="pulse:write")


@router.post("/pulse/{pulse_id:path}/scenarios")
def post_pulse_scenario(
    pulse_id: str, request: Request, payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    key = _idempotency_key(request, payload)
    def action():
        return save_pulse_scenario(
            conn, couch, worker, principal, pulse_id,
            name=payload.get("name", ""),
            scenario_id=payload.get("scenario_id"),
            limit=payload.get("limit"),
            weekend_plan=payload.get("weekend_plan") if "weekend_plan" in payload else payload.get("weekendPlan"),
            parts=payload.get("parts"),
            reserves=payload.get("reserves"),
            expected_rev=payload.get("expected_rev"),
            apply=bool(payload.get("apply", False)),
            dry_run=bool(payload.get("dry_run", False)),
        )
    return run_idempotent(conn, principal, key, "POST", request.url.path, payload, action, scope="pulse:write")


@router.patch("/pulse/{pulse_id}/days/{date_value}")
def patch_daily_fact(
    pulse_id: str, date_value: str, request: Request, payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    key = _idempotency_key(request, payload)
    def action():
        return set_daily_expense(
            conn, couch, worker, principal, pulse_id,
            date_value=date_value,
            amount=payload.get("amount"),
            expected_rev=payload.get("expected_rev"),
            dry_run=bool(payload.get("dry_run", False)),
        )
    return run_idempotent(conn, principal, key, "PATCH", request.url.path, payload, action, scope="pulse:write")


# --- Integrations (browser session only) ---

def _require_session(principal: Principal) -> None:
    if principal.actor_type != "session":
        raise ForbiddenError("Управление интеграциями доступно только после входа в приложение")


@router.get("/integrations")
def integrations_info(principal: Principal = Depends(get_principal)):
    _require_session(principal)
    return integration_info(principal)


@router.get("/integrations/tokens")
def integrations_tokens(principal: Principal = Depends(get_principal), conn: sqlite3.Connection = Depends(get_conn)):
    _require_session(principal)
    return list_integration_tokens(conn, principal)


@router.post("/integrations/tokens")
def integrations_token_create(
    request: Request, payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_session(principal)
    return create_integration_token_service(
        conn, principal,
        name=payload.get("name", ""),
        scopes=payload.get("scopes") or [],
        expires_in_days=payload.get("expires_in_days"),
    )


@router.delete("/integrations/tokens/{token_id}")
def integrations_token_revoke(
    token_id: str,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_session(principal)
    return revoke_integration_token(conn, principal, token_id)


@router.get("/audit")
def audit_list(
    limit: int = Query(default=50, ge=1, le=200),
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_session(principal)
    rows = conn.execute(
        "SELECT id, action, target, details_json, created_at FROM audit_log WHERE user_id = ? ORDER BY id DESC LIMIT ?",
        (principal.user_id, limit),
    ).fetchall()
    items = []
    for row in rows:
        item = dict(row)
        try:
            item["details"] = json.loads(item.pop("details_json"))
        except Exception:
            item["details"] = {}
        items.append(item)
    return {"items": items}


# --- Change history and safe rollback (browser session only) ---

@router.get("/versions")
def versions_list(
    limit: int = Query(default=50, ge=1, le=200),
    doc_id: str | None = Query(default=None),
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_session(principal)
    return versions_service.list_versions(conn, principal, limit=limit, doc_id=doc_id)


@router.post("/versions/{version_id}/rollback")
def version_rollback(
    version_id: str, request: Request, payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
):
    _require_session(principal)
    key = _idempotency_key(request, payload)
    expected_rev = payload.get("expected_rev")
    dry_run = bool(payload.get("dry_run", False))

    def action():
        if dry_run:
            preview = versions_service.preview_rollback(conn, couch, principal, version_id)
            return {**preview, "new_rev": None, "preview": True}
        return versions_service.apply_rollback(
            conn, couch, principal, version_id,
            expected_rev=expected_rev,
            dry_run=False,
            idempotency_key=key,
        )

    if dry_run:
        return action()
    return run_idempotent(conn, principal, key, "POST", request.url.path, payload, action, scope="budget:write")


# --- User data protection: snapshots, restore and status ---

@router.get("/backup/status")
def backup_user_status(
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_session(principal)
    return backup_service.get_user_backup_status(conn, principal)


@router.get("/backup/artifacts")
def backup_user_artifacts(
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_session(principal)
    return backup_service.list_user_artifacts(conn, principal)


@router.get("/backup/artifacts/{artifact_id}")
def backup_user_artifact(
    artifact_id: str,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_session(principal)
    snapshot = backup_service.read_user_artifact(conn, principal, artifact_id)
    return JSONResponse(snapshot, headers={"Cache-Control": "no-store"})


@router.get("/backup/snapshot/export")
def backup_snapshot_export(
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
):
    _require_session(principal)
    snapshot = snapshots_service.build_user_snapshot(couch, principal)
    return JSONResponse(
        snapshot,
        headers={"Content-Disposition": 'attachment; filename="day_wallet_snapshot.json"'},
    )


@router.post("/backup/snapshot/preview")
def backup_snapshot_preview(
    payload: dict,
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
):
    _require_session(principal)
    snapshot_data = payload.get("snapshot") if isinstance(payload, dict) and "snapshot" in payload else payload
    snapshot = snapshots_service.validate_snapshot(snapshot_data)
    return snapshots_service.preview_snapshot_restore(couch, principal, snapshot)


@router.post("/backup/snapshot/restore")
def backup_snapshot_restore(
    payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
):
    _require_session(principal)
    if not isinstance(payload, dict) or "snapshot" not in payload:
        from app.errors import ValidationError
        raise ValidationError("Передайте snapshot в теле запроса")
    snapshot = snapshots_service.validate_snapshot(payload["snapshot"])
    if not payload.get("dry_run") and payload.get("confirm_overwrite") is not True:
        from app.errors import ValidationError
        raise ValidationError("Подтвердите замену выбранных документов")
    return snapshots_service.apply_snapshot_restore(
        conn, couch, principal, snapshot,
        expected_revisions=payload.get("expected_revisions") or {},
        document_ids=payload.get("document_ids"),
        dry_run=bool(payload.get("dry_run", False)),
    )


# --- Administrator backup management (active browser session with admin role) ---

def _require_admin(principal: Principal) -> None:
    backup_service.require_admin(principal)


@router.get("/admin/backup/status")
def admin_backup_status(
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_admin(principal)
    return backup_service.get_admin_backup_status(conn)


@router.put("/admin/backup/settings")
def admin_backup_settings_update(
    payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_admin(principal)
    return backup_service.update_backup_settings(conn, principal, payload)


@router.get("/admin/backup/destinations")
def admin_backup_destinations(
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_admin(principal)
    return {"items": backup_service.list_destinations(conn)}


@router.post("/admin/backup/destinations")
def admin_backup_destination_create(
    payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_admin(principal)
    return backup_service.create_destination(conn, principal, payload)


@router.patch("/admin/backup/destinations/{destination_id}")
def admin_backup_destination_update(
    destination_id: str, payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_admin(principal)
    return backup_service.update_destination(conn, principal, destination_id, payload)


@router.delete("/admin/backup/destinations/{destination_id}")
def admin_backup_destination_delete(
    destination_id: str,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_admin(principal)
    return backup_service.delete_destination(conn, principal, destination_id)


@router.post("/admin/backup/destinations/{destination_id}/test")
def admin_backup_destination_test(
    destination_id: str,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_admin(principal)
    return backup_service.test_destination(conn, principal, destination_id)


@router.post("/admin/backup/run")
def admin_backup_run(
    payload: dict,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_admin(principal)
    return backup_service.enqueue_manual_backup(conn, principal, user_id=payload.get("user_id"))


@router.get("/health")
def health(worker: CoreWorker = Depends(get_worker)):
    health = worker.call("health", {})
    return {"status": "ok", "core": health, "time": now_iso()}
