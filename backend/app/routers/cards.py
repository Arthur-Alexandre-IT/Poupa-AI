"""Cartões de crédito e suas faturas.

A fatura é uma LEITURA sobre os gastos marcados com o cartão — não um novo
lançamento. Os gastos continuam contando no mês da compra em todo o resto do
app; o que a fatura responde é "quanto sai no dia do vencimento".

Gerar uma conta a pagar a partir da fatura contaria o mesmo dinheiro duas
vezes, então não fazemos isso.
"""
import uuid
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import get_current_user
from ..database import get_db
from ..models import CreditCard, Expense, User
from ..schemas import (CardInvoice, CreditCardCreate, CreditCardOut,
                       CreditCardUpdate, InvoiceExpense)
from ..services import user_card_invoices

router = APIRouter(prefix="/cards", tags=["cards"])


async def _get_owned(card_id: uuid.UUID, user: User, db: AsyncSession) -> CreditCard:
    card = await db.get(CreditCard, card_id)
    if not card or card.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Cartão não encontrado")
    return card


@router.post("", response_model=CreditCardOut, status_code=status.HTTP_201_CREATED)
async def create_card(data: CreditCardCreate, user: User = Depends(get_current_user),
                      db: AsyncSession = Depends(get_db)):
    card = CreditCard(user_id=user.id, **data.model_dump())
    db.add(card)
    await db.commit()
    await db.refresh(card)
    return card


@router.get("", response_model=list[CreditCardOut])
async def list_cards(include_inactive: bool = False,
                     user: User = Depends(get_current_user),
                     db: AsyncSession = Depends(get_db)):
    query = select(CreditCard).where(CreditCard.user_id == user.id)
    if not include_inactive:
        query = query.where(CreditCard.active.is_(True))
    rows = await db.scalars(query.order_by(CreditCard.name))
    return list(rows)


@router.get("/invoices", response_model=list[CardInvoice])
async def list_invoices(year: int | None = None, month: int | None = None,
                        user: User = Depends(get_current_user),
                        db: AsyncSession = Depends(get_db)):
    """Faturas que vencem no mês, uma por cartão ativo."""
    today = date.today()
    year, month = year or today.year, month or today.month
    invoices = await user_card_invoices(db, user.id, year, month)
    return [
        CardInvoice(
            card_id=item["card"].id,
            card_name=item["card"].name,
            closing=item["closing"],
            due=item["due"],
            period_start=item["period_start"],
            total=item["total"],
            card_limit=item["card"].card_limit,
            limit_used_percent=(
                float(item["total"] / item["card"].card_limit * 100)
                if item["card"].card_limit else None
            ),
            expenses=[
                InvoiceExpense(id=e.id, date=e.date, amount=e.amount,
                               description=e.description, category_id=e.category_id)
                for e in item["expenses"]
            ],
        )
        for item in invoices
    ]


@router.put("/{card_id}", response_model=CreditCardOut)
async def update_card(card_id: uuid.UUID, data: CreditCardUpdate,
                      user: User = Depends(get_current_user),
                      db: AsyncSession = Depends(get_db)):
    card = await _get_owned(card_id, user, db)
    for field, value in data.model_dump(exclude_unset=True).items():
        if value is not None or field == "card_limit":
            setattr(card, field, value)
    await db.commit()
    await db.refresh(card)
    return card


@router.delete("/{card_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_card(card_id: uuid.UUID, user: User = Depends(get_current_user),
                      db: AsyncSession = Depends(get_db)):
    """Desativa o cartão. Os gastos ficam — só perdem o vínculo se apagados."""
    card = await _get_owned(card_id, user, db)
    in_use = await db.scalar(
        select(Expense.id).where(Expense.card_id == card.id).limit(1))
    if in_use:
        card.active = False       # tem histórico: some da lista, preserva a fatura
    else:
        await db.delete(card)
    await db.commit()
