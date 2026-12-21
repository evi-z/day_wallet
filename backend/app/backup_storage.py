from __future__ import annotations

import base64
import gzip
import hashlib
import ipaddress
import json
import os
import re
import socket
import tempfile
import uuid
from pathlib import Path
from urllib.parse import quote, unquote, urlparse
from xml.etree import ElementTree

import httpx
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.snapshots import validate_snapshot

MAGIC = b"DWBAK1\n"
AAD = b"day-wallet-backup-v1"
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$")


class BackupError(Exception):
    kind = "backup_error"

    def __init__(self, message: str, *, retryable: bool = False, code: str | None = None):
        super().__init__(message)
        self.message = message
        self.retryable = retryable
        self.code = code or self.kind


class TransientBackupError(BackupError):
    kind = "transient"

    def __init__(self, message: str, *, code: str | None = None):
        super().__init__(message, retryable=True, code=code)


class PermanentBackupError(BackupError):
    kind = "permanent"

    def __init__(self, message: str, *, code: str | None = None):
        super().__init__(message, retryable=False, code=code)


def generate_backup_key() -> str:
    return base64.urlsafe_b64encode(os.urandom(32)).decode("ascii")


def parse_backup_key(raw: str | None) -> bytes:
    if not raw or not raw.strip():
        raise PermanentBackupError("Ключ шифрования резервных копий не настроен", code="backup_key_missing")
    value = raw.strip()
    try:
        if re.fullmatch(r"[0-9a-fA-F]{64}", value):
            key = bytes.fromhex(value)
        else:
            key = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    except Exception as exc:
        raise PermanentBackupError("Некорректный ключ шифрования резервных копий", code="backup_key_invalid") from exc
    if len(key) != 32:
        raise PermanentBackupError("Ключ шифрования должен быть 32 байта", code="backup_key_invalid")
    return key


def get_backup_key() -> bytes:
    return parse_backup_key(os.getenv("BACKEND_BACKUP_KEY"))


def encrypt_bytes(plaintext: bytes, key: bytes) -> bytes:
    nonce = os.urandom(12)
    ciphertext = AESGCM(key).encrypt(nonce, plaintext, AAD)
    return MAGIC + nonce + ciphertext


def decrypt_bytes(blob: bytes, key: bytes) -> bytes:
    if not isinstance(blob, (bytes, bytearray)) or not bytes(blob).startswith(MAGIC):
        raise PermanentBackupError("Повреждённый формат архива", code="corrupted_archive")
    data = bytes(blob)[len(MAGIC):]
    if len(data) < 12 + 16:
        raise PermanentBackupError("Архив слишком короткий или повреждён", code="corrupted_archive")
    nonce, ciphertext = data[:12], data[12:]
    try:
        return AESGCM(key).decrypt(nonce, ciphertext, AAD)
    except InvalidTag as exc:
        raise PermanentBackupError("Неверный ключ или повреждённый архив", code="invalid_key_or_corrupted_archive") from exc


def serialize_snapshot(snapshot: dict) -> bytes:
    raw = json.dumps(snapshot, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return gzip.compress(raw, mtime=0)


def deserialize_snapshot(payload: bytes) -> dict:
    try:
        raw = gzip.decompress(payload)
        data = json.loads(raw.decode("utf-8"))
    except Exception as exc:
        raise PermanentBackupError("Повреждённое содержимое архива", code="corrupted_archive") from exc
    try:
        return validate_snapshot(data)
    except Exception as exc:
        raise PermanentBackupError(f"Снимок внутри архива не прошёл проверку: {exc}", code="invalid_snapshot") from exc


def encrypt_snapshot(snapshot: dict, key: bytes) -> bytes:
    return encrypt_bytes(serialize_snapshot(snapshot), key)


def decrypt_snapshot(blob: bytes, key: bytes) -> dict:
    return deserialize_snapshot(decrypt_bytes(blob, key))


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def validate_archive_name(name: str) -> str:
    if not NAME_RE.fullmatch(name or "") or ".." in name:
        raise PermanentBackupError("Недопустимое имя архивного файла", code="invalid_name")
    return name


class LocalStorage:
    kind = "local"

    def __init__(self, root: str | os.PathLike):
        if not root:
            raise PermanentBackupError("Не указан путь локального хранилища", code="invalid_config")
        self.root = Path(root)

    def _path(self, name: str) -> Path:
        validate_archive_name(name)
        return self.root / name

    def test_connection(self) -> dict:
        name = f"connection-test-{uuid.uuid4().hex}.tmp"
        payload = b"day-wallet-connection-test"
        try:
            self.put_verified(name, payload)
            read_back = self.read(name)
            if read_back != payload:
                raise PermanentBackupError("Проверочное чтение не совпало", code="readback_mismatch")
            self.delete(name)
            return {"ok": True, "created": True, "read": True, "deleted": True}
        except BackupError:
            raise
        except OSError as exc:
            raise PermanentBackupError(f"Локальное хранилище недоступно: {exc}", code="storage_unavailable") from exc

    def put_verified(self, name: str, data: bytes) -> dict:
        validate_archive_name(name)
        try:
            self.root.mkdir(parents=True, exist_ok=True)
            final = self._path(name)
            staging = self.root / f".{name}.{uuid.uuid4().hex}.part"
            with open(staging, "xb") as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            read_back = staging.read_bytes()
            if read_back != data:
                staging.unlink(missing_ok=True)
                raise PermanentBackupError("Проверочное чтение записанного файла не совпало", code="readback_mismatch")
            os.replace(staging, final)
            return {"name": name, "size": len(data), "sha256": _sha256(data)}
        except BackupError:
            raise
        except OSError as exc:
            raise PermanentBackupError(f"Ошибка записи в локальное хранилище: {exc}", code="storage_write_failed") from exc

    def read(self, name: str) -> bytes:
        try:
            return self._path(name).read_bytes()
        except FileNotFoundError as exc:
            raise PermanentBackupError("Архив не найден", code="not_found") from exc
        except OSError as exc:
            raise PermanentBackupError(f"Ошибка чтения архива: {exc}", code="storage_read_failed") from exc

    def exists(self, name: str) -> bool:
        return self._path(name).exists()

    def delete(self, name: str) -> None:
        try:
            self._path(name).unlink(missing_ok=True)
        except OSError as exc:
            raise PermanentBackupError(f"Ошибка удаления архива: {exc}", code="storage_delete_failed") from exc

    def list_names(self) -> list[str]:
        if not self.root.exists():
            return []
        return sorted(
            entry.name for entry in self.root.iterdir()
            if entry.is_file() and not entry.name.startswith(".") and NAME_RE.fullmatch(entry.name)
        )


def _validate_webdav_url(url: str, *, allow_private: bool) -> str:
    parsed = urlparse(url or "")
    if parsed.scheme not in {"https", "http"} or not parsed.hostname:
        raise PermanentBackupError("WebDAV URL должен быть http(s) с указанием хоста", code="invalid_config")
    if parsed.username or parsed.password:
        raise PermanentBackupError("Не передавайте логин и пароль в URL WebDAV", code="invalid_config")
    if parsed.scheme == "http" and not allow_private:
        raise PermanentBackupError("WebDAV по HTTP разрешён только явной настройкой для частного сервера", code="insecure_url")
    if not allow_private:
        try:
            addresses = {info[4][0] for info in socket.getaddrinfo(parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)}
        except OSError as exc:
            raise PermanentBackupError(f"Не удалось разрешить хост WebDAV: {exc}", code="dns_failed") from exc
        for raw in addresses:
            ip = ipaddress.ip_address(raw)
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified:
                raise PermanentBackupError(
                    "WebDAV указывает на частный или локальный адрес; включите явное разрешение частного сервера",
                    code="private_network_forbidden",
                )
    return url.rstrip("/")


class WebDAVStorage:
    kind = "webdav"

    def __init__(
        self,
        url: str,
        *,
        username: str | None = None,
        password: str | None = None,
        remote_dir: str = "",
        verify_tls: bool = True,
        allow_private: bool = False,
        timeout: float = 15.0,
        transport: httpx.BaseTransport | None = None,
    ):
        self.base_url = _validate_webdav_url(url, allow_private=allow_private)
        self.auth = (username or "", password or "") if username else None
        self.remote_dir = self._normalize_dir(remote_dir)
        self.verify_tls = verify_tls
        self.allow_private = allow_private
        self.timeout = timeout
        self._transport = transport

    @staticmethod
    def _normalize_dir(value: str) -> str:
        segments = [segment for segment in (value or "").strip("/").split("/") if segment]
        for segment in segments:
            if segment in {".", ".."} or "\\" in segment:
                raise PermanentBackupError("Недопустимый путь WebDAV", code="invalid_config")
        return "/".join(segments)

    @staticmethod
    def _safe_segment(name: str) -> str:
        if not name or "/" in name or "\\" in name or ".." in name or name in {".", ".."}:
            raise PermanentBackupError("Недопустимое имя архивного файла", code="invalid_name")
        return name

    def _url(self, name: str = "") -> str:
        parts = [self.base_url]
        if self.remote_dir:
            parts.append("/".join(quote(segment, safe="") for segment in self.remote_dir.split("/")))
        if name:
            self._safe_segment(name)
            parts.append(quote(name, safe=""))
        return "/".join(part.strip("/") for part in parts)

    def _client(self) -> httpx.Client:
        return httpx.Client(
            auth=self.auth,
            verify=self.verify_tls,
            follow_redirects=False,
            timeout=self.timeout,
            transport=self._transport,
        )

    def _request(self, method: str, name: str = "", **kwargs) -> httpx.Response:
        url = self._url(name)
        try:
            with self._client() as client:
                response = client.request(method, url, **kwargs)
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            raise TransientBackupError(f"WebDAV недоступен: {exc}", code="network_error") from exc
        if 300 <= response.status_code < 400:
            raise PermanentBackupError("WebDAV вернул перенаправление; оно запрещено", code="redirect_forbidden")
        if response.status_code == 429 or response.status_code >= 500:
            raise TransientBackupError(
                f"WebDAV временно недоступен: HTTP {response.status_code}", code="webdav_transient",
            )
        if response.status_code in {401, 403}:
            raise PermanentBackupError("WebDAV отклонил авторизацию", code="webdav_auth_failed")
        if response.status_code == 404:
            raise PermanentBackupError("Объект WebDAV не найден", code="not_found")
        if response.status_code >= 400:
            raise PermanentBackupError(
                f"WebDAV отклонил запрос: HTTP {response.status_code}", code="webdav_error",
            )
        return response

    def _ensure_dirs(self) -> None:
        if not self.remote_dir:
            return
        current: list[str] = []
        for segment in self.remote_dir.split("/"):
            current.append(quote(segment, safe=""))
            url = "/".join([self.base_url.strip("/"), *current])
            try:
                with self._client() as client:
                    response = client.request("MKCOL", url)
            except (httpx.TimeoutException, httpx.TransportError) as exc:
                raise TransientBackupError(f"WebDAV недоступен: {exc}", code="network_error") from exc
            if 300 <= response.status_code < 400:
                raise PermanentBackupError("WebDAV вернул перенаправление; оно запрещено", code="redirect_forbidden")
            if response.status_code >= 500 or response.status_code == 429:
                raise TransientBackupError(f"WebDAV временно недоступен: HTTP {response.status_code}", code="webdav_transient")
            if response.status_code in {401, 403}:
                raise PermanentBackupError("WebDAV отклонил авторизацию", code="webdav_auth_failed")
            if response.status_code not in {200, 201, 204, 301, 405, 409, 501}:
                raise PermanentBackupError(f"Не удалось создать каталог WebDAV: HTTP {response.status_code}", code="webdav_error")

    def test_connection(self) -> dict:
        name = f"connection-test-{uuid.uuid4().hex}.tmp"
        payload = b"day-wallet-connection-test"
        try:
            self.put_verified(name, payload)
            read_back = self.read(name)
            if read_back != payload:
                raise PermanentBackupError("Проверочное чтение WebDAV не совпало", code="readback_mismatch")
            self.delete(name)
            return {"ok": True, "created": True, "read": True, "deleted": True}
        except BackupError:
            raise

    def put_verified(self, name: str, data: bytes) -> dict:
        validate_archive_name(name)
        self._ensure_dirs()
        staging = f".{name}.{uuid.uuid4().hex}.part"
        response = self._request("PUT", staging, content=data)
        if response.status_code not in {200, 201, 204}:
            raise PermanentBackupError(f"WebDAV не сохранил файл: HTTP {response.status_code}", code="webdav_error")
        read_back = self._request("GET", staging).content
        if read_back != data:
            try:
                self._request("DELETE", staging)
            except BackupError:
                pass
            raise PermanentBackupError("Проверочное чтение WebDAV не совпало", code="readback_mismatch")
        final_url = self._url(name)
        try:
            move = self._request("MOVE", staging, headers={"Destination": final_url, "Overwrite": "F"})
            if move.status_code not in {200, 201, 204}:
                raise PermanentBackupError(f"WebDAV не опубликовал файл: HTTP {move.status_code}", code="webdav_error")
        except PermanentBackupError as exc:
            if exc.code == "webdav_error":
                # Some WebDAV servers do not support MOVE. Publish by a fresh
                # verified PUT, then remove the staging object.
                put_final = self._request("PUT", name, content=data)
                if put_final.status_code not in {200, 201, 204}:
                    raise PermanentBackupError("WebDAV не опубликовал файл", code="webdav_error") from exc
                if self._request("GET", name).content != data:
                    raise PermanentBackupError("Проверочное чтение опубликованного файла не совпало", code="readback_mismatch") from exc
                try:
                    self._request("DELETE", staging)
                except BackupError:
                    pass
            else:
                raise
        return {"name": name, "size": len(data), "sha256": _sha256(data)}

    def read(self, name: str) -> bytes:
        return self._request("GET", name).content

    def exists(self, name: str) -> bool:
        try:
            self._request("GET", name)
            return True
        except PermanentBackupError as exc:
            if exc.code == "not_found":
                return False
            raise

    def delete(self, name: str) -> None:
        try:
            response = self._request("DELETE", name)
            if response.status_code not in {200, 202, 204, 404}:
                raise PermanentBackupError(f"WebDAV не удалил файл: HTTP {response.status_code}", code="webdav_error")
        except PermanentBackupError as exc:
            if exc.code == "not_found":
                return
            raise

    def list_names(self) -> list[str]:
        url = self._url()
        try:
            response = self._request("PROPFIND", "", headers={"Depth": "1"})
        except PermanentBackupError as exc:
            if exc.code == "not_found":
                return []
            raise
        names: list[str] = []
        try:
            root = ElementTree.fromstring(response.content)
        except ElementTree.ParseError:
            return []
        for element in root.iter():
            if element.tag.endswith("href") and element.text:
                raw = unquote(element.text.strip().rstrip("/"))
                name = raw.rsplit("/", 1)[-1]
                if name and not name.startswith(".") and NAME_RE.fullmatch(name):
                    names.append(name)
        return sorted(set(names))


def storage_from_config(kind: str, config: dict, secret: str | None = None):
    if kind == "local":
        return LocalStorage(config.get("path", ""))
    if kind == "webdav":
        return WebDAVStorage(
            config.get("url", ""),
            username=config.get("username"),
            password=secret,
            remote_dir=config.get("remote_dir", ""),
            verify_tls=bool(config.get("verify_tls", True)),
            allow_private=bool(config.get("allow_private", False)),
        )
    raise PermanentBackupError(f"Неизвестный тип хранилища: {kind}", code="invalid_config")
