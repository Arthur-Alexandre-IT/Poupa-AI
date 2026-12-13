"""/desfazer: escolha do último lançamento, token do botão e texto da confirmação.

Roda: python3 test_undo.py
"""
import importlib.util
import sys
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

from _stubs import Checker

_path = Path(__file__).resolve().parent.parent / "app" / "bot" / "undo.py"
_spec = importlib.util.spec_from_file_location("undo_under_test", _path)
undo = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(undo)

check = Checker("desfazer")
now = datetime(2026, 12, 13, 10, 0)
today = date(2026, 12, 13)

# Qual tabela tem o mais recente
check("sem lançamentos", undo.choose_kind(None, None), None)
check("só gasto", undo.choose_kind(now, None), "gasto")
check("só renda", undo.choose_kind(None, now), "renda")
check("gasto mais novo", undo.choose_kind(now, now - timedelta(seconds=1)), "gasto")
check("renda mais nova", undo.choose_kind(now - timedelta(minutes=5), now), "renda")

# Token: estável para o mesmo grupo, cabe no limite de 64 bytes do Telegram
ids = ["b2f0c0de-0000-0000-0000-000000000002", "a1f0c0de-0000-0000-0000-000000000001"]
token = undo.group_token("gasto", ids)
check("token usa o menor id", token, "undo:g:a1f0c0de-0000-0000-0000-000000000001")
check("token independe da ordem", undo.group_token("gasto", list(reversed(ids))), token)
check("token <= 64 bytes", len(token.encode()) <= 64, True)
check("token de renda difere", undo.group_token("renda", ids) != token, True)

# Texto da confirmação
one = [{"amount": Decimal("40"), "description": "Uber", "date": today,
        "category": "🔧 Outros", "paid_bill": None}]
check("gasto único", undo.describe_group("gasto", one, today),
      "💸 R$ 40,00 — 🔧 Outros — Uber (hoje)")

parts = [{"amount": Decimal("200"), "description": f"TV ({i}/6)",
          "date": today,
          "category": "💳 Financeiro", "paid_bill": None} for i in range(1, 7)]
check("parcelado 6x", undo.describe_group("gasto", parts, today),
      "💸 6 lançamentos de R$ 200,00 (total R$ 1.200,00) — 💳 Financeiro — TV (1/6)")

paid = [{"amount": Decimal("99.9"), "description": "Conta: Internet", "date": today,
         "category": "🏠 Moradia", "paid_bill": "Internet"}]
check("pagamento de conta avisa", undo.describe_group("gasto", paid, today),
      "💸 R$ 99,90 — 🏠 Moradia — Conta: Internet (hoje)\n"
      "↩️ Também desfaz o pagamento de: Internet")

income = [{"amount": Decimal("500"), "description": None, "date": date(2026, 12, 1),
           "category": None, "paid_bill": None}]
check("renda sem descrição", undo.describe_group("renda", income, today),
      "💰 R$ 500,00 — — (01/12/2026)")

sys.exit(check.report())
