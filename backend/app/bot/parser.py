"""Parsing das mensagens do Telegram.

Formatos aceitos (flags opcionais no FIM da mensagem, em qualquer ordem):
    /gasto 35.90 Alimentação Almoço no centro
    /gasto 35.90 Alimentação Almoço essencial alta pendente
    /gasto 1200 Financeiro TV nova 6x
    /renda 500 Venda de item
    /renda 5000,00 fixa Salário do mês
    /conta 99.90 12 Internet #moradia essencial alta ate 11/2026
    /conta 250 15/08 IPVA parcela 2
    /editar Internet valor 120 dia 15 essencial baixa ate 12/2026
"""
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal, InvalidOperation

_AMOUNT_RE = re.compile(r"^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+([.,]\d{1,2})?$")
_INSTALLMENTS_RE = re.compile(r"^(\d{1,2})[xX]$")
_DATE_RE = re.compile(r"^(\d{1,2})/(\d{1,2})(?:/(\d{4}))?$")
_MONTH_YEAR_RE = re.compile(r"^(\d{1,2})/(\d{4})$")


class ParseError(ValueError):
    """Mensagem em formato inválido — o handler devolve a instrução de uso."""


def _norm(token: str) -> str:
    return (unicodedata.normalize("NFKD", token)
            .encode("ascii", "ignore").decode().lower())


def parse_amount(raw: str) -> Decimal:
    """Aceita '35.90', '35,90' e '1.250,50' (formato brasileiro)."""
    if not _AMOUNT_RE.match(raw):
        raise ParseError(f"Valor inválido: {raw!r}")
    if "," in raw:
        raw = raw.replace(".", "").replace(",", ".")
    try:
        value = Decimal(raw)
    except InvalidOperation:
        raise ParseError(f"Valor inválido: {raw!r}")
    if value <= 0:
        raise ParseError("O valor precisa ser maior que zero")
    return value


def _parse_month_year(raw: str) -> date:
    """'11/2026' → date(2026, 11, 1) (último mês da recorrência, inclusive)."""
    m = _MONTH_YEAR_RE.match(raw)
    if not m:
        raise ParseError(f"Mês inválido: {raw!r} — use MM/AAAA, ex: 11/2026")
    month, year = int(m.group(1)), int(m.group(2))
    if not 1 <= month <= 12:
        raise ParseError(f"Mês inválido: {raw!r}")
    return date(year, month, 1)


_PRIORITY_TOKENS = {"alta": "alta", "media": "media", "baixa": "baixa"}


def _take_trailing_flags(tokens: list[str], *, status: bool = False,
                         installments: bool = False,
                         until: bool = False) -> tuple[list[str], dict]:
    """Consome flags do FIM da lista, em qualquer ordem:
    essencial | alta/media/baixa | pago/pendente | Nx | ate MM/AAAA
    """
    rest = list(tokens)
    flags: dict = {}
    while rest:
        t = _norm(rest[-1])
        if t == "essencial" and "essential" not in flags:
            flags["essential"] = True
        elif t in _PRIORITY_TOKENS and "priority" not in flags:
            flags["priority"] = _PRIORITY_TOKENS[t]
        elif status and t in ("pago", "pendente") and "status" not in flags:
            flags["status"] = t
        elif installments and (m := _INSTALLMENTS_RE.match(rest[-1])) \
                and "installments" not in flags:
            n = int(m.group(1))
            if not 2 <= n <= 48:
                raise ParseError("Parcelamento deve ser entre 2x e 48x")
            flags["installments"] = n
        elif until and _MONTH_YEAR_RE.match(rest[-1]) and len(rest) >= 2 \
                and _norm(rest[-2]) == "ate" and "recurring_until" not in flags:
            flags["recurring_until"] = _parse_month_year(rest[-1])
            rest.pop()  # remove a data; o 'ate' sai no pop de baixo
        else:
            break
        rest.pop()
    return rest, flags


def _take_category_tag(tokens: list[str]) -> tuple[list[str], str | None]:
    """Extrai '#categoria' de qualquer posição (ex: #moradia)."""
    rest, tag = [], None
    for t in tokens:
        if t.startswith("#") and len(t) > 1 and tag is None:
            tag = t[1:]
        else:
            rest.append(t)
    return rest, tag


@dataclass
class ExpenseCommand:
    amount: Decimal
    category: str
    description: str | None
    installments: int = 1        # "6x" = compra parcelada
    essential: bool = False      # flag "essencial"
    priority: str = "media"      # flags "alta" | "media" | "baixa"
    status: str = "pago"         # flag "pendente"


@dataclass
class IncomeCommand:
    amount: Decimal
    type: str  # 'fixa' | 'extra'
    description: str | None


EXPENSE_USAGE = (
    "Uso: /gasto <valor> <categoria> [descrição] [flags]\n"
    "Flags (no fim, em qualquer ordem): essencial · alta/baixa · pendente · 6x\n"
    "Ex: /gasto 35.90 Alimentação Almoço essencial\n"
    "Ex: /gasto 1200 Financeiro TV nova 6x"
)


def parse_expense(args: list[str]) -> ExpenseCommand:
    if len(args) < 2:
        raise ParseError(EXPENSE_USAGE)
    amount = parse_amount(args[0])
    rest, flags = _take_trailing_flags(args[2:], status=True, installments=True)
    return ExpenseCommand(
        amount=amount, category=args[1],
        description=" ".join(rest) or None,
        installments=flags.get("installments", 1),
        essential=flags.get("essential", False),
        priority=flags.get("priority", "media"),
        status=flags.get("status", "pago"),
    )


def description_with_category(category: str, description: str | None) -> str:
    """Categoria inexistente: a palavra não se perde, vira início da descrição."""
    return f"{category} {description}" if description else category


@dataclass
class BillCommand:
    amount: Decimal
    name: str
    recurring: bool
    due_day: int | None            # recorrente: dia do mês
    due_date: date | None          # única: data completa
    essential: bool = False
    priority: str = "media"
    recurring_until: date | None = None   # "ate 11/2026"
    category: str | None = None           # "#moradia"


BILL_USAGE = (
    "Uso: /conta <valor> <vencimento> <nome> [flags]\n"
    "• vencimento = dia do mês (ex: 12) → recorrente | data (15/08) → única\n"
    "Flags: #categoria · essencial · alta/baixa · ate MM/AAAA\n"
    "Ex: /conta 99.90 12 Internet #moradia essencial ate 11/2026"
)


def parse_bill(args: list[str]) -> BillCommand:
    if len(args) < 3:
        raise ParseError(BILL_USAGE)
    amount = parse_amount(args[0])
    due_raw = args[1]

    rest, flags = _take_trailing_flags(args[2:], until=True)
    rest, category = _take_category_tag(rest)
    name = " ".join(rest)
    if not name:
        raise ParseError(BILL_USAGE)

    common = dict(
        amount=amount, name=name,
        essential=flags.get("essential", False),
        priority=flags.get("priority", "media"),
        recurring_until=flags.get("recurring_until"),
        category=category,
    )

    if due_raw.isdigit():
        day = int(due_raw)
        if not 1 <= day <= 31:
            raise ParseError("Dia de vencimento deve estar entre 1 e 31")
        return BillCommand(recurring=True, due_day=day, due_date=None, **common)

    m = _DATE_RE.match(due_raw)
    if not m:
        raise ParseError(BILL_USAGE)
    day, month = int(m.group(1)), int(m.group(2))
    year = int(m.group(3)) if m.group(3) else date.today().year
    try:
        due = date(year, month, day)
    except ValueError:
        raise ParseError(f"Data inválida: {due_raw}")
    # Sem ano informado e a data já passou → assume o próximo ano
    if not m.group(3) and due < date.today():
        due = date(year + 1, month, day)
    return BillCommand(recurring=False, due_day=None, due_date=due, **common)


def parse_income(args: list[str]) -> IncomeCommand:
    """/renda <valor> [fixa|extra] [descrição...]"""
    if not args:
        raise ParseError("Uso: /renda <valor> [fixa|extra] [descrição]")
    amount = parse_amount(args[0])
    rest = args[1:]
    income_type = "extra"
    if rest and rest[0].lower() in ("fixa", "extra"):
        income_type = rest[0].lower()
        rest = rest[1:]
    return IncomeCommand(amount=amount, type=income_type,
                         description=" ".join(rest) or None)


# --------------------------------------------------------- /editar (contas)
EDIT_USAGE = (
    "Uso: /editar <nome da conta> [mudanças]\n"
    "Mudanças (combine à vontade):\n"
    "• valor 120 — novo valor\n"
    "• dia 15 — novo dia de vencimento (recorrente)\n"
    "• data 20/08 — nova data (conta única)\n"
    "• ate 11/2026 — repetir até | sempre — remove o limite\n"
    "• essencial | naoessencial · alta | media | baixa\n"
    "• #categoria — muda a categoria\n"
    "Ex: /editar Internet valor 120 dia 15 essencial"
)


@dataclass
class EditBillCommand:
    name: str
    changes: dict = field(default_factory=dict)


def parse_edit_bill(args: list[str]) -> EditBillCommand:
    """/editar <nome> [valor X] [dia N] [data D/M] [ate MM/AAAA|sempre]
    [essencial|naoessencial] [alta|media|baixa] [#categoria]"""
    name_tokens: list[str] = []
    changes: dict = {}
    i = 0
    while i < len(args):
        t = _norm(args[i])
        nxt = args[i + 1] if i + 1 < len(args) else None
        if t == "valor" and nxt:
            changes["amount"] = parse_amount(nxt)
            i += 2
        elif t == "dia" and nxt:
            if not (nxt.isdigit() and 1 <= int(nxt) <= 31):
                raise ParseError(f"Dia inválido: {nxt!r}")
            changes["due_day"] = int(nxt)
            i += 2
        elif t == "data" and nxt and (m := _DATE_RE.match(nxt)):
            day, month = int(m.group(1)), int(m.group(2))
            year = int(m.group(3)) if m.group(3) else date.today().year
            try:
                changes["due_date"] = date(year, month, day)
            except ValueError:
                raise ParseError(f"Data inválida: {nxt!r}")
            i += 2
        elif t == "ate" and nxt:
            changes["recurring_until"] = _parse_month_year(nxt)
            i += 2
        elif t == "sempre":
            changes["recurring_until"] = None
            i += 1
        elif t == "essencial":
            changes["essential"] = True
            i += 1
        elif t in ("naoessencial", "nao-essencial"):
            changes["essential"] = False
            i += 1
        elif t in _PRIORITY_TOKENS:
            changes["priority"] = _PRIORITY_TOKENS[t]
            i += 1
        elif args[i].startswith("#") and len(args[i]) > 1:
            changes["category"] = args[i][1:]
            i += 1
        else:
            if changes:
                raise ParseError(
                    f"Não entendi {args[i]!r} — o nome da conta vem antes das mudanças.\n\n{EDIT_USAGE}")
            name_tokens.append(args[i])
            i += 1
    if not name_tokens:
        raise ParseError(EDIT_USAGE)
    if not changes:
        raise ParseError("Nenhuma mudança informada.\n\n" + EDIT_USAGE)
    return EditBillCommand(name=" ".join(name_tokens), changes=changes)
