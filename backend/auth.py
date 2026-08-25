"""Minimal auth for HarborFlow.

A single admin credential comes from the environment (AUTH_ADMIN_USER /
AUTH_ADMIN_PASSWORD). Passwords are verified with PBKDF2-HMAC-SHA256, and
sessions are stateless HMAC-SHA256-signed tokens (no external dependency).

Set AUTH_REQUIRED=true to enforce auth on every /api route and the /ws
handshake. Defaults to off so the localhost workflow stays frictionless.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
from typing import Any

AUTH_REQUIRED = os.getenv("AUTH_REQUIRED", "false").strip().lower() in {"1", "true", "yes", "on"}
ADMIN_USER = os.getenv("AUTH_ADMIN_USER", "admin")
ADMIN_PASSWORD = os.getenv("AUTH_ADMIN_PASSWORD", "harborflow")
SECRET = os.getenv("AUTH_SECRET", "harborflow-dev-secret-change-me")
TOKEN_TTL = 8 * 60 * 60
TOKEN_ISSUER = "harborflow"

_PBKDF2_ITERATIONS = 100_000
_SALT = os.getenv("AUTH_SALT", "").encode() if os.getenv("AUTH_SALT") else b"harborflow-auth-v1"

if AUTH_REQUIRED and SECRET == "harborflow-dev-secret-change-me":
    raise RuntimeError(
        "AUTH_SECRET must be set to a unique value when AUTH_REQUIRED=true. "
        "Set the AUTH_SECRET environment variable before starting."
    )

if AUTH_REQUIRED and ADMIN_PASSWORD in ("harborflow", "CHANGE_ME_BEFORE_DEPLOYING"):
    raise RuntimeError(
        "AUTH_ADMIN_PASSWORD must be changed from the default when AUTH_REQUIRED=true. "
        "Set a strong password via the AUTH_ADMIN_PASSWORD environment variable."
    )

if AUTH_REQUIRED and not os.getenv("AUTH_SALT"):
    import warnings as _warnings
    _warnings.warn(
        "AUTH_SALT not set — using the built-in default salt. "
        "Set a unique AUTH_SALT env var for production deployments.",
        stacklevel=2,
    )


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _unb64url(text: str) -> bytes:
    pad = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(text + pad)


def _pbkdf2(password: str) -> bytes:
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), _SALT, _PBKDF2_ITERATIONS)


def verify_password(provided: str) -> bool:
    return hmac.compare_digest(_pbkdf2(provided), _pbkdf2(ADMIN_PASSWORD))


def create_token(user: str = ADMIN_USER, role: str = "admin") -> str:
    payload = json.dumps(
        {
            "iss": TOKEN_ISSUER,
            "sub": user,
            "role": role,
            "iat": int(time.time()),
            "exp": int(time.time()) + TOKEN_TTL,
        },
        separators=(",", ":"),
    ).encode("utf-8")
    body = _b64url(payload)
    sig = _b64url(hmac.new(SECRET.encode("utf-8"), body.encode("ascii"), hashlib.sha256).digest())
    return f"{body}.{sig}"


def verify_token(token: str) -> dict[str, Any] | None:
    try:
        body, sig = token.split(".", 1)
        expected = hmac.new(SECRET.encode("utf-8"), body.encode("ascii"), hashlib.sha256).digest()
        if not hmac.compare_digest(_unb64url(sig), expected):
            return None
        payload = json.loads(_unb64url(body).decode("utf-8"))
        if payload.get("iss") != TOKEN_ISSUER or int(payload.get("exp", 0)) < int(time.time()):
            return None
        return payload
    except Exception:
        return None
