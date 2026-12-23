from __future__ import annotations

import copy
import hashlib
import json
import secrets
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable

from app.couchdb import CouchDBClient
from app.core_worker import CoreWorker
from app.db import now_iso
from app.errors import ApiError, AuthError, ConflictError, CoreError, ForbiddenError, NotFoundError, ValidationError
from app.security import (
    ALL_SCOPES,
    Principal,
    couchdb_db_name,
    create_integration_token,
    hash_password,
    hash_token,
    normalize_scopes,
    verify_password,
)
from app.settings import settings
from app.versions import active_request_key, write_doc_with_version


SOURCE_INFO = {
    "type": "couchdb",
    "scope": "synced_documents",
    "complete_for_online_data": True,
    "note": "Сервер видит только документы, синхронизированные с CouchDB. Локальные изменения браузера без синхронизации недоступны.",
}

_UNSET = object()


def today_iso() -> str:
    return datetime.now(timezone.utc).date().isoformat()


def _rev(doc: dict | None) -> str | None:
    return doc.get("_rev") if doc else None


def _find_docs(docs: list[dict], doc_type: str) -> list[dict]:
    return [doc for doc in docs if doc.get("type") == doc_type]


def _budget_docs(docs: list[dict]) -> dict[str, Any]:
    settings_doc = next((doc for doc in docs if doc.get("_id") == "budget_settings"), None)
    template_doc = next((doc for doc in docs if doc.get("_id") == "budget_template"), None)
    periods = _find_docs(docs, "budget_period")
    if settings_doc is None:
        settings_doc = {"_id": "budget_settings", "type": "budget_settings", "savingsAccounts": []}
    if template_doc is None:
        template_doc = {"_id": "budget_template", "type": "budget_template", "categories": []}
    return {"settings": settings_doc, "template": template_doc, "periods": periods}


def _budget_revisions(bundle: dict[str, Any]) -> dict[str, Any]:
    return {
        "budget_settings": _rev(bundle["settings"]),
        "budget_template": _rev(bundle["template"]),
        "periods": {period["_id"]: _rev(period) for period in bundle["periods"]},
    }


def _pulse_docs(docs: list[dict], worker: CoreWorker, conflicts: list[dict]) -> list[dict[str, Any]]:
    documents = _find_docs(docs, "document")
    mains = {doc.get("document_id"): doc for doc in _find_docs(docs, "document_main_values")}
    facts = _find_docs(docs, "pulse_fact")
    transactions = _find_docs(docs, "spending_transaction")
    adjustments = _find_docs(docs, "pulse_adjustment")
    scenarios = _find_docs(docs, "pulse_scenario")
    states = {doc.get("periodId"): doc for doc in _find_docs(docs, "pulse_scenario_state")}
    result = []
    rows = worker.call("pulse.resolve", {
        "conflicts": conflicts,
        "documents": [d for d in documents if d.get("accountId") and d.get("source") in ("manual", "spending")],
        "budgets": _find_docs(docs, "budget_period"),
    })
    for row in rows:
        doc = row["period"]
        account = doc["accountId"]
        period_id = doc["_id"]
        main = mains.get(period_id)
        if "amount" in row:
            main = {**(main or {}), "total_budget": row["amount"]}
        start = _friendly_to_iso(doc["from_date"])
        end = _friendly_to_iso(doc["to_date"])
        period_adjustments = sorted(
            [item for item in adjustments if item.get("periodId") == period_id],
            key=lambda item: (item.get("created_at") or "", item.get("_id") or ""),
        )
        period_scenarios = sorted(
            [item for item in scenarios if item.get("periodId") == period_id],
            key=lambda item: (item.get("created_at") or "", item.get("_id") or ""),
        )
        state = states.get(period_id)
        active_id = state.get("activeId") if state else None
        active_scenario = next((item for item in period_scenarios
                                if item.get("_id") == f"pulse_scenario:{period_id}:{active_id}"), None) if active_id else None
        result.append({
            "document": doc,
            "mainValues": main,
            "link_error": row["error"],
            "sync_conflict": row["conflict"],
            "facts": [f for f in facts if f.get("accountId") == account and start <= f["date"] <= end],
            "transactions": transactions if doc["source"] == "spending" else [],
            "adjustments": period_adjustments,
            "scenarios": period_scenarios,
            "scenarioState": state,
            "activeScenario": active_scenario,
        })
    return result


def _serialize_adjustment(doc: dict) -> dict[str, Any]:
    return {
        "id": doc.get("_id"),
        "rev": _rev(doc),
        "period_id": doc.get("periodId"),
        "amount": doc.get("amount"),
        "kind": doc.get("kind", "manual"),
        "source_period_id": doc.get("sourcePeriodId"),
        "note": doc.get("note") or "",
        "created_at": doc.get("created_at"),
        "updated_at": doc.get("updated_at"),
    }


def _serialize_scenario(doc: dict) -> dict[str, Any]:
    return {
        "id": doc.get("_id"),
        "rev": _rev(doc),
        "period_id": doc.get("periodId"),
        "name": doc.get("name") or "",
        "limit": doc.get("limit"),
        "weekend_plan": doc.get("weekendPlan"),
        "parts": doc.get("parts") or [],
        "reserves": doc.get("reserves") or [],
        "created_at": doc.get("created_at"),
        "updated_at": doc.get("updated_at"),
    }


def _pulse_input(pulse: dict[str, Any], today: str | None = None) -> dict[str, Any]:
    if pulse.get("sync_conflict"):
        raise ConflictError("Конфликт синхронизации. Проверьте версии данных Пульса перед расчётом.")
    if pulse.get("link_error"):
        raise ValidationError(pulse["link_error"])
    payload: dict[str, Any] = {
        "document": pulse["document"],
        "mainValues": pulse.get("mainValues"),
        "facts": pulse.get("facts", []),
        "transactions": pulse.get("transactions", []),
    }
    adjustments = [item.get("amount") for item in pulse.get("adjustments", []) if item.get("amount") is not None]
    if adjustments:
        payload["adjustments"] = adjustments
    active = pulse.get("activeScenario")
    if active:
        payload["activeScenario"] = {
            "limit": active.get("limit"),
            "weekendPlan": active.get("weekendPlan"),
            "parts": active.get("parts") or [],
            "reserves": active.get("reserves") or [],
        }
    if today:
        payload["todayIso"] = today
    return payload


def _validate_scenario(worker: CoreWorker, pulse: dict[str, Any], scenario: dict[str, Any]) -> dict[str, Any]:
    try:
        return worker.call("pulse.scenario.validate", {"period": pulse["document"], "scenario": scenario})
    except CoreError as exc:
        raise ValidationError(exc.message) from exc


def _adapt_scenario(worker: CoreWorker, pulse: dict[str, Any], scenario: dict[str, Any]) -> dict[str, Any]:
    try:
        return worker.call("pulse.scenario.adapt", {"period": pulse["document"], "scenario": scenario})
    except CoreError as exc:
        raise ValidationError(exc.message) from exc


def _friendly_to_iso(value: str) -> str:
    try:
        day, month, year = value.split(".")
        return date(int(year), int(month), int(day)).isoformat()
    except Exception as exc:
        raise ValidationError(f"Некорректная дата: {value}") from exc


def _iso_to_friendly(value: str) -> str:
    try:
        parsed = date.fromisoformat(value)
    except ValueError as exc:
        raise ValidationError("Дата должна быть в формате YYYY-MM-DD") from exc
    return parsed.strftime("%d.%m.%Y")


def _validate_iso_date(value: str, field: str = "date") -> date:
    try:
        return date.fromisoformat(value)
    except (ValueError, TypeError) as exc:
        raise ValidationError(f"Поле {field} должно быть датой YYYY-MM-DD") from exc


def _finite_number(value: Any, field: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValidationError(f"Поле {field} должно быть числом")
    number = round(float(value), 2)
    if number != number or number in (float("inf"), float("-inf")):
        raise ValidationError(f"Поле {field} должно быть конечным числом")
    return number


def _audit(conn, principal: Principal, action: str, target: str, details: dict | None = None) -> None:
    conn.execute(
        "INSERT INTO audit_log(user_id, actor_type, actor_id, action, target, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (
            principal.user_id,
            principal.actor_type,
            principal.actor_id,
            action,
            target,
            json.dumps(details or {}, ensure_ascii=False),
            now_iso(),
        ),
    )


def _request_hash(value: Any) -> str:
    encoded = json.dumps(value, ensure_ascii=False, sort_keys=True, default=str).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def run_idempotent(
    conn,
    principal: Principal,
    key: str | None,
    method: str,
    path: str,
    request_obj: Any,
    fn: Callable[[], dict],
    *, scope: str,
) -> dict:
    principal.require(scope)
    if not isinstance(request_obj.get("dry_run", False), bool):
        raise ValidationError("dry_run должен быть логическим значением")
    if not key:
        return fn()
    # Serialize keyed writes even across separate API connections.
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        digest = _request_hash(request_obj)
        row = conn.execute(
            "SELECT * FROM idempotency_keys WHERE user_id = ? AND key = ? AND method = ? AND path = ?",
            (principal.user_id, key, method, path),
        ).fetchone()
        if row:
            if row["request_hash"] != digest:
                raise ConflictError(
                    "Ключ идемпотентности уже использован с другим телом запроса",
                    {"idempotency_key": key},
                )
            if row["status_code"] != 200:
                raise ConflictError("Результат записи ещё не подтверждён. Проверьте историю и текущую ревизию.")
            return json.loads(row["response_json"])
        identity = (principal.user_id, key, method, path)
        conn.execute(
            "INSERT INTO idempotency_keys(user_id, key, method, path, request_hash, status_code, response_json, created_at) "
            "VALUES (?, ?, ?, ?, ?, 102, '{}', ?)",
            (*identity, digest, now_iso()),
        )
        token = active_request_key.set(key)
        try:
            result = fn()
        finally:
            active_request_key.reset(token)
        conn.execute(
            "UPDATE idempotency_keys SET status_code = 200, response_json = ? "
            "WHERE user_id = ? AND key = ? AND method = ? AND path = ?",
            (json.dumps(result, ensure_ascii=False), *identity),
        )
        return result


# --- Authentication ---

def _user_public(row) -> dict:
    return {
        "id": row["id"],
        "email": row["email"],
        "name": row["name"],
        "db_name": couchdb_db_name(row["username"]),
    }


def register_user(conn, couch: CouchDBClient, *, email: str, password: str, name: str) -> dict:
    if not settings.allow_registration:
        raise ForbiddenError("Регистрация на этом экземпляре отключена")
    email = (email or "").strip()
    name = (name or "").strip()
    if not email or "@" not in email:
        raise ValidationError("Укажите корректный email")
    if len(password or "") < 4:
        raise ValidationError("Пароль должен содержать минимум 4 символа")
    if not name:
        raise ValidationError("Укажите имя")
    if conn.execute("SELECT 1 FROM users WHERE lower(email) = lower(?)", (email,)).fetchone():
        raise ApiError(400, "user_exists", "Пользователь с таким email уже существует")

    db_password = secrets.token_urlsafe(24)
    now = now_iso()
    cursor = conn.execute(
        "INSERT INTO users(email, username, name, password_hash, db_password, is_active, is_superuser, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?)",
        (email, email, name, hash_password(password), db_password, now),
    )
    user_id = cursor.lastrowid
    try:
        couch.ensure_couchdb_user(email, db_password)
    except Exception:
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        raise
    return {"id": user_id, "email": email, "name": name, "db_name": couchdb_db_name(email)}


def login_user(conn, couch: CouchDBClient, *, email: str, password: str) -> tuple[dict, str]:
    email = (email or "").strip()
    row = conn.execute("SELECT * FROM users WHERE lower(email) = lower(?)", (email,)).fetchone()
    if not row or not row["is_active"] or not verify_password(password or "", row["password_hash"]):
        raise AuthError()
    # Keep old behaviour: CouchDB user must exist; account/database binding is explicit.
    if couch.get_couchdb_user(row["username"]) is None:
        raise ApiError(503, "couchdb_user_missing", "Пользователь CouchDB не найден; обратитесь к администратору")
    couch.wait_for_user_db(row["username"], row["db_password"])
    raw_token = secrets.token_hex(20)
    conn.execute(
        "INSERT INTO auth_tokens(token_hash, user_id, created_at) VALUES (?, ?, ?)",
        (hash_token(raw_token), row["id"], now_iso()),
    )
    data = _user_public(row)
    data["auth_token"] = raw_token
    return data, raw_token


def user_info(principal: Principal) -> dict:
    return {"db_username": principal.username, "db_password": principal.db_password}


# --- Capabilities and saved data ---

def get_capabilities(principal: Principal, worker: CoreWorker) -> dict:
    health = worker.call("health", {})
    return {
        "server_time": now_iso(),
        "api_version": "v1",
        "core_contract_version": health.get("contractVersion"),
        "core_version": health.get("coreVersion"),
        "scopes": principal.public_scopes,
        "capabilities": {
            "budget_read": principal.can("budget:read"),
            "budget_write": principal.can("budget:write"),
            "savings_read": principal.can("savings:read"),
            "savings_write": principal.can("savings:write"),
            "pulse_read": principal.can("pulse:read"),
            "pulse_write": principal.can("pulse:write"),
            "simulations": True,
            "deletion": False,
            "admin_backup": principal.is_admin_session,
        },
    }


def _savings_envelope(result: dict, bundle: dict, read_at: str | None = None) -> dict:
    payload = dict(result)
    if "dataCompleteness" in payload:
        completeness = payload.pop("dataCompleteness")
        payload["data_completeness"] = {
            "allAccountsHaveActual": completeness.get("allAccountsHaveActual"),
            "unknownActualAccountIds": completeness.get("unknownActualAccountIds", []),
        }
    return {
        "read_at": read_at or now_iso(),
        "today": payload["today"],
        "currency": payload["currency"],
        "source": SOURCE_INFO,
        "source_revisions": _budget_revisions(bundle),
        **payload,
    }


def get_savings(conn, couch: CouchDBClient, worker: CoreWorker, principal: Principal, as_of: str | None = None) -> dict:
    principal.require("savings:read")
    today = _validate_iso_date(as_of).isoformat() if as_of else today_iso()
    docs = couch.get_all_docs(principal.db_name)
    bundle = _budget_docs(docs)
    settings_doc = bundle["settings"]
    if today != today_iso():
        # Holdings and rates are a current snapshot, never a historical ledger.
        settings_doc = {**settings_doc, "savingsBook": {"placements": [], "holdings": []}, "savingsPlacements": []}
    result = worker.call("savings.overview", {
        "periods": bundle["periods"],
        "settings": settings_doc,
        "today": today,
    })
    return _savings_envelope(result, bundle)


def get_savings_history(conn, couch: CouchDBClient, worker: CoreWorker, principal: Principal, as_of: str | None = None) -> dict:
    principal.require("savings:read")
    today = _validate_iso_date(as_of).isoformat() if as_of else today_iso()
    docs = couch.get_all_docs(principal.db_name)
    bundle = _budget_docs(docs)
    result = worker.call("savings.history", {
        "periods": bundle["periods"],
        "settings": bundle["settings"],
        "today": today,
    })
    return {
        "read_at": now_iso(),
        "today": result["today"],
        "currency": result["currency"],
        "source": SOURCE_INFO,
        "source_revisions": _budget_revisions(bundle),
        **result,
    }


def list_budget_periods(couch: CouchDBClient, worker: CoreWorker, principal: Principal, as_of: str | None = None) -> dict:
    principal.require("budget:read")
    today = _validate_iso_date(as_of).isoformat() if as_of else today_iso()
    docs = couch.get_all_docs(principal.db_name)
    bundle = _budget_docs(docs)
    result = worker.call("budget.periods", {"periods": bundle["periods"], "today": today})
    return {
        "read_at": now_iso(),
        "today": result["today"],
        "currency": result["currency"],
        "current_period_id": result["currentPeriodId"],
        "periods": result["periods"],
        "source": SOURCE_INFO,
        "source_revisions": _budget_revisions(bundle),
    }


def get_budget_period(couch: CouchDBClient, worker: CoreWorker, principal: Principal, period_id: str, as_of: str | None = None) -> dict:
    principal.require("budget:read")
    today = _validate_iso_date(as_of).isoformat() if as_of else today_iso()
    docs = couch.get_all_docs(principal.db_name)
    bundle = _budget_docs(docs)
    period = next((item for item in bundle["periods"] if item.get("_id") == period_id), None)
    if not period:
        raise NotFoundError("Период бюджета не найден", {"period_id": period_id})
    result = worker.call("budget.period", {
        "period": period,
        "periods": bundle["periods"],
        "settings": bundle["settings"],
        "template": bundle["template"],
        "today": today,
    })
    return {
        "read_at": now_iso(),
        "source": SOURCE_INFO,
        "source_revisions": _budget_revisions(bundle),
        **result,
    }


def get_budget_catalog(couch: CouchDBClient, principal: Principal) -> dict:
    principal.require("budget:read")
    docs = couch.get_all_docs(principal.db_name)
    bundle = _budget_docs(docs)
    return {
        "read_at": now_iso(),
        "categories": bundle["template"].get("categories", []),
        "source": SOURCE_INFO,
        "source_revisions": _budget_revisions(bundle),
    }


def get_budget_summary(couch: CouchDBClient, worker: CoreWorker, principal: Principal, view_id: str | None = None, as_of: str | None = None) -> dict:
    principal.require("budget:read")
    today = _validate_iso_date(as_of).isoformat() if as_of else today_iso()
    docs = couch.get_all_docs(principal.db_name)
    bundle = _budget_docs(docs)
    payload = {
        "periods": bundle["periods"],
        "settings": bundle["settings"],
        "template": bundle["template"],
        "today": today,
    }
    if view_id:
        payload["viewId"] = view_id
    result = worker.call("budget.summary", payload)
    return {
        "read_at": now_iso(),
        "source": SOURCE_INFO,
        "source_revisions": _budget_revisions(bundle),
        **result,
    }


def _pulse_list(couch: CouchDBClient, worker: CoreWorker, principal: Principal) -> list[dict[str, Any]]:
    return _read_pulses(couch, worker, principal)[1]


def _read_pulses(couch: CouchDBClient, worker: CoreWorker, principal: Principal) -> tuple[list[dict], list[dict]]:
    docs = couch.get_all_docs(principal.db_name, include_conflicts=True)
    conflicts = []
    for doc in docs:
        revisions = doc.pop("_conflicts", [])
        if not revisions or doc.get("type") not in {
            "document", "document_main_values", "budget_period", "pulse_fact", "spending_transaction",
            "pulse_adjustment", "pulse_scenario", "pulse_scenario_state",
        }:
            continue
        conflicts.append(doc)
        for rev in revisions:
            version = couch.get_doc_revision(principal.db_name, doc["_id"], rev)
            if version is None:
                raise ConflictError("Версии данных изменились, повторите запрос")
            conflicts.append(version)
    return docs, _pulse_docs(docs, worker, conflicts)


def _find_pulse(pulses: list[dict[str, Any]], pulse_id: str) -> dict[str, Any]:
    pulse = next((item for item in pulses if item["document"].get("_id") == pulse_id), None)
    if not pulse:
        raise NotFoundError("Документ «Пульса» не найден", {"pulse_id": pulse_id})
    return pulse


def get_pulse_periods(couch: CouchDBClient, worker: CoreWorker, principal: Principal, as_of: str | None = None) -> dict:
    principal.require("pulse:read")
    today = _validate_iso_date(as_of).isoformat() if as_of else today_iso()
    docs, pulses = _read_pulses(couch, worker, principal)
    directory = next((d for d in docs if d.get("_id") == "expense_accounts"), {})
    names = {a["id"]: a["name"] for a in directory.get("accounts", [])}
    items = []
    for pulse in pulses:
        doc = pulse["document"]
        items.append({
            "id": doc["_id"],
            "rev": _rev(doc),
            "name": doc.get("name", ""),
            "from_date": doc.get("from_date"),
            "to_date": doc.get("to_date"),
            "has_main_values": bool(pulse.get("mainValues")),
            "account_id": doc["accountId"],
            "account_name": names.get(doc["accountId"]),
            "expense_source": doc["source"],
            "dates_period_id": doc.get("datesId"),
            "allocation": doc.get("allocation"),
            "auto_next": bool(doc.get("autoNext")),
            "link_error": pulse["link_error"] or None,
            "sync_conflict": pulse["sync_conflict"],
            "has_manual_facts": any(f.get("amount") is not None for f in pulse["facts"]),
            "main_values_rev": _rev(pulse.get("mainValues")),
            "active_scenario_id": (pulse.get("scenarioState") or {}).get("activeId"),
            "active_scenario_name": (pulse.get("activeScenario") or {}).get("name"),
            "scenario_state_rev": _rev(pulse.get("scenarioState")),
            "adjustments_count": len(pulse.get("adjustments", [])),
            "scenarios_count": len(pulse.get("scenarios", [])),
        })
    items.sort(key=lambda item: (_friendly_to_iso(item["from_date"] or "01.01.1970"), item["id"]))
    return {
        "read_at": now_iso(),
        "today": today,
        "currency": "RUB",
        "periods": items,
        "unassigned_count": len(_find_docs(docs, "document")) - len(items),
        "source": SOURCE_INFO,
    }


def get_pulse_period(couch: CouchDBClient, worker: CoreWorker, principal: Principal, pulse_id: str, as_of: str | None = None) -> dict:
    principal.require("pulse:read")
    today = _validate_iso_date(as_of).isoformat() if as_of else today_iso()
    pulse = _find_pulse(_pulse_list(couch, worker, principal), pulse_id)
    result = worker.call("pulse.view", _pulse_input(pulse, today))
    return {
        "read_at": now_iso(),
        "source": SOURCE_INFO,
        **result,
        "adjustments": [_serialize_adjustment(doc) for doc in pulse.get("adjustments", [])],
        "scenarios": [_serialize_scenario(doc) for doc in pulse.get("scenarios", [])],
        "active_scenario_id": (pulse.get("scenarioState") or {}).get("activeId"),
        "scenario_state_rev": _rev(pulse.get("scenarioState")),
    }


def get_daily_budget(couch: CouchDBClient, worker: CoreWorker, principal: Principal, as_of: str | None = None, account_id: str | None = None) -> dict:
    principal.require("pulse:read")
    today = _validate_iso_date(as_of).isoformat() if as_of else today_iso()
    pulses = _pulse_list(couch, worker, principal)
    selected = None
    for pulse in pulses:
        doc = pulse["document"]
        start = _friendly_to_iso(doc.get("from_date", ""))
        end = _friendly_to_iso(doc.get("to_date", ""))
        if start <= today <= end and (account_id is None or account_id == doc["accountId"]):
            if selected is not None:
                return {
                    "read_at": now_iso(), "today": today, "currency": "RUB", "available": False,
                    "reason": "Несколько периодов на эту дату. Укажите счёт или проверьте границы периодов.",
                    "source": SOURCE_INFO,
                }
            selected = pulse
    if not selected:
        return {
            "read_at": now_iso(),
            "today": today,
            "currency": "RUB",
            "available": False,
            "reason": "На эту дату нет окна «Пульса»",
            "source": SOURCE_INFO,
        }
    view = worker.call("pulse.view", _pulse_input(selected, today))
    current = view.get("current")
    return {
        "read_at": now_iso(),
        "today": today,
        "currency": "RUB",
        "available": current is not None,
        "document_id": view["document"]["id"],
        "document_name": view["document"]["name"],
        "account_id": view["document"]["accountId"],
        "expense_source": view["document"]["source"],
        "pending": current["pending"] if current else 0,
        "recorded": current["recorded"] if current else False,
        "date": today,
        "plan_for_today": current["plan"] if current else 0,
        "spent_today": current["spent"] if current else 0,
        "remaining_today": current["remaining"] if current else 0,
        "summary": view["summary"],
        "active_scenario_id": (selected.get("scenarioState") or {}).get("activeId"),
        "active_scenario_name": (selected.get("activeScenario") or {}).get("name"),
        "adjustments": [_serialize_adjustment(doc) for doc in selected.get("adjustments", [])],
        "source": SOURCE_INFO,
        "source_revisions": view.get("revisions", {}),
    }


def get_financial_overview(conn, couch: CouchDBClient, worker: CoreWorker, principal: Principal, as_of: str | None = None) -> dict:
    today = _validate_iso_date(as_of).isoformat() if as_of else today_iso()
    result: dict[str, Any] = {
        "read_at": now_iso(),
        "today": today,
        "currency": "RUB",
        "source": SOURCE_INFO,
        "unavailable": [],
    }
    if principal.can("budget:read"):
        periods = list_budget_periods(couch, worker, principal, today)
        current_id = periods.get("current_period_id")
        current = None
        if current_id:
            current = get_budget_period(couch, worker, principal, current_id, today)
        result["budget"] = {
            "current_period_id": current_id,
            "current_period": current,
            "periods": periods["periods"],
        }
    else:
        result["unavailable"].append("budget:read")
    if principal.can("savings:read"):
        savings = get_savings(conn, couch, worker, principal, today)
        result["savings"] = {
            "today": savings["today"],
            "currency": savings["currency"],
            "accounts": savings["accounts"],
            "totals": savings["totals"],
            "data_completeness": savings["data_completeness"],
            "source_revisions": savings["source_revisions"],
        }
    else:
        result["unavailable"].append("savings:read")
    if principal.can("pulse:read"):
        result["daily_budget"] = get_daily_budget(couch, worker, principal, today)
    else:
        result["unavailable"].append("pulse:read")
    return result


# --- Simulations ---

def simulate_budget_service(couch: CouchDBClient, worker: CoreWorker, principal: Principal, *, period_id: str, income_id: str, allocations: dict, mode: str = "merge") -> dict:
    principal.require("budget:read")
    if mode not in {"merge", "replace"}:
        raise ValidationError("mode должен быть merge или replace")
    if not isinstance(allocations, dict):
        raise ValidationError("allocations должен быть объектом")
    normalized = {str(key): _finite_number(value, f"allocations.{key}") for key, value in allocations.items()}
    docs = couch.get_all_docs(principal.db_name)
    bundle = _budget_docs(docs)
    period = next((item for item in bundle["periods"] if item.get("_id") == period_id), None)
    if not period:
        raise NotFoundError("Период бюджета не найден", {"period_id": period_id})
    if not any(item.get("id") == income_id for item in period.get("incomes", [])):
        raise NotFoundError("Приход не найден", {"income_id": income_id})
    result = worker.call("simulate.budget", {
        "period": period,
        "incomeId": income_id,
        "allocations": normalized,
        "mode": mode,
    })
    return {
        "simulated": True,
        "read_at": now_iso(),
        "source": SOURCE_INFO,
        "source_revisions": _budget_revisions(bundle),
        **result,
    }


def simulate_expense_service(couch: CouchDBClient, worker: CoreWorker, principal: Principal, *, pulse_id: str, amount: float, date_iso: str | None = None) -> dict:
    principal.require("pulse:read")
    amount = _finite_number(amount, "amount")
    today = _validate_iso_date(date_iso).isoformat() if date_iso else today_iso()
    pulse = _find_pulse(_pulse_list(couch, worker, principal), pulse_id)
    result = worker.call("simulate.expense", {**_pulse_input(pulse, today), "amount": amount, "isoDate": today})
    return {
        "simulated": True,
        "read_at": now_iso(),
        "source": SOURCE_INFO,
        "pulse_document_id": pulse_id,
        **result,
    }


# --- Controlled writes ---

def _require_expected_rev(expected_rev: str | None, doc: dict, doc_id: str) -> str:
    if not expected_rev:
        raise ValidationError("Передайте expected_rev документа перед изменением", {"doc_id": doc_id, "current_rev": _rev(doc)})
    if _rev(doc) != expected_rev:
        raise ConflictError(
            "Документ уже изменился. Перечитайте его и повторите изменение.",
            {"current_rev": _rev(doc), "doc_id": doc_id},
        )
    return expected_rev


def _normalized_settings_for_write(settings_doc: dict) -> dict:
    """Return settings copy with normalized savingsBook, dropping legacy field."""
    book = settings_doc.get("savingsBook")
    if book is None:
        from_book_placements = []
        holdings = []
        for item in settings_doc.get("savingsPlacements", []) or []:
            name = str(item.get("location", "")).strip()
            rate = item.get("rate")
            candidate = {"id": item.get("id"), "name": name}
            if rate is not None:
                candidate["rate"] = rate
            existing = next(
                (p for p in from_book_placements if p["name"].strip().lower() == name.lower() and p.get("rate") == rate),
                None,
            )
            if not existing:
                from_book_placements.append(candidate)
            holdings.append({
                "id": item.get("id"),
                "accountId": item.get("accountId"),
                "placementId": (existing or candidate)["id"],
                "amount": item.get("amount", 0),
            })
        book = {"placements": from_book_placements, "holdings": holdings}
    return {
        **copy.deepcopy(settings_doc),
        "savingsBook": copy.deepcopy(book),
    }


def _without_legacy(settings_doc: dict) -> dict:
    result = {k: v for k, v in settings_doc.items() if k != "savingsPlacements"}
    return result


def _preview_savings(worker: CoreWorker, periods: list[dict], settings_doc: dict, today: str) -> dict:
    return worker.call("savings.overview", {"periods": periods, "settings": settings_doc, "today": today})


def update_placement(
    conn, couch: CouchDBClient, worker: CoreWorker, principal: Principal,
    placement_id: str, *, name: str | None = None, rate: Any = _UNSET,
    expected_rev: str | None, dry_run: bool = False,
) -> dict:
    principal.require("savings:write")
    docs = couch.get_all_docs(principal.db_name)
    bundle = _budget_docs(docs)
    settings_doc = _normalized_settings_for_write(bundle["settings"])
    _require_expected_rev(expected_rev, bundle["settings"], "budget_settings")
    book = settings_doc["savingsBook"]
    placement = next((item for item in book.get("placements", []) if item.get("id") == placement_id), None)
    if not placement:
        raise NotFoundError("Размещение не найдено", {"placement_id": placement_id})
    before_placement = copy.deepcopy(placement)
    if name is not None:
        cleaned = name.strip()
        if not cleaned:
            raise ValidationError("Название размещения не может быть пустым")
        duplicate = next((
            item for item in book.get("placements", [])
            if item.get("id") != placement_id
            and str(item.get("name", "")).strip().lower() == cleaned.lower()
            and item.get("rate") == (placement.get("rate") if rate is _UNSET else rate)
        ), None)
        if duplicate:
            raise ValidationError("Размещение с таким названием и ставкой уже есть")
        placement["name"] = cleaned
    if rate is not _UNSET:
        if rate is None:
            placement.pop("rate", None)
        else:
            parsed = _finite_number(rate, "rate")
            if parsed < 0:
                raise ValidationError("Ставка не может быть отрицательной")
            placement["rate"] = parsed
    if not placement.get("name", "").strip():
        raise ValidationError("Название размещения не может быть пустым")
    today = today_iso()
    before = _preview_savings(worker, bundle["periods"], _without_legacy(bundle["settings"]), today)
    after = _preview_savings(worker, bundle["periods"], _without_legacy(settings_doc), today)
    affected = {
        holding["accountId"] for holding in book.get("holdings", []) if holding.get("placementId") == placement_id
    }
    def account_view(view: dict) -> dict[str, dict]:
        return {acc["id"]: acc for acc in view["accounts"]}
    before_map, after_map = account_view(before), account_view(after)
    affected_accounts = [
        {
            "id": account_id,
            "name": after_map.get(account_id, {}).get("name", ""),
            "actual_before": before_map.get(account_id, {}).get("actual"),
            "actual_after": after_map.get(account_id, {}).get("actual"),
        }
        for account_id in sorted(affected)
        if account_id in after_map
    ]
    response = {
        "preview": dry_run,
        "document_id": "budget_settings",
        "expected_rev": expected_rev,
        "new_rev": None,
        "changes": {
            "placement": {"id": placement_id, "before": before_placement, "after": copy.deepcopy(placement)},
        },
        "affected_accounts": affected_accounts,
        "read_at": now_iso(),
    }
    if dry_run:
        return response
    write_doc = {**_without_legacy(settings_doc), "_id": "budget_settings", "_rev": expected_rev}
    result, version_id = write_doc_with_version(
        conn, couch, principal,
        doc_id="budget_settings",
        operation="savings.placement.update",
        target=f"budget_settings/placement/{placement_id}",
        before_doc=bundle["settings"],
        after_doc=write_doc,
        expected_rev=expected_rev,
    )
    response["new_rev"] = result["rev"]
    response["version_id"] = version_id
    _audit(conn, principal, "savings.placement.update", f"budget_settings/placement/{placement_id}", {
        "before": before_placement, "after": placement, "new_rev": result["rev"],
    })
    return response


def set_holding(
    conn, couch: CouchDBClient, worker: CoreWorker, principal: Principal,
    holding_id: str, *, payload: dict, expected_rev: str | None, dry_run: bool = False,
) -> dict:
    principal.require("savings:write")
    docs = couch.get_all_docs(principal.db_name)
    bundle = _budget_docs(docs)
    settings_doc = _normalized_settings_for_write(bundle["settings"])
    _require_expected_rev(expected_rev, bundle["settings"], "budget_settings")
    book = settings_doc["savingsBook"]
    holdings = book.setdefault("holdings", [])
    existing = next((item for item in holdings if item.get("id") == holding_id), None)
    before = copy.deepcopy(existing)
    if existing is None:
        if not payload.get("accountId") or not payload.get("placementId"):
            raise ValidationError("Для новой записи нужны accountId и placementId")
        existing = {"id": holding_id, "accountId": payload["accountId"], "placementId": payload["placementId"], "amount": 0}
        holdings.append(existing)
    if payload.get("accountId") is not None:
        account_id = payload["accountId"]
        if not any(account.get("id") == account_id for account in settings_doc.get("savingsAccounts", [])):
            raise ValidationError("Сберегательный счёт не найден", {"account_id": account_id})
        existing["accountId"] = account_id
    if payload.get("placementId") is not None:
        placement_id = payload["placementId"]
        if not any(item.get("id") == placement_id for item in book.get("placements", [])):
            raise ValidationError("Размещение не найдено", {"placement_id": placement_id})
        existing["placementId"] = placement_id
    if "amount" not in payload:
        raise ValidationError("Передайте amount")
    amount = _finite_number(payload["amount"], "amount")
    if amount < 0:
        raise ValidationError("Сумма размещения не может быть отрицательной")
    existing["amount"] = amount
    today = today_iso()
    before_view = _preview_savings(worker, bundle["periods"], _without_legacy(bundle["settings"]), today)
    after_view = _preview_savings(worker, bundle["periods"], _without_legacy(settings_doc), today)
    before_acc = next((acc for acc in before_view["accounts"] if acc["id"] == existing["accountId"]), None)
    after_acc = next((acc for acc in after_view["accounts"] if acc["id"] == existing["accountId"]), None)
    response = {
        "preview": dry_run,
        "document_id": "budget_settings",
        "expected_rev": expected_rev,
        "new_rev": None,
        "changes": {"holding": {"id": holding_id, "before": before, "after": copy.deepcopy(existing)}},
        "affected_accounts": [{
            "id": existing["accountId"],
            "name": after_acc["name"] if after_acc else "",
            "actual_before": before_acc["actual"] if before_acc else None,
            "actual_after": after_acc["actual"] if after_acc else None,
        }],
        "read_at": now_iso(),
    }
    if dry_run:
        return response
    write_doc = {**_without_legacy(settings_doc), "_id": "budget_settings", "_rev": expected_rev}
    result, version_id = write_doc_with_version(
        conn, couch, principal,
        doc_id="budget_settings",
        operation="savings.holding.set",
        target=f"budget_settings/holding/{holding_id}",
        before_doc=bundle["settings"],
        after_doc=write_doc,
        expected_rev=expected_rev,
    )
    response["new_rev"] = result["rev"]
    response["version_id"] = version_id
    _audit(conn, principal, "savings.holding.set", f"budget_settings/holding/{holding_id}", {
        "before": before, "after": existing, "new_rev": result["rev"],
    })
    return response


def adjust_savings(
    conn, couch: CouchDBClient, worker: CoreWorker, principal: Principal,
    account_id: str, *, period_id: str, amount: float, expected_rev: str | None, dry_run: bool = False,
) -> dict:
    principal.require("savings:write")
    amount = _finite_number(amount, "amount")
    docs = couch.get_all_docs(principal.db_name)
    bundle = _budget_docs(docs)
    settings_doc = bundle["settings"]
    if not any(account.get("id") == account_id for account in settings_doc.get("savingsAccounts", [])):
        raise NotFoundError("Сберегательный счёт не найден", {"account_id": account_id})
    period = next((item for item in bundle["periods"] if item.get("_id") == period_id), None)
    if not period:
        raise NotFoundError("Период бюджета не найден", {"period_id": period_id})
    _require_expected_rev(expected_rev, period, period_id)
    before_period = copy.deepcopy(period)
    deltas = copy.deepcopy(period.get("savingsDeltas") or {})
    deltas[account_id] = amount
    proposed = {**copy.deepcopy(period), "savingsDeltas": deltas}
    today = today_iso()
    before_view = _preview_savings(worker, bundle["periods"], _without_legacy(settings_doc), today)
    after_periods = [proposed if item["_id"] == period_id else item for item in bundle["periods"]]
    after_view = _preview_savings(worker, after_periods, _without_legacy(settings_doc), today)
    before_acc = next((acc for acc in before_view["accounts"] if acc["id"] == account_id), None)
    after_acc = next((acc for acc in after_view["accounts"] if acc["id"] == account_id), None)
    response = {
        "preview": dry_run,
        "document_id": period_id,
        "expected_rev": expected_rev,
        "new_rev": None,
        "changes": {
            "savings_delta": {
                "account_id": account_id,
                "period_id": period_id,
                "before": (before_period.get("savingsDeltas") or {}).get(account_id, 0),
                "after": amount,
            },
        },
        "affected_accounts": [{
            "id": account_id,
            "name": after_acc["name"] if after_acc else "",
            "calculated_balance_before": before_acc["calculatedBalance"] if before_acc else None,
            "calculated_balance_after": after_acc["calculatedBalance"] if after_acc else None,
            "actual_before": before_acc["actual"] if before_acc else None,
            "actual_after": after_acc["actual"] if after_acc else None,
        }],
        "read_at": now_iso(),
    }
    if dry_run:
        return response
    write_doc = {**proposed, "_id": period_id, "_rev": expected_rev}
    result, version_id = write_doc_with_version(
        conn, couch, principal,
        doc_id=period_id,
        operation="savings.adjustment.set",
        target=f"{period_id}/savingsDelta/{account_id}",
        before_doc=period,
        after_doc=write_doc,
        expected_rev=expected_rev,
    )
    response["new_rev"] = result["rev"]
    response["version_id"] = version_id
    _audit(conn, principal, "savings.adjustment.set", f"{period_id}/savingsDelta/{account_id}", {
        "before": (before_period.get("savingsDeltas") or {}).get(account_id, 0),
        "after": amount,
        "new_rev": result["rev"],
    })
    return response


def create_budget_period(
    conn, couch: CouchDBClient, worker: CoreWorker, principal: Principal,
    *, label: str, date_iso: str, planned_end_date: str | None = None, from_period_id: str | None = None,
    income_name: str = "Зарплата", income_amount: float = 0, dry_run: bool = False,
) -> dict:
    principal.require("budget:write")
    if dry_run:
        raise ValidationError("Создание периода не поддерживает dry_run")
    label = (label or "").strip()
    if not label:
        raise ValidationError("Укажите название периода")
    parsed_date = _validate_iso_date(date_iso)
    amount = _finite_number(income_amount, "income_amount")
    docs = couch.get_all_docs(principal.db_name)
    bundle = _budget_docs(docs)
    if any(period.get("date") == parsed_date.isoformat() for period in bundle["periods"]):
        raise ValidationError("Период с такой датой уже существует", {"date": parsed_date.isoformat()})
    if planned_end_date is None:
        planned_end_date = worker.call("budget.suggestEnd", {
            "date": parsed_date.isoformat(), "cycleStartDay": bundle["settings"].get("cycleStartDay"),
        })["plannedEndDate"]
    end = _validate_iso_date(planned_end_date, "planned_end_date")
    if end < parsed_date:
        raise ValidationError("Окончание не может быть раньше начала")
    categories: list[dict] = []
    source_period = None
    if from_period_id:
        source_period = next((item for item in bundle["periods"] if item.get("_id") == from_period_id), None)
        if not source_period:
            raise NotFoundError("Период-образец не найден", {"period_id": from_period_id})
        for category in source_period.get("categories", []):
            new_category = {
                "id": str(uuid.uuid4()),
                "name": category.get("name", ""),
                "originId": category.get("originId") or category.get("id"),
                "children": [],
            }
            if category.get("savingsAccountId"):
                new_category["savingsAccountId"] = category["savingsAccountId"]
            for child in category.get("children", []):
                new_child = {
                    "id": str(uuid.uuid4()),
                    "name": child.get("name", ""),
                    "originId": child.get("originId") or child.get("id"),
                }
                if child.get("savingsAccountId"):
                    new_child["savingsAccountId"] = child["savingsAccountId"]
                new_category["children"].append(new_child)
            categories.append(new_category)
    else:
        for definition in bundle["template"].get("categories", []):
            if definition.get("archived") is True:
                continue
            new_category = {
                "id": str(uuid.uuid4()),
                "name": definition.get("name", ""),
                "originId": definition.get("id"),
                "children": [],
            }
            if definition.get("savingsAccountId"):
                new_category["savingsAccountId"] = definition["savingsAccountId"]
            for child in definition.get("children", []):
                if child.get("archived") is True:
                    continue
                new_child = {
                    "id": str(uuid.uuid4()),
                    "name": child.get("name", ""),
                    "originId": child.get("id"),
                }
                if child.get("savingsAccountId"):
                    new_child["savingsAccountId"] = child["savingsAccountId"]
                new_category["children"].append(new_child)
            categories.append(new_category)
    now = now_iso()
    period_id = f"budget_period:{uuid.uuid4()}"
    doc = {
        "_id": period_id,
        "type": "budget_period",
        "label": label,
        "date": parsed_date.isoformat(),
        "plannedEndDate": end.isoformat(),
        "incomes": [{
            "id": str(uuid.uuid4()),
            "name": income_name.strip() or "Зарплата",
            "amount": amount,
            "allocations": {},
        }],
        "categories": categories,
        "savingsDeltas": {},
        "notes": "",
        "created_at": now,
        "updated_at": now,
    }
    plan = worker.call("pulse.plan", {
        "documents": _find_docs(docs, "document"), "budgets": bundle["periods"], "created": doc,
    })
    if plan["error"]:
        raise ValidationError(plan["error"])
    if plan["next"]:
        principal.require("pulse:write")
    view = worker.call("budget.period", {
        "period": doc,
        "periods": bundle["periods"],
        "settings": bundle["settings"],
        "template": bundle["template"],
        "today": today_iso(),
    })
    result, version_id = write_doc_with_version(
        conn, couch, principal,
        doc_id=period_id,
        operation="budget.period.create",
        target=period_id,
        before_doc=None,
        after_doc=doc,
        create=True,
    )
    pulse_ids = []
    for pulse in plan["next"]:
        pulse_id = str(uuid.uuid4())
        write_doc_with_version(
            conn, couch, principal, doc_id=pulse_id, operation="pulse.period.create", target=pulse_id,
            before_doc=None, after_doc={**pulse, "_id": pulse_id, "type": "document",
                                       "created_at": now, "updated_at": now}, create=True,
        )
        pulse_ids.append(pulse_id)
    _audit(conn, principal, "budget.period.create", period_id, {
        "label": label, "date": parsed_date.isoformat(), "from_period_id": from_period_id, "new_rev": result["rev"],
    })
    view["period"]["rev"] = result["rev"]
    return {
        "pulse_ids": pulse_ids,
        "created": True,
        "document_id": period_id,
        "new_rev": result["rev"],
        "version_id": version_id,
        "read_at": now_iso(),
        "source": SOURCE_INFO,
        **view,
    }


def _leaf_ids(categories: list[dict]) -> set[str]:
    ids: set[str] = set()
    for category in categories:
        children = category.get("children") or []
        if children:
            for child in children:
                ids.add(child.get("id"))
        else:
            ids.add(category.get("id"))
    return {item for item in ids if item}


def set_allocations(
    conn, couch: CouchDBClient, worker: CoreWorker, principal: Principal,
    period_id: str, *, income_id: str, allocations: dict,
    expected_rev: str | None, mode: str = "merge", dry_run: bool = False,
) -> dict:
    principal.require("budget:write")
    if mode not in {"merge", "replace"}:
        raise ValidationError("mode должен быть merge или replace")
    if not isinstance(allocations, dict):
        raise ValidationError("allocations должен быть объектом")
    normalized = {str(key): _finite_number(value, f"allocations.{key}") for key, value in allocations.items()}
    docs = couch.get_all_docs(principal.db_name)
    bundle = _budget_docs(docs)
    period = next((item for item in bundle["periods"] if item.get("_id") == period_id), None)
    if not period:
        raise NotFoundError("Период бюджета не найден", {"period_id": period_id})
    _require_expected_rev(expected_rev, period, period_id)
    income = next((item for item in period.get("incomes", []) if item.get("id") == income_id), None)
    if not income:
        raise NotFoundError("Приход не найден", {"income_id": income_id})
    valid_leaves = _leaf_ids(period.get("categories", []))
    unknown = sorted(key for key in normalized if key not in valid_leaves)
    if unknown:
        raise ValidationError("Распределение ссылается на неизвестную статью", {"unknown_leaf_ids": unknown})
    simulation = worker.call("simulate.budget", {
        "period": period,
        "incomeId": income_id,
        "allocations": normalized,
        "mode": mode,
    })
    before_income = copy.deepcopy(income)
    new_allocations = {**copy.deepcopy(income.get("allocations") or {}), **normalized} if mode == "merge" else {**normalized}
    proposed = copy.deepcopy(period)
    for item in proposed["incomes"]:
        if item["id"] == income_id:
            item["allocations"] = new_allocations
    response = {
        "preview": dry_run,
        "document_id": period_id,
        "expected_rev": expected_rev,
        "new_rev": None,
        "changes": {"income": {
            "id": income_id,
            "before": before_income.get("allocations") or {},
            "after": new_allocations,
        }},
        "simulation": simulation,
        "read_at": now_iso(),
    }
    if dry_run:
        return response
    proposed["updated_at"] = now_iso()
    write_doc = {**proposed, "_id": period_id, "_rev": expected_rev}
    result, version_id = write_doc_with_version(
        conn, couch, principal,
        doc_id=period_id,
        operation="budget.allocations.set",
        target=f"{period_id}/income/{income_id}",
        before_doc=period,
        after_doc=write_doc,
        expected_rev=expected_rev,
    )
    response["new_rev"] = result["rev"]
    response["version_id"] = version_id
    _audit(conn, principal, "budget.allocations.set", f"{period_id}/income/{income_id}", {
        "mode": mode, "allocations": normalized, "new_rev": result["rev"],
    })
    return response


def set_daily_expense(
    conn, couch: CouchDBClient, worker: CoreWorker, principal: Principal,
    pulse_id: str, *, date_value: str, amount: float,
    expected_rev: str | None, dry_run: bool = False,
) -> dict:
    principal.require("pulse:write")
    amount = _finite_number(amount, "amount")
    iso_date = _validate_iso_date(date_value).isoformat() if "T" not in date_value and "-" in date_value else _friendly_to_iso(date_value)
    pulses = _pulse_list(couch, worker, principal)
    pulse = _find_pulse(pulses, pulse_id)
    if pulse["document"]["source"] != "manual":
        raise ValidationError("Период получает расходы из Трат. Ручная запись недоступна.")
    account_id = pulse["document"]["accountId"]
    if any(other["document"]["_id"] != pulse_id
           and other["document"]["accountId"] == account_id
           and _friendly_to_iso(other["document"]["from_date"]) <= iso_date <= _friendly_to_iso(other["document"]["to_date"])
           for other in pulses):
        raise ConflictError("Периоды счёта пересекаются", {"date": iso_date})
    fact_id = f"pulse_fact:{account_id}:{iso_date}"
    facts_doc = next((f for f in pulse["facts"] if f["_id"] == fact_id), None)
    if facts_doc is None:
        if expected_rev:
            raise ConflictError("Документ фактов ещё не создан", {"current_rev": None, "doc_id": None})
    else:
        _require_expected_rev(expected_rev, facts_doc, facts_doc.get("_id", ""))
    start = _friendly_to_iso(pulse["document"].get("from_date", ""))
    end = _friendly_to_iso(pulse["document"].get("to_date", ""))
    if iso_date < start or iso_date > end:
        raise ValidationError("Дата вне окна «Пульса»", {"date": iso_date, "from": start, "to": end})
    before_amount = (facts_doc or {}).get("amount")
    new_doc = {
        "_id": fact_id, "type": "pulse_fact", "accountId": account_id,
        "date": iso_date, "amount": amount, "updated_at": now_iso(),
        **({"_rev": expected_rev} if facts_doc else {}),
    }
    after_facts = [f for f in pulse["facts"] if f["_id"] != fact_id] + [new_doc]
    worker_input = _pulse_input(pulse, iso_date)
    sim = worker.call("simulate.expense", {**worker_input, "amount": amount - (before_amount or 0), "isoDate": iso_date})
    before = worker.call("pulse.view", worker_input)
    after = worker.call("pulse.view", {**worker_input, "facts": after_facts})
    response = {
        "preview": dry_run,
        "document_id": fact_id,
        "pulse_document_id": pulse_id,
        "date": iso_date,
        "expected_rev": expected_rev,
        "new_rev": None,
        "changes": {"daily_fact": {"date": iso_date, "before": before_amount, "after": amount}},
        "before": {
            "plan_for_today": before["current"]["plan"] if before.get("current") else 0,
            "spent_today": before["current"]["spent"] if before.get("current") else 0,
            "remaining_today": before["current"]["remaining"] if before.get("current") else 0,
            "summary": before["summary"],
        },
        "after": {
            "plan_for_today": after["current"]["plan"] if after.get("current") else 0,
            "spent_today": after["current"]["spent"] if after.get("current") else 0,
            "remaining_today": after["current"]["remaining"] if after.get("current") else 0,
            "summary": after["summary"],
        },
        "simulation": sim,
        "read_at": now_iso(),
    }
    if dry_run:
        return response
    result, version_id = write_doc_with_version(
        conn, couch, principal, doc_id=fact_id,
        operation="pulse.daily_fact.set", target=f"{pulse_id}/day/{iso_date}",
        before_doc=facts_doc, after_doc=new_doc, expected_rev=expected_rev,
        create=facts_doc is None,
    )
    response["new_rev"] = result["rev"]
    response["version_id"] = version_id
    _audit(conn, principal, "pulse.daily_fact.set", f"{pulse_id}/day/{iso_date}", {
        "before": before_amount, "after": amount, "new_rev": result["rev"],
    })
    return response


# --- Pulse scenarios, adjustments and simulations ---

def simulate_pulse_service(
    couch: CouchDBClient, worker: CoreWorker, principal: Principal, *,
    pulse_id: str, as_of: str | None = None, mode: str | None = None,
    amount: float | None = None, limit: float | None = None,
    weekend_plan: float | None = None, parts: list | None = None, reserves: list | None = None,
    trial_expense: float | None = None, trial_expense_date: str | None = None,
) -> dict:
    principal.require("pulse:read")
    today = _validate_iso_date(as_of).isoformat() if as_of else today_iso()
    pulse = _find_pulse(_pulse_list(couch, worker, principal), pulse_id)
    before_input = _pulse_input(pulse, today)
    before = worker.call("pulse.view", before_input)
    active = pulse.get("activeScenario") or {}
    scenario: dict[str, Any] = {
        "limit": active.get("limit"),
        "weekendPlan": active.get("weekendPlan"),
        "parts": copy.deepcopy(active.get("parts") or []),
        "reserves": copy.deepcopy(active.get("reserves") or []),
    }
    if parts is None and scenario["parts"]:
        scenario = _adapt_scenario(worker, pulse, scenario)
    if mode is not None:
        if mode not in {"limit", "spend", "leave"}:
            raise ValidationError("mode должен быть limit, spend или leave")
        if amount is None:
            raise ValidationError("Передайте amount для выбранного способа")
        try:
            scenario["limit"] = worker.call("pulse.targetLimit", {
                "mode": mode,
                "amount": _finite_number(amount, "amount"),
                "available": before["summary"]["funds"]["available"],
                "spent": before["summary"]["spentTotal"],
            })
        except CoreError as exc:
            raise ValidationError(exc.message) from exc
    elif limit is not None:
        scenario["limit"] = _finite_number(limit, "limit")
    if weekend_plan is not None:
        scenario["weekendPlan"] = _finite_number(weekend_plan, "weekend_plan")
    if parts is not None:
        scenario["parts"] = parts
    if reserves is not None:
        scenario["reserves"] = reserves
    if parts is not None and scenario.get("limit") is None:
        scenario["limit"] = before["summary"]["funds"]["limit"]
    if parts is None and scenario.get("parts") and scenario.get("limit") is not None:
        # Меняя общий лимит у разделённого сценария, сохраняем границы частей
        # и относим разницу к последней части, чтобы сумма оставалась равной лимиту.
        total = round(sum(float(part.get("limit") or 0) for part in scenario["parts"]), 2)
        if abs(total - float(scenario["limit"])) > 0.005:
            others = round(sum(float(part.get("limit") or 0) for part in scenario["parts"][:-1]), 2)
            last = {**scenario["parts"][-1], "limit": round(float(scenario["limit"]) - others, 2)}
            scenario["parts"] = [*scenario["parts"][:-1], last]
    normalized = _validate_scenario(worker, pulse, scenario)
    after_input = {**before_input, "activeScenario": normalized}
    if trial_expense is not None:
        trial = _finite_number(trial_expense, "trial_expense")
        if trial != 0:
            date_value = _validate_iso_date(trial_expense_date).isoformat() if trial_expense_date else today
            start = _friendly_to_iso(pulse["document"].get("from_date", ""))
            end = _friendly_to_iso(pulse["document"].get("to_date", ""))
            if date_value < start or date_value > end:
                raise ValidationError("Дата пробной покупки вне окна «Пульса»", {"date": date_value})
            after_input["extraFacts"] = {_iso_to_friendly(date_value): trial}
    after = worker.call("pulse.view", after_input)
    return {
        "simulated": True,
        "read_at": now_iso(),
        "source": SOURCE_INFO,
        "pulse_document_id": pulse_id,
        "date": today,
        "scenario": normalized,
        "before": {"summary": before["summary"], "current": before["current"]},
        "after": {"summary": after["summary"], "current": after["current"], "parts": after.get("parts", [])},
    }


def list_pulse_scenarios(
    couch: CouchDBClient, worker: CoreWorker, principal: Principal,
    pulse_id: str, as_of: str | None = None,
) -> dict:
    principal.require("pulse:read")
    today = _validate_iso_date(as_of).isoformat() if as_of else today_iso()
    pulse = _find_pulse(_pulse_list(couch, worker, principal), pulse_id)
    view = worker.call("pulse.view", _pulse_input(pulse, today))
    return {
        "read_at": now_iso(),
        "source": SOURCE_INFO,
        "pulse_document_id": pulse_id,
        "active_scenario_id": (pulse.get("scenarioState") or {}).get("activeId"),
        "scenario_state_rev": _rev(pulse.get("scenarioState")),
        "adjustments": [_serialize_adjustment(doc) for doc in pulse.get("adjustments", [])],
        "scenarios": [_serialize_scenario(doc) for doc in pulse.get("scenarios", [])],
        "summary": view["summary"],
        "current": view["current"],
    }


def save_pulse_scenario(
    conn, couch: CouchDBClient, worker: CoreWorker, principal: Principal,
    pulse_id: str, *, name: str, scenario_id: str | None = None,
    limit: float | None = None, weekend_plan: float | None = None,
    parts: list | None = None, reserves: list | None = None,
    expected_rev: str | None = None, apply: bool = False, dry_run: bool = False,
) -> dict:
    principal.require("pulse:write")
    clean_name = (name or "").strip()
    if not clean_name:
        raise ValidationError("Укажите название сценария")
    pulse = _find_pulse(_pulse_list(couch, worker, principal), pulse_id)
    scenario = {
        "limit": None if limit is None else _finite_number(limit, "limit"),
        "weekendPlan": None if weekend_plan is None else _finite_number(weekend_plan, "weekend_plan"),
        "parts": parts or [],
        "reserves": reserves or [],
    }
    normalized = _validate_scenario(worker, pulse, scenario)
    existing = None
    if scenario_id:
        doc_id_candidate = f"pulse_scenario:{pulse_id}:{scenario_id}"
        existing = next((item for item in pulse.get("scenarios", []) if item.get("_id") == doc_id_candidate), None)
    if existing is not None:
        _require_expected_rev(expected_rev, existing, existing["_id"])
        doc_id = existing["_id"]
    else:
        scenario_id = scenario_id or str(uuid.uuid4())
        doc_id = f"pulse_scenario:{pulse_id}:{scenario_id}"
        if expected_rev:
            raise ConflictError("Документ сценария ещё не создан", {"current_rev": None, "doc_id": doc_id})
    now = now_iso()
    doc = {
        "type": "pulse_scenario",
        "periodId": pulse_id,
        "name": clean_name,
        "limit": normalized.get("limit"),
        "weekendPlan": normalized.get("weekendPlan"),
        "parts": normalized.get("parts", []),
        "reserves": normalized.get("reserves", []),
        "created_at": (existing or {}).get("created_at") or now,
        "updated_at": now,
    }
    response: dict[str, Any] = {
        "preview": dry_run,
        "document_id": doc_id,
        "pulse_document_id": pulse_id,
        "scenario_id": scenario_id,
        "expected_rev": expected_rev,
        "new_rev": None,
        "scenario": _serialize_scenario({**doc, "_id": doc_id}),
        "applied": False,
        "read_at": now_iso(),
    }
    if dry_run:
        return response
    result, version_id = write_doc_with_version(
        conn, couch, principal, doc_id=doc_id, operation="pulse.scenario.save", target=doc_id,
        before_doc=existing, after_doc={**doc, "_id": doc_id},
        expected_rev=expected_rev if existing is not None else None, create=existing is None,
    )
    response["new_rev"] = result["rev"]
    response["version_id"] = version_id
    if apply:
        state = pulse.get("scenarioState")
        state_id = f"pulse_scenario_state:{pulse_id}"
        state_doc = {
            "_id": state_id, "type": "pulse_scenario_state", "periodId": pulse_id, "activeId": scenario_id,
            "created_at": (state or {}).get("created_at") or now, "updated_at": now,
        }
        state_result, state_version = write_doc_with_version(
            conn, couch, principal, doc_id=state_id, operation="pulse.scenario.apply", target=f"{pulse_id}/scenario",
            before_doc=state, after_doc=state_doc, expected_rev=(state or {}).get("_rev"),
            create=state is None,
        )
        response["applied"] = True
        response["active_scenario_id"] = scenario_id
        response["scenario_state_rev"] = state_result["rev"]
        response["scenario_state_version_id"] = state_version
    _audit(conn, principal, "pulse.scenario.save", doc_id, {
        "pulse_id": pulse_id, "scenario_id": scenario_id, "apply": bool(apply), "new_rev": result["rev"],
    })
    return response


def apply_pulse_scenario(
    conn, couch: CouchDBClient, worker: CoreWorker, principal: Principal,
    pulse_id: str, *, active_scenario_id: str | None,
    expected_rev: str | None = None, dry_run: bool = False,
) -> dict:
    principal.require("pulse:write")
    pulse = _find_pulse(_pulse_list(couch, worker, principal), pulse_id)
    state = pulse.get("scenarioState")
    state_id = f"pulse_scenario_state:{pulse_id}"
    if active_scenario_id is not None:
        known = f"pulse_scenario:{pulse_id}:{active_scenario_id}"
        if not any(item.get("_id") == known for item in pulse.get("scenarios", [])):
            raise NotFoundError("Сценарий не найден", {"scenario_id": active_scenario_id})
    if state is not None:
        _require_expected_rev(expected_rev, state, state_id)
    elif expected_rev:
        raise ConflictError("Документ выбора ещё не создан", {"current_rev": None, "doc_id": state_id})
    response: dict[str, Any] = {
        "preview": dry_run,
        "document_id": state_id,
        "pulse_document_id": pulse_id,
        "before_active_scenario_id": (state or {}).get("activeId"),
        "active_scenario_id": active_scenario_id,
        "expected_rev": expected_rev,
        "new_rev": None,
        "changed": bool((state or {}).get("activeId") != active_scenario_id),
        "read_at": now_iso(),
    }
    if state is None and active_scenario_id is None:
        return response
    if dry_run:
        return response
    now = now_iso()
    doc = {
        "_id": state_id, "type": "pulse_scenario_state", "periodId": pulse_id,
        "activeId": active_scenario_id,
        "created_at": (state or {}).get("created_at") or now, "updated_at": now,
    }
    result, version_id = write_doc_with_version(
        conn, couch, principal, doc_id=state_id, operation="pulse.scenario.apply", target=f"{pulse_id}/scenario",
        before_doc=state, after_doc=doc, expected_rev=expected_rev if state is not None else None,
        create=state is None,
    )
    response["new_rev"] = result["rev"]
    response["version_id"] = version_id
    _audit(conn, principal, "pulse.scenario.apply", state_id, {
        "pulse_id": pulse_id, "before": (state or {}).get("activeId"), "after": active_scenario_id,
        "new_rev": result["rev"],
    })
    return response


def set_pulse_adjustment(
    conn, couch: CouchDBClient, worker: CoreWorker, principal: Principal,
    pulse_id: str, *, amount: float, kind: str = "manual",
    adjustment_id: str | None = None, source_period_id: str | None = None,
    note: str = "", expected_rev: str | None = None, dry_run: bool = False,
) -> dict:
    principal.require("pulse:write")
    amount = _finite_number(amount, "amount")
    if kind not in {"manual", "carryover", "reconcile"}:
        raise ValidationError("kind должен быть manual, carryover или reconcile")
    pulses = _pulse_list(couch, worker, principal)
    pulse = _find_pulse(pulses, pulse_id)
    target_doc = pulse["document"]
    if kind == "carryover":
        if not source_period_id:
            raise ValidationError("Для переноса укажите source_period_id")
        if amount <= 0:
            raise ValidationError("Сумма переноса должна быть положительной")
        source = _find_pulse(pulses, source_period_id)
        source_doc = source["document"]
        if source_doc.get("accountId") != target_doc.get("accountId"):
            raise ValidationError("Перенести остаток можно только с того же счёта")
        if _friendly_to_iso(source_doc.get("to_date", "")) >= _friendly_to_iso(target_doc.get("from_date", "")):
            raise ValidationError("Предыдущий период должен закончиться раньше нового")
        adjustment_id = f"carry:{source_period_id}"
    else:
        adjustment_id = adjustment_id or str(uuid.uuid4())
    doc_id = f"pulse_adjustment:{pulse_id}:{adjustment_id}"
    existing = next((item for item in pulse.get("adjustments", []) if item.get("_id") == doc_id), None)
    if existing is not None:
        _require_expected_rev(expected_rev, existing, doc_id)
    elif expected_rev:
        raise ConflictError("Документ поправки ещё не создан", {"current_rev": None, "doc_id": doc_id})
    now = now_iso()
    doc: dict[str, Any] = {
        "_id": doc_id, "type": "pulse_adjustment", "periodId": pulse_id, "amount": amount, "kind": kind,
        "created_at": (existing or {}).get("created_at") or now, "updated_at": now,
    }
    if source_period_id:
        doc["sourcePeriodId"] = source_period_id
    if note.strip():
        doc["note"] = note.strip()
    today = today_iso()
    before = worker.call("pulse.view", _pulse_input(pulse, today))
    others = [item for item in pulse.get("adjustments", []) if item.get("_id") != doc_id]
    after_bundle = {**pulse, "adjustments": [*others, doc]}
    after = worker.call("pulse.view", _pulse_input(after_bundle, today))
    response: dict[str, Any] = {
        "preview": dry_run,
        "document_id": doc_id,
        "pulse_document_id": pulse_id,
        "adjustment_id": adjustment_id,
        "expected_rev": expected_rev,
        "new_rev": None,
        "adjustment": _serialize_adjustment(doc),
        "before": {"summary": before["summary"], "current": before["current"]},
        "after": {"summary": after["summary"], "current": after["current"]},
        "read_at": now_iso(),
    }
    if dry_run:
        return response
    result, version_id = write_doc_with_version(
        conn, couch, principal, doc_id=doc_id, operation="pulse.adjustment.set",
        target=f"{pulse_id}/adjustment/{adjustment_id}", before_doc=existing, after_doc=doc,
        expected_rev=expected_rev if existing is not None else None, create=existing is None,
    )
    response["new_rev"] = result["rev"]
    response["version_id"] = version_id
    _audit(conn, principal, "pulse.adjustment.set", f"{pulse_id}/adjustment/{adjustment_id}", {
        "kind": kind, "amount": amount, "source_period_id": source_period_id, "new_rev": result["rev"],
    })
    return response


# --- Integration tokens and settings ---

def list_integration_tokens(conn, principal: Principal) -> dict:
    rows = conn.execute(
        "SELECT id, name, token_prefix, scopes, created_at, expires_at, revoked_at, last_used_at, actor_type, client_id FROM integration_tokens WHERE user_id = ? ORDER BY created_at DESC",
        (principal.user_id,),
    ).fetchall()
    items = []
    for row in rows:
        data = dict(row)
        data["scopes"] = json.loads(data["scopes"] or "[]")
        items.append(data)
    return {"tokens": items, "allowed_scopes": list(ALL_SCOPES)}


def create_integration_token_service(
    conn, principal: Principal, *, name: str, scopes: list[str], expires_in_days: int | None = None,
) -> dict:
    if principal.actor_type != "session":
        raise ForbiddenError("Управлять интеграциями может только вход в приложение")
    name = (name or "").strip()
    if not name:
        raise ValidationError("Укажите название подключения")
    normalized = normalize_scopes(scopes)
    if not normalized:
        raise ValidationError("Выберите хотя бы одно разрешение")
    raw = create_integration_token()
    token_id = str(uuid.uuid4())
    now = now_iso()
    expires_at = None
    if expires_in_days is not None:
        if expires_in_days <= 0 or expires_in_days > 3650:
            raise ValidationError("Срок действия должен быть от 1 до 3650 дней")
        expires_at = (datetime.now(timezone.utc) + timedelta(days=expires_in_days)).isoformat().replace("+00:00", "Z")
    conn.execute(
        "INSERT INTO integration_tokens(id, user_id, name, token_hash, token_prefix, scopes, created_at, expires_at, actor_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'integration')",
        (token_id, principal.user_id, name, hash_token(raw), raw[:10], json.dumps(normalized), now, expires_at),
    )
    _audit(conn, principal, "integration.token.create", token_id, {"name": name, "scopes": normalized, "expires_at": expires_at})
    return {
        "id": token_id,
        "name": name,
        "token": raw,
        "token_prefix": raw[:10],
        "scopes": normalized,
        "created_at": now,
        "expires_at": expires_at,
    }


def revoke_integration_token(conn, principal: Principal, token_id: str) -> dict:
    if principal.actor_type != "session":
        raise ForbiddenError("Управлять интеграциями может только вход в приложение")
    row = conn.execute("SELECT * FROM integration_tokens WHERE id = ? AND user_id = ?", (token_id, principal.user_id)).fetchone()
    if not row:
        raise NotFoundError("Подключение не найдено")
    if row["revoked_at"] is None:
        conn.execute("UPDATE integration_tokens SET revoked_at = ? WHERE id = ?", (now_iso(), token_id))
        _audit(conn, principal, "integration.token.revoke", token_id, {"name": row["name"]})
    return {"revoked": True, "id": token_id}


def integration_info(principal: Principal) -> dict:
    return {
        "user": {"email": principal.email, "name": principal.name},
        "mcp_endpoint": "/mcp",
        "api_endpoint": f"{settings.api_path}",
        "openapi_url": f"{settings.api_path}/openapi.json",
        "oauth_authorization_server": "/.well-known/oauth-authorization-server",
        "oauth_protected_resource": "/.well-known/oauth-protected-resource",
        "read_scopes": ["budget:read", "savings:read", "pulse:read"],
        "allowed_scopes": list(ALL_SCOPES),
    }
