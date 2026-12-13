"""Criptografia de segredos guardados no banco (chaves de IA dos usuários).

Fernet (AES-128-CBC + HMAC-SHA256). O valor salvo fica "enc:v1:<token>".
A chave mestra vem de AI_KEY_ENCRYPTION_KEY no .env — perdê-la obriga cada
usuário a recadastrar a chave de IA no Perfil.

Valores sem o prefixo são texto puro legado: lidos como estão e
re-criptografados no startup (encrypt_legacy_ai_keys).
"""
from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import Text
from sqlalchemy.types import TypeDecorator

PREFIX = "enc:v1:"


class SecretDecryptError(Exception):
    """Segredo não pôde ser descriptografado (chave mestra trocada/errada)."""


def _fernet(key: str | None) -> Fernet:
    if key is None:
        from .config import settings  # import tardio: testes passam a chave direto
        key = settings.ai_key_encryption_key
    try:
        return Fernet(key.encode() if isinstance(key, str) else key)
    except (ValueError, TypeError):
        raise SecretDecryptError(
            "AI_KEY_ENCRYPTION_KEY inválida — gere uma com Fernet.generate_key()") from None


def is_encrypted(value: str | None) -> bool:
    return bool(value) and value.startswith(PREFIX)


def encrypt_secret(value: str, key: str | None = None) -> str:
    if is_encrypted(value):
        return value  # idempotente
    return PREFIX + _fernet(key).encrypt(value.encode()).decode()


def decrypt_secret(value: str, key: str | None = None) -> str:
    if not is_encrypted(value):
        return value  # legado em texto puro
    try:
        return _fernet(key).decrypt(value[len(PREFIX):].encode()).decode()
    except InvalidToken:
        # Nunca inclui o valor na mensagem
        raise SecretDecryptError(
            "Não foi possível descriptografar a chave de IA salva: a "
            "AI_KEY_ENCRYPTION_KEY mudou. Recadastre a chave no Perfil.") from None


class EncryptedText(TypeDecorator):
    """Coluna de texto criptografada de forma transparente.

    Grava sempre como "enc:v1:..."; ao ler devolve o texto puro.
    """
    impl = Text
    cache_ok = True

    def process_bind_param(self, value, dialect):
        return None if value is None else encrypt_secret(value)

    def process_result_value(self, value, dialect):
        return None if value is None else decrypt_secret(value)


async def encrypt_legacy_ai_keys(engine) -> int:
    """Re-criptografa chaves de IA ainda em texto puro. Idempotente."""
    from sqlalchemy import text
    async with engine.begin() as conn:
        rows = (await conn.execute(text(
            "select id, api_key from ai_settings where api_key not like 'enc:v1:%'"
        ))).all()
        for row_id, raw in rows:
            await conn.execute(
                text("update ai_settings set api_key = :v where id = :id"),
                {"v": encrypt_secret(raw), "id": row_id})
    return len(rows)
