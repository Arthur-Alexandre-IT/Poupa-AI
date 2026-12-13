"""Handlers do bot: recebem a mensagem, fazem o parsing e salvam no PostgreSQL."""
import json
import re
import unicodedata
from datetime import date
from decimal import Decimal

from sqlalchemy import or_, select
from telegram import Update
from telegram.ext import ContextTypes

from ..database import SessionLocal
from ..models import AISettings, Bill, BillPayment, Category, Expense, Income, User
from ..services import (
    budget_alert, cap_alert, category_budget_status, month_income_total,
    spending_cap_status, user_bills_for_month,
)
from .parser import (
    EDIT_USAGE, ParseError, description_with_category, parse_bill,
    parse_edit_bill, parse_expense, parse_income,
)
from .undo import CALLBACK_CANCEL, choose_kind, describe_group, group_token

PRIORITY_LABEL = {"alta": "▲ Alta", "media": "– Média", "baixa": "▽ Baixa"}

BRL = lambda v: f"R$ {v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _normalize(text: str) -> str:
    """'Alimentação' -> 'alimentacao' para casar categoria sem acento."""
    return unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()


async def _get_user(chat_id: int) -> User | None:
    async with SessionLocal() as db:
        return await db.scalar(select(User).where(User.telegram_chat_id == chat_id))


async def _find_category(db, user: User, wanted: str | None) -> Category | None:
    """Casa categoria por nome, ignorando acentos/maiúsculas."""
    if not wanted:
        return None
    rows = await db.scalars(
        select(Category).where(or_(Category.user_id.is_(None),
                                   Category.user_id == user.id))
    )
    target = _normalize(wanted)
    return next((c for c in rows if _normalize(c.name) == target), None)


NOT_LINKED = (
    "⚠️ Sua conta ainda não está vinculada.\n"
    "Gere um código na aplicação web e envie: /start <código>"
)


async def cmd_start(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """`/start <código>` vincula o chat do Telegram à conta do usuário."""
    chat_id = update.effective_chat.id

    if context.args:
        code = context.args[0].strip()
        async with SessionLocal() as db:
            user = await db.scalar(select(User).where(User.telegram_link_code == code))
            if user:
                user.telegram_chat_id = chat_id
                user.telegram_link_code = None  # código de uso único
                await db.commit()
                await update.message.reply_text(
                    f"✅ Conta vinculada, {user.name}!\n\n"
                    "Com IA conectada no perfil, é só escrever: \"almoço 35,90\" 🤖\n"
                    "🎙 Ou mande um áudio (\"gastei 40 no Uber\") — IA Gemini ou OpenAI\n"
                    "🧾 Ou mande a foto do cupom/comprovante\n\n"
                    "Comandos:\n"
                    "• /gasto 35.90 Alimentação Almoço [essencial · alta/baixa · pendente · 6x]\n"
                    "• /renda 500 Venda de item\n"
                    "• /conta 99.90 12 Internet [#categoria · essencial · ate 11/2026]\n"
                    "• /editar Internet dia 15 valor 120 — muda vencimento, valor etc.\n"
                    "• /contas — vencimentos do mês\n"
                    "• /pagar Internet — quita a conta do mês\n"
                    "• /teto — quanto do teto de gastos você já usou\n"
                    "• /saldo — resumo do mês\n"
                    "• /desfazer — apaga o último lançamento (pede confirmação)\n\n"
                    "Todo dia 1º eu mando o fechamento do mês 📅"
                )
                return
        await update.message.reply_text("❌ Código inválido ou expirado. Gere outro na web.")
        return

    user = await _get_user(chat_id)
    if user:
        await update.message.reply_text(
            f"Olá, {user.name}! Escreva livremente (ex: \"almoço 35,90\"), mande um "
            "áudio ou a foto do cupom, ou use: /gasto, /renda, /conta, /editar, "
            "/contas, /pagar, /teto, /saldo, /desfazer."
        )
    else:
        await update.message.reply_text(NOT_LINKED)


async def cmd_gasto(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """/gasto 35.90 Alimentação Almoço no centro"""
    chat_id = update.effective_chat.id
    user = await _get_user(chat_id)
    if not user:
        await update.message.reply_text(NOT_LINKED)
        return

    try:
        cmd = parse_expense(context.args)
    except ParseError as e:
        await update.message.reply_text(f"❌ {e}")
        return

    async with SessionLocal() as db:
        # Casa a categoria ignorando acentos/maiúsculas; cai em "Outros" se não achar
        rows = await db.scalars(
            select(Category).where(or_(Category.user_id.is_(None),
                                       Category.user_id == user.id))
        )
        categories = rows.all()
        wanted = _normalize(cmd.category)
        category = next((c for c in categories if _normalize(c.name) == wanted), None)
        description = cmd.description
        if category is None:
            category = next((c for c in categories if c.name == "Outros"), categories[0])
            description = description_with_category(cmd.category, cmd.description)
            note = (f"\n⚠️ Não achei a categoria '{cmd.category}' — lancei em "
                    f"{category.icon} {category.name} com '{cmd.category}' na descrição.")
        else:
            note = ""

        today = date.today()
        first_amount = cmd.amount
        if cmd.installments > 1:
            # Parcelado: divide o TOTAL em N meses (1ª paga, futuras pendentes)
            from ..services import build_installments
            parts = build_installments(cmd.amount, cmd.installments, today)
            first_amount = parts[0][0]
            base_desc = description or f"Compra em {cmd.installments}x"
            for i, (amount, when) in enumerate(parts):
                db.add(Expense(
                    user_id=user.id, category_id=category.id, amount=amount,
                    description=f"{base_desc} ({i + 1}/{cmd.installments})",
                    status=cmd.status if i == 0 else "pendente", date=when,
                    essential=cmd.essential, priority=cmd.priority,
                ))
        else:
            db.add(Expense(user_id=user.id, category_id=category.id,
                           amount=cmd.amount, description=description,
                           status=cmd.status, essential=cmd.essential,
                           priority=cmd.priority))
        await db.commit()

        # Alertas: teto do mês e orçamento da categoria (só no cruzamento)
        cap = await spending_cap_status(db, user.id, today.year, today.month)
        budget = await category_budget_status(db, user.id, category.id,
                                              today.year, today.month)

    if cmd.installments > 1:
        lines = [
            "💸 Compra parcelada registrada!",
            f"Total: {BRL(cmd.amount)} em {cmd.installments}× de {BRL(first_amount)}",
            f"Categoria: {category.icon} {category.name}",
            f"Descrição: {description or '—'}{note}",
            f"1ª parcela hoje; demais lançadas como pendentes nos próximos meses.",
        ]
    else:
        lines = [
            "💸 Gasto registrado!",
            f"Valor: {BRL(cmd.amount)}",
            f"Categoria: {category.icon} {category.name}",
            f"Descrição: {description or '—'}{note}",
        ]
    extras = []
    if cmd.essential:
        extras.append("🛡️ essencial")
    if cmd.priority != "media":
        extras.append(f"prioridade {PRIORITY_LABEL[cmd.priority]}")
    if cmd.status == "pendente":
        extras.append("⏳ pendente")
    if extras:
        lines.append("Marcações: " + " · ".join(extras))
    if cap["cap"] > 0:
        lines.append(
            f"📊 Teto de gastos: {cap['cap_used_percent']:.0f}% usado "
            f"({BRL(cap['expenses'])} de {BRL(cap['cap'])})"
        )
        alert = cap_alert(cap["expenses"] - first_amount, cap["expenses"], cap["cap"])
        if alert:
            lines.append(alert)
    if budget:
        alert = budget_alert(budget["spent"] - first_amount, budget["spent"],
                             budget["limit"], category.name)
        if alert:
            lines.append(alert)
    await update.message.reply_text("\n".join(lines))


async def cmd_renda(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """/renda 500 Venda de item  |  /renda 5000,00 fixa Salário"""
    chat_id = update.effective_chat.id
    user = await _get_user(chat_id)
    if not user:
        await update.message.reply_text(NOT_LINKED)
        return

    try:
        cmd = parse_income(context.args)
    except ParseError as e:
        await update.message.reply_text(f"❌ {e}")
        return

    async with SessionLocal() as db:
        income = Income(user_id=user.id, amount=cmd.amount,
                        type=cmd.type, description=cmd.description)
        db.add(income)
        await db.commit()

    await update.message.reply_text(
        f"💰 Renda registrada!\n"
        f"Valor: {BRL(cmd.amount)}\n"
        f"Tipo: {cmd.type}\n"
        f"Descrição: {cmd.description or '—'}"
    )


async def cmd_saldo(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Resumo rápido do mês atual, direto no Telegram."""
    from sqlalchemy import extract, func

    chat_id = update.effective_chat.id
    user = await _get_user(chat_id)
    if not user:
        await update.message.reply_text(NOT_LINKED)
        return

    today = date.today()
    async with SessionLocal() as db:
        def month_sum(model):
            return select(func.coalesce(func.sum(model.amount), 0)).where(
                model.user_id == user.id,
                extract("year", model.date) == today.year,
                extract("month", model.date) == today.month,
            )
        income = await month_income_total(db, user.id, today.year, today.month)
        expenses = await db.scalar(month_sum(Expense))

    balance = income - expenses
    status = "✅ No azul" if balance >= 0 else "🔴 No vermelho"
    await update.message.reply_text(
        f"📊 Resumo de {today.month:02d}/{today.year}\n"
        f"Renda: {BRL(income)}\n"
        f"Gastos: {BRL(expenses)}\n"
        f"Saldo: {BRL(balance)}  {status}"
    )


async def cmd_teto(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Quanto do teto de gastos do mês já foi usado."""
    user = await _get_user(update.effective_chat.id)
    if not user:
        await update.message.reply_text(NOT_LINKED)
        return

    today = date.today()
    async with SessionLocal() as db:
        cap = await spending_cap_status(db, user.id, today.year, today.month)

    if cap["cap"] <= 0:
        await update.message.reply_text(
            "Ainda não há renda lançada neste mês — sem renda não há teto.\n"
            "Lance com: /renda 5000,00 fixa Salário"
        )
        return

    used = cap["cap_used_percent"]
    bar_filled = min(int(used / 10), 10)
    bar = "█" * bar_filled + "░" * (10 - bar_filled)
    if used >= 100:
        status = "🚨 Teto ATINGIDO!"
    elif used >= 90:
        status = "⚠️ Faltam menos de 10% para o teto"
    else:
        status = "✅ Dentro do limite"

    await update.message.reply_text(
        f"🎯 Teto de gastos de {today.month:02d}/{today.year}\n"
        f"Meta de economia: {cap['goal_percent']:.0f}% da renda "
        f"→ teto = {100 - cap['goal_percent']:.0f}%\n\n"
        f"{bar} {used:.0f}%\n"
        f"Gasto: {BRL(cap['expenses'])}\n"
        f"Teto: {BRL(cap['cap'])}\n"
        f"Disponível: {BRL(cap['remaining'])}\n"
        f"{status}"
    )


async def cmd_conta(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Cadastra conta com vencimento.
    /conta 99.90 12 Internet   → recorrente, todo dia 12
    /conta 250 15/08 IPVA      → única, vence em 15/08
    """
    user = await _get_user(update.effective_chat.id)
    if not user:
        await update.message.reply_text(NOT_LINKED)
        return

    try:
        cmd = parse_bill(context.args)
    except ParseError as e:
        await update.message.reply_text(f"❌ {e}")
        return

    async with SessionLocal() as db:
        category = await _find_category(db, user, cmd.category)
        cat_note = ""
        if cmd.category and category is None:
            cat_note = f"\n⚠️ Categoria '#{cmd.category}' não existe — ficou sem categoria (💳 Financeiro ao pagar)."
        bill = Bill(user_id=user.id, name=cmd.name, amount=cmd.amount,
                    recurring=cmd.recurring, due_day=cmd.due_day,
                    due_date=cmd.due_date, essential=cmd.essential,
                    priority=cmd.priority, recurring_until=cmd.recurring_until,
                    category_id=category.id if category else None)
        db.add(bill)
        await db.commit()

    if cmd.recurring:
        vencimento = f"todo dia {cmd.due_day}"
        if cmd.recurring_until:
            vencimento += f", até {cmd.recurring_until:%m/%Y} (inclusive)"
        else:
            vencimento += " (recorrente — já vale para os próximos meses)"
    else:
        vencimento = f"{cmd.due_date:%d/%m/%Y} (única)"

    lines = [
        "📌 Conta cadastrada!",
        f"Nome: {cmd.name}",
        f"Valor: {BRL(cmd.amount)}",
        f"Vencimento: {vencimento}",
    ]
    if category:
        lines.append(f"Categoria: {category.icon} {category.name}")
    extras = []
    if cmd.essential:
        extras.append("🛡️ essencial (soma no custo de sobrevivência)")
    if cmd.priority != "media":
        extras.append(f"prioridade {PRIORITY_LABEL[cmd.priority]}")
    if extras:
        lines.append("Marcações: " + " · ".join(extras))
    lines.append(f"{cat_note}\nVou te avisar no dia do vencimento e um dia antes. "
                 f"Para mudar depois: /editar {cmd.name} dia 15 (ou valor, essencial…). "
                 f"Quando pagar: /pagar {cmd.name}")
    await update.message.reply_text("\n".join(lines))


async def cmd_editar(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Edita uma conta existente: /editar <nome> valor 120 dia 15 essencial…"""
    user = await _get_user(update.effective_chat.id)
    if not user:
        await update.message.reply_text(NOT_LINKED)
        return

    if not context.args:
        await update.message.reply_text(EDIT_USAGE)
        return
    try:
        cmd = parse_edit_bill(context.args)
    except ParseError as e:
        await update.message.reply_text(f"❌ {e}")
        return

    async with SessionLocal() as db:
        rows = await db.scalars(
            select(Bill).where(Bill.user_id == user.id, Bill.active.is_(True))
        )
        wanted = _normalize(cmd.name)
        bill = next((b for b in rows if wanted in _normalize(b.name)), None)
        if bill is None:
            await update.message.reply_text(
                f"❌ Não encontrei a conta '{cmd.name}'. Veja /contas")
            return

        applied = []
        for field, value in cmd.changes.items():
            if field == "category":
                category = await _find_category(db, user, value)
                if category is None:
                    await update.message.reply_text(
                        f"❌ Categoria '#{value}' não existe — veja as categorias no app.")
                    return
                bill.category_id = category.id
                applied.append(f"categoria → {category.icon} {category.name}")
            elif field == "amount":
                bill.amount = value
                applied.append(f"valor → {BRL(value)}")
            elif field == "due_day":
                bill.due_day = value
                bill.recurring = True
                bill.due_date = None
                applied.append(f"vencimento → todo dia {value}")
            elif field == "due_date":
                bill.due_date = value
                bill.recurring = False
                bill.due_day = None
                bill.recurring_until = None
                applied.append(f"vencimento → {value:%d/%m/%Y} (única)")
            elif field == "recurring_until":
                bill.recurring_until = value
                applied.append(f"repete até → {value:%m/%Y}" if value
                               else "repete até → sempre")
            elif field == "essential":
                bill.essential = value
                applied.append("essencial → 🛡️ sim" if value else "essencial → não")
            elif field == "priority":
                bill.priority = value
                applied.append(f"prioridade → {PRIORITY_LABEL[value]}")
        await db.commit()
        name = bill.name

    await update.message.reply_text(
        f"✏️ Conta {name} atualizada!\n" + "\n".join(f"• {a}" for a in applied))


async def cmd_contas(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Lista as contas do mês com vencimento e status."""
    user = await _get_user(update.effective_chat.id)
    if not user:
        await update.message.reply_text(NOT_LINKED)
        return

    today = date.today()
    async with SessionLocal() as db:
        items = await user_bills_for_month(db, user.id, today.year, today.month)

    if not items:
        await update.message.reply_text(
            "Nenhuma conta cadastrada para este mês.\nCadastre com: /conta 99.90 12 Internet"
        )
        return

    lines = [f"📋 Contas de {today.month:02d}/{today.year}\n"]
    for item in items:
        bill, due, paid = item["bill"], item["due"], item["paid"]
        if paid:
            icon = "✅"
        elif due < today:
            icon = "🔴"  # vencida
        elif due == today:
            icon = "⏰"  # vence hoje
        else:
            icon = "🟡"  # a vencer
        rec = " 🔁" if bill.recurring else ""
        lines.append(f"{icon} {due:%d/%m} — {bill.name} — {BRL(bill.amount)}{rec}")

    pending_total = sum(item["bill"].amount for item in items if not item["paid"])
    lines.append(f"\nPendente no mês: {BRL(pending_total)}")
    await update.message.reply_text("\n".join(lines))


async def cmd_pagar(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """/pagar <nome> — marca a conta do mês como paga e lança o gasto."""
    user = await _get_user(update.effective_chat.id)
    if not user:
        await update.message.reply_text(NOT_LINKED)
        return

    if not context.args:
        await update.message.reply_text("Uso: /pagar <nome da conta>  (ex: /pagar Internet)")
        return

    wanted = _normalize(" ".join(context.args))
    today = date.today()

    async with SessionLocal() as db:
        rows = await db.scalars(
            select(Bill).where(Bill.user_id == user.id, Bill.active.is_(True))
        )
        bill = next((b for b in rows if wanted in _normalize(b.name)), None)
        if bill is None:
            await update.message.reply_text(
                f"❌ Não encontrei a conta '{' '.join(context.args)}'. Veja /contas"
            )
            return

        existing = await db.scalar(
            select(BillPayment).where(BillPayment.bill_id == bill.id,
                                      BillPayment.year == today.year,
                                      BillPayment.month == today.month)
        )
        if existing:
            await update.message.reply_text(f"✅ {bill.name} já está paga neste mês.")
            return

        # Lança o gasto correspondente (categoria da conta ou "Financeiro")
        category_id = bill.category_id
        if category_id is None:
            category_id = await db.scalar(
                select(Category.id).where(Category.user_id.is_(None),
                                          Category.name == "Financeiro")
            )
        expense = Expense(user_id=user.id, category_id=category_id,
                          amount=bill.amount, description=f"Conta: {bill.name}",
                          essential=bill.essential, priority=bill.priority)
        db.add(expense)
        await db.flush()
        db.add(BillPayment(bill_id=bill.id, year=today.year, month=today.month,
                           expense_id=expense.id))
        if not bill.recurring:
            bill.active = False  # conta única quitada sai da lista
        await db.commit()

        cap = await spending_cap_status(db, user.id, today.year, today.month)

    lines = [f"✅ {bill.name} paga! Gasto de {BRL(bill.amount)} lançado."]
    if cap["cap"] > 0:
        lines.append(f"📊 Teto de gastos: {cap['cap_used_percent']:.0f}% usado")
        alert = cap_alert(cap["expenses"] - bill.amount, cap["expenses"], cap["cap"])
        if alert:
            lines.append(alert)
    await update.message.reply_text("\n".join(lines))


# --------------------------------------------------------------- /desfazer
async def _last_group(db, user: User):
    """Último lançamento do usuário (gasto ou renda), já agrupado.

    Devolve (kind, linhas ORM, linhas descritivas, pagamentos de conta) ou None.
    """
    from sqlalchemy import func
    exp_ts = await db.scalar(select(func.max(Expense.created_at))
                             .where(Expense.user_id == user.id))
    inc_ts = await db.scalar(select(func.max(Income.created_at))
                             .where(Income.user_id == user.id))
    kind = choose_kind(exp_ts, inc_ts)
    if kind is None:
        return None

    cats = {c.id: f"{c.icon} {c.name}" for c in await db.scalars(select(Category))}
    payments = []
    if kind == "gasto":
        rows = (await db.scalars(select(Expense).where(
            Expense.user_id == user.id, Expense.created_at == exp_ts))).all()
        payments = (await db.scalars(select(BillPayment).where(
            BillPayment.expense_id.in_([r.id for r in rows])))).all()
    else:
        rows = (await db.scalars(select(Income).where(
            Income.user_id == user.id, Income.created_at == inc_ts))).all()

    bill_names = {}
    for p in payments:
        bill = await db.get(Bill, p.bill_id)
        bill_names[p.expense_id] = bill.name if bill else "conta"
    info = [{
        "amount": r.amount, "description": r.description, "date": r.date,
        "category": cats.get(getattr(r, "category_id", None)),
        "paid_bill": bill_names.get(r.id),
    } for r in rows]
    return kind, rows, info, payments


async def cmd_desfazer(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """/desfazer — mostra o último lançamento e pede confirmação para apagar."""
    from telegram import InlineKeyboardButton, InlineKeyboardMarkup

    user = await _get_user(update.effective_chat.id)
    if not user:
        await update.message.reply_text(NOT_LINKED)
        return

    async with SessionLocal() as db:
        found = await _last_group(db, user)
    if not found:
        await update.message.reply_text("Não há lançamentos para desfazer.")
        return
    kind, rows, info, _ = found
    keyboard = InlineKeyboardMarkup([[
        InlineKeyboardButton("🗑 Apagar", callback_data=group_token(kind, [r.id for r in rows])),
        InlineKeyboardButton("Cancelar", callback_data=CALLBACK_CANCEL),
    ]])
    await update.message.reply_text(
        "Apagar o último lançamento?\n\n" + describe_group(kind, info, date.today()),
        reply_markup=keyboard)


async def cb_desfazer(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Clique nos botões do /desfazer. Só apaga se ainda for o último lançamento."""
    query = update.callback_query
    await query.answer()
    if query.data == CALLBACK_CANCEL:
        await query.edit_message_text("Ok, nada foi apagado.")
        return

    # O botão só vale para o dono do chat vinculado (chat privado: id do chat = id da pessoa)
    user = await _get_user(query.message.chat.id)
    if not user or query.from_user.id != user.telegram_chat_id:
        await query.edit_message_text("⚠️ Este botão não é seu.")
        return

    async with SessionLocal() as db:
        found = await _last_group(db, user)
        if not found or group_token(found[0], [r.id for r in found[1]]) != query.data:
            await query.edit_message_text(
                "⚠️ Esse já não é o último lançamento — nada foi apagado. "
                "Mande /desfazer de novo.")
            return
        kind, rows, info, payments = found
        for p in payments:
            bill = await db.get(Bill, p.bill_id)
            if bill and not bill.recurring:
                bill.active = True  # conta única volta para a lista
            await db.delete(p)
        for r in rows:
            await db.delete(r)
        await db.commit()

    await query.edit_message_text(
        "🗑 Apagado:\n" + describe_group(kind, info, date.today()))


# ------------------------------------------------ Linguagem natural (IA)
NL_EXTRACTION_PROMPT = """\
Você extrai lançamentos financeiros de mensagens informais em português.
Responda APENAS com JSON válido, sem markdown, no formato:
{{"tipo": "gasto" | "renda" | null,
  "valor": número > 0,
  "categoria": "<uma da lista abaixo, a mais adequada>",
  "descricao": "<texto curto>",
  "essencial": true | false,
  "prioridade": "alta" | "media" | "baixa",
  "parcelas": <int, 1 se não for parcelado>,
  "tipo_renda": "fixa" | "extra"}}

Regras:
- tipo null se a mensagem NÃO for um lançamento financeiro.
- "essencial" true só para sobrevivência óbvia (aluguel, mercado, remédio).
- Valores em formato brasileiro: "35,90" = 35.90.
- "em 6x" / "6 vezes" => parcelas: 6.
Categorias disponíveis: {categories}"""


def _extract_json(raw: str) -> dict | None:
    """Extrai o primeiro objeto JSON da resposta (tolera cercas de código)."""
    text = raw.strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-z]*\s*|\s*```$", "", text, flags=re.S)
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        return None
    try:
        return json.loads(m.group(0))
    except json.JSONDecodeError:
        return None


async def _ai_context(user: User):
    """Configuração de IA do usuário e as categorias dele (globais + próprias)."""
    async with SessionLocal() as db:
        settings = await db.scalar(
            select(AISettings).where(AISettings.user_id == user.id))
        rows = await db.scalars(
            select(Category).where(or_(Category.user_id.is_(None),
                                       Category.user_id == user.id))
        )
        return settings, rows.all()


NO_AI = (
    "Para lançar escrevendo livremente (ex: \"almoço 35,90\"), por áudio ou por "
    "foto do cupom, conecte sua IA no Perfil do app. Sem IA, use os comandos:\n"
    "/gasto 35.90 Alimentação Almoço · /renda 500 Venda"
)


async def _launch_from_ai_data(update: Update, user: User, categories: list,
                               data: dict | None, original_text: str,
                               header: str = "🤖 Entendi e lancei!") -> None:
    """JSON extraído pela IA → grava gasto/renda (parcelas, categoria, alertas) → responde.

    Caminho único para texto livre, áudio (transcrição) e foto do cupom.
    """
    if not data or data.get("tipo") not in ("gasto", "renda"):
        await update.message.reply_text(
            "🤔 Não entendi como um lançamento. Tente algo como "
            "\"almoço 35,90\" ou use /gasto e /renda.")
        return
    try:
        amount = Decimal(str(data.get("valor", 0)))
    except Exception:
        amount = Decimal(0)
    if amount <= 0:
        await update.message.reply_text(
            "🤔 Não identifiquei o valor. Tente \"almoço 35,90\".")
        return

    description = (data.get("descricao") or original_text)[:120]
    today = date.today()

    if data["tipo"] == "renda":
        income_type = "fixa" if data.get("tipo_renda") == "fixa" else "extra"
        async with SessionLocal() as db:
            db.add(Income(user_id=user.id, amount=amount, type=income_type,
                          description=description))
            await db.commit()
        await update.message.reply_text(
            f"{header}\n"
            f"💰 Renda {income_type}: {BRL(amount)} — {description}\n"
            f"(errado? /desfazer)")
        return

    priority = data.get("prioridade") if data.get("prioridade") in ("alta", "media", "baixa") else "media"
    essential = bool(data.get("essencial"))
    try:
        installments = max(1, min(48, int(data.get("parcelas") or 1)))
    except (TypeError, ValueError):
        installments = 1

    async with SessionLocal() as db:
        wanted = _normalize(str(data.get("categoria") or ""))
        category = next((c for c in categories if _normalize(c.name) == wanted), None)
        if category is None:
            category = next((c for c in categories if c.name == "Outros"), categories[0])

        first_amount = amount
        if installments > 1:
            from ..services import build_installments
            parts = build_installments(amount, installments, today)
            first_amount = parts[0][0]
            for i, (part, when) in enumerate(parts):
                db.add(Expense(user_id=user.id, category_id=category.id,
                               amount=part,
                               description=f"{description} ({i + 1}/{installments})",
                               status="pago" if i == 0 else "pendente",
                               date=when, essential=essential, priority=priority))
        else:
            db.add(Expense(user_id=user.id, category_id=category.id,
                           amount=amount, description=description,
                           essential=essential, priority=priority))
        await db.commit()

        cap = await spending_cap_status(db, user.id, today.year, today.month)
        budget = await category_budget_status(db, user.id, category.id,
                                              today.year, today.month)

    lines = [
        header,
        f"💸 {BRL(amount)}" + (f" em {installments}× de {BRL(first_amount)}"
                               if installments > 1 else ""),
        f"Categoria: {category.icon} {category.name}",
        f"Descrição: {description}",
    ]
    extras = []
    if essential:
        extras.append("🛡️ essencial")
    if priority != "media":
        extras.append(f"prioridade {PRIORITY_LABEL[priority]}")
    if extras:
        lines.append("Marcações: " + " · ".join(extras))
    if cap["cap"] > 0:
        alert = cap_alert(cap["expenses"] - first_amount, cap["expenses"], cap["cap"])
        if alert:
            lines.append(alert)
    if budget:
        alert = budget_alert(budget["spent"] - first_amount, budget["spent"],
                             budget["limit"], category.name)
        if alert:
            lines.append(alert)
    lines.append("(errado? /desfazer)")
    await update.message.reply_text("\n".join(lines))


async def _interpret_text(update: Update, user: User, settings, categories: list,
                          text: str) -> None:
    """Manda o texto para a IA do usuário extrair o lançamento e grava."""
    from ..ai import call_user_ai, describe_ai_error
    system = NL_EXTRACTION_PROMPT.format(
        categories=", ".join(c.name for c in categories))
    try:
        raw = await call_user_ai(settings.provider, settings.api_key,
                                 settings.model, system,
                                 [{"role": "user", "content": text}])
    except Exception as exc:
        await update.message.reply_text(
            f"⚠️ Não consegui falar com sua IA ({settings.provider}): {describe_ai_error(exc)}\n"
            f"Use /gasto ou /renda enquanto isso.")
        return
    await _launch_from_ai_data(update, user, categories, _extract_json(raw), text)


async def handle_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Mensagem sem comando: a IA do usuário interpreta e lança sozinha.

    Ex: "almoço 35,90" → gasto de R$ 35,90 em Alimentação.
    """
    text = (update.message.text or "").strip()
    if not text:
        return
    user = await _get_user(update.effective_chat.id)
    if not user:
        await update.message.reply_text(NOT_LINKED)
        return
    settings, categories = await _ai_context(user)
    if settings is None:
        await update.message.reply_text(NO_AI)
        return
    await _interpret_text(update, user, settings, categories, text)


# ------------------------------------------------------------------ Áudio
MAX_AUDIO_SECONDS = 60
MAX_FILE_BYTES = 10 * 1024 * 1024


async def handle_voice(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Mensagem de voz/áudio: transcreve pela IA do usuário e lança como texto livre."""
    user = await _get_user(update.effective_chat.id)
    if not user:
        await update.message.reply_text(NOT_LINKED)
        return
    media = update.message.voice or update.message.audio
    if media is None:
        return
    if (media.duration or 0) > MAX_AUDIO_SECONDS:
        await update.message.reply_text(
            f"⏱ Áudio muito longo — mande até {MAX_AUDIO_SECONDS}s "
            "(ex: \"gastei 40 no Uber\").")
        return
    if (media.file_size or 0) > MAX_FILE_BYTES:
        await update.message.reply_text("📦 Arquivo grande demais. Mande um áudio curto.")
        return

    settings, categories = await _ai_context(user)
    if settings is None:
        await update.message.reply_text(NO_AI)
        return

    from ..ai import AUDIO_PROVIDERS, describe_ai_error, transcribe_audio
    if settings.provider not in AUDIO_PROVIDERS:
        await update.message.reply_text(
            "🎙 Sua IA conectada (Claude) não entende áudio. Para lançar por voz, "
            "conecte Gemini ou OpenAI no Perfil do app.\n"
            "Enquanto isso, mande por texto (\"uber 40\") ou foto do cupom.")
        return

    file = await context.bot.get_file(media.file_id)
    audio = bytes(await file.download_as_bytearray())
    mime = getattr(media, "mime_type", None) or "audio/ogg"
    try:
        text = await transcribe_audio(settings.provider, settings.api_key,
                                      settings.model, audio, mime)
    except Exception as exc:
        await update.message.reply_text(
            f"⚠️ Não consegui transcrever com sua IA ({settings.provider}): "
            f"{describe_ai_error(exc)}")
        return
    if not text:
        await update.message.reply_text("🤔 Não entendi o áudio. Tente de novo, mais perto do microfone.")
        return

    await update.message.reply_text(f"🎙 Entendi: «{text}»")
    await _interpret_text(update, user, settings, categories, text)


# ------------------------------------------------------------ Foto do cupom
MAX_IMAGE_BYTES = 5 * 1024 * 1024   # limite do Claude por imagem
IMAGE_MIMES = ("image/jpeg", "image/png", "image/webp", "image/gif")

RECEIPT_PROMPT = """\
Esta é a foto de um cupom fiscal, nota ou comprovante de pagamento. Extraia UM \
lançamento no JSON pedido:
- "tipo": "gasto" (ou "renda" se for comprovante de dinheiro RECEBIDO, ex.: PIX \
recebido); null se a imagem não for um comprovante.
- "valor": o TOTAL pago (use o total impresso; ignore troco). Se não der para ler \
o total, use 0.
- "descricao": nome do estabelecimento + resumo curto dos itens \
(ex.: "Padaria Pão Quente — café e pão"), máx. 60 caracteres.
- "parcelas": só se aparecer "em Nx"/"parcelado em N".
- "categoria", "essencial" e "prioridade" como de costume."""


async def handle_photo(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Foto do cupom/comprovante: a IA do usuário lê o total e lança."""
    user = await _get_user(update.effective_chat.id)
    if not user:
        await update.message.reply_text(NOT_LINKED)
        return

    message = update.message
    if message.photo:
        media, mime = message.photo[-1], "image/jpeg"   # maior resolução
    elif message.document and (message.document.mime_type or "") in IMAGE_MIMES:
        media, mime = message.document, message.document.mime_type
    else:
        await message.reply_text("🧾 Mande o cupom como foto (JPG/PNG).")
        return
    if (media.file_size or 0) > MAX_IMAGE_BYTES:
        await message.reply_text("📦 Imagem grande demais (máx. 5 MB). Mande como foto, não como arquivo.")
        return

    settings, categories = await _ai_context(user)
    if settings is None:
        await message.reply_text(NO_AI)
        return

    from ..ai import call_user_ai_with_image, describe_ai_error
    file = await context.bot.get_file(media.file_id)
    image = bytes(await file.download_as_bytearray())
    caption = (message.caption or "").strip()
    prompt = RECEIPT_PROMPT + (f"\n\nLegenda enviada junto: \"{caption}\"" if caption else "")
    system = NL_EXTRACTION_PROMPT.format(
        categories=", ".join(c.name for c in categories))
    try:
        raw = await call_user_ai_with_image(settings.provider, settings.api_key,
                                            settings.model, system, prompt, image, mime)
    except Exception as exc:
        await message.reply_text(
            f"⚠️ Não consegui ler o cupom com sua IA ({settings.provider}): "
            f"{describe_ai_error(exc)}")
        return

    data = _extract_json(raw)
    if not data or data.get("tipo") not in ("gasto", "renda"):
        await message.reply_text(
            "🤔 Não reconheci um cupom ou comprovante nessa foto. "
            "Tente uma foto mais nítida ou mande por texto (\"padaria 23,50\").")
        return
    try:
        total = Decimal(str(data.get("valor") or 0))
    except Exception:
        total = Decimal(0)
    if total <= 0:
        await message.reply_text(
            "🧾 Não consegui ler o total do cupom. Mande o valor por texto, "
            "ex: \"padaria 23,50\".")
        return
    await _launch_from_ai_data(update, user, categories, data,
                               caption or "Cupom", header="🧾 Li o cupom e lancei!")
