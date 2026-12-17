from __future__ import annotations

import base64
import hashlib
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from cryptography.fernet import Fernet, InvalidToken

from app.config.settings import get_settings

_hasher = PasswordHasher()
_UPPER_RE = re.compile(r"[A-Z]")
_LOWER_RE = re.compile(r"[a-z]")
_DIGIT_RE = re.compile(r"[0-9]")
_SPECIAL_RE = re.compile(r"[^A-Za-z0-9]")


def validate_password_strength(password: str) -> str:
    if len(password) < 6:
        raise ValueError("Password must be at least 6 characters long")
    if not (_UPPER_RE.search(password) and _LOWER_RE.search(password) and _DIGIT_RE.search(password) and _SPECIAL_RE.search(password)):
        raise ValueError("Password must include uppercase, lowercase, digit, and special character")
    return password


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except VerifyMismatchError:
        return False
    except Exception:
        return False


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def create_access_token(subject: str, extra_claims: dict[str, Any] | None = None) -> tuple[str, int]:
    settings = get_settings()
    expires_delta = timedelta(minutes=settings.access_token_expire_minutes)
    now = datetime.now(timezone.utc)
    payload: dict[str, Any] = {
        "sub": subject,
        "type": "access",
        "iss": "veridox",
        "aud": "veridox-api",
        "jti": str(uuid.uuid4()),
        "iat": int(now.timestamp()),
        "exp": int((now + expires_delta).timestamp()),
    }
    if extra_claims:
        payload.update(extra_claims)
    token = jwt.encode(payload, settings.jwt_secret_key, algorithm="HS256")
    return token, int(expires_delta.total_seconds())


def decode_access_token(token: str) -> dict[str, Any]:
    settings = get_settings()
    payload = jwt.decode(
        token,
        settings.jwt_secret_key,
        algorithms=["HS256"],
        audience="veridox-api",
        issuer="veridox",
    )
    if payload.get("type") != "access":
        raise jwt.InvalidTokenError("Invalid token type")
    return payload


def _fernet_from_secret(secret: str) -> Fernet:
    derived = base64.urlsafe_b64encode(hashlib.sha256(secret.encode("utf-8")).digest())
    return Fernet(derived)


def encrypt_connector_secret(plaintext: str) -> str:
    """Encrypt connector credentials with dedicated connector_encryption_key (falling back to jwt_secret_key)."""
    settings = get_settings()
    key_material = settings.connector_encryption_key or settings.jwt_secret_key
    return _fernet_from_secret(key_material).encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_connector_secret(encrypted: str) -> str:
    """Decrypt connector credentials, falling back to jwt_secret_key for legacy secrets."""
    settings = get_settings()
    primary = settings.connector_encryption_key or settings.jwt_secret_key
    try:
        return _fernet_from_secret(primary).decrypt(encrypted.encode("utf-8")).decode("utf-8").strip()
    except InvalidToken:
        if settings.connector_encryption_key and settings.connector_encryption_key != settings.jwt_secret_key:
            return _fernet_from_secret(settings.jwt_secret_key).decrypt(encrypted.encode("utf-8")).decode("utf-8").strip()
        raise
