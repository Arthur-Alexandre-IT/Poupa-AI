"""Contas a pagar: cadastro com vencimento, recorrência e pagamento."""
import uuid
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import get_current_user
from ..database import get_db
from ..models import Bill, BillPayment, Category, Expense, User
from ..schemas import BillCreate, BillInstanceOut, BillUpdate
from ..services import user_bills_for_month

router = APIRouter(prefix="/bills", tags=["bills"])


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_bill(data: BillCreate, user: User = Depends(get_current_user),
                      db: AsyncSession = Depends(get_db)):
    if data.recurring and data.due_day is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY,
                            "Conta recorrente precisa de due_day (dia do mês)")
    if not data.recurring and data.due_date is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY,
                            "Conta única precisa de due_date (data completa)")

    bill = Bill(user_id=user.id, **data.model_dump())
    db.add(bill)
    await db.commit()
    return {"id": str(bill.id)}


@router.get("", response_model=list[BillInstanceOut])
async def list_bills(year: int | None = None, month: int | None = None,
                     user: User = Depends(get_current_user),
                     db: AsyncSession = Depends(get_db)):
    """Contas do mês (recorrentes aparecem em todos os meses) com status."""
    today = date.today()
    year, month = year or today.year, month or today.month
    items = await user_bills_for_month(db, user.id, year, month)
    return [
        BillInstanceOut(
            id=item["bill"].id, name=item["bill"].name, amount=item["bill"].amount,
            category_id=item["bill"].category_id, recurring=item["bill"].recurring,
            recurring_until=item["bill"].recurring_until,
            essential=item["bill"].essential, priority=item["bill"].priority,
            due=item["due"], paid=item["paid"],
        )
        for item in items
    ]


@router.put("/{bill_id}")
async def update_bill(bill_id: uuid.UUID, data: BillUpdate,
                      user: User = Depends(get_current_user),
                      db: AsyncSession = Depends(get_db)):
    """Edita a conta — os campos omitidos permanecem como estão."""
    bill = await db.get(Bill, bill_id)
    if not bill or bill.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conta não encontrada")

    changes = data.model_dump(exclude_unset=True)
    for field, value in changes.items():
        if value is not None or field in ("category_id", "due_day", "due_date",
                                          "recurring_until"):
            setattr(bill, field, value)

    # Coerência recorrente/única após a edição
    if bill.recurring and bill.due_day is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY,
                            "Conta recorrente precisa de due_day")
    if not bill.recurring and bill.due_date is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY,
                            "Conta única precisa de due_date")
    await db.commit()
    return {"ok": True}


@router.post("/{bill_id}/pay", status_code=status.HTTP_201_CREATED)
async def pay_bill(bill_id: uuid.UUID, user: User = Depends(get_current_user),
                   db: AsyncSession = Depends(get_db)):
    """Quita a conta no mês atual e lança o gasto correspondente."""
    bill = await db.get(Bill, bill_id)
    if not bill or bill.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conta não encontrada")

    today = date.today()
    existing = await db.scalar(
        select(BillPayment).where(BillPayment.bill_id == bill.id,
                                  BillPayment.year == today.year,
                                  BillPayment.month == today.month)
    )
    if existing:
        raise HTTPException(status.HTTP_409_CONFLICT, "Conta já paga neste mês")

    category_id = bill.category_id
    if category_id is None:
        category_id = await db.scalar(
            select(Category.id).where(Category.user_id.is_(None),
                                      Category.name == "Financeiro")
        )
    # O gasto herda essencial/prioridade da conta (não conta duas vezes na
    # soma de sobrevivência: a conta sai de "pendente" e o gasto entra)
    expense = Expense(user_id=user.id, category_id=category_id,
                      amount=bill.amount, description=f"Conta: {bill.name}",
                      essential=bill.essential, priority=bill.priority)
    db.add(expense)
    await db.flush()
    db.add(BillPayment(bill_id=bill.id, year=today.year, month=today.month,
                       expense_id=expense.id))
    if not bill.recurring:
        bill.active = False
    await db.commit()
    return {"expense_id": str(expense.id)}


@router.delete("/{bill_id}/pay", status_code=status.HTTP_204_NO_CONTENT)
async def unpay_bill(bill_id: uuid.UUID, user: User = Depends(get_current_user),
                     db: AsyncSession = Depends(get_db)):
    """Desfaz o pagamento do mês atual (clique acidental): remove a quitação
    e o gasto gerado; conta única volta a ficar ativa."""
    bill = await db.get(Bill, bill_id)
    if not bill or bill.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conta não encontrada")

    today = date.today()
    payment = await db.scalar(
        select(BillPayment).where(BillPayment.bill_id == bill.id,
                                  BillPayment.year == today.year,
                                  BillPayment.month == today.month)
    )
    if not payment:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conta não está paga neste mês")

    if payment.expense_id:
        expense = await db.get(Expense, payment.expense_id)
        if expense:
            await db.delete(expense)
    await db.delete(payment)
    if not bill.recurring:
        bill.active = True  # única volta para a lista
    await db.commit()


@router.delete("/{bill_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_bill(bill_id: uuid.UUID, user: User = Depends(get_current_user),
                      db: AsyncSession = Depends(get_db)):
    """Desativa a conta (histórico de pagamentos é preservado)."""
    bill = await db.get(Bill, bill_id)
    if not bill or bill.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conta não encontrada")
    bill.active = False
    await db.commit()
