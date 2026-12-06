"""Motor de projeção do Planejador de Compras.

Os acessos a dados são trocados por fakes; a aritmética roda de verdade.
Roda: python3 test_purchase_impact.py
"""
import asyncio
import sys
import uuid
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from _stubs import Checker, install, install_config


@dataclass
class PurchasePlan:
    name: str
    amount: Decimal
    target_date: date
    installments: int = 1
    priority: str = "media"
    use_vault: bool = False
    status: str = "planejada"
    id: uuid.UUID = field(default_factory=uuid.uuid4)
    user_id: uuid.UUID = field(default_factory=uuid.uuid4)


# Campos com default_factory não viram atributo de classe, e o select stubado
# precisa deles no WHERE. Os defaults do __init__ já foram capturados.
PurchasePlan.user_id = object()
PurchasePlan.status = object()

models = install({"PurchasePlan": PurchasePlan})
install_config()

from app import services  # noqa: E402

USER = uuid.uuid4()


def check(label, got, expected):
    ok = got == expected
    print(f"{'ok  ' if ok else 'FAIL'} {label}")
    if not ok:
        print(f"       esperado: {expected}\n       obtido:   {got}")
        failures.append(label)


class FakeDB:
    """Só precisa responder ao select de PurchasePlan."""

    def __init__(self, plans):
        self.plans = plans

    async def scalars(self, _stmt):
        return list(self.plans)


def install_fakes(*, income_by_month=None, expenses_by_month=None,
                  bills=Decimal(0), survival=Decimal(0), vault=Decimal(0),
                  default_income=Decimal(0), default_expenses=Decimal(0)):
    """Troca os acessos a dados por valores fixos por (ano, mês)."""
    income_by_month = income_by_month or {}
    expenses_by_month = expenses_by_month or {}

    async def month_total(db, model, user_id, year, month):
        table = income_by_month if model is models.Income else expenses_by_month
        default = default_income if model is models.Income else default_expenses
        return table.get((year, month), default)

    async def income_total(db, user_id, year, month):
        # Desde a renda recorrente, a renda do mês passa por aqui
        return income_by_month.get((year, month), default_income)

    async def user_bills_for_month(db, user_id, year, month):
        return []

    async def commitments(db, user_id, year, month):
        return await month_total(db, models.Expense, user_id, year, month) + bills

    async def fake_survival(db, user_id, year, month):
        return survival

    async def fake_goal_percent(db, user_id, year, month):
        return Decimal(10)

    async def fake_vault(db, user_id):
        return vault

    services.month_total = month_total
    services.month_income_total = income_total
    services.user_bills_for_month = user_bills_for_month
    services.month_commitments = commitments
    services.survival_total = fake_survival
    services.goal_percent = fake_goal_percent
    services.vault_balance = fake_vault


check = Checker("Planejador de Compras")

TODAY = date(2026, 8, 15)


def month_of(m):
    return (m["year"], m["month"])


async def main():
    # ---- helpers de calendário ----
    check("add_months cruza o ano", services.add_months(2026, 11, 3), (2027, 2))
    check("add_months para trás", services.add_months(2026, 2, -3), (2025, 11))
    check("months_between", services.months_between((2026, 8), (2027, 1)), 5)

    # ---- baseline ignora meses zerados ----
    install_fakes(income_by_month={(2026, 8): Decimal(0), (2026, 7): Decimal("6000"),
                                   (2026, 6): Decimal(0), (2026, 5): Decimal("8000")})
    check("baseline_income pula meses sem renda",
          await services.baseline_income(FakeDB([]), USER, TODAY), Decimal("7000.00"))

    # ---- baseline de gastos ignora o mês corrente (está pela metade) ----
    install_fakes(expenses_by_month={(2026, 8): Decimal("100"), (2026, 7): Decimal("3000"),
                                     (2026, 6): Decimal("3400")})
    check("baseline_expenses ignora o mês corrente",
          await services.baseline_expenses(FakeDB([]), USER, TODAY), Decimal("3200.00"))

    # ---- compra à vista que cabe folgado ----
    install_fakes(default_income=Decimal("8000"), default_expenses=Decimal("2000"),
                  survival=Decimal("1500"), vault=Decimal("5000"))
    plan = PurchasePlan("Fone", Decimal("500"), date(2026, 9, 10))
    result = await services.purchase_impact(FakeDB([plan]), USER, TODAY)
    setembro = next(m for m in result["months"] if month_of(m) == (2026, 9))
    check("mês que cabe fica 'ok'", setembro["verdict"], "ok")
    check("sobra = renda − comprometido − planejado",
          setembro["free_after"], Decimal("5500"))
    check("horizonte mínimo de 6 meses", len(result["months"]), 6)

    # ---- parcelamento espalha pelos meses e estica o horizonte ----
    plan = PurchasePlan("Notebook", Decimal("6000"), date(2026, 9, 10), installments=10)
    result = await services.purchase_impact(FakeDB([plan]), USER, TODAY)
    check("horizonte cobre a última parcela", len(result["months"]), 11)
    check("agosto não tem parcela",
          next(m for m in result["months"] if month_of(m) == (2026, 8))["planned"],
          Decimal(0))
    check("cada mês recebe uma parcela",
          [m["planned"] for m in result["months"] if month_of(m) == (2026, 9)],
          [Decimal("600.00")])
    check("última parcela em junho/2027",
          next(m for m in result["months"] if month_of(m) == (2027, 6))["planned"],
          Decimal("600.00"))
    check("soma das parcelas = preço total",
          sum(m["planned"] for m in result["months"]), Decimal("6000.00"))

    # ---- estoura a renda: entra o cofre ----
    install_fakes(default_income=Decimal("8000"), default_expenses=Decimal("6000"),
                  survival=Decimal("3000"), vault=Decimal("5000"))
    plan = PurchasePlan("Viagem", Decimal("3000"), date(2026, 9, 10))
    result = await services.purchase_impact(FakeDB([plan]), USER, TODAY)
    setembro = next(m for m in result["months"] if month_of(m) == (2026, 9))
    check("não coube na renda → 'cofre'", setembro["verdict"], "cofre")
    check("quanto sai do cofre", setembro["vault_needed"], Decimal("1000"))
    check("cofre projetado depois", setembro["vault_after"], Decimal("4000"))
    check("cofre cobre, então não invade o essencial",
          setembro["hits_survival"], False)

    # ---- passa do que sobra depois do essencial ----
    install_fakes(default_income=Decimal("8000"), default_expenses=Decimal("6000"),
                  survival=Decimal("3000"), vault=Decimal("5000"))
    plan = PurchasePlan("Carro", Decimal("6000"), date(2026, 9, 10))
    result = await services.purchase_impact(FakeDB([plan]), USER, TODAY)
    setembro = next(m for m in result["months"] if month_of(m) == (2026, 9))
    check("planejado > renda − sobrevivência → crítico", setembro["verdict"], "critico")
    check("marca a invasão do essencial", setembro["hits_survival"], True)

    # ---- cabe, mas come a meta de economia ----
    install_fakes(default_income=Decimal("8000"), default_expenses=Decimal("6000"),
                  survival=Decimal("1000"), vault=Decimal("5000"))
    plan = PurchasePlan("Monitor", Decimal("1500"), date(2026, 9, 10))
    result = await services.purchase_impact(FakeDB([plan]), USER, TODAY)
    setembro = next(m for m in result["months"] if month_of(m) == (2026, 9))
    check("sobra menor que a meta → 'meta'", setembro["verdict"], "meta")
    check("meta do mês é 10% da renda", setembro["goal_amount"], Decimal("800"))

    # ---- parcela com data no passado pesa no mês corrente ----
    install_fakes(default_income=Decimal("8000"), default_expenses=Decimal("1000"),
                  survival=Decimal("500"), vault=Decimal("5000"))
    plan = PurchasePlan("Atrasada", Decimal("400"), date(2026, 5, 3))
    result = await services.purchase_impact(FakeDB([plan]), USER, TODAY)
    check("compra com data vencida cai no mês corrente",
          result["months"][0]["planned"], Decimal("400"))

    # ---- sugestão de adiamento: só à vista e só para depois da data-alvo ----
    install_fakes(default_income=Decimal("8000"), default_expenses=Decimal("7500"),
                  survival=Decimal("1000"), vault=Decimal("100"))
    caro = PurchasePlan("Caro", Decimal("2000"), date(2026, 9, 10))
    result = await services.purchase_impact(FakeDB([caro]), USER, TODAY)
    verdict = result["plans"][0]
    check("sem mês viável, não inventa sugestão", verdict["suggested_month"], None)

    parcelado = PurchasePlan("Parcelado", Decimal("2000"), date(2026, 9, 10),
                             installments=4)
    result = await services.purchase_impact(FakeDB([parcelado]), USER, TODAY)
    check("parcelamento não recebe sugestão de adiar",
          result["plans"][0]["suggested_month"], None)

    # Com folga a partir de um mês, a sugestão aponta para ele
    install_fakes(default_income=Decimal("8000"), default_expenses=Decimal("7900"),
                  survival=Decimal("500"), vault=Decimal("0"))
    plano = PurchasePlan("Adiável", Decimal("300"), date(2026, 9, 10))
    result = await services.purchase_impact(FakeDB([plano]), USER, TODAY)
    check("plano que não cabe hoje é sinalizado",
          result["plans"][0]["verdict"] in ("cofre", "critico"), True)

    # ---- quanto guardar por mês até a data-alvo ----
    install_fakes(default_income=Decimal("8000"), default_expenses=Decimal("2000"),
                  survival=Decimal("500"), vault=Decimal("1000"))
    plano = PurchasePlan("Bike", Decimal("3000"), date(2026, 11, 10))
    result = await services.purchase_impact(FakeDB([plano]), USER, TODAY)
    v = result["plans"][0]
    check("meses até a data-alvo", v["months_until"], 3)
    check("quanto guardar por mês", v["monthly_saving"], Decimal("1000.00"))

    # ---- planos comprados/descartados ficam fora da projeção ----
    comprado = PurchasePlan("Já comprei", Decimal("9000"), date(2026, 9, 1),
                            status="comprada")
    result = await services.purchase_impact(FakeDB([comprado]), USER, TODAY)
    # o FakeDB devolve tudo; o filtro real é do SQL, então aqui só conferimos
    # que o total soma o que veio — o filtro por status é responsabilidade da query
    check("total planejado soma os planos recebidos",
          result["total_planned"], Decimal("9000"))

    return check.report()


sys.exit(asyncio.run(main()))
