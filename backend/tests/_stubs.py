"""Stubs das dependências externas, para os testes rodarem sem instalar nada.

O projeto depende de sqlalchemy, anthropic, httpx e starlette. Instalar tudo só
para testar regra de negócio é atrito — e a lógica que mais importa (dinheiro,
datas, recorrência) não depende de nenhuma delas.

Cada teste chama `install()` antes de importar `app.*`, e registra os modelos
que usa. Nada aqui toca banco nem rede.
"""
import sys
import types
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]

MODEL_NAMES = (
    "AISettings", "Bill", "BillPayment", "Category", "CategoryBudget",
    "CreditCard", "Expense", "Income", "OfxImport", "PasswordReset",
    "PurchasePlan", "SavingsGoal", "User", "VaultDeposit",
)


class Query:
    """Encadeamento de query que o código real usa; devolve sempre a si mesmo."""

    def where(self, *a, **k):
        return self

    def join(self, *a, **k):
        return self

    def group_by(self, *a, **k):
        return self

    def order_by(self, *a, **k):
        return self

    def limit(self, *a, **k):
        return self


class Column:
    """Coluna falsa — só precisa aceitar os operadores usados nos filtros."""

    def is_(self, *a, **k):
        return self

    def is_not(self, *a, **k):
        return self

    def between(self, *a, **k):
        return self

    def desc(self):
        return self

    def __eq__(self, other):
        return self

    def __gt__(self, other):
        return self

    def __lt__(self, other):
        return self

    def __hash__(self):
        return id(self)


class ModelMeta(type):
    """Qualquer atributo de classe vira coluna — o código real monta filtros
    como `Income.user_id == x` e não queremos declarar campo por campo."""

    def __getattr__(cls, name):
        return Column()


def install(models: dict | None = None) -> types.ModuleType:
    """Registra os stubs e devolve o módulo `app.models` já montado.

    `models` sobrescreve nomes específicos (ex.: uma dataclass de verdade para
    Bill, quando o teste precisa de instâncias com campos).
    """
    if str(BACKEND) not in sys.path:
        sys.path.insert(0, str(BACKEND))

    sa = types.ModuleType("sqlalchemy")
    sa.select = lambda *a, **k: Query()
    sa.update = lambda *a, **k: Query()
    sa.extract = lambda *a, **k: None
    sa.or_ = lambda *a, **k: None
    sa.func = types.SimpleNamespace(
        sum=lambda *a: None, coalesce=lambda *a: None,
        count=lambda *a: None, now=lambda: None,
    )
    sys.modules["sqlalchemy"] = sa
    sys.modules["sqlalchemy.ext"] = types.ModuleType("sqlalchemy.ext")
    asyncio_mod = types.ModuleType("sqlalchemy.ext.asyncio")
    asyncio_mod.AsyncSession = object
    sys.modules["sqlalchemy.ext.asyncio"] = asyncio_mod

    anthropic = types.ModuleType("anthropic")
    anthropic.AsyncAnthropic = object
    sys.modules["anthropic"] = anthropic

    httpx = types.ModuleType("httpx")
    httpx.AsyncClient = object
    sys.modules["httpx"] = httpx

    starlette = types.ModuleType("starlette")
    concurrency = types.ModuleType("starlette.concurrency")
    concurrency.run_in_threadpool = lambda fn, *a: None
    sys.modules["starlette"] = starlette
    sys.modules["starlette.concurrency"] = concurrency

    module = types.ModuleType("app.models")
    for name in MODEL_NAMES:
        setattr(module, name, ModelMeta(name, (), {}))
    for name, value in (models or {}).items():
        setattr(module, name, value)
    sys.modules["app.models"] = module
    return module


def install_config(**overrides) -> types.ModuleType:
    """Stub de `app.config` — o real exige DATABASE_URL e token do bot no .env."""
    module = types.ModuleType("app.config")
    defaults = dict(
        app_name="Finanças", smtp_host=None, smtp_from=None, smtp_port=587,
        smtp_user=None, smtp_password=None, smtp_starttls=True,
        frontend_origin="https://financas.exemplo.app",
        reset_token_ttl_minutes=60, reset_max_per_hour=3,
        overdue_lookback_months=3,
    )
    defaults.update(overrides)
    module.settings = types.SimpleNamespace(**defaults)
    sys.modules["app.config"] = module
    return module


class Checker:
    """Acumula resultados e imprime um relatório por arquivo."""

    def __init__(self, title: str):
        self.title = title
        self.failures: list[str] = []
        self.total = 0

    def __call__(self, label, got, expected):
        self.total += 1
        ok = got == expected
        print(f"{'ok  ' if ok else 'FAIL'} {label}")
        if not ok:
            print(f"       esperado: {expected}\n       obtido:   {got}")
            self.failures.append(label)

    def report(self) -> int:
        if self.failures:
            print(f"\n{self.title}: FALHOU em {len(self.failures)} de {self.total} — "
                  + ", ".join(self.failures))
            return 1
        print(f"\n{self.title}: {self.total} verificações, tudo passou")
        return 0
