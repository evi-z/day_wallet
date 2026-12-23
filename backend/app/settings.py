from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(REPO_ROOT / ".env")
load_dotenv(Path(__file__).resolve().parent.parent / ".env")


def _bool_env(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    app_name: str
    api_path: str
    secret_key: str
    data_dir: Path
    db_path: Path
    couchdb_protocol: str
    couchdb_host: str
    couchdb_port: str
    couchdb_admin_user: str
    couchdb_admin_password: str
    allow_registration: bool
    public_base_url: str
    cors_origins: tuple[str, ...]
    node_bin: str
    core_worker_path: Path
    core_contract_version: str
    superuser_username: str
    superuser_password: str
    oauth_redirect_uri: str = ""
    huey_db_path: Path = Path("/tmp/day-wallet-huey.sqlite3")
    backup_heartbeat_timeout_seconds: int = 120
    backup_job_lease_seconds: int = 1800

    @property
    def couchdb_url(self) -> str:
        return f"{self.couchdb_protocol}://{self.couchdb_host}:{self.couchdb_port}"


def load_settings() -> Settings:
    data_dir = Path(os.getenv("BACKEND_DATA_DIR", str(Path(__file__).resolve().parent.parent / "data")))
    db_path = Path(os.getenv("BACKEND_DB_PATH", str(data_dir / "db.sqlite3")))
    raw_origins = os.getenv(
        "BACKEND_CORS_ORIGINS",
        "http://localhost:9876,http://127.0.0.1:9876,http://localhost:8122,http://127.0.0.1:8010",
    )
    origins = tuple(item.strip() for item in raw_origins.split(",") if item.strip())
    return Settings(
        app_name=os.getenv("BACKEND_APP_NAME", "day_wallet"),
        api_path=os.getenv("BACKEND_API_PATH", "/api/v1").rstrip("/"),
        secret_key=os.getenv("BACKEND_SECRET_KEY", "dev-only-change-me"),
        data_dir=data_dir,
        db_path=db_path,
        couchdb_protocol=os.getenv("COUCHDB_PROTOCOL", "http"),
        couchdb_host=os.getenv("COUCHDB_HOST", "127.0.0.1"),
        couchdb_port=os.getenv("COUCHDB_PORT", "5984"),
        couchdb_admin_user=os.getenv("COUCHDB_ADMIN_USERNAME", "admin"),
        couchdb_admin_password=os.getenv("COUCHDB_ADMIN_PASSWORD", ""),
        allow_registration=_bool_env("BACKEND_ALLOW_REGISTRATION", True),
        public_base_url=os.getenv("BACKEND_PUBLIC_URL", "http://127.0.0.1:8010").rstrip("/"),
        cors_origins=origins,
        node_bin=os.getenv("BACKEND_NODE_BIN", "node"),
        core_worker_path=Path(
            os.getenv("CORE_WORKER_PATH", str(Path(__file__).resolve().parent.parent / "server" / "worker.mjs"))
        ),
        core_contract_version="2026-12-23.1",
        superuser_username=os.getenv("BACKEND_SUPERUSER_USERNAME", ""),
        oauth_redirect_uri=os.getenv("BACKEND_OAUTH_REDIRECT_URI", "").strip(),
        superuser_password=os.getenv("BACKEND_SUPERUSER_PASSWORD", ""),
        huey_db_path=Path(os.getenv("BACKEND_HUEY_DB_PATH", str(data_dir / "huey.sqlite3"))),
        backup_heartbeat_timeout_seconds=int(os.getenv("BACKEND_BACKUP_HEARTBEAT_TIMEOUT", "120")),
        backup_job_lease_seconds=int(os.getenv("BACKEND_BACKUP_JOB_LEASE_SECONDS", "1800")),
    )


settings = load_settings()
