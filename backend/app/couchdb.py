from __future__ import annotations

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
        response = self._request("GET", f"/_users/org.couchdb.user:{username}")
        if response.status_code == 404:
            return None
        if response.status_code != 200:
            raise CouchDBError(f"Ошибка чтения пользователя CouchDB: HTTP {response.status_code}")
        return response.json()

    def ensure_couchdb_user(self, username: str, password: str) -> None:
        existing = self.get_couchdb_user(username)
        doc = {
            "name": username,
            "password": password,
            "roles": ["user"],
            "type": "user",
        }
        if existing:
            doc["_rev"] = existing["_rev"]
        response = self._request("PUT", f"/_users/org.couchdb.user:{username}", json=doc)
        if response.status_code not in (200, 201):
            raise CouchDBError(f"Ошибка создания/обновления пользователя CouchDB: HTTP {response.status_code}")
        # couch_peruser creates the user DB asynchronously; ensure it exists explicitly when possible.
        self._ensure_user_db(username)

    def _ensure_user_db(self, username: str) -> None:
        db_name = "userdb-" + username.encode("utf-8").hex()
        head = self._request("HEAD", f"/{db_name}")
        if head.status_code == 404:
            response = self._request("PUT", f"/{db_name}")
            if response.status_code not in (201, 202, 412):
                raise CouchDBError(f"Ошибка создания БД пользователя CouchDB: HTTP {response.status_code}")

    # User data DB
    def get_all_docs(self, db_name: str) -> list[dict]:
        response = self._request("GET", f"/{db_name}/_all_docs", params={"include_docs": "true"})
        if response.status_code == 404:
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

    def get_doc(self, db_name: str, doc_id: str) -> dict | None:
        response = self._request("GET", f"/{db_name}/{httpx.URL(doc_id).raw_path.decode()}")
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
        path = f"/{db_name}/{doc_id}"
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
