"""Lógica pura do /desfazer (sem banco nem Telegram, para testar isolado).

"Último lançamento" = o grupo de linhas com o `created_at` mais recente.
Linhas gravadas na mesma transação (ex.: as 6 parcelas de uma compra em 6x)
recebem o mesmo now() do Postgres, então saem juntas.
"""
from datetime import date, datetime
from decimal import Decimal

BRL = lambda v: f"R$ {v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")

CALLBACK_PREFIX = "undo:"
CALLBACK_CANCEL = "undo:cancel"


def choose_kind(expense_ts: datetime | None, income_ts: datetime | None) -> str | None:
    """Qual tabela tem o lançamento mais recente: 'gasto', 'renda' ou None."""
    if expense_ts is None and income_ts is None:
        return None
    if income_ts is None:
        return "gasto"
    if expense_ts is None:
        return "renda"
    return "gasto" if expense_ts >= income_ts else "renda"


def group_token(kind: str, ids: list) -> str:
    """Identifica o grupo no botão (callback_data tem limite de 64 bytes)."""
    return f"{CALLBACK_PREFIX}{kind[0]}:{min(str(i) for i in ids)}"


def _when(d: date, today: date) -> str:
    return "hoje" if d == today else f"{d:%d/%m/%Y}"


def describe_group(kind: str, rows: list[dict], today: date) -> str:
    """Texto da confirmação. rows: amount, description, date, category, paid_bill."""
    icon = "💸" if kind == "gasto" else "💰"
    first = min(rows, key=lambda r: r["date"])
    desc = first.get("description") or "—"
    cat = f" — {first['category']}" if first.get("category") else ""
    if len(rows) == 1:
        text = f"{icon} {BRL(first['amount'])}{cat} — {desc} ({_when(first['date'], today)})"
    else:
        total = sum((Decimal(str(r["amount"])) for r in rows), Decimal(0))
        amounts = {Decimal(str(r["amount"])) for r in rows}
        each = f" de {BRL(first['amount'])}" if len(amounts) == 1 else ""
        text = (f"{icon} {len(rows)} lançamentos{each} (total {BRL(total)}){cat} "
                f"— {desc}")
    bills = sorted({r["paid_bill"] for r in rows if r.get("paid_bill")})
    if bills:
        text += "\n↩️ Também desfaz o pagamento de: " + ", ".join(bills)
    return text
