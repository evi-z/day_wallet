#!/usr/bin/env python3
"""Load synthetic demo documents into a Day Wallet account.

Usage (inside backend container or venv):
    cd backend && uv run python ../scripts/seed_demo.py --email demo@example.com --password demo1234
"""
from __future__ import annotations

import argparse
import json
import secrets
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.couchdb import CouchDBClient
from app.db import db_session, init_db, now_iso
from app.migrate import migrate_django
from app.security import couchdb_db_name, hash_password
from app.settings import settings


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed synthetic Day Wallet demo")
    parser.add_argument("--email", default="demo@example.com")
    parser.add_argument("--password", default="demo1234")
    parser.add_argument("--name", default="Demo User")
    parser.add_argument("--spending-only", action="store_true",
                        help="Загрузить только синтетические документы раздела «Траты»")
    args = parser.parse_args()

    init_db()
    couch = CouchDBClient()
    with db_session() as conn:
        migrate_django(conn)
        user = conn.execute("SELECT * FROM users WHERE lower(email) = lower(?)", (args.email,)).fetchone()
        if not user:
            db_password = secrets.token_urlsafe(24)
            conn.execute(
                "INSERT INTO users(email, username, name, password_hash, db_password, is_active, is_superuser, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?)",
                (args.email, args.email, args.name, hash_password(args.password), db_password, now_iso()),
            )
            db_password_to_use = db_password
        else:
            db_password_to_use = user["db_password"]
        if couch.get_couchdb_user(args.email) is None:
            couch.ensure_couchdb_user(args.email, db_password_to_use)
        couch.wait_for_user_db(args.email, db_password_to_use)
        db_name = couchdb_db_name(args.email)
        payload = json.loads((ROOT / "demo" / "synthetic_data.json").read_text(encoding="utf-8"))
        docs = payload["docs"]
        if args.spending_only:
            docs = [doc for doc in docs if doc.get("type") == "expense_accounts" or str(doc.get("type", "")).startswith("spending_")]
        for doc in docs:
            existing = couch.get_doc(db_name, doc["_id"])
            if existing:
                doc = {**doc, "_rev": existing["_rev"]}
            couch.put_doc(db_name, doc)
    print(f"Демо-данные загружены: {len(docs)} документов в {args.email} ({db_name})")


if __name__ == "__main__":
    main()
