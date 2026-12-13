"""/gasto com categoria inexistente: a palavra vira o início da descrição.

Roda: python3 test_gasto_category.py
"""
import importlib.util
import sys
from pathlib import Path

from _stubs import Checker

# Carrega só o parser (puro, sem banco/Telegram)
_path = Path(__file__).resolve().parent.parent / "app" / "bot" / "parser.py"
_spec = importlib.util.spec_from_file_location("parser_under_test", _path)
parser = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(parser)

check = Checker("gasto: categoria inexistente")

cmd = parser.parse_expense(["40", "Uber"])
check("/gasto 40 Uber -> descrição 'Uber'",
      parser.description_with_category(cmd.category, cmd.description), "Uber")

cmd = parser.parse_expense(["40", "Uber", "centro"])
check("/gasto 40 Uber centro -> descrição 'Uber centro'",
      parser.description_with_category(cmd.category, cmd.description), "Uber centro")

cmd = parser.parse_expense(["1200", "Loja", "TV", "nova", "6x"])
check("parcelado mantém flags fora da descrição",
      (parser.description_with_category(cmd.category, cmd.description), cmd.installments),
      ("Loja TV nova", 6))

sys.exit(check.report())
