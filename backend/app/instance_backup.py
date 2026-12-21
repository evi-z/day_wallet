from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import os
import re
import shutil
import sqlite3
import sys
import tarfile
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path

from app.backup_storage import (
    PermanentBackupError,
    decrypt_bytes,
    encrypt_bytes,
    generate_backup_key,
    parse_backup_key,
)
from app.couchdb import CouchDBClient

INSTANCE_FORMAT = "day-wallet-instance-backup"
INSTANCE_VERSION = 1
EXCLUDED_COUCH_DBS = {"_replicator", "_global_changes"}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _sqlite_backup(db_path: Path) -> bytes:
    if not db_path.exists():
        raise PermanentBackupError(f"База SQLite не найдена: {db_path}", code="sqlite_missing")
    with tempfile.TemporaryDirectory() as tmp:
        target = Path(tmp) / "db.sqlite3"
        source = sqlite3.connect(str(db_path))
        dest = sqlite3.connect(str(target))
        try:
            source.backup(dest)
        finally:
            dest.close()
            source.close()
        return target.read_bytes()


def _read_env_secure(env_file: Path | None) -> dict | None:
    if not env_file or not env_file.exists():
        return None
    lines = env_file.read_text(encoding="utf-8").splitlines()
    filtered = [line for line in lines if not re.match(r"""^\s*(?:export\s+)?["']?BACKEND_BACKUP_KEY["']?\s*=""", line)]
    return {
        "filename": env_file.name,
        "content": "\n".join(filtered) + ("\n" if filtered else ""),
        "backup_key_excluded": True,
    }


def _tar_directory(directory: Path | None) -> bytes | None:
    if not directory or not directory.exists():
        return None
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
        archive.add(directory, arcname=directory.name)
    return buffer.getvalue()


def _extract_tar(data: bytes, target_dir: Path) -> None:
    target_dir.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        for member in archive.getmembers():
            name = Path(member.name)
            if name.is_absolute() or ".." in name.parts:
                raise PermanentBackupError("Архив содержит недопустимый путь", code="unsafe_archive")
        archive.extractall(target_dir, filter="data")


def build_instance_payload(
    *,
    couch: CouchDBClient | None,
    mode: str,
    db_path: Path,
    env_file: Path | None,
    couch_data_dir: Path | None = None,
    snapshot_dir: Path | None = None,
    app_version: str | None = None,
) -> dict:
    if mode not in {"cold", "logical"}:
        raise PermanentBackupError("Режим должен быть cold или logical", code="invalid_mode")
    sqlite_bytes = _sqlite_backup(db_path)
    components: dict = {
        "sqlite": {
            "sha256": _sha256(sqlite_bytes),
            "data_b64": base64.b64encode(sqlite_bytes).decode("ascii"),
        },
        "env": _read_env_secure(env_file),
    }
    if mode == "cold":
        if not couch_data_dir or not couch_data_dir.exists():
            raise PermanentBackupError("Для холодной копии нужен существующий каталог данных CouchDB", code="couch_data_missing")
        couch_tar = _tar_directory(couch_data_dir)
        components["couchdb_files"] = {
            "sha256": _sha256(couch_tar),
            "data_b64": base64.b64encode(couch_tar).decode("ascii"),
        }
    else:
        if couch is None:
            raise PermanentBackupError("Для логической копии нужен доступ к CouchDB", code="couch_missing")
        databases: dict[str, list[dict]] = {}
        for db_name in couch.list_databases():
            if db_name in EXCLUDED_COUCH_DBS:
                continue
            databases[db_name] = couch.dump_database(db_name)
        encoded = json.dumps(databases, ensure_ascii=False, sort_keys=True).encode("utf-8")
        components["couchdb_databases"] = {
            "sha256": _sha256(encoded),
            "databases": databases,
            "database_names": sorted(databases),
        }
    if snapshot_dir and snapshot_dir.exists():
        snap_tar = _tar_directory(snapshot_dir)
        components["snapshots"] = {
            "sha256": _sha256(snap_tar),
            "data_b64": base64.b64encode(snap_tar).decode("ascii"),
        }
    return {
        "format": INSTANCE_FORMAT,
        "format_version": INSTANCE_VERSION,
        "created_at": _now(),
        "mode": mode,
        "app_version": app_version,
        "components": components,
        "notes": {
            "backup_key": "Ключ BACKEND_BACKUP_KEY не входит в архив и хранится отдельно у оператора.",
            "downtime": "Холодная копия требует остановленных CouchDB/backend; логическая — согласованный снимок API при работающем CouchDB.",
        },
    }


def write_instance_archive(payload: dict, output_dir: Path, key: bytes) -> dict:
    output_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    name = f"instance-{stamp}-{uuid.uuid4().hex[:8]}.dwinstance"
    blob = encrypt_bytes(
        json.dumps(payload, ensure_ascii=False, sort_keys=True).encode("utf-8"),
        key,
    )
    final = output_dir / name
    staging = output_dir / f".{name}.{uuid.uuid4().hex}.part"
    with open(staging, "wb") as handle:
        handle.write(blob)
        handle.flush()
        os.fsync(handle.fileno())
    read_back = staging.read_bytes()
    if _sha256(read_back) != _sha256(blob):
        staging.unlink(missing_ok=True)
        raise PermanentBackupError("Проверочное чтение архива экземпляра не совпало", code="readback_mismatch")
    os.chmod(staging, 0o600)
    os.replace(staging, final)
    # Full decrypt validation before reporting success.
    validate_instance_archive(blob, key)
    return {"path": str(final), "name": name, "size": len(blob), "sha256": _sha256(blob)}


def validate_instance_archive(blob: bytes, key: bytes) -> dict:
    try:
        raw = decrypt_bytes(blob, key)
        payload = json.loads(raw.decode("utf-8"))
    except PermanentBackupError:
        raise
    except Exception as exc:
        raise PermanentBackupError("Повреждённый архив экземпляра", code="corrupted_archive") from exc
    if payload.get("format") != INSTANCE_FORMAT or payload.get("format_version") != INSTANCE_VERSION:
        raise PermanentBackupError("Неподдерживаемый формат архива экземпляра", code="invalid_format")
    components = payload.get("components") or {}
    if "sqlite" not in components:
        raise PermanentBackupError("В архиве нет SQLite", code="incomplete_archive")
    sqlite_bytes = base64.b64decode(components["sqlite"]["data_b64"])
    if _sha256(sqlite_bytes) != components["sqlite"]["sha256"]:
        raise PermanentBackupError("Контрольная сумма SQLite в архиве не совпала", code="checksum_mismatch")
    if "couchdb_files" in components:
        tar_bytes = base64.b64decode(components["couchdb_files"]["data_b64"])
        if _sha256(tar_bytes) != components["couchdb_files"]["sha256"]:
            raise PermanentBackupError("Контрольная сумма CouchDB в архиве не совпала", code="checksum_mismatch")
    if "couchdb_databases" in components:
        encoded = json.dumps(
            components["couchdb_databases"]["databases"], ensure_ascii=False, sort_keys=True
        ).encode("utf-8")
        if _sha256(encoded) != components["couchdb_databases"]["sha256"]:
            raise PermanentBackupError("Контрольная сумма документов CouchDB не совпала", code="checksum_mismatch")
    if "snapshots" in components:
        tar_bytes = base64.b64decode(components["snapshots"]["data_b64"])
        if _sha256(tar_bytes) != components["snapshots"]["sha256"]:
            raise PermanentBackupError("Контрольная сумма каталога снимков не совпала", code="checksum_mismatch")
    return payload


def restore_instance_archive(
    blob: bytes,
    key: bytes,
    *,
    target_data_dir: Path,
    target_db_path: Path,
    target_env_file: Path | None = None,
    couch: CouchDBClient | None = None,
    components: set[str] | None = None,
) -> dict:
    payload = validate_instance_archive(blob, key)
    available = payload["components"]
    selected = components or {
        "sqlite", "env",
        *({"couchdb_files"} if "couchdb_files" in available else set()),
        *({"couchdb_databases"} if "couchdb_databases" in available else set()),
        *({"snapshots"} if "snapshots" in available else set()),
    }
    unknown = selected - set(available) - {"env"}
    if unknown:
        raise PermanentBackupError(f"В архиве нет выбранных компонентов: {sorted(unknown)}", code="component_missing")
    result: dict = {"format": payload["format"], "mode": payload["mode"], "restored": []}
    # Validate everything that will be restored before touching target files.
    sqlite_bytes = None
    if "sqlite" in selected:
        sqlite_bytes = base64.b64decode(available["sqlite"]["data_b64"])
        with tempfile.TemporaryDirectory() as tmp:
            probe = Path(tmp) / "probe.sqlite3"
            probe.write_bytes(sqlite_bytes)
            conn = sqlite3.connect(str(probe))
            try:
                check = conn.execute("PRAGMA integrity_check").fetchone()[0]
            finally:
                conn.close()
            if check != "ok":
                raise PermanentBackupError("SQLite в архиве не прошёл integrity_check", code="corrupted_archive")
    if "couchdb_databases" in selected and couch is None:
        raise PermanentBackupError("Для восстановления CouchDB нужен доступ к целевому CouchDB", code="couch_missing")
    target_data_dir.mkdir(parents=True, exist_ok=True)
    if sqlite_bytes is not None:
        target_db_path.parent.mkdir(parents=True, exist_ok=True)
        temp_db = target_db_path.with_name(target_db_path.name + f".restore-{uuid.uuid4().hex}.tmp")
        temp_db.write_bytes(sqlite_bytes)
        temp_db.chmod(0o600)
        if target_db_path.exists():
            backup_path = target_db_path.with_name(target_db_path.name + f".before-restore-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}")
            backup_path.write_bytes(_sqlite_backup(target_db_path))
            backup_path.chmod(0o600)
        # Offline restore only. Old WAL frames must never overlay the restored database.
        for suffix in ("-wal", "-shm", "-journal"):
            Path(str(target_db_path) + suffix).unlink(missing_ok=True)
        os.replace(temp_db, target_db_path)
        result["restored"].append("sqlite")
    if "env" in selected and available.get("env"):
        env_target = target_env_file or (target_data_dir / available["env"]["filename"])
        if env_target.exists():
            shutil.copy2(env_target, env_target.with_name(env_target.name + ".before-restore"))
        env_target.write_text(available["env"]["content"], encoding="utf-8")
        os.chmod(env_target, 0o600)
        result["restored"].append("env")
    if "couchdb_files" in selected:
        tar_bytes = base64.b64decode(available["couchdb_files"]["data_b64"])
        _extract_tar(tar_bytes, target_data_dir)
        result["restored"].append("couchdb_files")
    if "couchdb_databases" in selected:
        restored_counts = {}
        for db_name, docs in available["couchdb_databases"]["databases"].items():
            restored_counts[db_name] = couch.restore_database(db_name, docs)
        result["couchdb_databases"] = restored_counts
        result["restored"].append("couchdb_databases")
    if "snapshots" in selected:
        tar_bytes = base64.b64decode(available["snapshots"]["data_b64"])
        _extract_tar(tar_bytes, target_data_dir)
        result["restored"].append("snapshots")
    return result


def _cli(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Операторское резервное копирование экземпляра Day Wallet")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("keygen", help="Сгенерировать BACKEND_BACKUP_KEY")
    backup_p = sub.add_parser("backup")
    backup_p.add_argument("--mode", choices=["cold", "logical"], required=True)
    backup_p.add_argument("--output", type=Path, required=True)
    backup_p.add_argument("--data-dir", type=Path, required=True)
    backup_p.add_argument("--db", type=Path, required=True)
    backup_p.add_argument("--env-file", type=Path, default=None)
    backup_p.add_argument("--couch-data-dir", type=Path, default=None)
    backup_p.add_argument("--snapshot-dir", type=Path, default=None)
    backup_p.add_argument("--app-version", default=None)
    backup_p.add_argument("--couch-url", default=None)
    backup_p.add_argument("--couch-user", default=None)
    backup_p.add_argument("--couch-password", default=None)
    restore_p = sub.add_parser("restore")
    restore_p.add_argument("--archive", type=Path, required=True)
    restore_p.add_argument("--target-data-dir", type=Path, required=True)
    restore_p.add_argument("--target-db", type=Path, required=True)
    restore_p.add_argument("--target-env-file", type=Path, default=None)
    restore_p.add_argument("--components", default=None, help="Через запятую: sqlite,env,couchdb_files,couchdb_databases,snapshots")
    restore_p.add_argument("--couch-url", default=None)
    restore_p.add_argument("--couch-user", default=None)
    restore_p.add_argument("--couch-password", default=None)
    args = parser.parse_args(argv)

    if args.command == "keygen":
        print(json.dumps({"BACKEND_BACKUP_KEY": generate_backup_key()}))
        return 0
    key = parse_backup_key(os.getenv("BACKEND_BACKUP_KEY"))
    if args.command == "backup":
        couch = None
        if args.mode == "logical":
            if not args.couch_url:
                raise PermanentBackupError("Для logical нужен --couch-url", code="invalid_config")
            couch = CouchDBClient(args.couch_url, args.couch_user, args.couch_password)
        payload = build_instance_payload(
            couch=couch,
            mode=args.mode,
            db_path=args.db,
            env_file=args.env_file,
            couch_data_dir=args.couch_data_dir,
            snapshot_dir=args.snapshot_dir,
            app_version=args.app_version,
        )
        print(json.dumps(write_instance_archive(payload, args.output, key), ensure_ascii=False, indent=2))
        return 0
    couch = None
    if args.couch_url:
        couch = CouchDBClient(args.couch_url, args.couch_user, args.couch_password)
    components = {item.strip() for item in args.components.split(",") if item.strip()} if args.components else None
    result = restore_instance_archive(
        args.archive.read_bytes(), key,
        target_data_dir=args.target_data_dir,
        target_db_path=args.target_db,
        target_env_file=args.target_env_file,
        couch=couch,
        components=components,
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(_cli())
