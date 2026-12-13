"""CRUD de rendas, gastos, cofre e categorias."""
import uuid
from calendar import monthrange
from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import get_current_user
from ..database import get_db
from ..services import user_incomes_for_month, vault_balance
from ..models import Category, Expense, Income, User, VaultDeposit
from ..schemas import (
    CategoryCreate, CategoryOut, ExpenseCreate, ExpenseOut, ExpenseUpdate,
    IncomeCreate, IncomeOut, IncomeUpdate, VaultBalance,
    VaultDepositCreate, VaultMovementOut,
)

router = APIRouter(tags=["transactions"])


# ----------------------------------------------------------------- Categorias
@router.get("/categories", response_model=list[CategoryOut])
async def list_categories(user: User = Depends(get_current_user),
                          db: AsyncSession = Depends(get_db)):
    """Categorias globais (seed) + as criadas pelo próprio usuário."""
    rows = await db.scalars(
        select(Category)
        .where(or_(Category.user_id.is_(None), Category.user_id == user.id))
        .order_by(Category.id)
    )
    return [
        CategoryOut(id=c.id, name=c.name, icon=c.icon, is_global=c.user_id is None)
        for c in rows
    ]


@router.post("/categories", response_model=CategoryOut,
             status_code=status.HTTP_201_CREATED)
async def create_category(data: CategoryCreate, user: User = Depends(get_current_user),
                          db: AsyncSession = Depends(get_db)):
    exists = await db.scalar(
        select(Category).where(
            or_(Category.user_id.is_(None), Category.user_id == user.id),
            func.lower(Category.name) == data.name.strip().lower(),
        )
    )
    if exists:
        raise HTTPException(status.HTTP_409_CONFLICT, "Já existe uma categoria com esse nome")

    category = Category(user_id=user.id, name=data.name.strip(), icon=data.icon)
    db.add(category)
    await db.commit()
    await db.refresh(category)
    return CategoryOut(id=category.id, name=category.name, icon=category.icon,
                       is_global=False)


@router.delete("/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_category(category_id: int, user: User = Depends(get_current_user),
                          db: AsyncSession = Depends(get_db)):
    category = await db.get(Category, category_id)
    if not category or category.user_id != user.id:
        # Globais (user_id null) não podem ser excluídas — são compartilhadas
        raise HTTPException(status.HTTP_404_NOT_FOUND,
                            "Categoria não encontrada ou não pode ser excluída")

    in_use = await db.scalar(
        select(func.count()).select_from(Expense)
        .where(Expense.category_id == category_id)
    )
    if in_use:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"Categoria em uso por {in_use} lançamento(s) — mova-os antes de excluir",
        )
    await db.delete(category)
    await db.commit()


# --------------------------------------------------------------------- Renda
@router.post("/incomes", response_model=IncomeOut, status_code=status.HTTP_201_CREATED)
async def create_income(data: IncomeCreate, user: User = Depends(get_current_user),
                        db: AsyncSession = Depends(get_db)):
    fields = data.model_dump(exclude_none=True)
    if fields.get("recurring") and fields.get("recurring_day") is None:
        # Sem dia informado, repete no mesmo dia do mês em que foi cadastrada
        fields["recurring_day"] = (fields.get("date") or date.today()).day
    income = Income(user_id=user.id, **fields)
    db.add(income)
    await db.commit()
    await db.refresh(income)
    return income


@router.get("/incomes", response_model=list[IncomeOut])
async def list_incomes(year: int, month: int, user: User = Depends(get_current_user),
                       db: AsyncSession = Depends(get_db)):
    """Rendas do mês — avulsas lançadas nele + recorrentes ativas.

    A recorrente é a MESMA linha em todos os meses; o que muda é a `date`
    resolvida para o mês consultado.
    """
    items = await user_incomes_for_month(db, user.id, year, month)
    return [
        IncomeOut(
            id=item["income"].id, type=item["income"].type,
            amount=item["income"].amount, description=item["income"].description,
            date=item["date"], recurring=item["income"].recurring,
            recurring_day=item["income"].recurring_day,
            recurring_until=item["income"].recurring_until,
        )
        for item in items
    ]


@router.put("/incomes/{income_id}", response_model=IncomeOut)
async def update_income(income_id: uuid.UUID, data: IncomeUpdate,
                        user: User = Depends(get_current_user),
                        db: AsyncSession = Depends(get_db)):
    income = await db.get(Income, income_id)
    if not income or income.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Renda não encontrada")
    for field, value in data.model_dump(exclude_unset=True).items():
        # recurring_until aceita virar null de propósito ("repetir para sempre")
        if value is not None or field in ("description", "recurring_until"):
            setattr(income, field, value)

    if income.recurring and income.recurring_day is None:
        income.recurring_day = income.date.day
    if not income.recurring:
        income.recurring_day = None
        income.recurring_until = None

    await db.commit()
    await db.refresh(income)
    return income


@router.delete("/incomes/{income_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_income(income_id: uuid.UUID, user: User = Depends(get_current_user),
                        db: AsyncSession = Depends(get_db)):
    income = await db.get(Income, income_id)
    if not income or income.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Renda não encontrada")
    await db.delete(income)
    await db.commit()


# --------------------------------------------------------------------- Gasto
@router.post("/expenses", response_model=ExpenseOut, status_code=status.HTTP_201_CREATED)
async def create_expense(data: ExpenseCreate, user: User = Depends(get_current_user),
                         db: AsyncSession = Depends(get_db)):
    category = await db.get(Category, data.category_id)
    if not category or (category.user_id and category.user_id != user.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Categoria não encontrada")

    expense = Expense(user_id=user.id, **data.model_dump(exclude_none=True))
    db.add(expense)
    await db.commit()
    await db.refresh(expense)
    return expense


@router.get("/expenses", response_model=list[ExpenseOut])
async def list_expenses(year: int, month: int, user: User = Depends(get_current_user),
                        db: AsyncSession = Depends(get_db)):
    rows = await db.scalars(
        select(Expense).where(
            Expense.user_id == user.id,
            Expense.date.between(date(year, month, 1),
                                 date(year, month, monthrange(year, month)[1])),
        ).order_by(Expense.date.desc())
    )
    return rows.all()


@router.put("/expenses/{expense_id}", response_model=ExpenseOut)
async def update_expense(expense_id: uuid.UUID, data: ExpenseUpdate,
                         user: User = Depends(get_current_user),
                         db: AsyncSession = Depends(get_db)):
    expense = await db.get(Expense, expense_id)
    if not expense or expense.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Gasto não encontrado")

    changes = data.model_dump(exclude_unset=True)
    if "category_id" in changes and changes["category_id"] is not None:
        category = await db.get(Category, changes["category_id"])
        if not category or (category.user_id and category.user_id != user.id):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Categoria não encontrada")
    for field, value in changes.items():
        # card_id aceita virar null de propósito ("não foi no cartão")
        if value is not None or field in ("description", "card_id"):
            setattr(expense, field, value)
    await db.commit()
    await db.refresh(expense)
    return expense


@router.delete("/expenses/{expense_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_expense(expense_id: uuid.UUID, user: User = Depends(get_current_user),
                         db: AsyncSession = Depends(get_db)):
    expense = await db.get(Expense, expense_id)
    if not expense or expense.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Gasto não encontrado")
    await db.delete(expense)
    await db.commit()


# --------------------------------------------------- Importação de planilha
@router.post("/expenses/bulk", status_code=status.HTTP_201_CREATED)
async def bulk_create_expenses(data: list[ExpenseCreate],
                               user: User = Depends(get_current_user),
                               db: AsyncSession = Depends(get_db)):
    """Cadastro em lote (importação de planilha CSV) — máx. 500 linhas."""
    if len(data) > 500:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                            "Máximo de 500 linhas por importação")
    for item in data:
        db.add(Expense(user_id=user.id, **item.model_dump(exclude_none=True)))
    await db.commit()
    return {"created": len(data)}


@router.post("/incomes/bulk", status_code=status.HTTP_201_CREATED)
async def bulk_create_incomes(data: list[IncomeCreate],
                              user: User = Depends(get_current_user),
                              db: AsyncSession = Depends(get_db)):
    if len(data) > 500:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                            "Máximo de 500 linhas por importação")
    for item in data:
        db.add(Income(user_id=user.id, **item.model_dump(exclude_none=True)))
    await db.commit()
    return {"created": len(data)}


# --------------------------------------------------------------------- Cofre
@router.post("/vault", status_code=status.HTTP_201_CREATED)
async def create_vault_movement(data: VaultDepositCreate,
                                user: User = Depends(get_current_user),
                                db: AsyncSession = Depends(get_db)):
    """Depósito ou saque da reserva.

    O valor chega sempre positivo e o sentido vem em `kind`; no banco fica com
    sinal, então o saldo é a simples soma dos movimentos.
    """
    fields = data.model_dump(exclude_none=True, exclude={"kind"})
    amount = fields.pop("amount")

    if data.kind == "saque":
        balance = await vault_balance(db, user.id)
        if amount > balance:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                f"Saque de {amount:.2f} maior que o saldo do cofre ({balance:.2f})")
        amount = -amount

    movement = VaultDeposit(user_id=user.id, amount=amount, **fields)
    db.add(movement)
    await db.commit()
    return {"id": str(movement.id)}


@router.get("/vault", response_model=VaultBalance)
async def list_vault(user: User = Depends(get_current_user),
                     db: AsyncSession = Depends(get_db)):
    """Saldo da reserva e o extrato de movimentos, do mais recente ao antigo."""
    rows = list(await db.scalars(
        select(VaultDeposit)
        .where(VaultDeposit.user_id == user.id)
        .order_by(VaultDeposit.date.desc(), VaultDeposit.created_at.desc())
    ))
    deposited = sum((r.amount for r in rows if r.amount > 0), Decimal(0))
    withdrawn = sum((-r.amount for r in rows if r.amount < 0), Decimal(0))
    return VaultBalance(
        balance=deposited - withdrawn,
        deposited=deposited,
        withdrawn=withdrawn,
        movements=rows,
    )


@router.delete("/vault/{movement_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_vault_movement(movement_id: uuid.UUID,
                                user: User = Depends(get_current_user),
                                db: AsyncSession = Depends(get_db)):
    movement = await db.get(VaultDeposit, movement_id)
    if not movement or movement.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Movimento não encontrado")
    await db.delete(movement)
    await db.commit()
