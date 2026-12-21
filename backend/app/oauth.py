from __future__ import annotations

import base64
import hashlib
import html
import json
import re
import secrets
import urllib.parse
from datetime import datetime, timedelta, timezone

from app.db import now_iso
from app.errors import ApiError, ValidationError
from app.security import (
    ALL_SCOPES,
    READ_SCOPES,
    hash_password,
    hash_token,
    normalize_scopes,
    verify_password,
)
from app.settings import settings


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _expires_in(seconds: int) -> str:
    return (datetime.now(timezone.utc) + timedelta(seconds=seconds)).isoformat().replace("+00:00", "Z")


def _is_expired(value: str | None) -> bool:
    if not value:
        return False
    try:
        target = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return True
    return target <= datetime.now(timezone.utc)


def issuer() -> str:
    return settings.public_base_url


def oauth_authorization_server_metadata() -> dict:
    base = issuer()
    return {
        "issuer": base,
        "authorization_response_iss_parameter_supported": True,
        "authorization_endpoint": f"{base}/oauth/authorize",
        "token_endpoint": f"{base}/oauth/token",
        "registration_endpoint": f"{base}/oauth/register",
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none", "client_secret_post", "client_secret_basic"],
        "scopes_supported": list(ALL_SCOPES),
    }


def oauth_protected_resource_metadata() -> dict:
    return {
        "resource": f"{issuer()}/mcp",
        "bearer_methods_supported": ["header"],
        "authorization_servers": [issuer()],
        "scopes_supported": list(ALL_SCOPES),
        "resource_name": "Day Wallet",
    }


def _validate_redirect_uri(uri: str) -> bool:
    if settings.oauth_redirect_uri and uri != settings.oauth_redirect_uri:
        return False
    try:
        parsed = urllib.parse.urlparse(uri)
    except ValueError:
        return False
    if parsed.fragment or parsed.username or parsed.password:
        return False
    if parsed.scheme not in {"https", "http"}:
        return False
    if parsed.scheme == "http" and parsed.hostname not in {"localhost", "127.0.0.1", "::1"}:
        return False
    return bool(parsed.netloc)


def register_client(conn, payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise ValidationError("Ожидались параметры OAuth-клиента")
    name = str(payload.get("client_name") or "").strip() or "MCP client"
    redirect_uris = payload.get("redirect_uris")
    if isinstance(redirect_uris, str):
        redirect_uris = [redirect_uris]
    if not isinstance(redirect_uris, list) or not redirect_uris:
        raise ValidationError("redirect_uris должен быть непустым списком")
    redirect_uris = [str(uri) for uri in redirect_uris]
    for uri in redirect_uris:
        if not _validate_redirect_uri(uri):
            raise ValidationError("Недопустимый redirect_uri", {"redirect_uri": uri})
    auth_method = str(payload.get("token_endpoint_auth_method") or "none")
    if auth_method not in {"none", "client_secret_post", "client_secret_basic"}:
        raise ValidationError("Неподдерживаемый token_endpoint_auth_method")
    client_id = "dw-client-" + secrets.token_urlsafe(12)
    client_secret = None
    secret_hash = None
    if auth_method != "none":
        client_secret = secrets.token_urlsafe(32)
        secret_hash = hash_token(client_secret)
    now = now_iso()
    conn.execute(
        "INSERT INTO oauth_clients(client_id, client_secret_hash, client_name, redirect_uris, grant_types, token_endpoint_auth_method, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (
            client_id,
            secret_hash,
            name,
            json.dumps(redirect_uris),
            json.dumps(payload.get("grant_types") or ["authorization_code", "refresh_token"]),
            auth_method,
            now,
        ),
    )
    result = {
        "client_id": client_id,
        "client_name": name,
        "redirect_uris": redirect_uris,
        "grant_types": payload.get("grant_types") or ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "token_endpoint_auth_method": auth_method,
    }
    if client_secret:
        result["client_secret"] = client_secret
        result["client_secret_expires_at"] = 0
    return result


def _client(conn, client_id: str) -> dict:
    row = conn.execute("SELECT * FROM oauth_clients WHERE client_id = ?", (client_id,)).fetchone()
    if not row:
        raise ApiError(400, "invalid_client", "Неизвестный OAuth client_id")
    data = dict(row)
    data["redirect_uris"] = json.loads(data["redirect_uris"] or "[]")
    if not all(_validate_redirect_uri(uri) for uri in data["redirect_uris"]):
        raise ApiError(400, "invalid_client", "Клиент не разрешён")
    return data


def _check_resource(params: dict) -> None:
    if params.get("resource") not in (None, f"{issuer()}/mcp"):
        raise ApiError(400, "invalid_target", "Неверный адрес ресурса MCP")


def _parse_scopes(raw: str | None) -> list[str]:
    scopes = [item for item in (raw or "").replace(",", " ").split() if item != "offline_access"]
    if not scopes:
        # Only offer write access on the explicit consent screen for a pinned client.
        return list(ALL_SCOPES if settings.oauth_redirect_uri else READ_SCOPES)
    try:
        return normalize_scopes(scopes)
    except ApiError as exc:
        raise ValidationError(exc.message, {"requested_scopes": scopes}) from exc


def authorization_page_html(conn, params: dict, error: str | None = None) -> str:
    try:
        _check_resource(params)
        client = _client(conn, str(params.get("client_id") or ""))
        redirect_uri = str(params.get("redirect_uri") or "")
        if redirect_uri not in client["redirect_uris"]:
            raise ValidationError("redirect_uri не зарегистрирован для этого клиента")
        scopes = _parse_scopes(params.get("scope"))
    except ApiError as exc:
        return f"<!doctype html><html lang='ru'><meta charset='utf-8'><body><h1>Ошибка OAuth</h1><p>{html.escape(exc.message)}</p></body></html>"
    hidden = "".join(
        f"<input type='hidden' name='{html.escape(key)}' value='{html.escape(str(value or ''))}'>"
        for key, value in {
            "client_id": params.get("client_id"),
            "resource": params.get("resource") or f"{issuer()}/mcp",
            "redirect_uri": params.get("redirect_uri"),
            "state": params.get("state"),
            "scope": " ".join(scopes),
            "code_challenge": params.get("code_challenge"),
            "code_challenge_method": params.get("code_challenge_method") or "S256",
        }.items()
    )
    error_html = f"<p class='error'>{html.escape(error)}</p>" if error else ""
    scope_list = ", ".join(scopes)
    write_button = ""
    if any(scope.endswith(":write") for scope in scopes):
        write_button = '<button type="submit" name="decision" value="all" class="secondary">Разрешить чтение и запись</button>'
    return f"""<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Day Wallet — доступ приложению</title>
<style>body{{font-family:system-ui,sans-serif;max-width:460px;margin:40px auto;padding:0 16px;color:#172331}}label{{display:block;margin:12px 0 4px}}input{{width:100%;padding:10px;box-sizing:border-box}}button{{margin:8px 8px 0 0;padding:10px 14px;border:0;border-radius:6px;background:#087968;color:#fff;cursor:pointer}}.secondary{{background:#475569}}.error{{color:#b91c1c}}</style>
</head><body>
<h1>Day Wallet</h1>
<p>Приложение <strong>{html.escape(client['client_name'])}</strong> запрашивает доступ.</p>
<p>Возврат на <strong>{html.escape(urllib.parse.urlparse(redirect_uri).hostname or "")}</strong></p>
<p>Чтение позволяет видеть финансовые данные и моделировать сценарии. Запись позволяет менять данные в Day Wallet. Доступ можно отозвать в настройках интеграций.</p>
<p>Разрешения: <code>{html.escape(scope_list)}</code></p>
{error_html}
<form method="post" action="/oauth/authorize">
{hidden}
<label>Email</label><input name="email" type="email" autocomplete="username" required>
<label>Пароль</label><input name="password" type="password" autocomplete="current-password" required>
<button type="submit" name="decision" value="read">Разрешить только чтение</button>
{write_button}
</form></body></html>"""


def approve_authorization(conn, form: dict) -> str:
    _check_resource(form)
    client = _client(conn, str(form.get("client_id") or ""))
    redirect_uri = str(form.get("redirect_uri") or "")
    if redirect_uri not in client["redirect_uris"]:
        raise ValidationError("redirect_uri не зарегистрирован")
    scopes = _parse_scopes(form.get("scope"))
    decision = str(form.get("decision") or "read")
    if decision not in ("read", "all"):
        raise ValidationError("Выберите разрешения")
    if decision == "read":
        scopes = [scope for scope in scopes if scope in READ_SCOPES]
    email = str(form.get("email") or "").strip()
    password = str(form.get("password") or "")
    user = conn.execute("SELECT * FROM users WHERE lower(email) = lower(?)", (email,)).fetchone()
    if not user or not user["is_active"] or not verify_password(password, user["password_hash"]):
        raise ApiError(400, "access_denied", "Неверный email или пароль")
    code_challenge = str(form.get("code_challenge") or "")
    method = str(form.get("code_challenge_method") or "S256")
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", code_challenge) or method != "S256":
        raise ValidationError("OAuth требует PKCE S256")
    raw_code = "dwcode_" + secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    conn.execute(
        "INSERT INTO oauth_codes(code_hash, client_id, user_id, redirect_uri, scopes, code_challenge, code_challenge_method, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            hash_token(raw_code),
            client["client_id"],
            user["id"],
            redirect_uri,
            json.dumps(scopes),
            code_challenge,
            method,
            (now + timedelta(minutes=10)).isoformat().replace("+00:00", "Z"),
            now.isoformat().replace("+00:00", "Z"),
        ),
    )
    state = form.get("state")
    query = {"code": raw_code, "iss": issuer()}
    if state:
        query["state"] = str(state)
    separator = "&" if "?" in redirect_uri else "?"
    return redirect_uri + separator + urllib.parse.urlencode(query)


def _verify_pkce(verifier: str, challenge: str) -> bool:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return secrets.compare_digest(_b64url(digest), challenge)


def _issue_token_pair(conn,*, user_id: int, client_id: str, scopes: list[str], previous_token_id: str | None = None) -> dict:
    access_raw = "dwo_" + secrets.token_urlsafe(32)
    refresh_raw = "dwr_" + secrets.token_urlsafe(32)
    now = now_iso()
    expires_at = _expires_in(3600)
    refresh_expires_at = _expires_in(30 * 24 * 3600)
    if previous_token_id:
        conn.execute(
            "UPDATE integration_tokens SET token_hash = ?, token_prefix = ?, refresh_hash = ?, expires_at = ?, refresh_expires_at = ?, last_used_at = NULL WHERE id = ? AND revoked_at IS NULL",
            (hash_token(access_raw), access_raw[:10], hash_token(refresh_raw), expires_at, refresh_expires_at, previous_token_id),
        )
    else:
        token_id = "oauth-" + secrets.token_urlsafe(12)
        conn.execute(
            "INSERT INTO integration_tokens(id, user_id, name, token_hash, token_prefix, scopes, created_at, expires_at, actor_type, client_id, refresh_hash, refresh_expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'oauth', ?, ?, ?)",
            (token_id, user_id, f"OAuth: {client_id}", hash_token(access_raw), access_raw[:10], json.dumps(scopes), now, expires_at, client_id, hash_token(refresh_raw), refresh_expires_at),
        )
        previous_token_id = token_id
    return {
        "access_token": access_raw,
        "token_type": "Bearer",
        "expires_in": 3600,
        "refresh_token": refresh_raw,
        "scope": " ".join(scopes),
        "token_id": previous_token_id,
    }


def exchange_token(conn, form: dict, authorization: str = "") -> dict:
    if not isinstance(form, dict):
        raise ApiError(400, "invalid_request", "Неверный формат запроса")
    _check_resource(form)
    basic = authorization.lower().startswith("basic ")
    if basic:
        try:
            credentials = base64.b64decode(authorization[6:], validate=True).decode()
            client_id, secret = map(urllib.parse.unquote_plus, credentials.split(":", 1))
        except (ValueError, UnicodeError) as exc:
            raise ApiError(401, "invalid_client", "Неверные данные клиента") from exc
        form = {**form, "client_id": client_id, "client_secret": secret}
    # Consume an authorization code or rotate a refresh token exactly once.
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        return _exchange_token(conn, form, basic)


def _exchange_token(conn, form: dict, basic: bool) -> dict:
    grant_type = str(form.get("grant_type") or "")
    client_id = str(form.get("client_id") or "")
    client = _client(conn, client_id)
    if basic != (client["token_endpoint_auth_method"] == "client_secret_basic"):
        raise ApiError(401, "invalid_client", "Неверный способ аутентификации клиента")
    if client["token_endpoint_auth_method"] != "none":
        secret = str(form.get("client_secret") or "")
        stored = client.get("client_secret_hash")
        if not secret or not stored or hash_token(secret) != stored:
            raise ApiError(401, "invalid_client", "Неверный client_secret")

    if grant_type == "authorization_code":
        raw_code = str(form.get("code") or "")
        row = conn.execute("SELECT * FROM oauth_codes WHERE code_hash = ?", (hash_token(raw_code),)).fetchone()
        if not row or row["used_at"] or _is_expired(row["expires_at"]):
            raise ApiError(400, "invalid_grant", "Код авторизации недействителен или истёк")
        if row["client_id"] != client_id or row["redirect_uri"] != str(form.get("redirect_uri") or ""):
            raise ApiError(400, "invalid_grant", "Код не соответствует клиенту или redirect_uri")
        verifier = str(form.get("code_verifier") or "")
        if not verifier or not _verify_pkce(verifier, row["code_challenge"]):
            raise ApiError(400, "invalid_grant", "PKCE code_verifier не подходит")
        conn.execute("UPDATE oauth_codes SET used_at = ? WHERE code_hash = ?", (now_iso(), row["code_hash"]))
        scopes = json.loads(row["scopes"])
        return _issue_token_pair(conn, user_id=row["user_id"], client_id=client_id, scopes=scopes)

    if grant_type == "refresh_token":
        refresh_raw = str(form.get("refresh_token") or "")
        row = conn.execute(
            "SELECT * FROM integration_tokens WHERE refresh_hash = ? AND actor_type = 'oauth' AND client_id = ? AND revoked_at IS NULL",
            (hash_token(refresh_raw), client_id),
        ).fetchone()
        if not row or _is_expired(row["refresh_expires_at"]):
            raise ApiError(400, "invalid_grant", "Refresh token недействителен или истёк")
        scopes = json.loads(row["scopes"] or "[]")
        return _issue_token_pair(conn, user_id=row["user_id"], client_id=client_id, scopes=scopes, previous_token_id=row["id"])
    raise ApiError(400, "unsupported_grant_type", "Поддерживаются authorization_code и refresh_token")
