"""Rotas da IA: configuração (BYOK), análise financeira e chat com contexto."""
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..ai import (DEFAULT_MODELS, DEFAULT_SYSTEM_PROMPT, build_financial_context,
                  call_user_ai, describe_ai_error)
from ..auth import get_current_user
from ..database import get_db
from ..models import AISettings, User
from ..schemas import AIChatIn, AIReply, AISettingsIn, AISettingsOut

router = APIRouter(prefix="/ai", tags=["ai"])

ANALYZE_PROMPT = (
    "Analise minha situação financeira deste mês com base nos dados fornecidos. "
    "Quero saber: (1) um diagnóstico geral da saúde financeira; "
    "(2) onde estou gastando demais, com valores; "
    "(3) três ações práticas para economizar já neste mês, quantificadas; "
    "(4) se vou bater minha meta de economia e o que fazer para garantir."
)


async def _get_settings(db: AsyncSession, user: User) -> AISettings | None:
    return await db.scalar(select(AISettings).where(AISettings.user_id == user.id))


def _to_out(settings: AISettings | None) -> AISettingsOut:
    return AISettingsOut(
        connected=settings is not None,
        provider=settings.provider if settings else None,
        model=settings.model if settings else None,
        api_key_hint=f"••••{settings.api_key[-4:]}" if settings else None,
        system_prompt=(settings.system_prompt if settings and settings.system_prompt
                       else DEFAULT_SYSTEM_PROMPT),
        default_system_prompt=DEFAULT_SYSTEM_PROMPT,
        default_models=DEFAULT_MODELS,
    )


@router.get("/settings", response_model=AISettingsOut)
async def get_settings(user: User = Depends(get_current_user),
                       db: AsyncSession = Depends(get_db)):
    return _to_out(await _get_settings(db, user))


@router.put("/settings", response_model=AISettingsOut)
async def update_settings(data: AISettingsIn, user: User = Depends(get_current_user),
                          db: AsyncSession = Depends(get_db)):
    settings = await _get_settings(db, user)
    if settings is None:
        if not data.api_key:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY,
                                "Informe a chave de API para conectar")
        settings = AISettings(user_id=user.id, provider=data.provider,
                              api_key=data.api_key)
        db.add(settings)
    else:
        settings.provider = data.provider
        if data.api_key:  # vazio/None mantém a chave atual
            settings.api_key = data.api_key
    settings.model = data.model or None
    # Prompt igual ao padrão é salvo como null (segue atualizações do sistema)
    settings.system_prompt = (data.system_prompt
                              if data.system_prompt
                              and data.system_prompt.strip() != DEFAULT_SYSTEM_PROMPT.strip()
                              else None)
    await db.commit()
    await db.refresh(settings)
    return _to_out(settings)


@router.delete("/settings", status_code=status.HTTP_204_NO_CONTENT)
async def disconnect(user: User = Depends(get_current_user),
                     db: AsyncSession = Depends(get_db)):
    settings = await _get_settings(db, user)
    if settings:
        await db.delete(settings)
        await db.commit()


async def _run_ai(db: AsyncSession, user: User, messages: list[dict]) -> str:
    settings = await _get_settings(db, user)
    if settings is None:
        raise HTTPException(status.HTTP_412_PRECONDITION_FAILED,
                            "Conecte sua IA no perfil antes de usar o assistente")

    context = await build_financial_context(db, user)
    system = (settings.system_prompt or DEFAULT_SYSTEM_PROMPT) + "\n\n---\n\n" + context

    try:
        return await call_user_ai(settings.provider, settings.api_key,
                                  settings.model, system, messages)
    except Exception as exc:  # chave inválida, cota, rede — devolve legível
        raise HTTPException(status.HTTP_502_BAD_GATEWAY,
                            f"Erro ao chamar a IA ({settings.provider}): {describe_ai_error(exc)}")


@router.post("/analyze", response_model=AIReply)
async def analyze(user: User = Depends(get_current_user),
                  db: AsyncSession = Depends(get_db)):
    """Análise completa das finanças com opiniões de economia."""
    reply = await _run_ai(db, user, [{"role": "user", "content": ANALYZE_PROMPT}])
    return AIReply(reply=reply)


@router.post("/chat", response_model=AIReply)
async def chat(data: AIChatIn, user: User = Depends(get_current_user),
               db: AsyncSession = Depends(get_db)):
    """Chat com a IA especializada — o contexto financeiro vai no system prompt."""
    messages = [{"role": m.role, "content": m.content} for m in data.messages]
    reply = await _run_ai(db, user, messages)
    return AIReply(reply=reply)
