"""Regras de negócio compartilhadas entre a API e o bot do Telegram."""
import calendar
import uuid
from datetime import date
from decimal import Decimal

from sqlalchemy import extract, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .models import (Bill, BillPayment, CategoryBudget, CreditCard, Expense,
                     Income, PurchasePlan, SavingsGoal, VaultDeposit)

DEFAULT_GOAL_PERCENT = Decimal("10")  # padrão da planilha: guardar 10% da renda
CAP_WARNING_RATIO = Decimal("0.90")   # alerta quando faltar 10% para o teto


async def month_total(db: AsyncSession, model, user_id: uuid.UUID,
                      year: int, month: int) -> Decimal:
    return await db.scalar(
        select(func.coalesce(func.sum(model.amount), 0)).where(
            model.user_id == user_id,
            extract("year", model.date) == year,
            extract("month", model.date) == month,
        )
    )


async def goal_percent(db: AsyncSession, user_id: uuid.UUID,
                       year: int, month: int) -> Decimal:
    goal = await db.scalar(
        select(SavingsGoal).where(SavingsGoal.user_id == user_id,
                                  SavingsGoal.year == year,
                                  SavingsGoal.month == month)
    )
    return goal.target_percent if goal else DEFAULT_GOAL_PERCENT


async def spending_cap_status(db: AsyncSession, user_id: uuid.UUID,
                              year: int, month: int) -> dict:
    """Teto de gastos do mês: renda × (100 − meta%).

    Ex.: meta de guardar 20% ⇒ teto = 80% da renda.
    Retorna renda, gastos, teto e % do teto já usado.
    """
    income = await month_income_total(db, user_id, year, month)
    expenses = await month_total(db, Expense, user_id, year, month)
    percent = await goal_percent(db, user_id, year, month)
    cap = income * (100 - percent) / 100
    return {
        "income": income,
        "expenses": expenses,
        "goal_percent": percent,
        "cap": cap,
        "cap_used_percent": (expenses / cap * 100) if cap > 0 else Decimal(0),
        "remaining": cap - expenses,
    }


def cap_alert(prev_expenses: Decimal, new_expenses: Decimal, cap: Decimal) -> str | None:
    """Alerta apenas no lançamento que CRUZA um limiar (evita repetir todo gasto).

    - cruzou o teto        → alerta de teto batido
    - cruzou 90% do teto   → faltam menos de 10% para o teto
    """
    if cap <= 0:
        return None
    warning_line = cap * CAP_WARNING_RATIO
    if prev_expenses < cap <= new_expenses:
        return "🚨 TETO DE GASTOS ATINGIDO! Você bateu o limite do mês."
    if prev_expenses < warning_line <= new_expenses:
        return "⚠️ Atenção: faltam menos de 10% para bater o teto de gastos do mês."
    return None


def build_installments(total: Decimal, n: int, start: date) -> list[tuple[Decimal, date]]:
    """Divide `total` em n parcelas mensais a partir de `start`.

    Cada parcela = total/n arredondado a centavos; a última absorve a sobra.
    O dia se mantém nos meses seguintes (limitado ao último dia do mês).
    """
    base = (total / n).quantize(Decimal("0.01"))
    result = []
    for i in range(n):
        month_index = start.month - 1 + i
        year = start.year + month_index // 12
        month = month_index % 12 + 1
        day = min(start.day, calendar.monthrange(year, month)[1])
        amount = total - base * (n - 1) if i == n - 1 else base
        result.append((amount, date(year, month, day)))
    return result


async def category_budget_status(db: AsyncSession, user_id: uuid.UUID,
                                 category_id: int, year: int, month: int) -> dict | None:
    """Orçamento da categoria no mês (None se não houver limite definido)."""
    budget = await db.scalar(
        select(CategoryBudget).where(CategoryBudget.user_id == user_id,
                                     CategoryBudget.category_id == category_id)
    )
    if budget is None:
        return None
    spent = await db.scalar(
        select(func.coalesce(func.sum(Expense.amount), 0)).where(
            Expense.user_id == user_id,
            Expense.category_id == category_id,
            extract("year", Expense.date) == year,
            extract("month", Expense.date) == month,
        )
    )
    return {"limit": budget.monthly_limit, "spent": spent}


def budget_alert(prev_spent: Decimal, new_spent: Decimal,
                 limit: Decimal, category_name: str) -> str | None:
    """Alerta só no lançamento que CRUZA 90% ou 100% do orçamento da categoria."""
    if limit <= 0:
        return None
    if prev_spent < limit <= new_spent:
        return (f"🚨 Orçamento de {category_name} ESTOURADO! "
                f"Limite do mês era R$ {limit:.2f}".replace(".", ","))
    if prev_spent < limit * CAP_WARNING_RATIO <= new_spent:
        return (f"⚠️ Você já usou mais de 90% do orçamento de {category_name} "
                f"(limite: R$ {limit:.2f})".replace(".", ","))
    return None


def resolve_due_date(bill: Bill, year: int, month: int) -> date:
    """Vencimento da conta no mês: única usa due_date; recorrente usa due_day
    (limitado ao último dia do mês — ex.: dia 31 em fevereiro vira 28/29)."""
    if not bill.recurring:
        return bill.due_date
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, min(bill.due_day, last_day))


def recurring_active_in(bill: Bill, year: int, month: int) -> bool:
    """Conta recorrente vale no mês? `recurring_until` é o último mês, inclusive."""
    if not bill.recurring:
        return True  # única: filtrada por due_date em outro lugar
    if bill.recurring_until is None:
        return True
    return (year, month) <= (bill.recurring_until.year, bill.recurring_until.month)


async def is_bill_paid(db: AsyncSession, bill: Bill, year: int, month: int) -> bool:
    payment = await db.scalar(
        select(BillPayment).where(BillPayment.bill_id == bill.id,
                                  BillPayment.year == year,
                                  BillPayment.month == month)
    )
    return payment is not None


async def user_bills_for_month(db: AsyncSession, user_id: uuid.UUID,
                               year: int, month: int) -> list[dict]:
    """Instâncias de contas do mês (recorrentes + únicas que vencem nele),
    cada uma com vencimento resolvido e status de pagamento."""
    rows = await db.scalars(
        select(Bill).where(Bill.user_id == user_id, Bill.active.is_(True))
    )
    result = []
    for bill in rows:
        if not bill.recurring and (bill.due_date.year, bill.due_date.month) != (year, month):
            continue
        if not recurring_active_in(bill, year, month):
            continue
        result.append({
            "bill": bill,
            "due": resolve_due_date(bill, year, month),
            "paid": await is_bill_paid(db, bill, year, month),
        })
    result.sort(key=lambda item: item["due"])
    return result


async def survival_total(db: AsyncSession, user_id: uuid.UUID,
                         year: int, month: int) -> Decimal:
    """Custo de sobrevivência do mês: soma do que está marcado como essencial.

    = gastos essenciais já lançados + contas essenciais AINDA não pagas
    (ao pagar, a conta vira um gasto essencial — sem contar duas vezes).
    """
    expenses = await db.scalar(
        select(func.coalesce(func.sum(Expense.amount), 0)).where(
            Expense.user_id == user_id,
            Expense.essential.is_(True),
            extract("year", Expense.date) == year,
            extract("month", Expense.date) == month,
        )
    )
    bills = await user_bills_for_month(db, user_id, year, month)
    pending_bills = sum(
        (item["bill"].amount for item in bills
         if item["bill"].essential and not item["paid"]),
        Decimal(0),
    )
    return expenses + pending_bills


async def bills_due_on(db: AsyncSession, target: date) -> list[tuple[Bill, date]]:
    """Todas as contas (de todos os usuários) não pagas que vencem em `target`."""
    rows = await db.scalars(select(Bill).where(Bill.active.is_(True)))
    due = []
    for bill in rows:
        if not recurring_active_in(bill, target.year, target.month):
            continue
        resolved = resolve_due_date(bill, target.year, target.month)
        if resolved == target and not await is_bill_paid(db, bill, target.year, target.month):
            due.append((bill, resolved))
    return due


def months_back(today: date, count: int) -> list[tuple[int, int]]:
    """(ano, mês) do mês corrente e dos `count` anteriores, do mais antigo ao atual."""
    months = []
    year, month = today.year, today.month
    for _ in range(count + 1):
        months.append((year, month))
        month -= 1
        if month == 0:
            year, month = year - 1, 12
    return sorted(months)


async def bills_overdue(db: AsyncSession, today: date,
                        lookback_months: int = 3) -> list[tuple[Bill, date]]:
    """Contas (de todos os usuários) não pagas cujo vencimento já passou.

    Varre o mês corrente e os `lookback_months` anteriores — uma recorrente pode
    estar em atraso há vários meses, cada mês contando como uma pendência. Meses
    anteriores à criação da conta são ignorados, para não inventar atraso em
    recorrente recém-cadastrada.
    """
    rows = await db.scalars(select(Bill).where(Bill.active.is_(True)))
    overdue: list[tuple[Bill, date]] = []
    for bill in rows:
        created = bill.created_at.date() if bill.created_at else None
        for year, month in months_back(today, lookback_months):
            if created and (year, month) < (created.year, created.month):
                continue
            if not bill.recurring and (bill.due_date.year, bill.due_date.month) != (year, month):
                continue
            if not recurring_active_in(bill, year, month):
                continue
            due = resolve_due_date(bill, year, month)
            if due >= today or await is_bill_paid(db, bill, year, month):
                continue
            overdue.append((bill, due))
    overdue.sort(key=lambda item: item[1])
    return overdue


# --------------------------------------------------- Planejador de Compras
PLAN_HORIZON_MIN = 6    # projeta pelo menos meio ano à frente
PLAN_HORIZON_MAX = 24   # ...e no máximo dois anos


def add_months(year: int, month: int, delta: int) -> tuple[int, int]:
    index = month - 1 + delta
    return year + index // 12, index % 12 + 1


def months_between(start: tuple[int, int], end: tuple[int, int]) -> int:
    """Quantos meses de `start` até `end` (negativo se `end` já passou)."""
    return (end[0] - start[0]) * 12 + (end[1] - start[1])


def plan_schedule(plan: PurchasePlan) -> list[tuple[Decimal, date]]:
    """Parcelas da compra planejada: 1ª na data-alvo, as demais mês a mês."""
    return build_installments(plan.amount, plan.installments, plan.target_date)


async def baseline_income(db: AsyncSession, user_id: uuid.UUID,
                          today: date) -> Decimal:
    """Renda mensal de referência para projetar meses futuros.

    Média dos até 3 últimos meses com renda lançada (ignorando meses zerados,
    que normalmente são só falta de lançamento). Sem histórico nenhum, cai no
    mês corrente — que pode ser 0, e aí o frontend avisa que falta renda.
    """
    values = []
    for back in range(0, 4):
        year, month = add_months(today.year, today.month, -back)
        total = await month_income_total(db, user_id, year, month)
        if total and total > 0:
            values.append(total)
        if len(values) == 3:
            break
    if not values:
        return Decimal(0)
    return (sum(values) / len(values)).quantize(Decimal("0.01"))


async def baseline_expenses(db: AsyncSession, user_id: uuid.UUID,
                            today: date) -> Decimal:
    """Gasto mensal típico, para estimar meses futuros.

    Só as contas recorrentes são conhecidas de antemão; mercado, combustível e
    afins não estão lançados no futuro. Sem isso a projeção fica otimista e diz
    que cabe compra que não cabe. Usa os até 3 últimos meses FECHADOS — o mês
    corrente está pela metade e puxaria a média para baixo.
    """
    values = []
    for back in range(1, 5):
        year, month = add_months(today.year, today.month, -back)
        total = await month_total(db, Expense, user_id, year, month)
        if total and total > 0:
            values.append(total)
        if len(values) == 3:
            break
    if not values:
        return Decimal(0)
    return (sum(values) / len(values)).quantize(Decimal("0.01"))


async def vault_balance(db: AsyncSession, user_id: uuid.UUID) -> Decimal:
    """Saldo acumulado do cofre (todos os depósitos, desde sempre)."""
    return await db.scalar(
        select(func.coalesce(func.sum(VaultDeposit.amount), 0))
        .where(VaultDeposit.user_id == user_id)
    )


async def month_commitments(db: AsyncSession, user_id: uuid.UUID,
                            year: int, month: int) -> Decimal:
    """Tudo que já está comprometido no mês: gastos lançados + contas não
    pagas. Conta paga vira Expense, então não há dupla contagem."""
    expenses = await month_total(db, Expense, user_id, year, month)
    bills = await user_bills_for_month(db, user_id, year, month)
    unpaid = sum((item["bill"].amount for item in bills if not item["paid"]),
                 Decimal(0))
    return expenses + unpaid


def month_verdict(free_after: Decimal, goal_amount: Decimal,
                  hits_survival: bool, vault_covers: bool) -> str:
    """Semáforo do mês, do pior para o melhor caso.

    critico — o essencial fica descoberto, ou nem o cofre cobre o rombo
    cofre   — não cabe na renda do mês, mas a reserva absorve
    meta    — cabe na renda, porém come a meta de economia do mês
    ok      — cabe e ainda bate a meta
    """
    if hits_survival or (free_after < 0 and not vault_covers):
        return "critico"
    if free_after < 0:
        return "cofre"
    if free_after < goal_amount:
        return "meta"
    return "ok"


VERDICT_RANK = {"ok": 0, "meta": 1, "cofre": 2, "critico": 3}


async def purchase_impact(db: AsyncSession, user_id: uuid.UUID,
                          today: date | None = None) -> dict:
    """Projeta o impacto das compras planejadas mês a mês.

    Para cada mês do horizonte compara a renda (real quando já lançada,
    estimada pela média histórica quando futura) com o que já está
    comprometido e com as parcelas planejadas, e classifica o mês.
    """
    today = today or date.today()
    start = (today.year, today.month)

    plans = list(await db.scalars(
        select(PurchasePlan).where(PurchasePlan.user_id == user_id,
                                   PurchasePlan.status == "planejada")
    ))

    # Parcelas de cada plano indexadas por (ano, mês)
    schedules = {plan.id: plan_schedule(plan) for plan in plans}
    per_month: dict[tuple[int, int], list[dict]] = {}
    for plan in plans:
        for index, (amount, due) in enumerate(schedules[plan.id], start=1):
            key = (due.year, due.month)
            if months_between(start, key) < 0:
                key = start   # parcela com data no passado pesa no mês corrente
            per_month.setdefault(key, []).append({
                "plan_id": plan.id, "name": plan.name, "amount": amount,
                "installment": index, "installments": plan.installments,
                "priority": plan.priority,
            })

    horizon = PLAN_HORIZON_MIN
    if per_month:
        horizon = max(horizon, max(months_between(start, k) for k in per_month) + 1)
    horizon = min(horizon, PLAN_HORIZON_MAX)

    base_income = await baseline_income(db, user_id, today)
    base_expenses = await baseline_expenses(db, user_id, today)
    balance = await vault_balance(db, user_id)

    months = []
    vault_running = balance
    for offset in range(horizon):
        year, month = add_months(today.year, today.month, offset)
        real_income = await month_income_total(db, user_id, year, month)
        projected = not (real_income and real_income > 0)
        income = base_income if projected else real_income

        concrete = await month_commitments(db, user_id, year, month)
        # Mês futuro: o que está agendado costuma ser só parte do que se gasta,
        # então o piso é o gasto médio histórico.
        committed = max(concrete, base_expenses) if offset > 0 else concrete
        projected_expenses = committed > concrete
        survival = await survival_total(db, user_id, year, month)
        items = per_month.get((year, month), [])
        planned = sum((item["amount"] for item in items), Decimal(0))

        free_before = income - committed
        free_after = free_before - planned
        percent = await goal_percent(db, user_id, year, month)
        goal_amount = income * percent / 100

        # Mesmo cortando todo o supérfluo, a compra invade o essencial?
        hits_survival = planned > (income - survival)
        vault_needed = -free_after if free_after < 0 else Decimal(0)
        vault_covers = vault_needed <= vault_running
        vault_running = vault_running - min(vault_needed, vault_running)

        months.append({
            "year": year, "month": month,
            "income": income, "projected_income": projected,
            "committed": committed, "projected_expenses": projected_expenses,
            "survival": survival,
            "planned": planned, "free_before": free_before, "free_after": free_after,
            "goal_amount": goal_amount,
            "hits_survival": hits_survival,
            "vault_needed": vault_needed,
            "vault_after": vault_running,
            "verdict": month_verdict(free_after, goal_amount, hits_survival, vault_covers),
            "items": items,
        })

    return {
        "vault_balance": balance,
        "baseline_income": base_income,
        "baseline_expenses": base_expenses,
        "total_planned": sum((plan.amount for plan in plans), Decimal(0)),
        "months": months,
        "plans": plan_verdicts(plans, schedules, months, start),
    }


def plan_verdicts(plans, schedules, months, start) -> list[dict]:
    """Veredito de cada plano = o pior mês entre os das suas parcelas.

    `suggested_month` é o primeiro mês do horizonte que aguentaria a parcela
    IGNORANDO este plano (os outros seguem onde estão) — serve como sugestão
    de adiamento, não como promessa.
    """
    by_key = {(m["year"], m["month"]): m for m in months}
    result = []
    for plan in plans:
        schedule = schedules[plan.id]
        keys = []
        for _, due in schedule:
            key = (due.year, due.month)
            keys.append(start if months_between(start, key) < 0 else key)

        touched = [by_key[k] for k in keys if k in by_key]
        verdict = max((m["verdict"] for m in touched),
                      key=lambda v: VERDICT_RANK[v], default="ok")

        installment = schedule[0][0]
        # Só sugerimos adiar compra à vista: adiar um parcelamento desloca o
        # cronograma inteiro e um único mês não descreve isso honestamente.
        suggestion = None
        if verdict in ("cofre", "critico") and plan.installments == 1:
            target = (plan.target_date.year, plan.target_date.month)
            for m in months:
                if months_between(target, (m["year"], m["month"])) <= 0:
                    continue
                if m["free_after"] >= installment:
                    suggestion = f"{m['year']:04d}-{m['month']:02d}"
                    break

        # Para comprar à vista na data-alvo, quanto guardar por mês até lá
        remaining = max(months_between(start, (plan.target_date.year,
                                               plan.target_date.month)), 0)
        monthly_saving = (plan.amount / remaining).quantize(Decimal("0.01")) \
            if remaining > 0 else plan.amount

        result.append({
            "plan_id": plan.id,
            "verdict": verdict,
            "installment_amount": installment,
            "monthly_saving": monthly_saving,
            "months_until": remaining,
            "suggested_month": suggestion,
        })
    return result


# ------------------------------------------------------ Renda recorrente
def income_active_in(income: Income, year: int, month: int) -> bool:
    """Renda recorrente vale neste mês?

    Vale de `date` (mês em que foi cadastrada) até `recurring_until` inclusive.
    """
    if not income.recurring:
        return False
    if (year, month) < (income.date.year, income.date.month):
        return False
    if income.recurring_until is not None:
        until = (income.recurring_until.year, income.recurring_until.month)
        if (year, month) > until:
            return False
    return True


def resolve_income_date(income: Income, year: int, month: int) -> date:
    """Data da renda no mês: recorrente usa `recurring_day` (limitado ao último
    dia do mês, como nas contas)."""
    if not income.recurring:
        return income.date
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, min(income.recurring_day or 1, last_day))


async def user_incomes_for_month(db: AsyncSession, user_id: uuid.UUID,
                                 year: int, month: int) -> list[dict]:
    """Rendas do mês: as avulsas lançadas nele + os moldes recorrentes ativos.

    Uma renda recorrente é UMA linha no banco que conta em vários meses — não
    materializamos cópias, senão editar o salário viraria editar doze registros.
    """
    rows = await db.scalars(select(Income).where(Income.user_id == user_id))
    result = []
    for income in rows:
        if income.recurring:
            if not income_active_in(income, year, month):
                continue
        elif (income.date.year, income.date.month) != (year, month):
            continue
        result.append({
            "income": income,
            "date": resolve_income_date(income, year, month),
        })
    result.sort(key=lambda item: item["date"], reverse=True)
    return result


async def month_income_total(db: AsyncSession, user_id: uuid.UUID,
                             year: int, month: int) -> Decimal:
    """Renda do mês contando as recorrentes. Substitui month_total(Income)."""
    items = await user_incomes_for_month(db, user_id, year, month)
    return sum((item["income"].amount for item in items), Decimal(0))


# ------------------------------------------------------ Fatura de cartão
def month_last_day(year: int, month: int) -> int:
    return calendar.monthrange(year, month)[1]


def invoice_closing_date(card: CreditCard, year: int, month: int) -> date:
    """Quando fecha a fatura que VENCE em (year, month).

    Se o cartão fecha antes de vencer no mês (ex.: fecha 3, vence 10), o
    fechamento é no próprio mês. Se fecha depois (ex.: fecha 25, vence 5), a
    fatura que vence agora fechou no mês passado.
    """
    if card.closing_day < card.due_day:
        close_year, close_month = year, month
    else:
        close_year, close_month = add_months(year, month, -1)
    day = min(card.closing_day, month_last_day(close_year, close_month))
    return date(close_year, close_month, day)


def invoice_due_date(card: CreditCard, year: int, month: int) -> date:
    return date(year, month, min(card.due_day, month_last_day(year, month)))


def invoice_window(card: CreditCard, year: int, month: int) -> tuple[date, date]:
    """Período de compras da fatura que vence em (year, month).

    Devolve (início_exclusivo, fim_inclusivo): a compra entra quando
    `início < data <= fim`. O início é o fechamento anterior, então uma compra
    feita no próprio dia do fechamento cai nesta fatura, e a do dia seguinte na
    próxima — que é como o cartão funciona.
    """
    closing = invoice_closing_date(card, year, month)
    prev_year, prev_month = add_months(closing.year, closing.month, -1)
    previous = date(prev_year, prev_month,
                    min(card.closing_day, month_last_day(prev_year, prev_month)))
    return previous, closing


async def card_invoice(db: AsyncSession, user_id: uuid.UUID, card: CreditCard,
                       year: int, month: int) -> dict:
    """Fatura do cartão que vence em (year, month), com os gastos que a compõem.

    ATENÇÃO: isto é uma VISÃO, não um novo movimento de dinheiro. Os gastos já
    contam no mês da compra em todo o resto do app; a fatura só responde
    "quanto sai no dia do vencimento".
    """
    start, closing = invoice_window(card, year, month)
    rows = list(await db.scalars(
        select(Expense)
        .where(Expense.user_id == user_id, Expense.card_id == card.id,
               Expense.date > start, Expense.date <= closing)
        .order_by(Expense.date)
    ))
    return {
        "card": card,
        "closing": closing,
        "due": invoice_due_date(card, year, month),
        "period_start": start,
        "total": sum((e.amount for e in rows), Decimal(0)),
        "expenses": rows,
    }


async def user_card_invoices(db: AsyncSession, user_id: uuid.UUID,
                             year: int, month: int) -> list[dict]:
    """Faturas de todos os cartões ativos que vencem no mês."""
    cards = await db.scalars(
        select(CreditCard).where(CreditCard.user_id == user_id,
                                 CreditCard.active.is_(True))
        .order_by(CreditCard.name)
    )
    return [await card_invoice(db, user_id, card, year, month) for card in cards]
