from __future__ import annotations

import signal
import threading

from app import backup
from app.backup_tasks import huey
from app.couchdb import CouchDBClient
from app.db import db_session, init_db


def startup() -> None:
    init_db()
    with db_session() as conn:
        backup.record_heartbeat(conn, "worker", {"startup": True})
        backup.reconcile_jobs(conn, CouchDBClient(), startup=True)
        backup.schedule_due_jobs(conn)
        backup.enqueue_due_jobs(conn)


def main() -> int:
    stop_event = threading.Event()

    def _early_stop(signum, _frame):
        stop_event.set()

    signal.signal(signal.SIGINT, _early_stop)
    signal.signal(signal.SIGTERM, _early_stop)
    startup()
    if stop_event.is_set():
        return 0
    consumer = huey.create_consumer(workers=1, worker_type="thread", periodic=True)
    consumer.run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
