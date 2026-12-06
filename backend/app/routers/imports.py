"""Importação de extrato bancário em OFX.

Fluxo em duas etapas, de propósito:

1. `POST /imports/ofx/preview` — lê o arquivo, marca o que já foi importado
   antes e pede à IA do usuário que classifique cada transação. NÃO grava nada.
2. `POST /imports/ofx/confirm` — recebe as linhas que o usuário aprovou (com as
   edições feitas na tela) e cria os lançamentos.

A IA erra, e extrato bancário é texto sujo — gravar direto na primeira etapa
encheria o histórico de lançamento errado difícil de desfazer.
"""
from datetime import date

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..ai import categorize_transactions, guess_category
from ..auth import get_current_user
from ..database import get_db
from ..models import (AISettings, Category, Expense, Income, IncomeType,
                      OfxImport, User)
from ..ofx import parse_ofx
from ..schemas import (OfxConfirmIn, OfxConfirmResult, OfxPreview, OfxPreviewRow)

router = APIRouter(prefix="/imports", tags=["imports"])

MAX_FILE_BYTES = 5 * 1024 * 1024   # extrato OFX de um ano raramente passa disso
MAX_TRANSACTIONS = 500             # mesmo teto do import de CSV
PRIORITIES = {"alta", "media", "baixa"}


async def _user_categories(db: AsyncSession, user: User) -> list[dict]:
    """Categorias globais + as do usuário, no formato que a IA recebe."""
    rows = await db.scalars(
        select(Category)
        .where(or_(Category.user_id.is_(None), Category.user_id == user.id))
        .order_by(Category.id)
    )
    return [{"id": c.id, "name": c.name} for c in rows]


async def _user_examples(db: AsyncSession, user: User,
                         limit: int = 25) -> list[tuple[str, str]]:
    """Como o usuário já classificou gastos parecidos — a IA copia o padrão."""
    rows = await db.execute(
        select(Expense.description, Category.name)
        .join(Category, Category.id == Expense.category_id)
        .where(Expense.user_id == user.id, Expense.description.is_not(None))
        .order_by(Expense.date.desc())
        .limit(limit * 3)
    )
    seen: set[str] = set()
    examples: list[tuple[str, str]] = []
    for description, category in rows:
        key = (description or "").strip().lower()
        if not key or key in seen:
            continue
        seen.add(key)
        examples.append((description[:60], category))
        if len(examples) >= limit:
            break
    return examples


@router.post("/ofx/preview", response_model=OfxPreview)
async def preview_ofx(file: UploadFile = File(...),
                      user: User = Depends(get_current_user),
                      db: AsyncSession = Depends(get_db)):
    """Lê o extrato e devolve a prévia classificada — sem gravar nada."""
    raw = await file.read()
    if not raw:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Arquivo vazio")
    if len(raw) > MAX_FILE_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                            "Arquivo maior que 5 MB — exporte um período menor")

    statement = parse_ofx(raw)
    if not statement.transactions:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "Nenhuma transação encontrada. O arquivo é mesmo um OFX do banco?")

    transactions = statement.transactions[:MAX_TRANSACTIONS]

    # O que já entrou em uma importação anterior
    known = set(await db.scalars(
        select(OfxImport.fitid).where(OfxImport.user_id == user.id)
    ))
    pending = [t for t in transactions if t.fitid not in known]

    categories = await _user_categories(db, user)
    settings = await db.scalar(
        select(AISettings).where(AISettings.user_id == user.id))

    ai_used = False
    ai_message = None
    suggestions: dict[int, dict] = {}
    if not pending:
        ai_message = "Todas as transações deste arquivo já foram importadas."
    elif settings is None:
        ai_message = ("Nenhuma IA conectada — a classificação veio de palavras-chave. "
                      "Conecte sua chave no Perfil para melhorar.")
    else:
        payload = [
            {"posted": f"{t.posted:%d/%m/%Y}", "amount": f"{t.amount:.2f}",
             "memo": t.memo}
            for t in pending
        ]
        suggestions = await categorize_transactions(
            settings.provider, settings.api_key, settings.model,
            payload, categories, await _user_examples(db, user),
        )
        ai_used = bool(suggestions)
        if not suggestions:
            ai_message = ("A IA não respondeu a classificação — as sugestões "
                          "abaixo vieram de palavras-chave.")
        elif len(suggestions) < len(pending):
            ai_message = (f"A IA classificou {len(suggestions)} de {len(pending)} "
                          f"transações; o resto veio de palavras-chave.")

    valid_ids = {c["id"] for c in categories}
    pending_index = {t.fitid: i for i, t in enumerate(pending)}

    rows = []
    for transaction in transactions:
        duplicate = transaction.fitid in known
        is_income = transaction.amount > 0
        suggestion = suggestions.get(pending_index.get(transaction.fitid, -1), {})

        # O sinal do extrato é fato — a IA opina sobre categoria e descrição,
        # nunca sobre entrada vs. saída.
        kind = "renda" if is_income else "gasto"

        category_id = suggestion.get("categoria_id")
        essential = bool(suggestion.get("essencial", False))
        if category_id not in valid_ids:
            category_id = None
        if kind == "gasto" and category_id is None:
            category_id, essential = guess_category(transaction.memo, categories)

        priority = suggestion.get("prioridade")
        if priority not in PRIORITIES:
            priority = "media"

        description = (suggestion.get("descricao") or transaction.memo).strip()

        rows.append(OfxPreviewRow(
            fitid=transaction.fitid,
            date=transaction.posted,
            amount=abs(transaction.amount),
            memo=transaction.memo,
            trntype=transaction.trntype,
            kind=kind,
            category_id=None if kind == "renda" else category_id,
            description=description[:120],
            essential=essential if kind == "gasto" else False,
            priority=priority,
            already_imported=duplicate,
            ai_suggested=bool(suggestion),
        ))

    return OfxPreview(
        account=statement.account, bank=statement.bank,
        start=statement.start, end=statement.end,
        total_found=len(statement.transactions),
        new_count=len(pending),
        duplicate_count=len(transactions) - len(pending),
        ai_used=ai_used, ai_message=ai_message, rows=rows,
    )


@router.post("/ofx/confirm", response_model=OfxConfirmResult)
async def confirm_ofx(data: OfxConfirmIn,
                      user: User = Depends(get_current_user),
                      db: AsyncSession = Depends(get_db)):
    """Cria os lançamentos das linhas aprovadas e registra os FITIDs."""
    if not data.rows:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY,
                            "Nenhuma linha selecionada")

    known = set(await db.scalars(
        select(OfxImport.fitid).where(OfxImport.user_id == user.id)
    ))
    fallback_category = await db.scalar(
        select(Category.id).where(Category.user_id.is_(None), Category.name == "Outros")
    )
    valid_ids = {c["id"] for c in await _user_categories(db, user)}

    expenses = incomes = skipped = 0
    for row in data.rows:
        if row.fitid in known:
            skipped += 1
            continue
        known.add(row.fitid)   # o próprio payload pode repetir o mesmo FITID

        description = row.description.strip()[:120] or None
        if row.kind == "renda":
            income = Income(user_id=user.id, type=IncomeType.extra, amount=row.amount,
                            description=description, date=row.date)
            db.add(income)
            await db.flush()
            db.add(OfxImport(user_id=user.id, fitid=row.fitid, income_id=income.id))
            incomes += 1
        else:
            category_id = row.category_id if row.category_id in valid_ids else fallback_category
            expense = Expense(user_id=user.id, category_id=category_id,
                              amount=row.amount, description=description,
                              essential=row.essential, priority=row.priority,
                              date=row.date)
            db.add(expense)
            await db.flush()
            db.add(OfxImport(user_id=user.id, fitid=row.fitid, expense_id=expense.id))
            expenses += 1

    await db.commit()
    return OfxConfirmResult(expenses=expenses, incomes=incomes, skipped=skipped)
