from __future__ import annotations

import json
import sqlite3
import urllib.parse
from contextlib import asynccontextmanager
from typing import Any

from fastapi import Depends, FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response

from app import mcp, oauth
from app.api import router as api_router
from app.couchdb import CouchDBClient
from app.core_worker import CoreWorker, worker as default_worker
from app.db import db_session, init_db
from app.dependencies import get_conn
from app.errors import ApiError, AuthError
from app.migrate import ensure_superuser, migrate_django
from app.security import find_user_by_token, parse_authorization
from app.settings import settings
from app.versions import reconcile_pending_versions


def _error_response(status_code: int, code: str, message: str, details: dict | None = None, headers: dict | None = None) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"detail": message, "error": {"code": code, "message": message, "details": details or {}}},
        headers=headers,
    )


def create_app(*, init_superuser: bool = True, couch: Any = None, worker: Any = None, db_path=None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        init_db(db_path)
        with db_session(db_path) as conn:
            migrate_django(conn)
            if init_superuser:
                ensure_superuser(conn, app.state.couch)
            reconcile_pending_versions(conn, app.state.couch)
        if hasattr(app.state.worker, "start"):
            app.state.worker.start()
        try:
            yield
        finally:
            if app.state.worker is default_worker:
                app.state.worker.close()

    app = FastAPI(
        title="Day Wallet API",
        version="0.1.0",
        description="REST API и MCP для Day Wallet. Финансовая логика считается общим TypeScript-ядром.",
        lifespan=lifespan,
        openapi_url=f"{settings.api_path}/openapi.json",
        docs_url=f"{settings.api_path}/docs",
        redoc_url=None,
    )
    app.state.db_path = db_path
    app.state.couch = couch or CouchDBClient()
    app.state.worker = worker or default_worker

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "Accept", "Mcp-Session-Id", "MCP-Protocol-Version"],
        expose_headers=["Mcp-Session-Id", "WWW-Authenticate"],
    )

    @app.exception_handler(ApiError)
    async def api_error_handler(request: Request, exc: ApiError):
        headers = None
        if isinstance(exc, AuthError) and request.url.path.startswith("/mcp"):
            headers = {"WWW-Authenticate": f'Bearer resource_metadata="{settings.public_base_url}/.well-known/oauth-protected-resource"'}
        return _error_response(exc.status_code, exc.code, exc.message, exc.details, headers)

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(request: Request, exc: RequestValidationError):
        return _error_response(422, "validation_error", "Некорректные параметры запроса", {"errors": exc.errors()})

    app.include_router(api_router)

    # --- OAuth 2.1 / discovery for remote MCP clients ---
    @app.get("/.well-known/oauth-authorization-server")
    def oauth_metadata():
        return oauth.oauth_authorization_server_metadata()

    @app.get("/.well-known/oauth-protected-resource")
    @app.get("/.well-known/oauth-protected-resource/mcp")
    def protected_resource_metadata():
        return oauth.oauth_protected_resource_metadata()

    @app.post("/oauth/register")
    async def oauth_register(request: Request, conn: sqlite3.Connection = Depends(get_conn)):
        try:
            payload = await request.json()
        except Exception as exc:
            raise ApiError(400, "invalid_client_metadata", "Ожидался JSON") from exc
        return await run_in_threadpool(oauth.register_client, conn, payload)

    @app.get("/oauth/authorize")
    def oauth_authorize_get(request: Request, conn: sqlite3.Connection = Depends(get_conn)):
        params = dict(request.query_params)
        return HTMLResponse(oauth.authorization_page_html(conn, params))

    @app.post("/oauth/authorize")
    async def oauth_authorize_post(request: Request, conn: sqlite3.Connection = Depends(get_conn)):
        if request.headers.get("origin") not in (None, oauth.issuer()):
            raise ApiError(403, "access_denied", "Неверный источник формы")
        raw = (await request.body()).decode("utf-8")
        parsed = {key: values[-1] for key, values in urllib.parse.parse_qs(raw, keep_blank_values=True).items()}
        try:
            redirect_url = await run_in_threadpool(oauth.approve_authorization, conn, parsed)
            return RedirectResponse(redirect_url, status_code=302)
        except ApiError as exc:
            return HTMLResponse(oauth.authorization_page_html(conn, parsed, error=exc.message), status_code=exc.status_code)

    @app.post("/oauth/token")
    async def oauth_token(request: Request, conn: sqlite3.Connection = Depends(get_conn)):
        raw = (await request.body()).decode("utf-8")
        parsed = {key: values[-1] for key, values in urllib.parse.parse_qs(raw, keep_blank_values=True).items()}
        if request.headers.get("content-type", "").startswith("application/json"):
            try:
                parsed = await request.json()
            except Exception:
                pass
        token = await run_in_threadpool(oauth.exchange_token, conn, parsed, request.headers.get("authorization", ""))
        return JSONResponse(token, headers={"Cache-Control": "no-store", "Pragma": "no-cache"})

    # --- MCP Streamable HTTP (stateless JSON-RPC) ---
    def _mcp_principal(request: Request, conn: sqlite3.Connection):
        raw = parse_authorization(request.headers.get("authorization"))
        if not raw:
            return None
        principal = find_user_by_token(conn, raw)
        if not principal:
            return None
        return principal

    @app.post("/mcp")
    async def mcp_endpoint(request: Request, conn: sqlite3.Connection = Depends(get_conn)):
        principal = await run_in_threadpool(_mcp_principal, request, conn)
        if not principal:
            return _error_response(
                401, "unauthorized", "Требуется токен или OAuth-доступ",
                headers={"WWW-Authenticate": f'Bearer resource_metadata="{settings.public_base_url}/.well-known/oauth-protected-resource"'},
            )
        try:
            body = await request.json()
        except Exception:
            return JSONResponse(mcp._jsonrpc_error(None, -32700, "Parse error"), status_code=400)
        worker = request.app.state.worker
        couch = request.app.state.couch
        if isinstance(body, list):
            responses = []
            for item in body:
                response = await run_in_threadpool(mcp.process_message, item, conn, couch, worker, principal)
                if response is not None:
                    responses.append(response)
            return JSONResponse(responses) if responses else Response(status_code=202)
        response = await run_in_threadpool(mcp.process_message, body, conn, couch, worker, principal)
        if response is None:
            return Response(status_code=202)
        version = response.get("result", {}).get("protocolVersion", mcp.DEFAULT_PROTOCOL_VERSION)
        return JSONResponse(response, headers={"MCP-Protocol-Version": version})

    @app.get("/mcp")
    def mcp_get():
        return Response(status_code=405, headers={"Allow": "POST"})

    @app.delete("/mcp")
    def mcp_delete():
        return Response(status_code=204)

    @app.get("/")
    def root():
        return {"name": "Day Wallet API", "docs": f"{settings.api_path}/docs", "mcp": "/mcp", "health": f"{settings.api_path}/health"}

    return app


app = create_app()
