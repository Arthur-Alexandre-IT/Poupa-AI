"""Orçamento por categoria: limites mensais e progresso do mês."""
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import extract, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import get_current_user
from ..database import get_db
from ..models import Category, CategoryBudget, Expense, User
from ..schemas import BudgetItem, BudgetUpsert

router = APIRouter(prefix="/budgets", tags=["budgets"])


@router.get("", response_model=list[BudgetItem])
async def list_budgets(year: int | None = None, month: int | None = None,
                       user: User = Depends(get_current_user),
                       db: AsyncSession = Depends(get_db)):
    """Categorias com orçamento definido + quanto já foi gasto no mês."""
    today = date.today()
    year, month = year or today.year, month or today.month

    rows = await db.execute(
        select(CategoryBudget, Category)
        .join(Category, Category.id == CategoryBudget.category_id)
        .where(CategoryBudget.user_id == user.id)
        .order_by(Category.name)
    )
    spent_rows = await db.execute(
        select(Expense.category_id, func.sum(Expense.amount).label("total"))
        .where(Expense.user_id == user.id,
               extract("year", Expense.date) == year,
               extract("month", Expense.date) == month)
        .group_by(Expense.category_id)
    )
    spent = {r.category_id: float(r.total) for r in spent_rows}

    items = []
    for budget, category in rows:
        limit = float(budget.monthly_limit)
        used = spent.get(category.id, 0.0)
        items.append(BudgetItem(
            category_id=category.id, name=category.name, icon=category.icon,
            monthly_limit=limit, spent=used,
            percent=(used / limit * 100) if limit > 0 else 0,
        ))
    # Mais estourados primeiro
    items.sort(key=lambda i: i.percent, reverse=True)
    return items


@router.put("", status_code=status.HTTP_200_OK)
async def upsert_budget(data: BudgetUpsert, user: User = Depends(get_current_user),
                        db: AsyncSession = Depends(get_db)):
    """Define o limite da categoria; monthly_limit null remove o orçamento."""
    category = await db.scalar(
        select(Category).where(Category.id == data.category_id,
                               or_(Category.user_id.is_(None),
                                   Category.user_id == user.id))
    )
    if not category:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Categoria não encontrada")

    budget = await db.scalar(
        select(CategoryBudget).where(CategoryBudget.user_id == user.id,
                                     CategoryBudget.category_id == data.category_id)
    )
    if data.monthly_limit is None:
        if budget:
            await db.delete(budget)
    elif budget:
        budget.monthly_limit = data.monthly_limit
    else:
        db.add(CategoryBudget(user_id=user.id, category_id=data.category_id,
                              monthly_limit=data.monthly_limit))
    await db.commit()
    return {"ok": True}
