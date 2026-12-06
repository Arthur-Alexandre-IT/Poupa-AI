"""Endpoints agregados que alimentam os gráficos do frontend."""
from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends
from sqlalchemy import extract, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import get_current_user
from ..database import get_db
from ..models import Category, Expense, Income, SavingsGoal, User, VaultDeposit
from ..schemas import CategoryBreakdown, GoalOut, GoalUpsert, MonthSummary, SavingsPoint
from ..services import DEFAULT_GOAL_PERCENT, month_income_total, survival_total

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


def _month_filter(column, year: int, month: int):
    return (extract("year", column) == year) & (extract("month", column) == month)


@router.get("/summary", response_model=MonthSummary)
async def month_summary(
    year: int | None = None,
    month: int | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Indicadores do mês: renda, gastos, saldo, meta e gastos por categoria.

    Alimenta o Donut 1 (Gastos vs. Renda Restante) e o Donut 2 (por categoria).
    """
    today = date.today()
    year, month = year or today.year, month or today.month

    # Passa por month_income_total para as rendas recorrentes contarem
    total_income = await month_income_total(db, user.id, year, month)
    total_expenses = await db.scalar(
        select(func.coalesce(func.sum(Expense.amount), 0))
        .where(Expense.user_id == user.id, _month_filter(Expense.date, year, month))
    )
    total_saved = await db.scalar(
        select(func.coalesce(func.sum(VaultDeposit.amount), 0))
        .where(VaultDeposit.user_id == user.id, _month_filter(VaultDeposit.date, year, month))
    )

    goal = await db.scalar(
        select(SavingsGoal).where(SavingsGoal.user_id == user.id,
                                  SavingsGoal.year == year, SavingsGoal.month == month)
    )
    goal_percent = goal.target_percent if goal else DEFAULT_GOAL_PERCENT
    goal_amount = total_income * goal_percent / 100

    breakdown_rows = await db.execute(
        select(Category.name, Category.icon, func.sum(Expense.amount).label("total"))
        .join(Category, Category.id == Expense.category_id)
        .where(Expense.user_id == user.id, _month_filter(Expense.date, year, month))
        .group_by(Category.name, Category.icon)
        .order_by(func.sum(Expense.amount).desc())
    )

    balance = total_income - total_expenses
    spending_cap = total_income * (100 - goal_percent) / 100
    return MonthSummary(
        year=year,
        month=month,
        total_income=total_income,
        total_expenses=total_expenses,
        balance=balance,
        total_saved=total_saved,
        goal_amount=goal_amount,
        goal_percent=goal_percent,
        # Mesma regra da planilha: (saldo + cofre) >= renda * meta%
        goal_reached=(balance + total_saved) >= goal_amount,
        expense_ratio=(total_expenses / total_income * 100) if total_income else Decimal(0),
        spending_cap=spending_cap,
        cap_used_percent=(total_expenses / spending_cap * 100) if spending_cap > 0 else Decimal(0),
        survival_total=await survival_total(db, user.id, year, month),
        by_category=[
            CategoryBreakdown(category=r.name, icon=r.icon, total=r.total)
            for r in breakdown_rows
        ],
    )


@router.get("/savings-evolution", response_model=list[SavingsPoint])
async def savings_evolution(
    year: int | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Série mensal de poupança (guardado no cofre + saldo), com acumulado.

    Alimenta o gráfico de barras/linha de evolução ao longo dos meses.
    """
    year = year or date.today().year

    async def monthly_totals(model, date_col, amount_col):
        rows = await db.execute(
            select(extract("month", date_col).label("m"),
                   func.sum(amount_col).label("total"))
            .where(model.user_id == user.id, extract("year", date_col) == year)
            .group_by("m")
        )
        return {int(r.m): r.total for r in rows}

    # Renda não sai do group_by: a recorrente é uma linha só valendo em vários
    # meses, então precisa ser resolvida mês a mês.
    incomes = {m: await month_income_total(db, user.id, year, m) for m in range(1, 13)}
    expenses = await monthly_totals(Expense, Expense.date, Expense.amount)
    saved = await monthly_totals(VaultDeposit, VaultDeposit.date, VaultDeposit.amount)

    points, accumulated = [], Decimal(0)
    for m in range(1, 13):
        saved_in_month = saved.get(m, Decimal(0))
        accumulated += saved_in_month
        income = incomes.get(m, Decimal(0))
        expense = expenses.get(m, Decimal(0))
        points.append(SavingsPoint(
            year=year,
            month=m,
            saved_in_month=saved_in_month,
            accumulated=accumulated,
            balance=income - expense,
            income=income,
            expenses=expense,
        ))
    return points


@router.put("/goal", response_model=GoalOut)
async def upsert_goal(data: GoalUpsert, user: User = Depends(get_current_user),
                      db: AsyncSession = Depends(get_db)):
    """Define/atualiza a meta de economia (%) de um mês."""
    goal = await db.scalar(
        select(SavingsGoal).where(SavingsGoal.user_id == user.id,
                                  SavingsGoal.year == data.year,
                                  SavingsGoal.month == data.month)
    )
    if goal:
        goal.target_percent = data.target_percent
    else:
        goal = SavingsGoal(user_id=user.id, **data.model_dump())
        db.add(goal)
    await db.commit()
    await db.refresh(goal)
    return goal
