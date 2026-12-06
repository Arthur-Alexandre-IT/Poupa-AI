"""Renda recorrente: em que meses vale, que dia cai e como soma no total.

Roda: python3 test_recurring_income.py
"""
import asyncio
import sys
import uuid
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from _stubs import Checker, install, install_config


@dataclass
class Income:
    amount: Decimal
    date: date
    recurring: bool = False
    recurring_day: int | None = None
    recurring_until: date | None = None
    description: str | None = None
    type: str = "fixa"
    user_id: uuid.UUID = field(default_factory=uuid.uuid4)
    id: uuid.UUID = field(default_factory=uuid.uuid4)


Income.user_id = object()

install({"Income": Income})
install_config()

from app import services  # noqa: E402

check = Checker("Renda recorrente")


class FakeDB:
    def __init__(self, incomes):
        self.incomes = incomes

    async def scalars(self, _stmt):
        return list(self.incomes)


SALARIO = Income(Decimal("7781.25"), date(2026, 3, 5), recurring=True,
                 recurring_day=5, description="Salário")
FREELA = Income(Decimal("620"), date(2026, 8, 18), description="Freela")


async def main():
    # ---- em que meses uma recorrente vale ----
    check("vale no mês em que foi cadastrada",
          services.income_active_in(SALARIO, 2026, 3), True)
    check("vale nos meses seguintes",
          services.income_active_in(SALARIO, 2026, 12), True)
    check("vale no ano seguinte quando não tem fim",
          services.income_active_in(SALARIO, 2027, 6), True)
    check("NÃO vale antes de ter sido cadastrada",
          services.income_active_in(SALARIO, 2026, 2), False)
    check("renda avulsa nunca é 'ativa' como recorrente",
          services.income_active_in(FREELA, 2026, 8), False)

    encerrada = Income(Decimal("1000"), date(2026, 1, 10), recurring=True,
                       recurring_day=10, recurring_until=date(2026, 6, 30))
    check("recurring_until inclui o próprio mês",
          services.income_active_in(encerrada, 2026, 6), True)
    check("recurring_until corta o mês seguinte",
          services.income_active_in(encerrada, 2026, 7), False)

    # ---- que dia cai ----
    check("recorrente cai no recurring_day do mês consultado",
          services.resolve_income_date(SALARIO, 2026, 11), date(2026, 11, 5))
    dia31 = Income(Decimal("100"), date(2026, 1, 31), recurring=True, recurring_day=31)
    check("dia 31 vira 28 em fevereiro",
          services.resolve_income_date(dia31, 2026, 2), date(2026, 2, 28))
    check("dia 31 vira 30 em abril",
          services.resolve_income_date(dia31, 2026, 4), date(2026, 4, 30))
    check("avulsa mantém a própria data",
          services.resolve_income_date(FREELA, 2026, 8), date(2026, 8, 18))

    # ---- lista do mês ----
    db = FakeDB([SALARIO, FREELA])
    agosto = await services.user_incomes_for_month(db, uuid.uuid4(), 2026, 8)
    check("agosto tem o salário recorrente e o freela avulso", len(agosto), 2)
    check("ordena da data mais recente para a mais antiga",
          [item["date"] for item in agosto], [date(2026, 8, 18), date(2026, 8, 5)])

    setembro = await services.user_incomes_for_month(db, uuid.uuid4(), 2026, 9)
    check("setembro tem só o salário — o freela ficou em agosto", len(setembro), 1)
    check("o salário de setembro é a MESMA linha do banco",
          setembro[0]["income"].id, SALARIO.id)
    check("mas com a data resolvida para setembro",
          setembro[0]["date"], date(2026, 9, 5))

    fevereiro = await services.user_incomes_for_month(db, uuid.uuid4(), 2026, 2)
    check("antes do cadastro, nada aparece", len(fevereiro), 0)

    # ---- total do mês ----
    check("total de agosto soma recorrente + avulsa",
          await services.month_income_total(db, uuid.uuid4(), 2026, 8),
          Decimal("8401.25"))
    check("total de setembro tem só a recorrente",
          await services.month_income_total(db, uuid.uuid4(), 2026, 9),
          Decimal("7781.25"))
    check("mês sem renda soma zero",
          await services.month_income_total(db, uuid.uuid4(), 2026, 2), Decimal(0))
    check("um ano à frente ainda conta o salário",
          await services.month_income_total(db, uuid.uuid4(), 2027, 5),
          Decimal("7781.25"))

    # É esta a economia: uma linha no banco valendo em muitos meses
    check("a recorrente não é duplicada mês a mês no banco",
          len(db.incomes), 2)

    return check.report()


sys.exit(asyncio.run(main()))
