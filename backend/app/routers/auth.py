"""Rotas de autenticação: registro, login, recuperação de senha e Telegram."""
import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import create_access_token, get_current_user, hash_password, verify_password
from ..config import settings
from ..database import get_db
from ..mailer import build_reset_email, send_email
from ..models import PasswordReset, User
from ..schemas import (ForgotPasswordIn, ProfileUpdate, ResetPasswordIn,
                       SimpleMessage, TelegramLinkCode, Token, UserCreate, UserOut)

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register", response_model=UserOut, status_code=status.HTTP_201_CREATED)
async def register(data: UserCreate, db: AsyncSession = Depends(get_db)):
    exists = await db.scalar(select(User).where(User.email == data.email))
    if exists:
        raise HTTPException(status.HTTP_409_CONFLICT, "E-mail já cadastrado")

    user = User(name=data.name, email=data.email, password_hash=hash_password(data.password))
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return UserOut(id=user.id, name=user.name, email=user.email,
                   telegram_linked=user.telegram_chat_id is not None)


@router.post("/login", response_model=Token)
async def login(form: OAuth2PasswordRequestForm = Depends(), db: AsyncSession = Depends(get_db)):
    user = await db.scalar(select(User).where(User.email == form.username))
    if not user or not verify_password(form.password, user.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "E-mail ou senha incorretos")
    return Token(access_token=create_access_token(user.id))


@router.get("/me", response_model=UserOut)
async def me(user: User = Depends(get_current_user)):
    return UserOut(id=user.id, name=user.name, email=user.email,
                   telegram_linked=user.telegram_chat_id is not None)


@router.put("/profile", response_model=UserOut)
async def update_profile(data: ProfileUpdate, user: User = Depends(get_current_user),
                         db: AsyncSession = Depends(get_db)):
    if data.email and data.email != user.email:
        taken = await db.scalar(select(User).where(User.email == data.email))
        if taken:
            raise HTTPException(status.HTTP_409_CONFLICT, "E-mail já em uso")
        user.email = data.email
    if data.name:
        user.name = data.name
    if data.password:
        user.password_hash = hash_password(data.password)
    await db.commit()
    return UserOut(id=user.id, name=user.name, email=user.email,
                   telegram_linked=user.telegram_chat_id is not None)


@router.post("/telegram-link", response_model=TelegramLinkCode)
async def generate_telegram_link_code(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Gera um código de uso único; o usuário envia `/start <código>` ao bot."""
    code = secrets.token_hex(4)  # ex: 9f3a1c2b
    user.telegram_link_code = code
    await db.commit()
    return TelegramLinkCode(
        code=code,
        instructions=f"Abra o bot no Telegram e envie: /start {code}",
    )


# --------------------------------------------------- Recuperação de senha
def _hash_token(token: str) -> str:
    """Só o hash vai para o banco — o token existe apenas no link do e-mail."""
    return hashlib.sha256(token.encode()).hexdigest()


# Resposta única para qualquer caso: e-mail inexistente, limite estourado ou
# envio com sucesso. Dizer "esse e-mail não existe" entregaria a lista de
# usuários para quem estiver testando endereços.
FORGOT_RESPONSE = SimpleMessage(
    message="Se este e-mail estiver cadastrado, o link de recuperação chegou "
            "na caixa de entrada. Confira também o spam."
)


@router.post("/forgot-password", response_model=SimpleMessage)
async def forgot_password(data: ForgotPasswordIn, db: AsyncSession = Depends(get_db)):
    """Gera o link de redefinição e envia por e-mail."""
    user = await db.scalar(select(User).where(User.email == data.email))
    if not user:
        return FORGOT_RESPONSE

    now = datetime.now(timezone.utc)

    # Freio contra alguém encher a caixa de entrada de outra pessoa
    recent = await db.scalar(
        select(func.count(PasswordReset.id)).where(
            PasswordReset.user_id == user.id,
            PasswordReset.created_at > now - timedelta(hours=1),
        )
    )
    if recent and recent >= settings.reset_max_per_hour:
        return FORGOT_RESPONSE

    # Pedir um link novo invalida os anteriores que ainda estavam de pé
    await db.execute(
        update(PasswordReset)
        .where(PasswordReset.user_id == user.id, PasswordReset.used_at.is_(None))
        .values(used_at=now)
    )

    token = secrets.token_urlsafe(32)
    ttl = settings.reset_token_ttl_minutes
    db.add(PasswordReset(user_id=user.id, token_hash=_hash_token(token),
                         expires_at=now + timedelta(minutes=ttl)))
    await db.commit()

    link = f"{settings.frontend_origin.rstrip('/')}/redefinir-senha?token={token}"
    subject, text, html = build_reset_email(user.name, link, ttl)
    await send_email(user.email, subject, text, html)
    return FORGOT_RESPONSE


@router.post("/reset-password", response_model=SimpleMessage)
async def reset_password(data: ResetPasswordIn, db: AsyncSession = Depends(get_db)):
    """Troca a senha se o token for válido, não expirado e ainda não usado."""
    now = datetime.now(timezone.utc)
    reset = await db.scalar(
        select(PasswordReset).where(PasswordReset.token_hash == _hash_token(data.token))
    )
    if not reset or reset.used_at is not None or reset.expires_at <= now:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "Link inválido ou expirado. Peça um novo em 'Esqueci minha senha'.")

    user = await db.get(User, reset.user_id)
    if not user:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Link inválido ou expirado")

    user.password_hash = hash_password(data.password)
    # Queima este token e qualquer outro pendente da mesma conta
    await db.execute(
        update(PasswordReset)
        .where(PasswordReset.user_id == user.id, PasswordReset.used_at.is_(None))
        .values(used_at=now)
    )
    await db.commit()
    return SimpleMessage(message="Senha alterada. Faça login com a nova senha.")
