"""Insight mensal automático: todo dia 1º, o bot envia o resumo do mês que
fechou, comparado ao mês anterior — escrito pela IA do usuário quando
conectada, ou um resumo calculado quando não.
"""
import logging
from datetime import date
from decimal import Decimal

from sqlalchemy import extract, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from telegram.ext import ContextTypes

from ..database import SessionLocal
from ..models import AISettings, Category, Expense, Income, User, VaultDeposit
from ..services import month_income_total

logger = logging.getLogger(__name__)

BRL = lambda v: f"R$ {v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
MONTH_NAMES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho",
               "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]


def _prev_month(year: int, month: int) -> tuple[int, int]:
    return (year - 1, 12) if month == 1 else (year, month - 1)


async def _month_numbers(db: AsyncSession, user_id, year: int, month: int) -> dict:
    async def total(model):
        return await db.scalar(
            select(func.coalesce(func.sum(model.amount), 0)).where(
                model.user_id == user_id,
                extract("year", model.date) == year,
                extract("month", model.date) == month,
            )
        )
    breakdown = await db.execute(
        select(Category.name, func.sum(Expense.amount).label("total"))
        .join(Category, Category.id == Expense.category_id)
        .where(Expense.user_id == user_id,
               extract("year", Expense.date) == year,
               extract("month", Expense.date) == month)
        .group_by(Category.name)
    )
    return {
        # recorrentes contam, então não dá para usar o sum() genérico
        "income": await month_income_total(db, user_id, year, month),
        "expenses": await total(Expense),
        "saved": await total(VaultDeposit),
        "by_category": {r.name: r.total for r in breakdown},
    }


async def build_month_facts(db: AsyncSession, user_id,
                            year: int, month: int) -> dict | None:
    """Fatos do mês fechado (year/month) vs. o mês anterior a ele."""
    prev_y, prev_m = _prev_month(year, month)
    curr = await _month_numbers(db, user_id, year, month)
    prev = await _month_numbers(db, user_id, prev_y, prev_m)
    if curr["income"] == 0 and curr["expenses"] == 0:
        return None  # mês sem movimento — não incomoda o usuário

    # Categoria que mais cresceu (maior aumento absoluto) e a maior do mês
    growth_cat, growth_amount = None, Decimal(0)
    for name, total in curr["by_category"].items():
        delta = total - prev["by_category"].get(name, Decimal(0))
        if delta > growth_amount:
            growth_cat, growth_amount = name, delta
    top_cat = max(curr["by_category"], key=curr["by_category"].get, default=None)

    expenses_delta_pct = (
        float((curr["expenses"] - prev["expenses"]) / prev["expenses"] * 100)
        if prev["expenses"] > 0 else None
    )
    return {
        "year": year, "month": month,
        "prev_year": prev_y, "prev_month": prev_m,
        "curr": curr, "prev": prev,
        "expenses_delta_pct": expenses_delta_pct,
        "growth_cat": growth_cat, "growth_amount": growth_amount,
        "top_cat": top_cat,
    }


def format_basic_insight(f: dict) -> str:
    """Resumo calculado — usado sem IA e como fallback se a IA falhar."""
    curr, prev = f["curr"], f["prev"]
    name = MONTH_NAMES[f["month"] - 1].capitalize()
    prev_name = MONTH_NAMES[f["prev_month"] - 1]
    balance = curr["income"] - curr["expenses"]

    lines = [
        f"📅 Fechamento de {name}/{f['year']}",
        "",
        f"Renda: {BRL(curr['income'])} · Gastos: {BRL(curr['expenses'])}",
        f"Saldo: {BRL(balance)} {'✅' if balance >= 0 else '🔴'}"
        + (f" · Guardado: {BRL(curr['saved'])}" if curr["saved"] else ""),
    ]
    if f["expenses_delta_pct"] is not None:
        pct = f["expenses_delta_pct"]
        if abs(pct) < 1:
            lines.append(f"Gastos praticamente iguais a {prev_name}.")
        elif pct > 0:
            lines.append(f"📈 Você gastou {pct:.0f}% a MAIS que em {prev_name}.")
        else:
            lines.append(f"📉 Você gastou {abs(pct):.0f}% a menos que em {prev_name} — boa!")
    if f["growth_cat"]:
        lines.append(f"Categoria que mais cresceu: {f['growth_cat']} "
                     f"(+{BRL(f['growth_amount'])})")
    if f["top_cat"]:
        lines.append(f"Maior gasto do mês: {f['top_cat']} "
                     f"({BRL(curr['by_category'][f['top_cat']])})")
    return "\n".join(lines)


AI_INSIGHT_PROMPT = """\
Escreva o insight mensal do fechamento de {month_name}/{year} para o Telegram.
Fatos calculados (use exatamente estes números, não invente):
{facts}

Formato: no máximo 10 linhas, direto, com emojis moderados. Inclua:
1) visão geral (renda, gastos, saldo, variação vs. mês anterior);
2) a categoria que mais cresceu e a maior do mês;
3) UMA recomendação prática e quantificada para o mês que começa."""


async def send_monthly_insights(context: ContextTypes.DEFAULT_TYPE) -> None:
    """Job do dia 1º: envia o fechamento do mês anterior a cada usuário."""
    today = date.today()
    year, month = _prev_month(today.year, today.month)

    async with SessionLocal() as db:
        users = (await db.scalars(
            select(User).where(User.telegram_chat_id.is_not(None)))).all()

        for user in users:
            try:
                facts = await build_month_facts(db, user.id, year, month)
                if facts is None:
                    continue
                text = format_basic_insight(facts)

                settings = await db.scalar(
                    select(AISettings).where(AISettings.user_id == user.id))
                if settings is not None:
                    from ..ai import DEFAULT_SYSTEM_PROMPT, call_user_ai
                    try:
                        text = await call_user_ai(
                            settings.provider, settings.api_key, settings.model,
                            settings.system_prompt or DEFAULT_SYSTEM_PROMPT,
                            [{"role": "user", "content": AI_INSIGHT_PROMPT.format(
                                month_name=MONTH_NAMES[month - 1],
                                year=year, facts=text)}],
                        )
                    except Exception:
                        logger.exception("IA falhou no insight de %s; usando resumo básico",
                                         user.id)

                await context.bot.send_message(chat_id=user.telegram_chat_id, text=text)
            except Exception:
                # Um usuário com erro não derruba o envio dos demais
                logger.exception("Falha ao enviar insight mensal para %s", user.id)
