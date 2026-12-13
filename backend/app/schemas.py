"""Modelos Pydantic — contratos de entrada/saída da API."""
import uuid
import datetime as dt
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from .models import ExpenseStatus, IncomeType


# ---------------------------------------------------------------- Auth / User
class UserCreate(BaseModel):
    name: str = Field(min_length=2)
    email: EmailStr
    password: str = Field(min_length=8)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    email: EmailStr
    telegram_linked: bool = False


class ProfileUpdate(BaseModel):
    """Campos opcionais — só o que vier preenchido é alterado."""
    name: str | None = Field(default=None, min_length=2)
    email: EmailStr | None = None
    password: str | None = Field(default=None, min_length=8)


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"


class TelegramLinkCode(BaseModel):
    code: str
    instructions: str


# ----------------------------------------------------------------- Categorias
class CategoryCreate(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    icon: str = Field(default="📁", max_length=8)


class CategoryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    icon: str
    is_global: bool = False  # seed do sistema (não pode ser excluída)


# ------------------------------------------------------ Orçamento por categoria
class BudgetUpsert(BaseModel):
    category_id: int
    monthly_limit: Decimal | None = Field(default=None, gt=0)  # null = remove


class BudgetItem(BaseModel):
    category_id: int
    name: str
    icon: str
    monthly_limit: float
    spent: float
    percent: float


# ------------------------------------------------------------------------- IA
class AISettingsIn(BaseModel):
    provider: Literal["anthropic", "gemini", "openai"]
    api_key: str | None = None       # None = mantém a chave já salva
    model: str | None = None         # None = modelo padrão do provedor
    system_prompt: str | None = None # None = prompt padrão do sistema


class AISettingsOut(BaseModel):
    connected: bool
    provider: str | None = None
    model: str | None = None
    api_key_hint: str | None = None      # últimos 4 dígitos, nunca a chave
    system_prompt: str                    # o efetivo (do usuário ou padrão)
    default_system_prompt: str
    default_models: dict[str, str]


class AIChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=8000)


class AIChatIn(BaseModel):
    messages: list[AIChatMessage] = Field(min_length=1, max_length=40)


class AIReply(BaseModel):
    reply: str


# --------------------------------------------------------------------- Renda
class IncomeCreate(BaseModel):
    type: IncomeType = IncomeType.extra
    amount: Decimal = Field(gt=0)
    description: str | None = None
    date: dt.date | None = None
    # Recorrente = uma linha que vale todo mês, no dia `recurring_day`
    recurring: bool = False
    recurring_day: int | None = Field(default=None, ge=1, le=31)
    recurring_until: dt.date | None = None


# Saídas usam float para serializar como número JSON (Decimal viraria string)
class IncomeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    type: IncomeType
    amount: float
    description: str | None
    date: dt.date              # no mês consultado, já resolvida
    recurring: bool = False
    recurring_day: int | None = None
    recurring_until: dt.date | None = None


Priority = Literal["alta", "media", "baixa"]


# --------------------------------------------------------------------- Gasto
class ExpenseCreate(BaseModel):
    category_id: int
    amount: Decimal = Field(gt=0)
    description: str | None = None
    status: ExpenseStatus = ExpenseStatus.pago
    essential: bool = False
    priority: Priority = "media"
    due_day: int | None = Field(default=None, ge=1, le=31)
    date: dt.date | None = None
    card_id: uuid.UUID | None = None   # pago no cartão? null = dinheiro/débito/pix


class ExpenseUpdate(BaseModel):
    """Edição parcial — só o que vier preenchido é alterado."""
    category_id: int | None = None
    amount: Decimal | None = Field(default=None, gt=0)
    description: str | None = None
    status: ExpenseStatus | None = None
    essential: bool | None = None
    priority: Priority | None = None
    date: dt.date | None = None
    card_id: uuid.UUID | None = None


class ExpenseOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    category_id: int
    amount: float
    description: str | None
    status: ExpenseStatus
    essential: bool
    priority: str
    due_day: int | None
    date: dt.date
    card_id: uuid.UUID | None


class IncomeUpdate(BaseModel):
    type: IncomeType | None = None
    amount: Decimal | None = Field(default=None, gt=0)
    description: str | None = None
    date: dt.date | None = None
    recurring: bool | None = None
    recurring_day: int | None = Field(default=None, ge=1, le=31)
    recurring_until: dt.date | None = None


# ---------------------------------------------------------------------- Meta
class GoalUpsert(BaseModel):
    year: int
    month: int = Field(ge=1, le=12)
    target_percent: Decimal = Field(ge=0, le=100)


class GoalOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    year: int
    month: int
    target_percent: float


# --------------------------------------------------------------------- Cofre
VaultKind = Literal["deposito", "saque"]


class VaultDepositCreate(BaseModel):
    """Movimento do cofre. `amount` é sempre positivo; `kind` diz o sentido."""
    amount: Decimal = Field(gt=0)
    kind: VaultKind = "deposito"
    description: str | None = None
    date: dt.date | None = None


class VaultMovementOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    amount: float          # com sinal: negativo = saque
    description: str | None
    date: dt.date


class VaultBalance(BaseModel):
    balance: float
    deposited: float       # total já depositado
    withdrawn: float       # total já sacado (positivo)
    movements: list[VaultMovementOut]


# -------------------------------------------------------------------- Contas
class BillCreate(BaseModel):
    name: str = Field(min_length=1)
    amount: Decimal = Field(gt=0)
    category_id: int | None = None
    recurring: bool = True
    recurring_until: dt.date | None = None                      # último mês (inclusive)
    essential: bool = False
    priority: Priority = "media"
    due_day: int | None = Field(default=None, ge=1, le=31)   # recorrente
    due_date: dt.date | None = None                             # única


class BillUpdate(BaseModel):
    """Edição parcial da conta."""
    name: str | None = Field(default=None, min_length=1)
    amount: Decimal | None = Field(default=None, gt=0)
    category_id: int | None = None
    recurring: bool | None = None
    recurring_until: dt.date | None = None
    essential: bool | None = None
    priority: Priority | None = None
    due_day: int | None = Field(default=None, ge=1, le=31)
    due_date: dt.date | None = None


class BillInstanceOut(BaseModel):
    """Instância de uma conta no mês consultado, com vencimento resolvido."""
    id: uuid.UUID
    name: str
    amount: float
    category_id: int | None
    recurring: bool
    recurring_until: dt.date | None
    essential: bool
    priority: str
    due: dt.date
    paid: bool


# ----------------------------------------------------------------- Dashboard
class CategoryBreakdown(BaseModel):
    category: str
    icon: str
    total: float


class MonthSummary(BaseModel):
    """Indicadores do mês — equivale a uma coluna da aba 'Resumo Anual'."""
    year: int
    month: int
    total_income: float
    total_expenses: float
    balance: float            # renda - gastos
    total_saved: float        # guardado no cofre
    goal_amount: float        # renda * meta%
    goal_percent: float
    goal_reached: bool
    expense_ratio: float      # % gasto / renda
    spending_cap: float       # teto = renda × (100 − meta%)
    cap_used_percent: float   # % do teto já consumido
    survival_total: float     # essenciais: gastos + contas pendentes do mês
    by_category: list[CategoryBreakdown]


class SavingsPoint(BaseModel):
    """Um ponto da série mensal do ano (poupança + renda/gastos)."""
    year: int
    month: int
    saved_in_month: float
    accumulated: float
    balance: float
    income: float
    expenses: float


# --------------------------------------------------------- Importação (CSV)
class ImportResult(BaseModel):
    created: int


# ------------------------------------------------- Planejador de Compras
PlanStatus = Literal["planejada", "comprada", "descartada"]
Verdict = Literal["ok", "meta", "cofre", "critico"]


class PurchasePlanCreate(BaseModel):
    name: str = Field(min_length=1)
    amount: Decimal = Field(gt=0)
    category_id: int | None = None
    target_date: dt.date                                   # quando pretendo comprar
    installments: int = Field(default=1, ge=1, le=60)   # 1 = à vista
    priority: Priority = "media"
    use_vault: bool = False
    notes: str | None = None


class PurchasePlanUpdate(BaseModel):
    """Edição parcial — o que não vier fica como está."""
    name: str | None = Field(default=None, min_length=1)
    amount: Decimal | None = Field(default=None, gt=0)
    category_id: int | None = None
    target_date: dt.date | None = None
    installments: int | None = Field(default=None, ge=1, le=60)
    priority: Priority | None = None
    use_vault: bool | None = None
    notes: str | None = None
    status: PlanStatus | None = None


class PurchasePlanOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    amount: float
    category_id: int | None
    target_date: dt.date
    installments: int
    priority: str
    use_vault: bool
    notes: str | None
    status: str


class BuyPlanIn(BaseModel):
    """Confirmação da compra. `from_vault` omitido usa o que o plano marcou."""
    from_vault: bool | None = None


class BuyPlanResult(BaseModel):
    created: int              # lançamentos gerados
    vault_withdrawn: float    # quanto saiu da reserva (0 = não usou)


class PlanInstallment(BaseModel):
    """Uma parcela de um plano caindo em um mês da projeção."""
    plan_id: uuid.UUID
    name: str
    amount: float
    installment: int
    installments: int
    priority: str


class PlanMonthImpact(BaseModel):
    """Fotografia de um mês do horizonte com as compras planejadas dentro."""
    year: int
    month: int
    income: float
    projected_income: bool    # renda estimada (mês futuro) ou já lançada?
    committed: float          # gastos lançados + contas não pagas
    projected_expenses: bool  # o comprometido é estimativa histórica?
    survival: float           # custo de sobrevivência do mês
    planned: float            # parcelas planejadas que caem no mês
    free_before: float        # renda − comprometido
    free_after: float         # renda − comprometido − planejado
    goal_amount: float        # meta de economia do mês
    hits_survival: bool       # a compra invade o essencial
    vault_needed: float       # quanto sai do cofre para fechar o mês
    vault_after: float        # saldo do cofre projetado depois disso
    verdict: Verdict
    items: list[PlanInstallment]


class PlanVerdict(BaseModel):
    """Resumo por plano: pior mês, sugestão de adiamento e quanto poupar."""
    plan_id: uuid.UUID
    verdict: Verdict
    installment_amount: float
    monthly_saving: float     # p/ comprar à vista na data-alvo
    months_until: int
    suggested_month: str | None   # 'AAAA-MM'


class PurchaseImpact(BaseModel):
    vault_balance: float
    baseline_income: float
    baseline_expenses: float
    total_planned: float
    months: list[PlanMonthImpact]
    plans: list[PlanVerdict]


# ------------------------------------------------- Importação de extrato OFX
TransactionKind = Literal["gasto", "renda"]


class OfxPreviewRow(BaseModel):
    """Uma linha do extrato já interpretada, antes de virar lançamento."""
    fitid: str
    date: dt.date
    amount: float             # sempre positivo — o sinal virou `kind`
    memo: str                 # texto cru do banco, para conferência
    trntype: str
    kind: TransactionKind
    category_id: int | None
    description: str          # sugestão legível (editável na tela)
    essential: bool
    priority: Priority
    already_imported: bool    # FITID já existe → não entra de novo
    ai_suggested: bool        # veio da IA ou do palpite por palavra-chave?


class OfxPreview(BaseModel):
    account: str | None
    bank: str | None
    start: dt.date | None
    end: dt.date | None
    total_found: int
    new_count: int
    duplicate_count: int
    ai_used: bool
    ai_message: str | None    # por que a IA não classificou, quando for o caso
    rows: list[OfxPreviewRow]


class OfxConfirmRow(BaseModel):
    """Linha aprovada pelo usuário — já com as edições feitas na tela."""
    fitid: str
    date: dt.date
    amount: Decimal = Field(gt=0)
    kind: TransactionKind
    category_id: int | None = None
    description: str = ""
    essential: bool = False
    priority: Priority = "media"


class OfxConfirmIn(BaseModel):
    rows: list[OfxConfirmRow] = Field(max_length=500)


class OfxConfirmResult(BaseModel):
    expenses: int
    incomes: int
    skipped: int              # já importados antes (FITID repetido)


# ------------------------------------------------- Recuperação de senha
class ForgotPasswordIn(BaseModel):
    email: EmailStr


class ResetPasswordIn(BaseModel):
    token: str = Field(min_length=16)
    password: str = Field(min_length=8)


class SimpleMessage(BaseModel):
    message: str


# --------------------------------------------------- Cartão de crédito
class CreditCardCreate(BaseModel):
    name: str = Field(min_length=1)
    closing_day: int = Field(ge=1, le=31)   # dia em que a fatura fecha
    due_day: int = Field(ge=1, le=31)       # dia em que a fatura vence
    card_limit: Decimal | None = Field(default=None, gt=0)


class CreditCardUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1)
    closing_day: int | None = Field(default=None, ge=1, le=31)
    due_day: int | None = Field(default=None, ge=1, le=31)
    card_limit: Decimal | None = Field(default=None, gt=0)
    active: bool | None = None


class CreditCardOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    closing_day: int
    due_day: int
    card_limit: float | None
    active: bool


class InvoiceExpense(BaseModel):
    id: uuid.UUID
    date: dt.date
    amount: float
    description: str | None
    category_id: int


class CardInvoice(BaseModel):
    """Fatura de um cartão em um mês.

    É uma VISÃO: os gastos já contam no mês da compra em todo o resto do app.
    Aqui a pergunta é outra — quanto sai no dia do vencimento.
    """
    card_id: uuid.UUID
    card_name: str
    closing: dt.date          # quando fechou
    due: dt.date              # quando vence
    period_start: dt.date     # fechamento anterior (exclusivo)
    total: float
    card_limit: float | None
    limit_used_percent: float | None
    expenses: list[InvoiceExpense]
