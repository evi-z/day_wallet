from __future__ import annotations

import argparse
import json
import secrets
import sqlite3
from pathlib import Path

from app.db import db_session, init_db, now_iso
from app.couchdb import CouchDBClient
from app.security import hash_password, hash_token
from app.settings import settings


def _tables(conn: sqlite3.Connection) -> set[str]:
    return {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}


def migrate_django(conn: sqlite3.Connection) -> dict:
    """Copy existing Django users and DRF tokens into the FastAPI schema.

    Idempotent. Does not drop old tables, so a rollback to the previous image stays possible.
    """
    tables = _tables(conn)
    result = {"users_migrated": 0, "tokens_migrated": 0, "skipped_users": 0}
    if "day_wallet_appuser" not in tables:
        return result
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY)")
        if conn.execute("SELECT 1 FROM schema_migrations WHERE name = 'django_auth'").fetchone():
            return result
        _copy_django_auth(conn, tables, result)
        conn.execute("INSERT INTO schema_migrations VALUES ('django_auth')")
    return result


def _copy_django_auth(conn, tables, result):
    id_map: dict[int, int] = {}
    rows = conn.execute("SELECT * FROM day_wallet_appuser").fetchall()
    for row in rows:
        data = dict(row)
        email = data["email"]
        existing = conn.execute("SELECT id, email, username, db_password FROM users WHERE lower(email) = lower(?) OR username = ?", (email, data["username"])).fetchone()
        if existing:
            if (existing["email"], existing["username"], existing["db_password"]) != (email, data["username"], data["db_password"]):
                raise ValueError("Неоднозначное соответствие аккаунтов при миграции Django")
            # A previous installation already handled this account and its tokens.

            result["skipped_users"] += 1
            continue
        cursor = conn.execute(
            "INSERT INTO users(email, username, name, password_hash, db_password, is_active, is_superuser, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                email,
                data["username"],
                data.get("first_name") or "",
                data["password"],
                data["db_password"],
                int(data.get("is_active", 1)),
                int(data.get("is_superuser", 0)),
                data.get("date_joined") or now_iso(),
            ),
        )
        id_map[data["id"]] = cursor.lastrowid
        result["users_migrated"] += 1
    if "authtoken_token" in tables:
        for token in conn.execute("SELECT key, user_id, created FROM authtoken_token").fetchall():
            mapped = id_map.get(token["user_id"])
            if not mapped:
                continue
            token_hash = hash_token(token["key"])
            if conn.execute("SELECT 1 FROM auth_tokens WHERE token_hash = ?", (token_hash,)).fetchone():
                continue
            conn.execute(
                "INSERT INTO auth_tokens(token_hash, user_id, created_at) VALUES (?, ?, ?)",
                (token_hash, mapped, token["created"] or now_iso()),
            )
            result["tokens_migrated"] += 1


def ensure_superuser(conn: sqlite3.Connection, couch=None) -> dict | None:
    username = settings.superuser_username.strip()
    password = settings.superuser_password
    if not username or not password:
        return None
    existing = conn.execute("SELECT * FROM users WHERE email = ? OR username = ?", (username, username)).fetchone()
    couch = couch or CouchDBClient()
    if username == settings.couchdb_admin_user:
        raise ValueError("Используйте разные логины для администратора Day Wallet и администратора CouchDB")
    if existing:
        if not existing["is_superuser"] or existing["username"] != username:
            raise ValueError("Логин администратора Day Wallet уже занят")
        if couch.get_couchdb_user(username) is None:
            couch.ensure_couchdb_user(username, existing["db_password"])
        return {"id": existing["id"], "created": False}
    if couch.get_couchdb_user(username) is not None:
        raise ValueError("Логин администратора уже занят в CouchDB")
    db_password = secrets.token_urlsafe(24)
    name = "Администратор" if username == "admin" else username
    cursor = conn.execute(
        "INSERT INTO users(email, username, name, password_hash, db_password, is_active, is_superuser, created_at) VALUES (?, ?, ?, ?, ?, 1, 1, ?)",
        (username, username, name, hash_password(password), db_password, now_iso()),
    )
    user_id = cursor.lastrowid
    # Keep the binding so the next startup can retry with the same password.
    couch.ensure_couchdb_user(username, db_password)
    return {"id": user_id, "created": True}


def run(db_path: Path | None = None) -> dict:
    init_db(db_path)
    with db_session(db_path) as conn:
        summary = migrate_django(conn)
        superuser = ensure_superuser(conn)
        if superuser:
            summary["superuser"] = superuser
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Migrate Day Wallet SQLite storage to FastAPI schema")
    parser.add_argument("--db", type=Path, default=None)
    args = parser.parse_args()
    print(json.dumps(run(args.db), ensure_ascii=False, indent=2))
