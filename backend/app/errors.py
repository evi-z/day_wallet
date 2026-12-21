from __future__ import annotations


class ApiError(Exception):
    def __init__(self, status_code: int, code: str, message: str, details: dict | None = None):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details or {}


class AuthError(ApiError):
    def __init__(self, message: str = "Неверный логин или пароль"):
        super().__init__(401, "unauthorized", message)


class ForbiddenError(ApiError):
    def __init__(self, message: str = "Недостаточно прав", details: dict | None = None):
        super().__init__(403, "forbidden", message, details)


class NotFoundError(ApiError):
    def __init__(self, message: str, details: dict | None = None):
        super().__init__(404, "not_found", message, details)


class ValidationError(ApiError):
    def __init__(self, message: str, details: dict | None = None):
        super().__init__(422, "validation_error", message, details)


class ConflictError(ApiError):
    def __init__(self, message: str = "Документ изменён другим клиентом", details: dict | None = None):
        super().__init__(409, "conflict", message, details)


class CouchDBError(ApiError):
    def __init__(self, message: str, status_code: int = 502):
        super().__init__(status_code, "couchdb_error", message)


class CoreError(ApiError):
    def __init__(self, message: str, code: str = "core_error", status_code: int = 500):
        super().__init__(status_code, code, message)
