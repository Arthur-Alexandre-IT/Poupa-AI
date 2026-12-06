"""Planejador de Compras: o que pretendo comprar, quando, em quantas vezes —
e o impacto disso na renda, no custo de sobrevivência e no cofre."""
import uuid
from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import get_current_user
from ..database import get_db
from ..models import Category, Expense, ExpenseStatus, PurchasePlan, User
from ..schemas import (BuyPlanIn, BuyPlanResult, PurchaseImpact,
                       PurchasePlanCreate, PurchasePlanOut, PurchasePlanUpdate)
from ..services import build_installments, purchase_impact, vault_balance

router = APIRouter(prefix="/purchase-plans", tags=["purchase-plans"])


async def _get_owned(plan_id: uuid.UUID, user: User,
                     db: AsyncSession) -> PurchasePlan:
    plan = await db.get(PurchasePlan, plan_id)
    if not plan or plan.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Compra planejada não encontrada")
    return plan


@router.post("", response_model=PurchasePlanOut,
             status_code=status.HTTP_201_CREATED)
async def create_plan(data: PurchasePlanCreate,
                      user: User = Depends(get_current_user),
                      db: AsyncSession = Depends(get_db)):
    plan = PurchasePlan(user_id=user.id, **data.model_dump())
    db.add(plan)
    await db.commit()
    await db.refresh(plan)
    return plan


@router.get("", response_model=list[PurchasePlanOut])
async def list_plans(status_filter: str | None = None,
                     user: User = Depends(get_current_user),
                     db: AsyncSession = Depends(get_db)):
    """Todos os planos do usuário (os filtros finos ficam no frontend)."""
    query = select(PurchasePlan).where(PurchasePlan.user_id == user.id)
    if status_filter:
        query = query.where(PurchasePlan.status == status_filter)
    rows = await db.scalars(query.order_by(PurchasePlan.target_date))
    return list(rows)


@router.get("/impact", response_model=PurchaseImpact)
async def impact(user: User = Depends(get_current_user),
                 db: AsyncSession = Depends(get_db)):
    """Projeção mês a mês com as compras planejadas embutidas."""
    return await purchase_impact(db, user.id)


@router.put("/{plan_id}", response_model=PurchasePlanOut)
async def update_plan(plan_id: uuid.UUID, data: PurchasePlanUpdate,
                      user: User = Depends(get_current_user),
                      db: AsyncSession = Depends(get_db)):
    plan = await _get_owned(plan_id, user, db)
    changes = data.model_dump(exclude_unset=True)
    for field, value in changes.items():
        # category_id e notes aceitam virar null de propósito
        if value is not None or field in ("category_id", "notes"):
            setattr(plan, field, value)
    await db.commit()
    await db.refresh(plan)
    return plan


@router.post("/{plan_id}/buy", response_model=BuyPlanResult,
             status_code=status.HTTP_201_CREATED)
async def buy_plan(plan_id: uuid.UUID, data: BuyPlanIn | None = None,
                   user: User = Depends(get_current_user),
                   db: AsyncSession = Depends(get_db)):
    """Comprei: vira gasto de verdade (parcelado, se for o caso) e sai do plano.

    A 1ª parcela entra como paga na data de hoje; as seguintes ficam pendentes
    nos meses seguintes — mesma regra do parcelamento em Lançamentos.

    Se a compra estava marcada para sair do cofre, o saque é registrado de
    verdade — senão o app continuaria achando que a reserva está intacta.
    """
    plan = await _get_owned(plan_id, user, db)
    if plan.status == "comprada":
        raise HTTPException(status.HTTP_409_CONFLICT, "Compra já registrada")

    category_id = plan.category_id
    if category_id is None:
        category_id = await db.scalar(
            select(Category.id).where(Category.user_id.is_(None),
                                      Category.name == "Outros")
        )

    # A compra acontece hoje, mesmo que a data-alvo fosse outra;
    # com installments=1 isso devolve uma parcela só, com o valor cheio.
    schedule = build_installments(plan.amount, plan.installments, date.today())

    created = []
    for index, (amount, due) in enumerate(schedule):
        suffix = f" ({index + 1}/{plan.installments})" if plan.installments > 1 else ""
        expense = Expense(
            user_id=user.id, category_id=category_id, amount=amount,
            description=f"{plan.name}{suffix}", priority=plan.priority,
            status=ExpenseStatus.pago if index == 0 else ExpenseStatus.pendente,
            date=due,
        )
        db.add(expense)
        created.append(expense)

    # Só o que sai hoje pode vir da reserva: à vista é o total, parcelado é a
    # 1ª parcela (as seguintes viram gastos dos meses em que caírem).
    from_vault = plan.use_vault if (data is None or data.from_vault is None) \
        else data.from_vault
    withdrawn = Decimal(0)
    if from_vault:
        paid_now = schedule[0][0]
        balance = await vault_balance(db, user.id)
        if paid_now > balance:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                f"O cofre tem {balance:.2f} e a compra exige {paid_now:.2f}. "
                f"Desmarque o uso do cofre ou deposite antes.")
        db.add(VaultDeposit(user_id=user.id, amount=-paid_now,
                            description=f"Compra: {plan.name}", date=date.today()))
        withdrawn = paid_now

    plan.status = "comprada"
    await db.commit()
    return BuyPlanResult(created=len(created), vault_withdrawn=withdrawn)


@router.delete("/{plan_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_plan(plan_id: uuid.UUID, user: User = Depends(get_current_user),
                      db: AsyncSession = Depends(get_db)):
    plan = await _get_owned(plan_id, user, db)
    await db.delete(plan)
    await db.commit()
