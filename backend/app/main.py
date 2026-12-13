"""Ponto de entrada: FastAPI + bot do Telegram no mesmo processo.

Rodar em desenvolvimento:
    uvicorn app.main:app --reload --port 8000
"""
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .bot.runner import build_application, start_bot, stop_bot
from .config import settings
from .crypto import encrypt_legacy_ai_keys
from .database import engine
from .routers import (ai, auth, bills, budgets, cards, dashboard, imports,
                      purchase_plans, transactions)


@asynccontextmanager
async def lifespan(app: FastAPI):
    await encrypt_legacy_ai_keys(engine)  # chaves de IA antigas em texto puro
    bot_app = build_application()
    await start_bot(bot_app)
    yield
    await stop_bot(bot_app)


app = FastAPI(
    title="Finanças Pessoais API",
    description="Backend do sistema de finanças pessoais com bot do Telegram",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_origin],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(transactions.router)
app.include_router(dashboard.router)
app.include_router(bills.router)
app.include_router(ai.router)
app.include_router(budgets.router)
app.include_router(purchase_plans.router)
app.include_router(imports.router)
app.include_router(cards.router)


@app.get("/health")
async def health():
    return {"status": "ok"}
