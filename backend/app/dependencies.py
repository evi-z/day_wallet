from __future__ import annotations

import sqlite3
from typing import Generator

from fastapi import Depends, Header, Request

from app.couchdb import CouchDBClient
from app.core_worker import CoreWorker
from app.db import db_session, now_iso
from app.errors import AuthError
from app.security import Principal, find_user_by_token, parse_authorization
from app.settings import settings


def get_db_path(request: Request):
    return getattr(request.app.state, "db_path", None) or settings.db_path


def get_conn(request: Request) -> Generator[sqlite3.Connection, None, None]:
    with db_session(get_db_path(request)) as conn:
        yield conn


def get_couch(request: Request) -> CouchDBClient:
    return request.app.state.couch


def get_worker(request: Request) -> CoreWorker:
    return request.app.state.worker


def get_principal(
    request: Request,
    authorization: str | None = Header(default=None),
    conn: sqlite3.Connection = Depends(get_conn),
) -> Principal:
    raw = parse_authorization(authorization)
    if not raw:
        raise AuthError("Требуется авторизация")
    principal = find_user_by_token(conn, raw)
    if not principal:
        raise AuthError("Недействительный или отозванный токен")
    if principal.actor_type in {"integration", "oauth"} and principal.token_row:
        conn.execute("UPDATE integration_tokens SET last_used_at = ? WHERE id = ?", (now_iso(), principal.actor_id))
    return principal
