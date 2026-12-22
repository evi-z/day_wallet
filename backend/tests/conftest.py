from __future__ import annotations

import copy
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.main import create_app


class FakeCouch:
    def __init__(self):
        self.users: dict[str, dict] = {}
        self.dbs: dict[str, dict[str, dict]] = {}
        self._counter = 0

    def _next_rev(self, rev: str | None) -> str:
        number = int(rev.split("-")[0]) + 1 if rev and "-" in rev else 1
        self._counter += 1
        return f"{number}-fake{self._counter}"

    def get_couchdb_user(self, username: str):
        return self.users.get(username)

    def ensure_couchdb_user(self, username: str, password: str):
        self.users[username] = {"name": username, "password": password, "roles": ["user"], "type": "user"}

    def wait_for_user_db(self, username, password):
        assert self.users[username]["password"] == password

    def get_all_docs(self, db_name: str, **kwargs):
        return [copy.deepcopy(doc) for doc in self.dbs.get(db_name, {}).values() if not doc.get("_deleted")]

    def get_doc(self, db_name: str, doc_id: str):
        doc = self.dbs.get(db_name, {}).get(doc_id)
        return copy.deepcopy(doc) if doc else None

    def put_doc(self, db_name: str, doc: dict, expected_rev: str | None = None):
        from app.errors import ConflictError
        db = self.dbs.setdefault(db_name, {})
        doc_id = doc["_id"]
        current = db.get(doc_id)
        rev = expected_rev or doc.get("_rev")
        if current:
            if not rev or current.get("_rev") != rev:
                raise ConflictError("conflict", {"current_rev": current.get("_rev"), "doc_id": doc_id})
        elif rev:
            raise ConflictError("conflict", {"current_rev": None, "doc_id": doc_id})
        stored = copy.deepcopy(doc)
        stored["_rev"] = self._next_rev(rev)
        db[doc_id] = stored
        return {"id": doc_id, "rev": stored["_rev"]}

    def create_doc(self, db_name: str, doc: dict):
        return self.put_doc(db_name, doc, expected_rev=None)

    def delete_doc(self, db_name: str, doc_id: str, rev: str):
        return self.put_doc(db_name, {"_id": doc_id, "_rev": rev, "_deleted": True}, expected_rev=rev)

    def seed(self, db_name: str, docs: list[dict]):
        for doc in docs:
            stored = copy.deepcopy(doc)
            stored["_rev"] = self._next_rev(stored.get("_rev"))
            self.dbs.setdefault(db_name, {})[stored["_id"]] = stored

    def list_databases(self):
        names = set(self.dbs.keys())
        if self.users:
            names.add("_users")
        return sorted(names)

    def dump_database(self, db_name: str):
        if db_name == "_users":
            return [
                {"_id": f"org.couchdb.user:{user['name']}", "type": "user", "name": user["name"],
                 "password": user.get("password"), "roles": user.get("roles", ["user"])}
                for user in self.users.values()
            ]
        return [copy.deepcopy(doc) for doc in self.dbs.get(db_name, {}).values()]

    def ensure_database(self, db_name: str):
        if db_name == "_users":
            return
        self.dbs.setdefault(db_name, {})

    def restore_database(self, db_name: str, docs: list[dict]):
        if db_name == "_users":
            for doc in docs:
                name = doc.get("name") or doc.get("_id", "").split(":", 1)[-1]
                if name:
                    self.users[name] = {
                        "name": name, "password": doc.get("password"),
                        "roles": doc.get("roles", ["user"]), "type": "user",
                    }
            return len(docs)
        db = self.dbs.setdefault(db_name, {})
        for doc in docs:
            stored = copy.deepcopy(doc)
            stored.setdefault("_rev", self._next_rev(None))
            db[stored["_id"]] = stored
        return len(docs)


@pytest.fixture
def app(tmp_path):
    fake = FakeCouch()
    application = create_app(init_superuser=False, couch=fake, db_path=tmp_path / "test.sqlite3")
    application.state.fake_couch = fake
    return application


@pytest.fixture
def client(app):
    with TestClient(app) as test_client:
        yield test_client


def register_and_login(client: TestClient, *, email="user@example.com", password="secret123", name="Test User"):
    response = client.post("/api/v1/auth/register/", json={"email": email, "password": password, "name": name})
    assert response.status_code == 200, response.text
    response = client.post("/api/v1/auth/login/", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return response.json()


def seed_synthetic(client: TestClient, db_name: str):
    couch: FakeCouch = client.app.state.fake_couch
    docs = [
        {
            "_id": "budget_settings", "type": "budget_settings",
            "savingsAccounts": [
                {"id": "acc-pillow", "name": "Подушка", "initialBalance": 100000, "createdAt": "2026-01-01T00:00:00Z"},
                {"id": "acc-car", "name": "Авто", "initialBalance": 0, "createdAt": "2026-01-01T00:00:00Z"},
                {"id": "acc-health", "name": "Медицина", "initialBalance": 0, "createdAt": "2026-01-01T00:00:00Z"},
            ],
            "savingsBook": {
                "placements": [
                    {"id": "pl-cash", "name": "Наличные"},
                    {"id": "pl-yandex", "name": "Яндекс Сейв", "rate": 14},
                    {"id": "pl-sber", "name": "Сбер", "rate": 12},
                ],
                "holdings": [
                    {"id": "h-pillow-cash", "accountId": "acc-pillow", "placementId": "pl-cash", "amount": 50000},
                    {"id": "h-pillow-yandex", "accountId": "acc-pillow", "placementId": "pl-yandex", "amount": 120000},
                    {"id": "h-pillow-sber", "accountId": "acc-pillow", "placementId": "pl-sber", "amount": 30000},
                    {"id": "h-car-yandex", "accountId": "acc-car", "placementId": "pl-yandex", "amount": 10000},
                    {"id": "h-health-sber", "accountId": "acc-health", "placementId": "pl-sber", "amount": 15000},
                ],
            },
            "showSavingsDifference": True,
        },
        {
            "_id": "budget_template", "type": "budget_template",
            "categories": [
                {"id": "tmpl-pillow", "name": "Подушка", "inDefault": True, "children": [], "savingsAccountId": "acc-pillow"},
                {"id": "tmpl-life", "name": "Жизнь", "inDefault": True, "children": []},
                {"id": "tmpl-car", "name": "Авто", "inDefault": True, "children": [], "savingsAccountId": "acc-car"},
            ],
        },
        {
            "_id": "budget_period:demo-2026-09", "type": "budget_period", "label": "Сентябрь 2026", "date": "2026-09-15",
            "incomes": [{"id": "inc-sep", "name": "Зарплата", "amount": 150000, "allocations": {"cat-pillow": 50000, "cat-health": 5000}}],
            "categories": [
                {"id": "cat-pillow", "name": "Подушка", "children": [], "savingsAccountId": "acc-pillow"},
                {"id": "cat-life", "name": "Жизнь", "children": []},
                {"id": "cat-car", "name": "Авто", "children": [], "savingsAccountId": "acc-car"},
                {"id": "cat-health", "name": "Медицина", "children": [], "savingsAccountId": "acc-health"},
            ],
            "savingsDeltas": {"acc-pillow": 1500}, "notes": "",
        },
        {
            "_id": "budget_period:demo-2026-10", "type": "budget_period", "label": "Октябрь 2026", "date": "2026-10-15",
            "incomes": [{"id": "inc-oct", "name": "Зарплата", "amount": 160000, "allocations": {"cat-pillow": 30000, "cat-car": 10000}}],
            "categories": [
                {"id": "cat-pillow", "name": "Подушка", "children": [], "savingsAccountId": "acc-pillow"},
                {"id": "cat-life", "name": "Жизнь", "children": []},
                {"id": "cat-car", "name": "Авто", "children": [], "savingsAccountId": "acc-car"},
                {"id": "cat-health", "name": "Медицина", "children": [], "savingsAccountId": "acc-health"},
            ],
            "savingsDeltas": {"acc-pillow": -5000}, "notes": "",
        },
        {
            "_id": "budget_period:demo-2026-11", "type": "budget_period", "label": "Ноябрь 2026", "date": "2026-11-15",
            "incomes": [{"id": "inc-nov", "name": "Зарплата", "amount": 160000, "allocations": {"cat-pillow": 25000, "cat-health": 10000}}],
            "categories": [
                {"id": "cat-pillow", "name": "Подушка", "children": [], "savingsAccountId": "acc-pillow"},
                {"id": "cat-life", "name": "Жизнь", "children": []},
                {"id": "cat-car", "name": "Авто", "children": [], "savingsAccountId": "acc-car"},
                {"id": "cat-health", "name": "Медицина", "children": [], "savingsAccountId": "acc-health"},
            ],
            "savingsDeltas": {}, "notes": "",
        },
        {"_id": "pulse-doc-1", "type": "document", "accountId": "life", "source": "manual", "name": "Ноябрь 2026", "from_date": "13.11.2026", "to_date": "15.12.2026"},
        {"_id": "pulse-main-1", "type": "document_main_values", "document_id": "pulse-doc-1", "total_budget": 42000, "weekend_plan": 2000},
        {"_id": "pulse_fact:life:2026-11-13", "type": "pulse_fact", "accountId": "life", "date": "2026-11-13", "amount": 0},
        {"_id": "pulse_fact:life:2026-11-15", "type": "pulse_fact", "accountId": "life", "date": "2026-11-15", "amount": 2098},
    ]
    couch.seed(db_name, docs)


@pytest.fixture
def seeded(client, monkeypatch):
    monkeypatch.setattr("app.services.today_iso", lambda: "2026-12-21")
    user = register_and_login(client)
    seed_synthetic(client, user["db_name"])
    return user
