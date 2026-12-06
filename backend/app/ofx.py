"""Leitor de extrato OFX (Open Financial Exchange).

Cobre os dois dialetos que os bancos brasileiros exportam:

- OFX 1.x — SGML, cabeçalho `OFXHEADER:100`, tags SEM fechamento
  (`<TRNAMT>-45.90` e quebra de linha)
- OFX 2.x — XML de verdade, com fechamento

Em vez de dois parsers, um só regex por tag resolve ambos: pega o conteúdo até
o próximo `<` ou fim de linha, o que também funciona quando o fechamento existe.

Nada aqui toca no banco de dados nem chama IA — só transforma bytes em uma
lista de transações.
"""
import re
from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation

TRANSACTION_BLOCK = re.compile(r"<STMTTRN>(.*?)</STMTTRN>", re.S | re.I)
# Sem </STMTTRN> (arquivos SGML mal formados): corta no próximo <STMTTRN>
LOOSE_BLOCK = re.compile(r"<STMTTRN>(.*?)(?=<STMTTRN>|</BANKTRANLIST>|$)", re.S | re.I)


@dataclass
class OfxTransaction:
    fitid: str          # identificador único da transação no banco
    posted: date
    amount: Decimal     # negativo = saída, positivo = entrada
    memo: str
    trntype: str        # DEBIT, CREDIT, PIX, TRANSFER...


@dataclass
class OfxStatement:
    account: str | None
    bank: str | None
    currency: str | None
    start: date | None
    end: date | None
    transactions: list[OfxTransaction]


def decode(raw: bytes) -> str:
    """OFX brasileiro costuma vir em cp1252/latin-1, mas nem sempre declara."""
    for encoding in ("utf-8", "cp1252", "latin-1"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def tag(block: str, name: str) -> str | None:
    """Conteúdo da tag: para no próximo `<` ou no fim da linha."""
    m = re.search(rf"<{name}>([^<\r\n]*)", block, re.I)
    if not m:
        return None
    value = m.group(1).strip()
    return value or None


def parse_date(value: str | None) -> date | None:
    """DTPOSTED vem como YYYYMMDD, com hora e fuso opcionais."""
    if not value:
        return None
    digits = re.sub(r"[^0-9]", "", value)[:8]
    if len(digits) != 8:
        return None
    try:
        return date(int(digits[:4]), int(digits[4:6]), int(digits[6:8]))
    except ValueError:
        return None


def parse_amount(value: str | None) -> Decimal | None:
    """TRNAMT usa ponto decimal, mas há banco exportando vírgula."""
    if not value:
        return None
    cleaned = value.strip().replace(" ", "")
    if "," in cleaned and "." in cleaned:
        # 1.234,56 — ponto é separador de milhar
        cleaned = cleaned.replace(".", "").replace(",", ".")
    else:
        cleaned = cleaned.replace(",", ".")
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return None


def clean_memo(block: str) -> str:
    """Descrição legível: MEMO e NAME se complementam conforme o banco."""
    memo = tag(block, "MEMO")
    name = tag(block, "NAME")
    parts = [p for p in (name, memo) if p]
    # Alguns bancos repetem o mesmo texto nas duas tags
    if len(parts) == 2 and parts[0].lower() in parts[1].lower():
        parts = [parts[1]]
    elif len(parts) == 2 and parts[1].lower() in parts[0].lower():
        parts = [parts[0]]
    text = " — ".join(parts)
    return re.sub(r"\s+", " ", text).strip()[:160]


def parse_ofx(raw: bytes | str) -> OfxStatement:
    """Extrai conta, período e transações do arquivo."""
    text = decode(raw) if isinstance(raw, bytes) else raw

    blocks = TRANSACTION_BLOCK.findall(text)
    if not blocks:
        blocks = LOOSE_BLOCK.findall(text)

    transactions: list[OfxTransaction] = []
    seen: set[str] = set()
    for index, block in enumerate(blocks):
        amount = parse_amount(tag(block, "TRNAMT"))
        posted = parse_date(tag(block, "DTPOSTED"))
        if amount is None or posted is None or amount == 0:
            continue   # linha sem valor ou sem data não vira lançamento
        fitid = tag(block, "FITID") or f"sem-fitid-{posted:%Y%m%d}-{amount}-{index}"
        if fitid in seen:
            continue   # o mesmo arquivo às vezes repete a transação
        seen.add(fitid)
        transactions.append(OfxTransaction(
            fitid=fitid,
            posted=posted,
            amount=amount,
            memo=clean_memo(block) or "Lançamento sem descrição",
            trntype=(tag(block, "TRNTYPE") or "OTHER").upper(),
        ))

    transactions.sort(key=lambda t: t.posted)
    return OfxStatement(
        account=tag(text, "ACCTID"),
        bank=tag(text, "BANKID") or tag(text, "ORG"),
        currency=tag(text, "CURDEF"),
        start=parse_date(tag(text, "DTSTART")),
        end=parse_date(tag(text, "DTEND")),
        transactions=transactions,
    )
