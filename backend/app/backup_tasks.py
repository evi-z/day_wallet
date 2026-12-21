from __future__ import annotations

from huey import SqliteHuey, crontab

from app import backup
from app.couchdb import CouchDBClient
from app.db import db_session, init_db
from app.settings import settings

huey_db_path = settings.huey_db_path
huey_db_path.parent.mkdir(parents=True, exist_ok=True)
huey = SqliteHuey("day-wallet", filename=str(huey_db_path), results=False)


@huey.task(retries=4, retry_delay=60, retry_backoff=2)
def run_backup_job(job_id: str):
    init_db()
    with db_session() as conn:
        result = backup.execute_job(conn, CouchDBClient(), job_id, raise_transient=True)
        return result


@huey.periodic_task(crontab(minute="*"))
def backup_tick():
    init_db()
    with db_session() as conn:
        backup.record_heartbeat(conn, "worker", {"tick": "periodic"})
        backup.reconcile_jobs(conn, CouchDBClient())
        backup.schedule_due_jobs(conn)
        backup.enqueue_due_jobs(conn)
