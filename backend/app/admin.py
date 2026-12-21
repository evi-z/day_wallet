from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path

from app.db import db_session, init_db, now_iso
from app.settings import settings

# Operator-only administration of the single instance administrator role.
# Deliberately does not touch passwords, names, CouchDB binding or tokens.


def list_admins(conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute(
        "SELECT id, email, username, name, is_active, is_superuser, created_at FROM users "
        "WHERE is_superuser = 1 ORDER BY id"
    ).fetchall()
    return [dict(row) for row in rows]


def _target_user(conn: sqlite3.Connection, user_id: int) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()


def _audit(conn: sqlite3.Connection, action: str, target: str, details: dict) -> None:
    conn.execute(
        "INSERT INTO audit_log(user_id, actor_type, actor_id, action, target, details_json, created_at) "
        "VALUES (?, 'operator', 'cli', ?, ?, ?, ?)",
        (None, action, target, json.dumps(details, ensure_ascii=False), now_iso()),
    )


def preview_grant(conn: sqlite3.Connection, user_id: int, email: str) -> dict:
    row = _target_user(conn, user_id)
    if not row:
        return {"ok": False, "reason": "user_not_found", "user_id": user_id}
    email_clean = (email or "").strip()
    if not email_clean or row["email"].lower() != email_clean.lower():
        return {
            "ok": False,
            "reason": "email_mismatch",
            "user_id": user_id,
            "expected_email": row["email"],
        }
    if not row["is_active"]:
        return {"ok": False, "reason": "user_inactive", "user_id": user_id, "email": row["email"]}
    if row["is_superuser"]:
        return {
            "ok": True,
            "change": "none",
            "user_id": row["id"],
            "email": row["email"],
            "username": row["username"],
            "message": "Аккаунт уже администратор",
        }
    return {
        "ok": True,
        "change": "grant",
        "user_id": row["id"],
        "email": row["email"],
        "username": row["username"],
        "name": row["name"],
        "message": "Будет включена роль администратора; данные, пароль, привязка CouchDB и токены не изменятся",
    }


def grant_admin(conn: sqlite3.Connection, user_id: int, email: str, *, confirm: bool = False) -> dict:
    preview = preview_grant(conn, user_id, email)
    if not preview["ok"]:
        return preview
    if not confirm:
        return {**preview, "applied": False, "confirmation_required": True}
    if preview["change"] == "none":
        return {**preview, "applied": False, "already_admin": True}
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("UPDATE users SET is_superuser = 1 WHERE id = ? AND is_active = 1", (user_id,))
        _audit(conn, "admin.grant", f"user:{user_id}", {
            "email": preview["email"], "username": preview["username"], "operator": "cli",
        })
    return {**preview, "applied": True, "is_superuser": True}


def preview_revoke(conn: sqlite3.Connection, user_id: int, email: str) -> dict:
    row = _target_user(conn, user_id)
    if not row:
        return {"ok": False, "reason": "user_not_found", "user_id": user_id}
    email_clean = (email or "").strip()
    if not email_clean or row["email"].lower() != email_clean.lower():
        return {"ok": False, "reason": "email_mismatch", "user_id": user_id, "expected_email": row["email"]}
    if not row["is_superuser"]:
        return {
            "ok": True,
            "change": "none",
            "user_id": row["id"],
            "email": row["email"],
            "username": row["username"],
            "message": "Аккаунт не администратор",
        }
    active_admins = conn.execute(
        "SELECT COUNT(*) AS n FROM users WHERE is_superuser = 1 AND is_active = 1"
    ).fetchone()["n"]
    if row["is_active"] and active_admins <= 1:
        return {
            "ok": False,
            "reason": "last_active_admin",
            "user_id": row["id"],
            "email": row["email"],
            "message": "Нельзя понизить последнего активного администратора",
        }
    return {
        "ok": True,
        "change": "revoke",
        "user_id": row["id"],
        "email": row["email"],
        "username": row["username"],
        "message": "Роль администратора будет снята; данные, пароль, привязка CouchDB и токены не изменятся",
    }


def revoke_admin(conn: sqlite3.Connection, user_id: int, email: str, *, confirm: bool = False) -> dict:
    preview = preview_revoke(conn, user_id, email)
    if not preview["ok"]:
        return preview
    if not confirm:
        return {**preview, "applied": False, "confirmation_required": True}
    if preview["change"] == "none":
        return {**preview, "applied": False, "already_not_admin": True}
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        active_admins = conn.execute(
            "SELECT COUNT(*) AS n FROM users WHERE is_superuser = 1 AND is_active = 1"
        ).fetchone()["n"]
        if active_admins <= 1:
            return {**preview, "ok": False, "reason": "last_active_admin", "applied": False}
        conn.execute("UPDATE users SET is_superuser = 0 WHERE id = ?", (user_id,))
        _audit(conn, "admin.revoke", f"user:{user_id}", {
            "email": preview["email"], "username": preview["username"], "operator": "cli",
        })
    return {**preview, "applied": True, "is_superuser": False}


def _emit(data: dict) -> None:
    print(json.dumps(data, ensure_ascii=False, indent=2))


def main(argv: list[str] | None = None, *, db_path: Path | None = None) -> int:
    parser = argparse.ArgumentParser(description="Операторское управление ролью администратора Day Wallet")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("list-admins", help="Показать действующих администраторов")

    for name in ("preview-grant", "grant", "preview-revoke", "revoke"):
        p = sub.add_parser(name)
        p.add_argument("--id", type=int, required=True, dest="user_id")
        p.add_argument("--email", required=True)
        if name in ("grant", "revoke"):
            p.add_argument("--confirm", action="store_true")

    args = parser.parse_args(argv)
    init_db(db_path)
    with db_session(db_path) as conn:
        if args.command == "list-admins":
            _emit({"admins": list_admins(conn)})
            return 0
        if args.command == "preview-grant":
            result = preview_grant(conn, args.user_id, args.email)
        elif args.command == "grant":
            result = grant_admin(conn, args.user_id, args.email, confirm=args.confirm)
        elif args.command == "preview-revoke":
            result = preview_revoke(conn, args.user_id, args.email)
        else:
            result = revoke_admin(conn, args.user_id, args.email, confirm=args.confirm)
        _emit(result)
        return 0 if result.get("ok") else 2


if __name__ == "__main__":
    sys.exit(main())
