from __future__ import annotations

import time
from urllib.parse import quote

import httpx

from app.errors import ConflictError, CouchDBError
from app.settings import settings


class CouchDBClient:
    def __init__(self, base_url: str | None = None, admin_user: str | None = None, admin_password: str | None = None):
        self.base_url = (base_url or settings.couchdb_url).rstrip("/")
        self.admin_user = admin_user or settings.couchdb_admin_user
        self.admin_password = admin_password if admin_password is not None else settings.couchdb_admin_password
        self.auth = (self.admin_user, self.admin_password)
        self.timeout = 15.0

    def _request(self, method: str, path: str, **kwargs) -> httpx.Response:
        try:
            return httpx.request(method, f"{self.base_url}{path}", auth=self.auth, timeout=self.timeout, **kwargs)
        except httpx.HTTPError as exc:
            raise CouchDBError(f"CouchDB недоступен: {exc}") from exc

    # _users and CouchDB account lifecycle
    def get_couchdb_user(self, username: str) -> dict | None:
        response = self._request("GET", f"/_users/org.couchdb.user:{quote(username, safe='')}")
        if response.status_code == 404:
            return None
        if response.status_code != 200:
            raise CouchDBError(f"Ошибка чтения пользователя CouchDB: HTTP {response.status_code}")
        return response.json()

    def ensure_couchdb_user(self, username: str, password: str) -> None:
        if username == self.admin_user or self.get_couchdb_user(username) is not None:
            raise ConflictError("Логин уже занят в CouchDB")
        doc = {
            "name": username,
            "password": password,
            "roles": ["user"],
            "type": "user",
        }
        response = self._request("PUT", f"/_users/org.couchdb.user:{quote(username, safe='')}", json=doc)
        if response.status_code not in (200, 201):
            raise CouchDBError(f"Ошибка создания/обновления пользователя CouchDB: HTTP {response.status_code}")

    def wait_for_user_db(self, username: str, password: str) -> None:
        # couch_peruser creates the database and grants membership asynchronously.
        # Check the same access as PouchDB before issuing a browser session.
        db_name = "userdb-" + username.encode("utf-8").hex()
        try:
            with httpx.Client(auth=(username, password), timeout=3) as client:
                for delay in (0, 0.1, 0.2, 0.4, 0.8, 1.6):
                    if delay:
                        time.sleep(delay)
                    response = client.get(f"{self.base_url}/{db_name}")
                    if response.status_code == 200:
                        return
                    if response.status_code not in (401, 403, 404):
                        break
        except httpx.HTTPError as exc:
            raise CouchDBError("Не удалось проверить доступ к базе пользователя") from exc
        raise CouchDBError("База пользователя ещё недоступна. Повторите вход позже.", status_code=503)

    # User data DB
    def get_all_docs(self, db_name: str, *, include_conflicts: bool = False, attachments: bool = False) -> list[dict]:
        params = {"include_docs": "true"}
        if include_conflicts:
            params["conflicts"] = "true"
        if attachments:
            params["attachments"] = "true"
        response = self._request("GET", f"/{db_name}/_all_docs", params=params)
        if response.status_code == 404:
            if include_conflicts or attachments:
                raise CouchDBError("База данных для снимка не найдена")
            return []
        if response.status_code != 200:
            raise CouchDBError(f"Ошибка чтения документов CouchDB: HTTP {response.status_code}")
        docs: list[dict] = []
        for row in response.json().get("rows", []):
            doc = row.get("doc")
            if not doc or doc.get("_deleted") or str(doc.get("_id", "")).startswith("_design/"):
                continue
            docs.append(doc)
        return docs

    def get_doc_revision(self, db_name: str, doc_id: str, rev: str) -> dict | None:
        response = self._request("GET", f"/{db_name}/{quote(doc_id, safe='')}", params={"rev": rev})
        if response.status_code == 404:
            return None
        if response.status_code != 200:
            raise CouchDBError(f"Ошибка чтения ревизии CouchDB: HTTP {response.status_code}")
        return response.json()

    # Logical dump/restore for whole-instance backup
    def list_databases(self) -> list[str]:
        response = self._request("GET", "/_all_dbs")
        if response.status_code != 200:
            raise CouchDBError(f"Ошибка чтения списка баз CouchDB: HTTP {response.status_code}")
        return sorted(response.json())

    def dump_database(self, db_name: str) -> list[dict]:
        response = self._request(
            "GET", f"/{quote(db_name, safe='')}/_all_docs",
            params={"include_docs": "true", "attachments": "true"},
        )
        if response.status_code == 404:
            return []
        if response.status_code != 200:
            raise CouchDBError(f"Ошибка выгрузки базы CouchDB {db_name}: HTTP {response.status_code}")
        docs: list[dict] = []
        for row in response.json().get("rows", []):
            doc = row.get("doc")
            if doc is None:
                continue
            docs.append(doc)
        return docs

    def ensure_database(self, db_name: str) -> None:
        response = self._request("PUT", f"/{quote(db_name, safe='')}")
        if response.status_code not in (201, 202, 412):
            raise CouchDBError(f"Не удалось создать базу CouchDB {db_name}: HTTP {response.status_code}")

    def restore_database(self, db_name: str, docs: list[dict]) -> int:
        self.ensure_database(db_name)
        if not docs:
            return 0
        response = self._request(
            "POST", f"/{quote(db_name, safe='')}/_bulk_docs",
            json={"docs": docs, "new_edits": False},
        )
        if response.status_code not in (200, 201):
            raise CouchDBError(f"Ошибка восстановления базы CouchDB {db_name}: HTTP {response.status_code}")
        results = response.json()
        failed = [item for item in results if isinstance(item, dict) and item.get("error")]
        if failed:
            raise CouchDBError(
                f"Не удалось восстановить часть документов CouchDB {db_name}: {failed[0].get('error')}",
            )
        return len(docs)

    def get_doc(self, db_name: str, doc_id: str) -> dict | None:
        response = self._request("GET", f"/{db_name}/{quote(doc_id, safe='')}")
        if response.status_code == 404:
            return None
        if response.status_code != 200:
            raise CouchDBError(f"Ошибка чтения документа CouchDB: HTTP {response.status_code}")
        return response.json()

    def put_doc(self, db_name: str, doc: dict, expected_rev: str | None = None) -> dict:
        payload = dict(doc)
        payload.pop("_revisions", None)
        if expected_rev is not None:
            if payload.get("_rev") and payload["_rev"] != expected_rev:
                raise ConflictError("Переданы разные expected_rev и _rev", {"current_rev": payload.get("_rev")})
            payload["_rev"] = expected_rev
        doc_id = payload["_id"]
        path = f"/{db_name}/{quote(doc_id, safe='')}"
        response = self._request("PUT", path, json=payload)
        if response.status_code == 409:
            current = self.get_doc(db_name, doc_id)
            raise ConflictError(
                "Документ был изменён другим клиентом. Перечитайте его и повторите изменение.",
                {"current_rev": (current or {}).get("_rev"), "doc_id": doc_id},
            )
        if response.status_code not in (200, 201):
            raise CouchDBError(f"Ошибка записи документа CouchDB: HTTP {response.status_code} {response.text[:200]}")
        data = response.json()
        return {"id": data.get("id", doc_id), "rev": data.get("rev")}

    def create_doc(self, db_name: str, doc: dict) -> dict:
        payload = {k: v for k, v in doc.items() if k != "_rev"}
        return self.put_doc(db_name, payload, expected_rev=None)

    def delete_doc(self, db_name: str, doc_id: str, rev: str) -> dict:
        return self.put_doc(db_name, {"_id": doc_id, "_rev": rev, "_deleted": True})

    def db_info(self, db_name: str) -> dict | None:
        response = self._request("GET", f"/{db_name}")
        if response.status_code == 404:
            return None
        if response.status_code != 200:
            raise CouchDBError(f"Ошибка чтения информации о БД: HTTP {response.status_code}")
        return response.json()
