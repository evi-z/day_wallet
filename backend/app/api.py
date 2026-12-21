from __future__ import annotations

import json
import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, Header, Query, Request

from app import oauth
from app.couchdb import CouchDBClient
from app.core_worker import CoreWorker
from app.dependencies import get_conn, get_couch, get_principal, get_worker
from app.db import now_iso
from app.errors import ApiError, ConflictError, ForbiddenError, ValidationError
from app.security import Principal
from app.services import (
    adjust_savings,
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
    login_user,
    register_user,
    revoke_integration_token,
    run_idempotent,
    set_allocations,
    set_daily_expense,
    set_holding,
    simulate_budget_service,
    simulate_expense_service,
    update_placement,
    user_info,
    _UNSET,
)
from app.settings import settings

router = APIRouter(prefix=settings.api_path)


async def _json_body(request: Request) -> dict:
    try:
        data = await request.json()
    except Exception as exc:
        raise ApiError(400, "bad_request", "Ожидался JSON") from exc
    if not isinstance(data, dict):
        raise ApiError(400, "bad_request", "Ожидался JSON-объект")
    return data


def _idempotency_key(request: Request, payload: dict) -> str | None:
    key = request.headers.get("Idempotency-Key") or payload.get("idempotency_key")
    return str(key) if key else None


# --- Auth (paths kept compatible with the old client) ---

@router.post("/auth/register/")
async def auth_register_async(request: Request, conn: sqlite3.Connection = Depends(get_conn), couch: CouchDBClient = Depends(get_couch)):
    payload = await _json_body(request)
    register_user(conn, couch, email=payload.get("email", ""), password=payload.get("password", ""), name=payload.get("name", ""))
    return {}


@router.post("/auth/login/")
async def auth_login(request: Request, conn: sqlite3.Connection = Depends(get_conn), couch: CouchDBClient = Depends(get_couch)):
    payload = await _json_body(request)
    data, _ = login_user(conn, couch, email=payload.get("email", ""), password=payload.get("password", ""))
    return data


@router.get("/auth/user-info/")
def auth_user_info(principal: Principal = Depends(get_principal)):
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
    as_of: str | None = Query(default=None),
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
):
    return get_pulse_periods(couch, principal, as_of)


@router.get("/pulse/daily-budget")
def pulse_daily_budget(
    as_of: str | None = Query(default=None),
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    return get_daily_budget(couch, worker, principal, as_of)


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
async def simulate_budget_route(
    request: Request,
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    payload = await _json_body(request)
    return simulate_budget_service(
        couch, worker, principal,
        period_id=payload.get("periodId") or payload.get("period_id", ""),
        income_id=payload.get("incomeId") or payload.get("income_id", ""),
        allocations=payload.get("allocations") or {},
        mode=payload.get("mode", "merge"),
    )


@router.post("/simulate/expense")
async def simulate_expense_route(
    request: Request,
    principal: Principal = Depends(get_principal),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    payload = await _json_body(request)
    return simulate_expense_service(
        couch, worker, principal,
        pulse_id=payload.get("pulseId") or payload.get("pulse_id", ""),
        amount=payload.get("amount"),
        date_iso=payload.get("date"),
    )


# --- Controlled writes ---

@router.patch("/savings/placements/{placement_id}")
async def patch_placement(
    placement_id: str, request: Request,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    payload = await _json_body(request)
    key = _idempotency_key(request, payload)
    def action():
        return update_placement(
            conn, couch, worker, principal, placement_id,
            name=payload.get("name") if "name" in payload else None,
            rate=payload["rate"] if "rate" in payload else _UNSET,
            expected_rev=payload.get("expected_rev"),
            dry_run=bool(payload.get("dry_run", False)),
        )
    return run_idempotent(conn, principal, key, "PATCH", request.url.path, payload, action)


@router.put("/savings/holdings/{holding_id}")
async def put_holding(
    holding_id: str, request: Request,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    payload = await _json_body(request)
    key = _idempotency_key(request, payload)
    def action():
        return set_holding(conn, couch, worker, principal, holding_id, payload=payload, expected_rev=payload.get("expected_rev"), dry_run=bool(payload.get("dry_run", False)))
    return run_idempotent(conn, principal, key, "PUT", request.url.path, payload, action)


@router.post("/savings/accounts/{account_id}/adjustments")
async def post_adjustment(
    account_id: str, request: Request,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    payload = await _json_body(request)
    key = _idempotency_key(request, payload)
    def action():
        return adjust_savings(
            conn, couch, worker, principal, account_id,
            period_id=payload.get("periodId") or payload.get("period_id", ""),
            amount=payload.get("amount"),
            expected_rev=payload.get("expected_rev"),
            dry_run=bool(payload.get("dry_run", False)),
        )
    return run_idempotent(conn, principal, key, "POST", request.url.path, payload, action)


@router.post("/budget/periods")
async def post_period(
    request: Request,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    payload = await _json_body(request)
    key = _idempotency_key(request, payload)
    def action():
        return create_budget_period(
            conn, couch, worker, principal,
            label=payload.get("label", ""),
            date_iso=payload.get("date", ""),
            from_period_id=payload.get("fromPeriodId") or payload.get("from_period_id"),
            income_name=payload.get("incomeName") or payload.get("income_name") or "Зарплата",
            income_amount=payload.get("incomeAmount", payload.get("income_amount", 0)),
        )
    return run_idempotent(conn, principal, key, "POST", request.url.path, payload, action)


@router.patch("/budget/periods/{period_id:path}/allocations")
async def patch_allocations(
    period_id: str, request: Request,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    payload = await _json_body(request)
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
    return run_idempotent(conn, principal, key, "PATCH", request.url.path, payload, action)


@router.patch("/pulse/{pulse_id}/days/{date_value}")
async def patch_daily_fact(
    pulse_id: str, date_value: str, request: Request,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
    couch: CouchDBClient = Depends(get_couch),
    worker: CoreWorker = Depends(get_worker),
):
    payload = await _json_body(request)
    key = _idempotency_key(request, payload)
    def action():
        return set_daily_expense(
            conn, couch, worker, principal, pulse_id,
            date_value=date_value,
            amount=payload.get("amount"),
            expected_rev=payload.get("expected_rev"),
            dry_run=bool(payload.get("dry_run", False)),
        )
    return run_idempotent(conn, principal, key, "PATCH", request.url.path, payload, action)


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
async def integrations_token_create(
    request: Request,
    principal: Principal = Depends(get_principal),
    conn: sqlite3.Connection = Depends(get_conn),
):
    _require_session(principal)
    payload = await _json_body(request)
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


@router.get("/health")
def health(worker: CoreWorker = Depends(get_worker)):
    health = worker.call("health", {})
    return {"status": "ok", "core": health, "time": now_iso()}
