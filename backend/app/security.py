from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import sqlite3
from dataclasses import dataclass, field

from app.db import now_iso
from app.errors import ApiError, AuthError, ForbiddenError

ALL_SCOPES: tuple[str, ...] = (
    "budget:read",
    "budget:write",
    "savings:read",
    "savings:write",
    "pulse:read",
    "pulse:write",
)
READ_SCOPES: tuple[str, ...] = ("budget:read", "savings:read", "pulse:read")


def hash_password(password: str, iterations: int = 1_000_000) -> str:
    salt = secrets.token_urlsafe(16)[:22]
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), iterations)
    encoded = base64.b64encode(digest).decode("ascii")
    return f"pbkdf2_sha256${iterations}${salt}${encoded}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algorithm, iterations_raw, salt, encoded = stored.split("$", 3)
    except ValueError:
        return False
    if algorithm != "pbkdf2_sha256":
        return False
    try:
        iterations = int(iterations_raw)
    except ValueError:
        return False
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), iterations)
    actual = base64.b64encode(digest).decode("ascii")
    return hmac.compare_digest(actual, encoded)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_auth_token() -> str:
    return secrets.token_hex(20)


def create_integration_token(prefix: str = "dw_") -> str:
    return prefix + secrets.token_urlsafe(32)


def normalize_scopes(scopes: list[str] | tuple[str, ...]) -> list[str]:
    result: list[str] = []
    for scope in scopes:
        if scope not in ALL_SCOPES:
            raise ApiError(422, "validation_error", f"Неизвестное разрешение: {scope}", {"allowed_scopes": list(ALL_SCOPES)})
        if scope not in result:
            result.append(scope)
    for scope in list(result):
        if scope.endswith(":write"):
            read = scope[:-6] + ":read"
            if read in ALL_SCOPES and read not in result:
                result.append(read)
    order = {name: index for index, name in enumerate(ALL_SCOPES)}
    return sorted(result, key=lambda item: order.get(item, 99))


@dataclass
class Principal:
    user_id: int
    email: str
    name: str
    username: str
    db_name: str
    db_password: str
    is_active: bool
    is_superuser: bool
    actor_type: str = "session"
    actor_id: str | None = None
    token_hash: str | None = None
    client_id: str | None = None
    scopes: set[str] = field(default_factory=set)
    token_row: dict | None = None

    def can(self, scope: str) -> bool:
        if not self.is_active:
            return False
        if self.actor_type == "session":
            return True
        if scope in self.scopes:
            return True
        if scope.endswith(":read"):
            write = scope[:-4] + "write"
            return write in self.scopes
        return False

    def require(self, scope: str) -> None:
        if not self.can(scope):
            raise ForbiddenError(f"Недостаточно прав для {scope}", {"required_scope": scope, "scopes": sorted(self.scopes)})

    @property
    def public_scopes(self) -> list[str]:
        if self.actor_type == "session":
            return list(ALL_SCOPES)
        return [scope for scope in ALL_SCOPES if scope in self.scopes]

    @property
    def is_admin_session(self) -> bool:
        """Administrative operations require an active browser session, not a token/OAuth."""
        return self.is_active and self.is_superuser and self.actor_type == "session"


def couchdb_db_name(username: str) -> str:
    return "userdb-" + username.encode("utf-8").hex()


def user_from_row(row: sqlite3.Row) -> dict:
    data = dict(row)
    data["db_name"] = couchdb_db_name(data["username"])
    return data


def find_user_by_token(conn: sqlite3.Connection, raw_token: str) -> Principal | None:
    token_hash = hash_token(raw_token)
    session = conn.execute(
        "SELECT t.token_hash, u.* FROM auth_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND u.is_active = 1",
        (token_hash,),
    ).fetchone()
    if session:
        data = user_from_row(session)
        return Principal(
            user_id=data["id"], email=data["email"], name=data["name"], username=data["username"],
            db_name=data["db_name"], db_password=data["db_password"], is_active=bool(data["is_active"]),
            is_superuser=bool(data["is_superuser"]), actor_type="session", actor_id=f"session:{data['id']}",
            token_hash=token_hash, scopes=set(ALL_SCOPES),
        )

    row = conn.execute(
        "SELECT * FROM integration_tokens WHERE token_hash = ? AND revoked_at IS NULL",
        (token_hash,),
    ).fetchone()
    if not row:
        return None
    token = dict(row)
    if token["expires_at"] and token["expires_at"] <= now_iso():
        return None
    user = conn.execute("SELECT * FROM users WHERE id = ? AND is_active = 1", (token["user_id"],)).fetchone()
    if not user:
        return None
    data = user_from_row(user)
    scopes = set(json.loads(token["scopes"] or "[]"))
    return Principal(
        user_id=data["id"], email=data["email"], name=data["name"], username=data["username"],
        db_name=data["db_name"], db_password=data["db_password"], is_active=bool(data["is_active"]),
        is_superuser=bool(data["is_superuser"]), actor_type=token["actor_type"], actor_id=token["id"],
        token_hash=token_hash, client_id=token["client_id"], scopes=scopes, token_row=token,
    )


def parse_authorization(header: str | None) -> str | None:
    if not header:
        return None
    parts = header.split(None, 1)
    if len(parts) != 2:
        return None
    scheme, value = parts[0].lower(), parts[1].strip()
    if scheme not in {"token", "bearer"} or not value:
        return None
    return value


def create_session_token(conn: sqlite3.Connection, user_id: int) -> str:
    raw = create_auth_token()
    now = now_iso()
    conn.execute(
        "INSERT INTO auth_tokens(token_hash, user_id, created_at) VALUES (?, ?, ?)",
        (hash_token(raw), user_id, now),
    )
    return raw
