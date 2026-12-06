"""Lembrete de contas vencidas: varredura de meses, guardas e formatação.

Roda: python3 test_overdue.py
"""
import asyncio
import sys
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal

from _stubs import Checker, install, install_config


@dataclass
class Bill:
    name: str
    amount: Decimal
    recurring: bool
    due_day: int | None = None
    due_date: date | None = None
    recurring_until: date | None = None
    active: bool = True
    essential: bool = False
    priority: str = "media"
    created_at: datetime | None = None
    user_id: uuid.UUID = field(default_factory=uuid.uuid4)
    id: uuid.UUID = field(default_factory=uuid.uuid4)


# Campos com default_factory não viram atributo de classe; o select stubado
# precisa deles para montar o WHERE. Os defaults do __init__ já foram
# capturados na criação da dataclass, então as instâncias não mudam.
class _Col:
    def is_(self, *a, **k):
        return self


Bill.active = _Col()

models = install({"Bill": Bill})
install_config()

from app import services  # noqa: E402


class FakeDB:
    """Só precisa devolver as contas e saber quais estão pagas."""

    def __init__(self, bills, paid=()):
        self.bills = bills
        self.paid = set(paid)

    async def scalars(self, _stmt):
        return list(self.bills)


async def fake_is_bill_paid(db, bill, year, month):
    return (bill.name, year, month) in db.paid


services.is_bill_paid = fake_is_bill_paid

check = Checker("Contas vencidas")

TODAY = date(2026, 8, 24)
CREATED = datetime(2026, 1, 10)


async def main():
    # months_back: mês corrente + 3 anteriores, cruzando o ano
    check("months_back atravessa o ano",
          services.months_back(date(2026, 2, 24), 3),
          [(2025, 11), (2025, 12), (2026, 1), (2026, 2)])

    aluguel = Bill("Aluguel", Decimal("1850"), True, due_day=5, created_at=CREATED)
    net = Bill("Internet", Decimal("119.90"), True, due_day=12, created_at=CREATED)
    ipva = Bill("IPVA", Decimal("640"), False, due_date=date(2026, 8, 22), created_at=CREATED)

    # Aluguel atrasado em jun/jul/ago; internet paga sempre; IPVA venceu dia 22
    paid = [("Internet", 2026, m) for m in (5, 6, 7, 8)]
    paid += [("Aluguel", 2026, 5)]
    db = FakeDB([aluguel, net, ipva], paid)
    got = await services.bills_overdue(db, TODAY, 3)
    check("varre meses anteriores e ignora conta paga",
          [(b.name, d.isoformat()) for b, d in got],
          [("Aluguel", "2026-06-05"), ("Aluguel", "2026-07-05"),
           ("Aluguel", "2026-08-05"), ("IPVA", "2026-08-22")])

    # Vencimento futuro no mês corrente não é atraso
    futura = Bill("Cartão", Decimal("300"), True, due_day=28, created_at=CREATED)
    got = await services.bills_overdue(FakeDB([futura]), TODAY, 3)
    check("dia 28 com hoje 24 não conta como atraso no mês corrente",
          [(b.name, d.isoformat()) for b, d in got],
          [("Cartão", "2026-05-28"), ("Cartão", "2026-06-28"), ("Cartão", "2026-07-28")])

    # Recorrente criada hoje não gera atraso retroativo
    nova = Bill("Academia", Decimal("99"), True, due_day=5,
                created_at=datetime(2026, 8, 20))
    got = await services.bills_overdue(FakeDB([nova]), TODAY, 3)
    check("conta criada este mês só atrasa a partir da criação",
          [(b.name, d.isoformat()) for b, d in got], [("Academia", "2026-08-05")])

    # recurring_until encerra a recorrência
    encerrada = Bill("Curso", Decimal("250"), True, due_day=10,
                     recurring_until=date(2026, 6, 30), created_at=CREATED)
    got = await services.bills_overdue(FakeDB([encerrada]), TODAY, 3)
    check("recurring_until corta os meses seguintes",
          [(b.name, d.isoformat()) for b, d in got],
          [("Curso", "2026-05-10"), ("Curso", "2026-06-10")])

    # Conta única de outro mês não é repetida em cada mês varrido
    unica = Bill("IPVA", Decimal("640"), False, due_date=date(2026, 6, 22),
                 created_at=CREATED)
    got = await services.bills_overdue(FakeDB([unica]), TODAY, 3)
    check("conta única aparece uma vez só",
          [(b.name, d.isoformat()) for b, d in got], [("IPVA", "2026-06-22")])

    # Mês curto: dia 31 vira o último dia de fevereiro
    curto = Bill("Fatura", Decimal("100"), True, due_day=31, created_at=CREATED)
    got = await services.bills_overdue(FakeDB([curto]), date(2026, 3, 15), 1)
    check("due_day 31 vira 28/02 em fevereiro",
          [d.isoformat() for _, d in got], ["2026-02-28"])

    # inactive bill fica de fora do select real (WHERE active) — não testado aqui

    # ---- formatação do texto ----
    import types
    sys.modules["telegram"] = types.ModuleType("telegram")
    tg_ext = types.ModuleType("telegram.ext")
    tg_ext.ContextTypes = types.SimpleNamespace(DEFAULT_TYPE=object)
    sys.modules["telegram.ext"] = tg_ext
    sys.modules["app.database"] = types.SimpleNamespace(SessionLocal=None)
    from app.bot import reminders

    check("rótulo de 1 dia", reminders.overdue_label(date(2026, 8, 23), TODAY),
          "venceu ontem")
    check("rótulo de vários dias", reminders.overdue_label(date(2026, 6, 5), TODAY),
          "venceu há 80 dias")
    check("data do mesmo ano", reminders.fmt_due(date(2026, 8, 5), TODAY), "05/08")
    check("data de outro ano", reminders.fmt_due(date(2025, 12, 5), TODAY), "05/12/2025")
    check("BRL", reminders.BRL(Decimal("1850")), "R$ 1.850,00")

    # Mensagem completa, com os três blocos
    groups = {
        "overdue": [(aluguel, date(2026, 7, 5)), (aluguel, date(2026, 8, 5))],
        "today": [ipva],
        "tomorrow": [net],
    }
    print("\n--- mensagem de exemplo ---")
    print(reminders.build_reminder_text(groups, TODAY))
    print("---------------------------\n")

    # Sem atraso: o bloco vermelho some e não sobra linha em branco no topo
    so_hoje = {"overdue": [], "today": [ipva], "tomorrow": []}
    check("sem atraso, primeiro bloco é o de hoje",
          reminders.build_reminder_text(so_hoje, TODAY).splitlines()[2],
          "⏰ VENCEM HOJE:")

    return check.report()


sys.exit(asyncio.run(main()))
