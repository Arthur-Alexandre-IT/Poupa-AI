"""Lembretes diários de vencimento, enviados pelo JobQueue do bot.

Todo dia no horário configurado (padrão 09:00 America/Sao_Paulo), cada usuário
com Telegram vinculado recebe uma mensagem com as contas não pagas que estão EM
ATRASO, as que vencem HOJE e as que vencem AMANHÃ.
"""
from collections import defaultdict
from datetime import date, timedelta

from telegram.ext import ContextTypes

from ..config import settings
from ..database import SessionLocal
from ..models import User
from ..services import bills_due_on, bills_overdue

BRL = lambda v: f"R$ {v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def fmt_due(due: date, today: date) -> str:
    """Vencimento curto (05/08); mostra o ano quando é de outro ano."""
    return due.strftime("%d/%m") if due.year == today.year else due.strftime("%d/%m/%Y")


def overdue_label(due: date, today: date) -> str:
    days = (today - due).days
    return "venceu ontem" if days == 1 else f"venceu há {days} dias"


def build_reminder_text(groups: dict, today: date) -> str:
    """Monta a mensagem de um usuário a partir dos três grupos de contas."""
    lines = ["🔔 Lembrete de vencimentos\n"]
    if groups["overdue"]:
        total = sum(b.amount for b, _ in groups["overdue"])
        lines.append("🔴 EM ATRASO:")
        lines += [
            f"  • {b.name} — {BRL(b.amount)} "
            f"({fmt_due(due, today)}, {overdue_label(due, today)})"
            for b, due in groups["overdue"]
        ]
        lines.append(f"  Total em atraso: {BRL(total)}")
    if groups["today"]:
        if groups["overdue"]:
            lines.append("")
        lines.append("⏰ VENCEM HOJE:")
        lines += [f"  • {b.name} — {BRL(b.amount)}" for b in groups["today"]]
    if groups["tomorrow"]:
        if groups["overdue"] or groups["today"]:
            lines.append("")
        lines.append("🟡 Vencem amanhã:")
        lines += [f"  • {b.name} — {BRL(b.amount)}" for b in groups["tomorrow"]]
    lines.append("\nApós pagar, envie: /pagar <nome da conta>")
    return "\n".join(lines)


async def send_due_bill_reminders(context: ContextTypes.DEFAULT_TYPE) -> None:
    today = date.today()
    tomorrow = today + timedelta(days=1)

    async with SessionLocal() as db:
        overdue = await bills_overdue(db, today, settings.overdue_lookback_months)
        due_today = await bills_due_on(db, today)
        due_tomorrow = await bills_due_on(db, tomorrow)

        # Agrupa por usuário para mandar uma única mensagem por pessoa
        per_user: dict = defaultdict(lambda: {"overdue": [], "today": [], "tomorrow": []})
        for bill, due in overdue:
            per_user[bill.user_id]["overdue"].append((bill, due))
        for bill, _ in due_today:
            per_user[bill.user_id]["today"].append(bill)
        for bill, _ in due_tomorrow:
            per_user[bill.user_id]["tomorrow"].append(bill)

        for user_id, groups in per_user.items():
            user = await db.get(User, user_id)
            if not user or not user.telegram_chat_id:
                continue

            try:
                await context.bot.send_message(
                    chat_id=user.telegram_chat_id,
                    text=build_reminder_text(groups, today),
                )
            except Exception:
                # Usuário pode ter bloqueado o bot — não derruba o job dos demais
                continue
