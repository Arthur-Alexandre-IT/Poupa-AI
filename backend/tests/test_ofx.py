"""Testa o parser de OFX com os dois dialetos e com sujeira real de banco.

O parser não importa nada do projeto além de si mesmo, então roda direto.
Roda: python3 test_ofx.py
"""
import sys
from datetime import date
from decimal import Decimal

from _stubs import BACKEND, Checker

sys.path.insert(0, str(BACKEND))

from app.ofx import parse_ofx  # noqa: E402

check = Checker("Parser de OFX")


# ---------------------------------------------------------------- OFX 1.x SGML
SGML = """OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252

<OFX>
<BANKMSGSRSV1><STMTTRNRS><STMTRS>
<CURDEF>BRL
<BANKACCTFROM><BANKID>341<ACCTID>12345-6<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>20260801000000[-3:BRT]
<DTEND>20260831235959[-3:BRT]
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260803120000[-3:BRT]
<TRNAMT>-189.90
<FITID>202608030001
<MEMO>SUPERMERCADO PAO DE ACUCAR
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260805
<TRNAMT>7781.25
<FITID>202608050002
<NAME>SALARIO
<MEMO>CREDITO SALARIO EMPRESA XYZ
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260810
<TRNAMT>-45,50
<FITID>202608100003
<MEMO>POSTO IPIRANGA   COMBUSTIVEL
</STMTTRN>
</BANKTRANLIST>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>
"""

st = parse_ofx(SGML.encode("cp1252"))
check("SGML: conta", st.account, "12345-6")
check("SGML: banco", st.bank, "341")
check("SGML: moeda", st.currency, "BRL")
check("SGML: início do período", st.start, date(2026, 8, 1))
check("SGML: fim do período", st.end, date(2026, 8, 31))
check("SGML: quantidade de transações", len(st.transactions), 3)
check("SGML: saída é negativa", st.transactions[0].amount, Decimal("-189.90"))
check("SGML: data com fuso", st.transactions[0].posted, date(2026, 8, 3))
check("SGML: memo limpo", st.transactions[0].memo, "SUPERMERCADO PAO DE ACUCAR")
check("SGML: entrada é positiva", st.transactions[1].amount, Decimal("7781.25"))
# NAME "SALARIO" já está dentro do MEMO — repetir seria ruído
check("SGML: NAME redundante é descartado",
      st.transactions[1].memo, "CREDITO SALARIO EMPRESA XYZ")
check("SGML: vírgula decimal", st.transactions[2].amount, Decimal("-45.50"))
check("SGML: espaços colapsados",
      st.transactions[2].memo, "POSTO IPIRANGA COMBUSTIVEL")
check("SGML: fitid preservado", st.transactions[0].fitid, "202608030001")

# ---------------------------------------------------------------- OFX 2.x XML
XML = """<?xml version="1.0" encoding="UTF-8"?>
<?OFX OFXHEADER="200" VERSION="211"?>
<OFX>
 <CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS>
  <CURDEF>BRL</CURDEF>
  <CCACCTFROM><ACCTID>4111********1111</ACCTID></CCACCTFROM>
  <BANKTRANLIST>
   <DTSTART>20260701</DTSTART>
   <DTEND>20260731</DTEND>
   <STMTTRN>
    <TRNTYPE>DEBIT</TRNTYPE>
    <DTPOSTED>20260715</DTPOSTED>
    <TRNAMT>-1.234,56</TRNAMT>
    <FITID>CC-0001</FITID>
    <MEMO>NOTEBOOK LOJA X</MEMO>
   </STMTTRN>
   <STMTTRN>
    <TRNTYPE>CREDIT</TRNTYPE>
    <DTPOSTED>20260720</DTPOSTED>
    <TRNAMT>250.00</TRNAMT>
    <FITID>CC-0002</FITID>
    <MEMO>ESTORNO COMPRA</MEMO>
   </STMTTRN>
  </BANKTRANLIST>
 </CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1>
</OFX>
"""

st = parse_ofx(XML)
check("XML: cartão de crédito é lido", len(st.transactions), 2)
check("XML: milhar com ponto e decimal com vírgula",
      st.transactions[0].amount, Decimal("-1234.56"))
check("XML: memo", st.transactions[0].memo, "NOTEBOOK LOJA X")
check("XML: conta mascarada", st.account, "4111********1111")
check("XML: estorno é entrada", st.transactions[1].amount, Decimal("250.00"))

# ---------------------------------------------------- casos degenerados
SEM_FECHAMENTO = """OFXHEADER:100
<OFX><BANKTRANLIST>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260901
<TRNAMT>-10.00
<FITID>A1
<MEMO>PRIMEIRA
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260902
<TRNAMT>-20.00
<FITID>A2
<MEMO>SEGUNDA
</BANKTRANLIST></OFX>
"""
st = parse_ofx(SEM_FECHAMENTO)
check("sem </STMTTRN>: separa pelo próximo bloco", len(st.transactions), 2)
check("sem </STMTTRN>: memo não vaza para o próximo",
      [t.memo for t in st.transactions], ["PRIMEIRA", "SEGUNDA"])

COMPLEMENTARES = """<OFX><BANKTRANLIST>
<STMTTRN><DTPOSTED>20260901<TRNAMT>-30.00<FITID>N1
<NAME>UBER<MEMO>VIAGEM 12/08 CENTRO</STMTTRN>
</BANKTRANLIST></OFX>
"""
check("NAME e MEMO diferentes são unidos",
      parse_ofx(COMPLEMENTARES).transactions[0].memo,
      "UBER — VIAGEM 12/08 CENTRO")

DUPLICADA = """<OFX><BANKTRANLIST>
<STMTTRN><DTPOSTED>20260901<TRNAMT>-10.00<FITID>DUP<MEMO>X</STMTTRN>
<STMTTRN><DTPOSTED>20260901<TRNAMT>-10.00<FITID>DUP<MEMO>X</STMTTRN>
</BANKTRANLIST></OFX>
"""
check("fitid repetido no mesmo arquivo é ignorado",
      len(parse_ofx(DUPLICADA).transactions), 1)

INVALIDA = """<OFX><BANKTRANLIST>
<STMTTRN><DTPOSTED>20260901<TRNAMT>0.00<FITID>Z<MEMO>ZERADA</STMTTRN>
<STMTTRN><DTPOSTED><TRNAMT>-10.00<FITID>Y<MEMO>SEM DATA</STMTTRN>
<STMTTRN><DTPOSTED>20260901<TRNAMT><FITID>W<MEMO>SEM VALOR</STMTTRN>
<STMTTRN><DTPOSTED>20260931<TRNAMT>-5.00<FITID>V<MEMO>DATA INVALIDA</STMTTRN>
</BANKTRANLIST></OFX>
"""
check("linhas sem valor/data/zeradas são descartadas",
      len(parse_ofx(INVALIDA).transactions), 0)

SEM_FITID = """<OFX><BANKTRANLIST>
<STMTTRN><DTPOSTED>20260901<TRNAMT>-10.00<MEMO>SEM ID</STMTTRN>
</BANKTRANLIST></OFX>
"""
t = parse_ofx(SEM_FITID).transactions[0]
check("sem FITID gera um id sintético", t.fitid.startswith("sem-fitid-"), True)

check("arquivo vazio não explode", len(parse_ofx(b"").transactions), 0)
check("arquivo que não é OFX não explode",
      len(parse_ofx(b"isso aqui e um pdf qualquer").transactions), 0)

ORDEM = """<OFX><BANKTRANLIST>
<STMTTRN><DTPOSTED>20260910<TRNAMT>-3.00<FITID>C<MEMO>C</STMTTRN>
<STMTTRN><DTPOSTED>20260901<TRNAMT>-1.00<FITID>A<MEMO>A</STMTTRN>
<STMTTRN><DTPOSTED>20260905<TRNAMT>-2.00<FITID>B<MEMO>B</STMTTRN>
</BANKTRANLIST></OFX>
"""
check("transações saem ordenadas por data",
      [t.fitid for t in parse_ofx(ORDEM).transactions], ["A", "B", "C"])

# acentuação em cp1252 (o caso mais comum de extrato brasileiro)
ACENTO = "<OFX><BANKTRANLIST><STMTTRN><DTPOSTED>20260901<TRNAMT>-9.90" \
         "<FITID>ACC<MEMO>PADARIA SAO JOAO CAFE COM PAO</STMTTRN></BANKTRANLIST></OFX>"
check("cp1252 decodifica sem quebrar",
      parse_ofx(ACENTO.encode("cp1252")).transactions[0].memo,
      "PADARIA SAO JOAO CAFE COM PAO")

sys.exit(check.report())
