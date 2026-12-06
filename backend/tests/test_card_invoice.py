"""Fatura de cartão: qual compra entra em qual fatura.

A regra de janela é onde é fácil errar por um dia, então os casos estão
escritos com datas concretas.
Roda: python3 test_card_invoice.py
"""
import sys
from dataclasses import dataclass
from datetime import date

from _stubs import Checker, install, install_config


@dataclass
class CreditCard:
    name: str
    closing_day: int
    due_day: int


install({"CreditCard": CreditCard})
install_config()

from app import services  # noqa: E402

check = Checker("Fatura de cartão")

# Caso comum: fecha 25, vence 5 do mês seguinte
NUBANK = CreditCard("Roxo", closing_day=25, due_day=5)
# Caso invertido: fecha e vence no mesmo mês (fecha 3, vence 10)
AZUL = CreditCard("Azul", closing_day=3, due_day=10)

# ---- fatura que vence em 05/09/2026 ----
check("fecha no mês anterior quando o fechamento é depois do vencimento",
      services.invoice_closing_date(NUBANK, 2026, 9), date(2026, 8, 25))
check("vence no dia configurado",
      services.invoice_due_date(NUBANK, 2026, 9), date(2026, 9, 5))
check("janela vai do fechamento anterior ao fechamento",
      services.invoice_window(NUBANK, 2026, 9), (date(2026, 7, 25), date(2026, 8, 25)))

# ---- fatura que vence em 10/09/2026, cartão que fecha dia 3 ----
check("fecha no próprio mês quando o fechamento vem antes do vencimento",
      services.invoice_closing_date(AZUL, 2026, 9), date(2026, 9, 3))
check("janela do cartão que fecha antes de vencer",
      services.invoice_window(AZUL, 2026, 9), (date(2026, 8, 3), date(2026, 9, 3)))

# ---- limites da janela: o dia do fechamento entra, o seguinte não ----
start, closing = services.invoice_window(NUBANK, 2026, 9)
check("compra no dia do fechamento entra nesta fatura",
      start < date(2026, 8, 25) <= closing, True)
check("compra no dia seguinte ao fechamento fica para a próxima",
      start < date(2026, 8, 26) <= closing, False)
check("compra no dia do fechamento anterior NÃO entra (já foi cobrada)",
      start < date(2026, 7, 25) <= closing, False)
check("compra no dia seguinte ao fechamento anterior entra",
      start < date(2026, 7, 26) <= closing, True)

# ---- mês curto: dia 31 vira o último dia disponível ----
DIA31 = CreditCard("Dia 31", closing_day=31, due_day=10)
check("fechamento dia 31 vira 28 em fevereiro",
      services.invoice_closing_date(DIA31, 2026, 3), date(2026, 2, 28))
check("janela de fevereiro usa 31/01 como início",
      services.invoice_window(DIA31, 2026, 3), (date(2026, 1, 31), date(2026, 2, 28)))

VENCE31 = CreditCard("Vence 31", closing_day=20, due_day=31)
check("vencimento dia 31 vira 30 em abril",
      services.invoice_due_date(VENCE31, 2026, 4), date(2026, 4, 30))

# ---- virada de ano ----
check("fatura de janeiro fecha em dezembro do ano anterior",
      services.invoice_closing_date(NUBANK, 2027, 1), date(2026, 12, 25))
check("janela atravessa o ano",
      services.invoice_window(NUBANK, 2027, 1), (date(2026, 11, 25), date(2026, 12, 25)))

# ---- fechamento e vencimento no mesmo dia ----
MESMO = CreditCard("Mesmo dia", closing_day=10, due_day=10)
check("fecha e vence no mesmo dia: a fatura fechou no mês anterior",
      services.invoice_closing_date(MESMO, 2026, 9), date(2026, 8, 10))

sys.exit(check.report())
