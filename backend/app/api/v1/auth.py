from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

import redis
from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.config.settings import get_settings
from app.core.redis_client import get_redis_client
from app.core.security import (
    create_access_token,
    generate_refresh_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.database.session import get_db
from app.middleware.request_id import get_client_ip
from app.models.identity import InternalUser, RefreshSession, Role, UserRole
from app.permissions.dependencies import (
    get_current_user,
    get_user_roles_and_permissions,
    record_access_log,
    seed_rbac,
)
from app.schemas.identity import (
    BootstrapAdminRequest,
    ChangePasswordRequest,
    LoginRequest,
    RefreshRequest,
    SessionOut,
    TokenResponse,
    UserOut,
)

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])

MAX_FAILED_ATTEMPTS = 5
LOCKOUT_MINUTES = 15
LOGIN_IP_RATE_LIMIT = 20
LOGIN_IP_WINDOW_SECONDS = 60


def _is_secure_cookie(request: Request) -> bool:
    settings = get_settings()
    if settings.app_env.lower() == "production":
        return True
    if request.url.scheme == "https":
        return True
    return request.headers.get("x-forwarded-proto", "").lower() == "https"


def _set_auth_cookies(response: Response, request: Request, tokens: TokenResponse) -> None:
    settings = get_settings()
    secure = _is_secure_cookie(request)
    response.set_cookie(
        key="veridox_access_token",
        value=tokens.access_token,
        httponly=True,
        secure=secure,
        samesite="lax",
        path="/",
        max_age=settings.access_token_expire_minutes * 60,
    )
    response.set_cookie(
        key="veridox_refresh_token",
        value=tokens.refresh_token,
        httponly=True,
        secure=secure,
        samesite="lax",
        path="/api/v1/auth",
        max_age=settings.refresh_token_expire_days * 86400,
    )


def _clear_auth_cookies(response: Response) -> None:
    response.delete_cookie(key="veridox_access_token", path="/")
    response.delete_cookie(key="veridox_refresh_token", path="/api/v1/auth")


def _check_login_rate_limit(request: Request) -> None:
    ip = get_client_ip(request)
    try:
        r = get_redis_client()
        val = r.get(f"veridox:login_rl:{ip}")
        if val and int(val) >= LOGIN_IP_RATE_LIMIT:
            raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many failed login attempts; please try again shortly")
    except HTTPException:
        raise
    except Exception:
        pass


def _record_failed_login_ip(request: Request) -> None:
    ip = get_client_ip(request)
    try:
        r = get_redis_client()
        key = f"veridox:login_rl:{ip}"
        count = r.incr(key)
        if count == 1:
            r.expire(key, LOGIN_IP_WINDOW_SECONDS)
    except Exception:
        pass


def _issue_session_tokens(db: Session, user: InternalUser, request: Request, family_id: uuid.UUID | None = None) -> TokenResponse:
    settings = get_settings()
    raw_refresh = generate_refresh_token()
    roles, perms = get_user_roles_and_permissions(db, user.id)
    access_token, expires_in = create_access_token(
        str(user.id),
        extra_claims={"email": user.email, "roles": roles, "permissions": sorted(perms)},
    )
    session = RefreshSession(
        user_id=user.id,
        token_hash=hash_token(raw_refresh),
        family_id=family_id or uuid.uuid4(),
        expires_at=datetime.now(timezone.utc) + timedelta(days=settings.refresh_token_expire_days),
        ip_address=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return TokenResponse(access_token=access_token, refresh_token=raw_refresh, expires_in=expires_in)


@router.post("/bootstrap", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def bootstrap_admin(payload: BootstrapAdminRequest, request: Request, db: Session = Depends(get_db)) -> UserOut:
    seed_rbac(db)
    user_count = db.scalar(select(func.count()).select_from(InternalUser)) or 0
    if user_count > 0:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Bootstrap already completed")

    user = InternalUser(
        email=payload.email.lower(),
        display_name=payload.display_name,
        password_hash=hash_password(payload.password),
        status="active",
    )
    db.add(user)
    db.flush()

    super_admin = db.scalar(select(Role).where(Role.name == "Super Admin"))
    if super_admin:
        db.add(UserRole(user_id=user.id, role_id=super_admin.id))
    db.commit()
    db.refresh(user)

    record_access_log(
        db,
        action="auth.bootstrap_admin",
        status_val="success",
        user_id=user.id,
        actor_email=user.email,
        resource_type="internal_user",
        resource_id=str(user.id),
        request=request,
    )
    roles, perms = get_user_roles_and_permissions(db, user.id)
    return UserOut(
        id=user.id,
        email=user.email,
        display_name=user.display_name,
        status=user.status,
        must_change_password=user.must_change_password,
        roles=roles,
        permissions=sorted(perms),
        created_at=user.created_at,
    )


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)) -> TokenResponse:
    _check_login_rate_limit(request)
    now = datetime.now(timezone.utc)
    user = db.scalar(select(InternalUser).where(InternalUser.email == payload.email.lower()))
    if not user:
        _record_failed_login_ip(request)
        record_access_log(db, action="auth.login", status_val="failure", actor_email=payload.email.lower(), request=request, details={"reason": "unknown_user"})
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")

    if user.locked_until and user.locked_until > now:
        record_access_log(db, action="auth.login", status_val="denied", user_id=user.id, actor_email=user.email, request=request, details={"reason": "account_locked"})
        raise HTTPException(status_code=status.HTTP_423_LOCKED, detail="Account temporarily locked")

    if user.status != "active":
        record_access_log(db, action="auth.login", status_val="denied", user_id=user.id, actor_email=user.email, request=request, details={"reason": f"status_{user.status}"})
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account is not active")

    if not verify_password(payload.password, user.password_hash):
        _record_failed_login_ip(request)
        user.failed_login_attempts += 1
        if user.failed_login_attempts >= MAX_FAILED_ATTEMPTS:
            user.locked_until = now + timedelta(minutes=LOCKOUT_MINUTES)
        db.commit()
        record_access_log(db, action="auth.login", status_val="failure", user_id=user.id, actor_email=user.email, request=request, details={"reason": "bad_password", "failed_attempts": user.failed_login_attempts})
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")

    user.failed_login_attempts = 0
    user.locked_until = None
    user.last_login_at = now
    db.commit()

    tokens = _issue_session_tokens(db, user, request)
    _set_auth_cookies(response, request, tokens)
    record_access_log(db, action="auth.login", status_val="success", user_id=user.id, actor_email=user.email, request=request)
    return tokens


@router.post("/refresh", response_model=TokenResponse)
def refresh_tokens(
    request: Request,
    response: Response,
    payload: RefreshRequest | None = Body(default=None),
    db: Session = Depends(get_db),
) -> TokenResponse:
    now = datetime.now(timezone.utc)
    raw_refresh = (payload.refresh_token if payload else None) or request.cookies.get("veridox_refresh_token")
    if not raw_refresh:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Refresh token required")
    token_digest = hash_token(raw_refresh)
    session = db.scalar(select(RefreshSession).where(RefreshSession.token_hash == token_digest))
    if not session:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token")

    if session.revoked_at is not None:
        # Refresh token reuse detected: revoke entire family in a single SP call
        db.execute(
            text("CALL public.sp_revoke_session_family(:family_id, :revoked_at, NULL)"),
            {"family_id": session.family_id, "revoked_at": now},
        )
        db.commit()
        _clear_auth_cookies(response)
        record_access_log(db, action="auth.refresh_reuse_detected", status_val="denied", user_id=session.user_id, resource_type="refresh_session", resource_id=str(session.id), request=request)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Refresh token already used; session family revoked")

    if session.expires_at <= now:
        _clear_auth_cookies(response)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Refresh token expired")

    user = db.get(InternalUser, session.user_id)
    if not user or user.status != "active":
        _clear_auth_cookies(response)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User inactive")

    session.revoked_at = now
    new_tokens = _issue_session_tokens(db, user, request, family_id=session.family_id)
    new_sess = db.scalar(select(RefreshSession).where(RefreshSession.token_hash == hash_token(new_tokens.refresh_token)))
    if new_sess:
        session.replaced_by_session_id = new_sess.id
        db.commit()

    _set_auth_cookies(response, request, new_tokens)
    record_access_log(db, action="auth.refresh", status_val="success", user_id=user.id, actor_email=user.email, request=request)
    return new_tokens


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    payload: RefreshRequest | None = Body(default=None),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    raw_refresh = (payload.refresh_token if payload else None) or request.cookies.get("veridox_refresh_token")
    if raw_refresh:
        session = db.scalar(select(RefreshSession).where(RefreshSession.token_hash == hash_token(raw_refresh)))
        if session and session.revoked_at is None:
            session.revoked_at = datetime.now(timezone.utc)
            db.commit()
            record_access_log(db, action="auth.logout", status_val="success", user_id=session.user_id, resource_type="refresh_session", resource_id=str(session.id), request=request)
    _clear_auth_cookies(response)
    return {"logged_out": True}


@router.post("/logout-all")
def logout_all_sessions(
    request: Request,
    response: Response,
    user: InternalUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    now = datetime.now(timezone.utc)
    revoked_count = db.execute(
        text("CALL public.sp_revoke_user_sessions(:user_id, :revoked_at, NULL)"),
        {"user_id": user.id, "revoked_at": now},
    ).scalar_one()
    db.commit()
    _clear_auth_cookies(response)
    record_access_log(db, action="auth.logout_all", status_val="success", user_id=user.id, actor_email=user.email, request=request, details={"revoked_count": revoked_count})
    return {"revoked_count": revoked_count}


@router.get("/me", response_model=UserOut)
def get_me(user: InternalUser = Depends(get_current_user), db: Session = Depends(get_db)) -> UserOut:
    roles, perms = get_user_roles_and_permissions(db, user.id)
    return UserOut(
        id=user.id,
        email=user.email,
        display_name=user.display_name,
        status=user.status,
        must_change_password=user.must_change_password,
        roles=roles,
        permissions=sorted(perms),
        created_at=user.created_at,
    )


@router.post("/change-password")
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    user: InternalUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    if not verify_password(payload.current_password, user.password_hash):
        record_access_log(db, action="auth.change_password", status_val="failure", user_id=user.id, actor_email=user.email, request=request)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Current password is incorrect")

    user.password_hash = hash_password(payload.new_password)
    user.must_change_password = False
    now = datetime.now(timezone.utc)
    for sess in db.scalars(select(RefreshSession).where(RefreshSession.user_id == user.id, RefreshSession.revoked_at.is_(None))).all():
        sess.revoked_at = now
    db.commit()
    record_access_log(db, action="auth.change_password", status_val="success", user_id=user.id, actor_email=user.email, request=request)
    return {"changed": True}


@router.get("/sessions", response_model=list[SessionOut])
def list_my_sessions(user: InternalUser = Depends(get_current_user), db: Session = Depends(get_db)) -> list[SessionOut]:
    rows = db.scalars(select(RefreshSession).where(RefreshSession.user_id == user.id).order_by(RefreshSession.created_at.desc())).all()
    return [
        SessionOut(
            id=s.id,
            family_id=s.family_id,
            expires_at=s.expires_at,
            revoked_at=s.revoked_at,
            ip_address=s.ip_address,
            user_agent=s.user_agent,
            created_at=s.created_at,
        )
        for s in rows
    ]


@router.post("/sessions/{session_id}/revoke")
def revoke_my_session(
    session_id: uuid.UUID,
    request: Request,
    user: InternalUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    session = db.scalar(select(RefreshSession).where(RefreshSession.id == session_id, RefreshSession.user_id == user.id))
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    if session.revoked_at is None:
        session.revoked_at = datetime.now(timezone.utc)
        db.commit()
    record_access_log(db, action="auth.session_revoked", status_val="success", user_id=user.id, actor_email=user.email, resource_type="refresh_session", resource_id=str(session.id), request=request)
    return {"revoked": True}
