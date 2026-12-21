from __future__ import annotations

import copy
import hashlib
import json
import uuid
from datetime import datetime, timezone
from typing import Any

from app.couchdb import CouchDBClient
from app.db import now_iso
from app.errors import ApiError, ConflictError, ForbiddenError, NotFoundError, ValidationError
from app.security import Principal
from app.versions import _diff, write_doc_with_version

SNAPSHOT_FORMAT = "day-wallet-user-snapshot"
SNAPSHOT_VERSION = 1
EXCLUDED_TYPES = {
    "user", "users", "credential", "credentials", "secret", "secrets",
    "token", "integration_token", "auth_token", "login", "session",
}


def _canonical_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str)


def _sha256_text(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _strip_internal(doc: dict) -> dict:
    result = copy.deepcopy(doc)
    result.pop("_revisions", None)
    return result


def _is_excluded(doc: dict) -> bool:
    doc_id = str(doc.get("_id", ""))
    if not doc_id or doc_id.startswith("_"):
        return True
    if doc.get("_deleted") is True:
        return True
    if str(doc.get("type", "")).lower() in EXCLUDED_TYPES:
        return True
    return False


def _revisions_map(docs: list[dict]) -> dict[str, str | None]:
    return {str(doc["_id"]): doc.get("_rev") for doc in docs}


def _documents_checksum(docs: list[dict]) -> str:
    return _sha256_text(_canonical_json(docs))


def build_user_snapshot(
    couch: CouchDBClient,
    principal: Principal,
    *,
    max_attempts: int = 3,
    now: str | None = None,
) -> dict:
    """Build a consistent snapshot of one user's synced documents.

    Reads are repeated and compared by revisions. If data keeps changing during
    the read, no snapshot is produced (it is never silently marked complete).
    """
    last_error: Exception | None = None
    for _attempt in range(max(1, max_attempts)):
        try:
            first = couch.get_all_docs(principal.db_name, include_conflicts=True, attachments=True)
            second = couch.get_all_docs(principal.db_name, include_conflicts=True, attachments=True)
        except Exception as exc:
            last_error = exc
            continue
        if _revisions_map(first) != _revisions_map(second):
            continue
        docs = []
        conflicts = []
        for raw in second:
            if _is_excluded(raw):
                continue
            doc = _strip_internal(raw)
            conflict_revs = doc.pop("_conflicts", None)
            if conflict_revs:
                conflict_bodies = []
                for rev in conflict_revs:
                    body = None
                    getter = getattr(couch, "get_doc_revision", None)
                    if callable(getter):
                        try:
                            body = getter(principal.db_name, doc["_id"], rev)
                        except Exception:
                            body = None
                    conflict_bodies.append({"rev": rev, "document": body})
                conflicts.append({"document_id": doc["_id"], "revisions": conflict_bodies})
            docs.append(doc)
        docs.sort(key=lambda item: item["_id"])
        revisions = _revisions_map(docs)
        created = now or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        snapshot = {
            "format": SNAPSHOT_FORMAT,
            "format_version": SNAPSHOT_VERSION,
            "created_at": created,
            "user": {"id": principal.user_id, "email": principal.email},
            "basis": {
                "type": "couchdb_revisions",
                "revisions": revisions,
                "reads_compared": 2,
            },
            "consistency": {"verified": True, "attempts": _attempt + 1},
            "documents": docs,
            "conflicts": conflicts,
            "document_count": len(docs),
            "checksums": {
                "algorithm": "sha256",
                "documents_sha256": _documents_checksum(docs),
                "document_sha256": {doc["_id"]: _sha256_text(_canonical_json(doc)) for doc in docs},
            },
        }
        return snapshot
    if last_error:
        raise ApiError(502, "couchdb_error", f"Не удалось прочитать данные для снимка: {last_error}")
    raise ApiError(
        409,
        "snapshot_inconsistent",
        "Данные изменяются во время чтения снимка; повторите попытку",
    )


def validate_snapshot(data: Any, *, allow_legacy: bool = True) -> dict:
    if not isinstance(data, dict):
        raise ValidationError("Снимок должен быть JSON-объектом")
    if data.get("format") == SNAPSHOT_FORMAT:
        if data.get("format_version") != SNAPSHOT_VERSION:
            raise ValidationError("Неподдерживаемая версия формата снимка", {
                "format_version": data.get("format_version"),
            })
        docs = data.get("documents")
        if not isinstance(docs, list):
            raise ValidationError("В снимке отсутствует список документов")
        checksums = data.get("checksums") or {}
        if checksums.get("algorithm") != "sha256" or not checksums.get("documents_sha256"):
            raise ValidationError("В снимке отсутствует контрольная сумма")
        seen = set()
        clean_docs = []
        for raw in docs:
            if not isinstance(raw, dict) or not isinstance(raw.get("_id"), str) or not raw["_id"]:
                raise ValidationError("Документ снимка должен иметь строковый _id")
            doc = _strip_internal(raw)
            if _is_excluded(doc):
                raise ValidationError("Снимок содержит служебный или исключённый документ", {"document_id": doc["_id"]})
            if doc["_id"] in seen:
                raise ValidationError("В снимке повторяется идентификатор документа", {"document_id": doc["_id"]})
            seen.add(doc["_id"])
            clean_docs.append(doc)
        clean_docs.sort(key=lambda item: item["_id"])
        actual = _documents_checksum(clean_docs)
        if actual != checksums["documents_sha256"]:
            raise ValidationError("Контрольная сумма снимка не совпадает", {
                "expected": checksums["documents_sha256"], "actual": actual,
            })
        normalized = copy.deepcopy(data)
        normalized["documents"] = clean_docs
        normalized["document_count"] = len(clean_docs)
        normalized["checksums"]["document_sha256"] = {
            doc["_id"]: _sha256_text(_canonical_json(doc)) for doc in clean_docs
        }
        normalized["source"] = data.get("source") or "snapshot"
        return normalized
    if allow_legacy and isinstance(data.get("docs"), list):
        raw_docs = data["docs"]
        seen = set()
        clean_docs = []
        skipped = 0
        for raw in raw_docs:
            if not isinstance(raw, dict) or not isinstance(raw.get("_id"), str) or not raw["_id"]:
                raise ValidationError("Документ старого экспорта должен иметь строковый _id")
            doc = _strip_internal(raw)
            if _is_excluded(doc):
                skipped += 1
                continue
            if doc["_id"] in seen:
                raise ValidationError("В экспорте повторяется идентификатор документа", {"document_id": doc["_id"]})
            seen.add(doc["_id"])
            clean_docs.append(doc)
        if not clean_docs:
            raise ValidationError("В файле нет документов Day Wallet")
        clean_docs.sort(key=lambda item: item["_id"])
        revisions = {doc["_id"]: doc.get("_rev") for doc in clean_docs}
        normalized = {
            "format": SNAPSHOT_FORMAT,
            "format_version": SNAPSHOT_VERSION,
            "created_at": now_iso(),
            "user": None,
            "basis": {"type": "legacy_export", "revisions": revisions, "skipped_service_docs": skipped},
            "consistency": {"verified": False, "reason": "legacy_export_without_consistency_proof"},
            "documents": clean_docs,
            "conflicts": [],
            "document_count": len(clean_docs),
            "checksums": {
                "algorithm": "sha256",
                "documents_sha256": _documents_checksum(clean_docs),
                "document_sha256": {doc["_id"]: _sha256_text(_canonical_json(doc)) for doc in clean_docs},
            },
            "source": "legacy_export",
        }
        return normalized
    raise ValidationError("Неизвестный формат файла: ожидается снимок Day Wallet или старый экспорт docs")


def snapshot_checksum(snapshot: dict) -> str:
    return snapshot["checksums"]["documents_sha256"]


def preview_snapshot_restore(
    couch: CouchDBClient,
    principal: Principal,
    snapshot: dict,
) -> dict:
    snapshot = validate_snapshot(snapshot)
    snapshot_user = snapshot.get("user") if isinstance(snapshot.get("user"), dict) else None
    if snapshot_user and snapshot_user.get("id") is not None and snapshot_user.get("id") != principal.user_id:
        raise ForbiddenError("Снимок принадлежит другому пользователю", {"snapshot_user_id": snapshot_user.get("id")})
    current_docs = [doc for doc in couch.get_all_docs(principal.db_name) if not _is_excluded(doc)]
    current = {doc["_id"]: doc for doc in current_docs}
    snapshot_docs = {doc["_id"]: doc for doc in snapshot["documents"]}
    items = []
    summary = {"changed": 0, "missing_in_current": 0, "unchanged": 0, "newer_local": 0}
    for doc_id in sorted(snapshot_docs):
        target = snapshot_docs[doc_id]
        existing = current.get(doc_id)
        if existing is None:
            summary["missing_in_current"] += 1
            items.append({
                "document_id": doc_id,
                "status": "missing_in_current",
                "restore_default": True,
                "current_rev": None,
                "snapshot_rev": target.get("_rev"),
                "changes": [],
            })
            continue
        changes = _diff(existing, target)
        if not changes:
            summary["unchanged"] += 1
            items.append({
                "document_id": doc_id,
                "status": "unchanged",
                "restore_default": False,
                "current_rev": existing.get("_rev"),
                "snapshot_rev": target.get("_rev"),
                "changes": [],
            })
        else:
            summary["changed"] += 1
            items.append({
                "document_id": doc_id,
                "status": "changed",
                "restore_default": True,
                "current_rev": existing.get("_rev"),
                "snapshot_rev": target.get("_rev"),
                "changes": changes,
            })
    for doc_id in sorted(set(current) - set(snapshot_docs)):
        summary["newer_local"] += 1
        items.append({
            "document_id": doc_id,
            "status": "newer_local",
            "restore_default": False,
            "current_rev": current[doc_id].get("_rev"),
            "snapshot_rev": None,
            "changes": [],
            "action": "keep",
        })
    return {
        "preview": True,
        "snapshot_checksum": snapshot_checksum(snapshot),
        "snapshot_created_at": snapshot.get("created_at"),
        "source": snapshot.get("source"),
        "consistency": snapshot.get("consistency"),
        "conflicts_in_snapshot": snapshot.get("conflicts", []),
        "summary": summary,
        "documents": items,
        "default_document_ids": [item["document_id"] for item in items if item["restore_default"]],
    }


def _record_restore(conn, principal: Principal, kind: str, checksum: str, status: str, progress: dict) -> str:
    restore_id = str(uuid.uuid4())
    now = now_iso()
    conn.execute(
        "INSERT INTO restore_operations(id, user_id, kind, source_checksum, status, progress_json, created_at, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (restore_id, principal.user_id, kind, checksum, status, json.dumps(progress, ensure_ascii=False), now, now),
    )
    return restore_id


def _update_restore(conn, restore_id: str, status: str, progress: dict) -> None:
    conn.execute(
        "UPDATE restore_operations SET status = ?, progress_json = ?, updated_at = ? WHERE id = ?",
        (status, json.dumps(progress, ensure_ascii=False), now_iso(), restore_id),
    )


def apply_snapshot_restore(
    conn,
    couch: CouchDBClient,
    principal: Principal,
    snapshot: dict,
    *,
    expected_revisions: dict[str, str | None] | None = None,
    document_ids: list[str] | None = None,
    dry_run: bool = False,
) -> dict:
    snapshot = validate_snapshot(snapshot)
    preview = preview_snapshot_restore(couch, principal, snapshot)
    by_id = {item["document_id"]: item for item in preview["documents"]}
    if document_ids is None:
        selected = list(preview["default_document_ids"])
    else:
        if not isinstance(document_ids, list) or not all(isinstance(item, str) for item in document_ids):
            raise ValidationError("document_ids должен быть списком идентификаторов")
        unknown = [item for item in document_ids if item not in by_id]
        if unknown:
            raise ValidationError("Указаны документы, которых нет в снимке", {"unknown_document_ids": unknown})
        selected = []
        for item in document_ids:
            if item in selected:
                continue
            status = by_id[item]["status"]
            if status == "unchanged":
                continue
            if status == "newer_local":
                raise ValidationError(
                    "Новый локальный документ не удаляется восстановлением снимка",
                    {"document_id": item},
                )
            selected.append(item)
    expected_revisions = expected_revisions or {}
    if dry_run:
        return {
            "preview": True,
            "snapshot_checksum": preview["snapshot_checksum"],
            "selected_document_ids": selected,
            "documents": [by_id[item] for item in selected],
            "newer_local_kept": [
                item["document_id"] for item in preview["documents"] if item["status"] == "newer_local"
            ],
        }
    # The same revisions must be present in both the verified server backup
    # and the write preconditions. A later change still conflicts on PUT.
    checkpoint = {}
    if selected and selected[0] in expected_revisions:
        from app.backup import checkpoint_before_restore
        checkpoint = checkpoint_before_restore(conn, couch, principal)
    progress: dict[str, Any] = {
        "selected": selected,
        "applied": [],
        "conflicts": [],
        "pending": list(selected),
    }
    restore_id = _record_restore(
        conn, principal, "user_snapshot", preview["snapshot_checksum"], "running", progress,
    )
    snapshot_docs = {doc["_id"]: doc for doc in snapshot["documents"]}
    stopped = False
    for doc_id in selected:
        if stopped:
            break
        progress["pending"] = [item for item in progress["pending"] if item != doc_id]
        item = by_id[doc_id]
        current = couch.get_doc(principal.db_name, doc_id)
        current_rev = current.get("_rev") if current else None
        expected_rev = expected_revisions.get(doc_id)
        if doc_id not in expected_revisions:
            conflict = {
                "document_id": doc_id,
                "reason": "expected_revision_not_provided",
                "current_rev": current_rev,
            }
            progress["conflicts"].append(conflict)
            progress["pending"].insert(0, doc_id)
            stopped = True
            _update_restore(conn, restore_id, "partial" if progress["applied"] else "failed", progress)
            break
        if expected_rev != current_rev or checkpoint.get(doc_id) != current_rev:
            conflict = {
                "document_id": doc_id,
                "reason": "current_revision_changed",
                "expected_rev": expected_rev,
                "current_rev": current_rev,
            }
            progress["conflicts"].append(conflict)
            progress["pending"].insert(0, doc_id)
            stopped = True
            _update_restore(conn, restore_id, "partial" if progress["applied"] else "failed", progress)
            break
        target = copy.deepcopy(snapshot_docs[doc_id])
        target.pop("_rev", None)
        if current is None:
            if expected_rev is not None:
                conflict = {
                    "document_id": doc_id,
                    "reason": "document_was_deleted",
                    "expected_rev": expected_rev,
                    "current_rev": None,
                }
                progress["conflicts"].append(conflict)
                stopped = True
                _update_restore(conn, restore_id, "partial" if progress["applied"] else "failed", progress)
                break
            try:
                result, version_id = write_doc_with_version(
                    conn, couch, principal,
                    doc_id=doc_id,
                    operation="snapshot.restore",
                    target=doc_id,
                    before_doc=None,
                    after_doc=target,
                    create=True,
                )
            except Exception as exc:
                progress["conflicts"].append({
                    "document_id": doc_id, "reason": "write_failed", "error": str(exc),
                })
                progress["pending"].insert(0, doc_id)
                stopped = True
                _update_restore(conn, restore_id, "partial" if progress["applied"] else "failed", progress)
                break
            progress["applied"].append({
                "document_id": doc_id, "action": "create", "new_rev": result["rev"], "version_id": version_id,
            })
        else:
            try:
                result, version_id = write_doc_with_version(
                    conn, couch, principal,
                    doc_id=doc_id,
                    operation="snapshot.restore",
                    target=doc_id,
                    before_doc=current,
                    after_doc={**target, "_rev": expected_rev},
                    expected_rev=expected_rev,
                )
            except Exception as exc:
                progress["conflicts"].append({
                    "document_id": doc_id, "reason": "write_failed", "error": str(exc),
                })
                progress["pending"].insert(0, doc_id)
                stopped = True
                _update_restore(conn, restore_id, "partial" if progress["applied"] else "failed", progress)
                break
            progress["applied"].append({
                "document_id": doc_id, "action": "update", "new_rev": result["rev"], "version_id": version_id,
            })
        _update_restore(conn, restore_id, "running", progress)
    final_status = "succeeded" if not progress["conflicts"] and not progress["pending"] else (
        "partial" if progress["applied"] else "failed"
    )
    _update_restore(conn, restore_id, final_status, progress)
    return {
        "preview": False,
        "restore_id": restore_id,
        "status": final_status,
        "snapshot_checksum": preview["snapshot_checksum"],
        "applied": progress["applied"],
        "conflicts": progress["conflicts"],
        "pending": progress["pending"],
        "newer_local_kept": [
            item["document_id"] for item in preview["documents"] if item["status"] == "newer_local"
        ],
        "progress": progress,
    }


def get_restore_operation(conn, principal: Principal, restore_id: str) -> dict:
    row = conn.execute(
        "SELECT * FROM restore_operations WHERE id = ? AND user_id = ?",
        (restore_id, principal.user_id),
    ).fetchone()
    if not row:
        raise NotFoundError("Операция восстановления не найдена", {"restore_id": restore_id})
    item = dict(row)
    item["progress"] = json.loads(item.pop("progress_json") or "{}")
    return item
