from __future__ import annotations

import copy
import json
import uuid
from contextvars import ContextVar
from typing import Any

from app.couchdb import CouchDBClient
from app.db import now_iso
from app.errors import ApiError, ConflictError, NotFoundError, ValidationError
from app.security import Principal

# The keyed request owns the transaction up to the first external write.
active_request_key: ContextVar[str | None] = ContextVar("active_request_key", default=None)
MISSING = object()
IGNORED_KEYS = {"_rev", "updated_at", "_conflicts"}


def _json_default(value: Any) -> Any:
    if value is MISSING:
        return {"__missing__": True}
    return value


def _is_missing(value: Any) -> bool:
    return value is MISSING or (isinstance(value, dict) and value.get("__missing__") is True)


def _loads(value: str | None) -> Any:
    if value is None:
        return None
    parsed = json.loads(value)
    if _is_missing(parsed):
        return MISSING
    return parsed


def _dumps(value: Any) -> str | None:
    if value is None:
        return None
    return json.dumps(value, ensure_ascii=False, sort_keys=True, default=_json_default)


def _plain(value: Any) -> Any:
    """Convert stored missing marker to a JSON-friendly representation for responses."""
    if value is MISSING:
        return {"__missing__": True}
    return value


def _from_plain(value: Any) -> Any:
    if isinstance(value, dict) and value.get("__missing__") is True:
        return MISSING
    return value


def _list_keyed(items: list) -> bool:
    if not items:
        return False
    ids = []
    for item in items:
        if not isinstance(item, dict):
            return False
        item_id = item.get("id")
        if item_id is None or isinstance(item_id, (dict, list)):
            return False
        ids.append(str(item_id))
    return len(ids) == len(set(ids))


def _diff(before: Any, after: Any, path: list[str] | None = None) -> list[dict]:
    path = path or []
    if before == after:
        return []
    if isinstance(before, dict) and isinstance(after, dict):
        changes: list[dict] = []
        for key in sorted(set(before) | set(after)):
            if key in IGNORED_KEYS:
                continue
            left = before.get(key, MISSING)
            right = after.get(key, MISSING)
            if left is MISSING or right is MISSING:
                if left == right:
                    continue
                changes.append({
                    "path": [*path, str(key)],
                    "before": _plain(left),
                    "after": _plain(right),
                })
            else:
                changes.extend(_diff(left, right, [*path, str(key)]))
        return changes
    if (
        isinstance(before, list)
        and isinstance(after, list)
        and _list_keyed(before)
        and _list_keyed(after)
    ):
        changes = []
        left_by_id = {str(item["id"]): item for item in before}
        right_by_id = {str(item["id"]): item for item in after}
        # Re-adding removed elements by ID would append them, losing their
        # position. Treat removals and reorders as a single guarded change.
        if [key for key in right_by_id if key in left_by_id] != list(left_by_id):
            return [{"path": list(path), "before": before, "after": after}]
        for item_id in sorted(set(left_by_id) | set(right_by_id)):
            token = f"@id:{item_id}"
            left = left_by_id.get(item_id, MISSING)
            right = right_by_id.get(item_id, MISSING)
            if left is MISSING or right is MISSING:
                if left == right:
                    continue
                changes.append({
                    "path": [*path, token],
                    "before": _plain(left),
                    "after": _plain(right),
                })
            else:
                changes.extend(_diff(left, right, [*path, token]))
        return changes
    return [{"path": list(path), "before": _plain(before), "after": _plain(after)}]


def _get_path(doc: Any, path: list[str]) -> Any:
    current = doc
    for token in path:
        if token.startswith("@id:"):
            wanted = token[4:]
            if not isinstance(current, list):
                return MISSING
            current = next((item for item in current if isinstance(item, dict) and str(item.get("id")) == wanted), MISSING)
            if current is MISSING:
                return MISSING
        elif token.startswith("@idx:"):
            index = int(token[5:])
            if not isinstance(current, list) or index >= len(current):
                return MISSING
            current = current[index]
        else:
            if not isinstance(current, dict) or token not in current:
                return MISSING
            current = current[token]
    return current


def _set_path(doc: Any, path: list[str], value: Any) -> None:
    if not path:
        raise ValidationError("Пустой путь изменения")
    parent = doc
    for token in path[:-1]:
        if token.startswith("@id:"):
            wanted = token[4:]
            parent = next(item for item in parent if isinstance(item, dict) and str(item.get("id")) == wanted)
        elif token.startswith("@idx:"):
            parent = parent[int(token[5:])]
        else:
            parent = parent[token]
    last = path[-1]
    if last.startswith("@id:"):
        wanted = last[4:]
        index = next((i for i, item in enumerate(parent) if isinstance(item, dict) and str(item.get("id")) == wanted), None)
        if value is MISSING:
            if index is not None:
                del parent[index]
        elif index is not None:
            parent[index] = copy.deepcopy(value)
        else:
            parent.append(copy.deepcopy(value))
    elif last.startswith("@idx:"):
        index = int(last[5:])
        if value is MISSING:
            if index < len(parent):
                del parent[index]
        elif index < len(parent):
            parent[index] = copy.deepcopy(value)
        else:
            parent.append(copy.deepcopy(value))
    else:
        if value is MISSING:
            parent.pop(last, None)
        else:
            parent[last] = copy.deepcopy(value)


def _content_equal(left: dict | None, right: dict | None) -> bool:
    if left is None or right is None:
        return left is right
    return _diff(left, right) == []


def record_version_before(
    conn,
    principal: Principal,
    *,
    doc_id: str,
    operation: str,
    target: str,
    before_doc: dict | None,
    after_doc: dict | None,
    idempotency_key: str | None = None,
) -> str:
    version_id = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO document_versions(id, user_id, doc_id, operation, target, actor_type, actor_id, actor_label, "
        "before_doc_json, before_rev, after_doc_json, status, idempotency_key, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)",
        (
            version_id,
            principal.user_id,
            doc_id,
            operation,
            target,
            principal.actor_type,
            principal.actor_id,
            principal.email,
            _dumps(before_doc),
            (before_doc or {}).get("_rev"),
            _dumps(after_doc),
            idempotency_key or active_request_key.get(),
            now_iso(),
        ),
    )
    if active_request_key.get():
        # Make the intent and replay reservation durable together before CouchDB.
        conn.commit()
    return version_id


def mark_version_committed(conn, version_id: str, after_rev: str | None) -> None:
    conn.execute(
        "UPDATE document_versions SET status = 'committed', after_rev = ?, committed_at = ? WHERE id = ?",
        (after_rev, now_iso(), version_id),
    )


def mark_version_failed(conn, version_id: str, error: str) -> None:
    conn.execute(
        "UPDATE document_versions SET status = 'failed', error = ? WHERE id = ?",
        (error[:500], version_id),
    )


def write_doc_with_version(
    conn,
    couch: CouchDBClient,
    principal: Principal,
    *,
    doc_id: str,
    operation: str,
    target: str,
    before_doc: dict | None,
    after_doc: dict,
    expected_rev: str | None = None,
    create: bool = False,
    idempotency_key: str | None = None,
) -> tuple[dict, str]:
    """Persist the original version before any protected API/MCP write.

    If the version cannot be stored, the write is refused. If the CouchDB write
    fails, the version is marked failed. A crash between both leaves a pending
    record that reconcile_pending_versions() can resolve from the stored intent.
    """
    version_id = record_version_before(
        conn,
        principal,
        doc_id=doc_id,
        operation=operation,
        target=target,
        before_doc=before_doc,
        after_doc=after_doc,
        idempotency_key=idempotency_key,
    )
    try:
        if create:
            result = couch.create_doc(principal.db_name, after_doc)
        else:
            payload = {**copy.deepcopy(after_doc), "_id": doc_id, "_rev": expected_rev}
            result = couch.put_doc(principal.db_name, payload, expected_rev=expected_rev)
    except ConflictError as exc:
        mark_version_failed(conn, version_id, str(exc))
        raise
    mark_version_committed(conn, version_id, result.get("rev"))
    return result, version_id


def reconcile_pending_versions(conn, couch: CouchDBClient, *, user_id: int | None = None) -> dict:
    """Resolve versions left pending by a crash between SQLite and CouchDB."""
    query = "SELECT * FROM document_versions WHERE status = 'pending'"
    params: list[Any] = []
    if user_id is not None:
        query += " AND user_id = ?"
        params.append(user_id)
    rows = conn.execute(query, params).fetchall()
    resolved = {"committed": 0, "failed": 0, "unknown": 0}
    for row in rows:
        user = conn.execute("SELECT username FROM users WHERE id = ?", (row["user_id"],)).fetchone()
        if not user:
            continue
        db_name = "userdb-" + user["username"].encode("utf-8").hex()
        before_doc = _loads(row["before_doc_json"])
        after_doc = _loads(row["after_doc_json"])
        try:
            current = couch.get_doc(db_name, row["doc_id"])
        except Exception:
            continue
        if current is None:
            if before_doc is None:
                mark_version_failed(conn, row["id"], "crash before create reached CouchDB")
                resolved["failed"] += 1
            elif current is None and row["before_rev"] is not None:
                # Deleted later or creation not applied; unresolved without more evidence.
                conn.execute(
                    "UPDATE document_versions SET status = 'unknown', error = ? WHERE id = ?",
                    ("document missing during reconciliation", row["id"]),
                )
                resolved["unknown"] += 1
            continue
        if row["before_rev"] is not None and current.get("_rev") == row["before_rev"]:
            mark_version_failed(conn, row["id"], "crash before update reached CouchDB")
            resolved["failed"] += 1
        elif _content_equal(current, after_doc):
            mark_version_committed(conn, row["id"], current.get("_rev"))
            resolved["committed"] += 1
        else:
            conn.execute(
                "UPDATE document_versions SET status = 'unknown', error = ? WHERE id = ?",
                ("document changed by another writer during reconciliation", row["id"]),
            )
            resolved["unknown"] += 1
    return resolved


def list_versions(conn, principal: Principal, *, limit: int = 50, doc_id: str | None = None) -> dict:
    query = (
        "SELECT id, doc_id, operation, target, actor_type, actor_label, before_rev, after_rev, status, error, "
        "created_at, committed_at FROM document_versions WHERE user_id = ?"
    )
    params: list[Any] = [principal.user_id]
    if doc_id:
        query += " AND doc_id = ?"
        params.append(doc_id)
    query += " ORDER BY created_at DESC, rowid DESC LIMIT ?"
    params.append(limit)
    items = []
    for row in conn.execute(query, params).fetchall():
        item = dict(row)
        item["summary"] = _operation_summary(item["operation"], item["target"])
        items.append(item)
    return {"items": items}


def _operation_summary(operation: str, target: str) -> str:
    labels = {
        "savings.placement.update": "Изменение размещения",
        "savings.holding.set": "Изменение суммы размещения",
        "savings.adjustment.set": "Корректировка сбережений",
        "budget.period.create": "Создание периода",
        "budget.allocations.set": "Изменение распределений",
        "pulse.daily_fact.set": "Изменение дневного факта",
        "version.rollback": "Откат изменения",
        "version.rollback.delete": "Откат создания",
        "snapshot.restore": "Восстановление из снимка",
    }
    return labels.get(operation, operation)


def _load_version(conn, principal: Principal, version_id: str) -> dict:
    row = conn.execute(
        "SELECT * FROM document_versions WHERE id = ? AND user_id = ?",
        (version_id, principal.user_id),
    ).fetchone()
    if not row:
        raise NotFoundError("Версия изменения не найдена", {"version_id": version_id})
    return dict(row)


def _rollback_plan(version: dict, current: dict | None) -> dict:
    before_doc = _loads(version["before_doc_json"])
    after_doc = _loads(version["after_doc_json"])
    if version["status"] != "committed":
        raise ConflictError("Изменение не было успешно применено; откатывать нечего", {"status": version["status"]})
    if after_doc is None:
        raise ConflictError("Для восстановления удалённого документа используйте снимок")
    if current is None:
        raise ConflictError("Документ отсутствует или уже удалён", {"doc_id": version["doc_id"]})
    if before_doc is None:
        # Version of a creation: safe rollback deletes the document only if it
        # still has the exact content created by that operation.
        if current.get("_rev") == version["after_rev"] and _content_equal(current, after_doc):
            return {
                "action": "delete",
                "can_apply": True,
                "conflicts": [],
                "changes": [{"path": [], "before": _plain(after_doc), "after": {"__missing__": True}}],
                "proposed_doc": None,
                "current_rev": current.get("_rev"),
            }
        return {
            "action": "delete",
            "can_apply": False,
            "conflicts": [{"path": [], "reason": "document_changed_since_creation", "current": current}],
            "changes": [],
            "proposed_doc": None,
            "current_rev": current.get("_rev"),
        }
    changes = _diff(before_doc, after_doc)
    proposed = copy.deepcopy(current)
    conflicts = []
    restore_changes = []
    for change in changes:
        path = change["path"]
        current_value = _get_path(current, path)
        expected_after = change["after"]
        expected_before = change["before"]
        if current_value == _from_plain(expected_after):
            target_value = _from_plain(expected_before)
            _set_path(proposed, path, target_value)
            restore_changes.append({
                "path": path,
                "current": _plain(current_value),
                "restored": expected_before,
            })
        elif current_value == _from_plain(expected_before):
            restore_changes.append({
                "path": path,
                "current": _plain(current_value),
                "restored": expected_before,
                "already": True,
            })
        else:
            conflicts.append({
                "path": path,
                "reason": "field_changed_after_operation",
                "expected_after": expected_after,
                "expected_before": expected_before,
                "current": _plain(current_value),
            })
    can_apply = not conflicts
    return {
        "action": "restore_fields",
        "can_apply": can_apply,
        "conflicts": conflicts,
        "changes": restore_changes,
        "proposed_doc": proposed if can_apply else None,
        "current_rev": current.get("_rev"),
    }


def _checked_rollback_plan(couch: CouchDBClient, principal: Principal, version: dict, current: dict | None) -> dict:
    plan = _rollback_plan(version, current)
    if plan["action"] == "delete" and current and current.get("type") == "budget_period":
        for doc in couch.get_all_docs(principal.db_name):
            if doc.get("type") == "document" and current["_id"] in (
                doc.get("datesId"), (doc.get("allocation") or {}).get("periodId"),
            ):
                plan["can_apply"] = False
                plan["conflicts"].append({"reason": "linked_pulse", "pulse_id": doc["_id"]})
    return plan


def preview_rollback(conn, couch: CouchDBClient, principal: Principal, version_id: str) -> dict:
    version = _load_version(conn, principal, version_id)
    current = couch.get_doc(principal.db_name, version["doc_id"])
    plan = _checked_rollback_plan(couch, principal, version, current)
    return {
        "version_id": version_id,
        "document_id": version["doc_id"],
        "operation": version["operation"],
        "action": plan["action"],
        "can_apply": plan["can_apply"],
        "conflicts": plan["conflicts"],
        "changes": plan["changes"],
        "current_rev": plan["current_rev"],
        "preserves_other_changes": plan["action"] == "restore_fields" and plan["can_apply"],
        "preview": True,
    }


def apply_rollback(
    conn,
    couch: CouchDBClient,
    principal: Principal,
    version_id: str,
    *,
    expected_rev: str | None,
    dry_run: bool = False,
    idempotency_key: str | None = None,
) -> dict:
    version = _load_version(conn, principal, version_id)
    current = couch.get_doc(principal.db_name, version["doc_id"])
    plan = _checked_rollback_plan(couch, principal, version, current)
    if dry_run:
        return {
            "version_id": version_id,
            "document_id": version["doc_id"],
            "preview": True,
            "can_apply": plan["can_apply"],
            "conflicts": plan["conflicts"],
            "changes": plan["changes"],
            "current_rev": plan["current_rev"],
            "new_rev": None,
        }
    if not plan["can_apply"]:
        raise ConflictError(
            "Откат конфликтует с последующими изменениями",
            {"conflicts": plan["conflicts"], "current_rev": plan["current_rev"]},
        )
    if not expected_rev:
        raise ValidationError("Передайте expected_rev текущей ревизии", {"current_rev": plan["current_rev"]})
    if current.get("_rev") != expected_rev:
        raise ConflictError("Документ изменился после предпросмотра", {"current_rev": current.get("_rev")})
    if plan["action"] == "delete":
        version_id_new = record_version_before(
            conn, principal,
            doc_id=version["doc_id"], operation="version.rollback.delete",
            target=version["doc_id"], before_doc=current, after_doc=None,
            idempotency_key=idempotency_key,
        )
        try:
            result = couch.delete_doc(principal.db_name, version["doc_id"], expected_rev)
        except ConflictError as exc:
            mark_version_failed(conn, version_id_new, str(exc))
            raise
        mark_version_committed(conn, version_id_new, result.get("rev"))
        _audit(conn, principal, "version.rollback", version["doc_id"], {
            "source_version_id": version_id, "action": "delete", "new_rev": result.get("rev"),
        })
        return {
            "version_id": version_id,
            "document_id": version["doc_id"],
            "preview": False,
            "can_apply": True,
            "action": "delete",
            "new_rev": result.get("rev"),
            "new_version_id": version_id_new,
        }
    proposed = plan["proposed_doc"]
    result, new_version_id = write_doc_with_version(
        conn, couch, principal,
        doc_id=version["doc_id"],
        operation="version.rollback",
        target=version["doc_id"],
        before_doc=current,
        after_doc=proposed,
        expected_rev=expected_rev,
        idempotency_key=idempotency_key,
    )
    _audit(conn, principal, "version.rollback", version["doc_id"], {
        "source_version_id": version_id, "action": "restore_fields", "new_rev": result.get("rev"),
    })
    return {
        "version_id": version_id,
        "document_id": version["doc_id"],
        "preview": False,
        "can_apply": True,
        "action": "restore_fields",
        "changes": plan["changes"],
        "new_rev": result.get("rev"),
        "new_version_id": new_version_id,
    }


def _audit(conn, principal: Principal, action: str, target: str, details: dict) -> None:
    conn.execute(
        "INSERT INTO audit_log(user_id, actor_type, actor_id, action, target, details_json, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
        (
            principal.user_id, principal.actor_type, principal.actor_id,
            action, target, json.dumps(details, ensure_ascii=False), now_iso(),
        ),
    )
