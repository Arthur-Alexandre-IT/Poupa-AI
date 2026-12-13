"""Integração com a IA do usuário (BYOK).

O usuário conecta a própria chave (Anthropic, Gemini ou OpenAI). O sistema
monta um system prompt especializado em finanças (editável no perfil) e
injeta um resumo dos dados financeiros — assim a IA responde com contexto
real de renda, gastos, contas e metas.
"""
import json
import re
import uuid
from datetime import date
from decimal import Decimal

import httpx
from anthropic import AsyncAnthropic
from sqlalchemy import extract, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .ai_media import (
    AUDIO_PROVIDERS, OPENAI_TRANSCRIBE_MODEL, audio_filename, gemini_audio_parts,
    image_user_message,
)
from .models import Category, Expense, Income, User, VaultDeposit
from .services import spending_cap_status, survival_total, user_bills_for_month

# Modelos padrão por provedor (o usuário pode sobrescrever no perfil)
DEFAULT_MODELS = {
    "anthropic": "claude-opus-4-8",
    "gemini": "gemini-2.5-flash",
    "openai": "gpt-4o-mini",
}

DEFAULT_SYSTEM_PROMPT = """\
Você é um consultor financeiro pessoal especializado, direto e prático.

Regras:
- Responda sempre em português do Brasil, em tom amigável mas objetivo.
- Baseie TODA análise nos dados financeiros reais fornecidos no contexto — \
não invente valores.
- Ao dar conselhos de economia, seja específico: aponte categorias com gasto \
alto, contas que podem ser renegociadas e quanto guardar por mês.
- Considere a meta de economia do usuário e o teto de gastos ao avaliar a saúde \
financeira do mês.
- Use valores em reais (R$) e porcentagens para quantificar as recomendações.
- Se faltar informação para responder, diga o que o usuário precisa registrar.
- Nunca recomende investimentos específicos de risco; sugira apenas categorias \
gerais (reserva de emergência, renda fixa) e recomende procurar um profissional \
para decisões de investimento.
"""

BRL = lambda v: f"R$ {v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


async def build_financial_context(db: AsyncSession, user: User) -> str:
    """Resumo compacto de TODOS os dados financeiros do usuário para a IA."""
    today = date.today()
    year, month = today.year, today.month

    cap = await spending_cap_status(db, user.id, year, month)

    # Gastos por categoria no mês
    breakdown = await db.execute(
        select(Category.name, func.sum(Expense.amount).label("total"))
        .join(Category, Category.id == Expense.category_id)
        .where(Expense.user_id == user.id,
               extract("year", Expense.date) == year,
               extract("month", Expense.date) == month)
        .group_by(Category.name)
        .order_by(func.sum(Expense.amount).desc())
    )
    by_category = "\n".join(f"  - {r.name}: {BRL(r.total)}" for r in breakdown) or "  (nenhum gasto)"

    # Contas do mês com vencimento/status
    bills = await user_bills_for_month(db, user.id, year, month)
    bills_txt = "\n".join(
        f"  - {b['bill'].name}: {BRL(b['bill'].amount)} — vence {b['due']:%d/%m}"
        f" — {'PAGA' if b['paid'] else 'PENDENTE'}"
        f"{' (recorrente)' if b['bill'].recurring else ''}"
        for b in bills
    ) or "  (nenhuma conta cadastrada)"

    # Últimos lançamentos (30 mais recentes do mês)
    expenses = await db.scalars(
        select(Expense).where(Expense.user_id == user.id,
                              extract("year", Expense.date) == year,
                              extract("month", Expense.date) == month)
        .order_by(Expense.date.desc()).limit(30)
    )
    cats = {c.id: c.name for c in await db.scalars(select(Category))}
    recent = "\n".join(
        f"  - {e.date:%d/%m}: {BRL(e.amount)} em {cats.get(e.category_id, '?')}"
        f"{f' ({e.description})' if e.description else ''}"
        for e in expenses
    ) or "  (nenhum)"

    # Poupança acumulada no ano
    saved_year = await db.scalar(
        select(func.coalesce(func.sum(VaultDeposit.amount), 0))
        .where(VaultDeposit.user_id == user.id,
               extract("year", VaultDeposit.date) == year)
    )

    saved_month = await db.scalar(
        select(func.coalesce(func.sum(VaultDeposit.amount), 0))
        .where(VaultDeposit.user_id == user.id,
               extract("year", VaultDeposit.date) == year,
               extract("month", VaultDeposit.date) == month)
    )

    balance = cap["income"] - cap["expenses"]
    return f"""\
DADOS FINANCEIROS DE {user.name.upper()} — {month:02d}/{year}

Resumo do mês:
  - Renda total: {BRL(cap['income'])}
  - Gastos totais: {BRL(cap['expenses'])}
  - Saldo (renda - gastos): {BRL(balance)}
  - Guardado no cofre neste mês: {BRL(saved_month)} (acumulado no ano: {BRL(saved_year)})
  - Meta de economia: {cap['goal_percent']:.0f}% da renda ({BRL(cap['income'] * cap['goal_percent'] / 100)})
  - Teto de gastos: {BRL(cap['cap'])} — já usado {cap['cap_used_percent']:.0f}%
  - Custo de sobrevivência (gastos/contas marcados como essenciais, que não \
podem ser cortados): {BRL(await survival_total(db, user.id, year, month))}

Gastos por categoria no mês:
{by_category}

Contas do mês (vencimentos):
{bills_txt}

Lançamentos recentes:
{recent}
"""


# ------------------------------------------------------------ Provedores
async def _call_anthropic(api_key: str, model: str, system: str,
                          messages: list[dict]) -> str:
    client = AsyncAnthropic(api_key=api_key)
    response = await client.messages.create(
        model=model,
        max_tokens=2048,
        system=system,
        messages=messages,
    )
    return "".join(b.text for b in response.content if b.type == "text")


async def _call_gemini(api_key: str, model: str, system: str,
                       messages: list[dict]) -> str:
    url = (f"https://generativelanguage.googleapis.com/v1beta/models/"
           f"{model}:generateContent")
    contents = [
        {"role": "user" if m["role"] == "user" else "model",
         # mensagem multimodal (ai_media.image_user_message) já vem com "parts"
         "parts": m["parts"] if "parts" in m else [{"text": m["content"]}]}
        for m in messages
    ]
    async with httpx.AsyncClient(timeout=90) as http:
        resp = await http.post(
            url,
            # Chave no header, não na URL: URL com ?key= vaza em logs e mensagens de erro
            headers={"x-goog-api-key": api_key},
            json={
                "system_instruction": {"parts": [{"text": system}]},
                "contents": contents,
            },
        )
        resp.raise_for_status()
        data = resp.json()
    return data["candidates"][0]["content"]["parts"][0]["text"]


async def _call_openai(api_key: str, model: str, system: str,
                       messages: list[dict]) -> str:
    async with httpx.AsyncClient(timeout=90) as http:
        resp = await http.post(
            "https://api.openai.com/v1/chat/completions",
            headers={"Authorization": f"Bearer {api_key}"},
            json={
                "model": model,
                "messages": [{"role": "system", "content": system}, *messages],
            },
        )
        resp.raise_for_status()
        data = resp.json()
    return data["choices"][0]["message"]["content"]


def describe_ai_error(exc: Exception) -> str:
    """Mensagem de erro segura para mostrar ao usuário — nunca inclui URL ou chave."""
    if isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code
        if code in (401, 403):
            return f"chave de API recusada (HTTP {code}) — confira a chave no Perfil"
        if code == 429:
            return "limite de uso/crédito da IA atingido (HTTP 429)"
        return f"a IA respondeu com erro HTTP {code}"
    if isinstance(exc, httpx.TimeoutException):
        return "a IA demorou demais para responder"
    status = getattr(exc, "status_code", None)  # erros do SDK da Anthropic
    if status in (401, 403):
        return f"chave de API recusada (HTTP {status}) — confira a chave no Perfil"
    if status:
        return f"a IA respondeu com erro HTTP {status}"
    return type(exc).__name__


async def call_user_ai(provider: str, api_key: str, model: str | None,
                       system: str, messages: list[dict]) -> str:
    """Chama a IA do usuário. `messages` = [{"role": "user"|"assistant", "content": str}]."""
    resolved_model = model or DEFAULT_MODELS[provider]
    if provider == "anthropic":
        return await _call_anthropic(api_key, resolved_model, system, messages)
    if provider == "gemini":
        return await _call_gemini(api_key, resolved_model, system, messages)
    if provider == "openai":
        return await _call_openai(api_key, resolved_model, system, messages)
    raise ValueError(f"Provedor não suportado: {provider}")


# ------------------------------------------------------ Imagem e áudio
async def call_user_ai_with_image(provider: str, api_key: str, model: str | None,
                                  system: str, text: str, image: bytes,
                                  mime: str = "image/jpeg") -> str:
    """Pergunta à IA do usuário sobre uma imagem (os 3 provedores têm visão)."""
    return await call_user_ai(provider, api_key, model, system,
                              [image_user_message(provider, mime, image, text)])


async def transcribe_audio(provider: str, api_key: str, model: str | None,
                           audio: bytes, mime: str = "audio/ogg") -> str:
    """Transcreve áudio pela IA do usuário. Claude não aceita áudio: ValueError."""
    if provider not in AUDIO_PROVIDERS:
        raise ValueError("audio_nao_suportado")
    if provider == "gemini":
        resolved = model or DEFAULT_MODELS["gemini"]
        url = (f"https://generativelanguage.googleapis.com/v1beta/models/"
               f"{resolved}:generateContent")
        async with httpx.AsyncClient(timeout=90) as http:
            resp = await http.post(
                url, headers={"x-goog-api-key": api_key},
                json={"contents": [{"role": "user",
                                    "parts": gemini_audio_parts(mime, audio)}]},
            )
            resp.raise_for_status()
            data = resp.json()
        return data["candidates"][0]["content"]["parts"][0]["text"].strip()
    async with httpx.AsyncClient(timeout=90) as http:
        resp = await http.post(
            "https://api.openai.com/v1/audio/transcriptions",
            headers={"Authorization": f"Bearer {api_key}"},
            data={"model": OPENAI_TRANSCRIBE_MODEL, "language": "pt"},
            files={"file": (audio_filename(mime), audio, mime)},
        )
        resp.raise_for_status()
        return resp.json()["text"].strip()


# ------------------------------------------- Categorização de extrato (OFX)
CATEGORIZE_SYSTEM_PROMPT = """\
Você classifica transações de extrato bancário para um app de finanças pessoais.

Responda SOMENTE com um array JSON válido, sem texto antes ou depois, sem
cercas de código. Um objeto por transação recebida, na mesma ordem, no formato:

[{"i": 0, "tipo": "gasto", "categoria_id": 3, "descricao": "Mercado Pão de \
Açúcar", "essencial": true, "prioridade": "media"}]

Regras:
- "i" é o índice da transação como veio na lista. Devolva TODOS os índices.
- "tipo" é "gasto" para saída de dinheiro (valor negativo) e "renda" para \
entrada (valor positivo). Respeite o sinal do valor — nunca inverta.
- "categoria_id" DEVE ser um dos ids da lista de categorias fornecida. Quando \
não der para saber, use a categoria "Outros". Para "tipo": "renda", devolva null.
- "descricao" é o texto do extrato reescrito de forma curta e legível para \
humano (máx. 60 caracteres). Remova códigos, números de terminal e lixo do \
banco, mas mantenha o nome do estabelecimento.
- "essencial" é true apenas para o que a pessoa não consegue cortar: moradia, \
água, luz, gás, internet, transporte para trabalhar, mercado, remédio e saúde.
- "prioridade" é "alta", "media" ou "baixa".
- Transferências entre contas da própria pessoa e pagamentos de fatura de \
cartão costumam NÃO ser gasto de consumo: marque prioridade "baixa" e use a \
categoria Financeiro.
"""

# Fallback sem IA: casa o texto do extrato com a categoria pelo nome do
# estabelecimento. Não substitui a IA — só evita cair tudo em "Outros".
KEYWORD_CATEGORIES = {
    "Moradia": ["aluguel", "condominio", "condomínio", "energia", "eletropaulo",
                "enel", "cemig", "copel", "light", "sabesp", "copasa", "agua",
                "água", "comgas", "gas natural", "iptu"],
    "Transporte": ["posto", "ipiranga", "shell", "petrobras", "combustivel",
                   "combustível", "uber", "99app", "99 app", "cabify", "metro",
                   "metrô", "cptm", "pedagio", "pedágio", "estacionamento",
                   "ipva", "mecanica", "mecânica"],
    "Alimentação": ["supermercado", "mercado", "atacadao", "atacadão", "carrefour",
                    "pao de acucar", "pão de açúcar", "assai", "assaí", "big",
                    "padaria", "restaurante", "lanchonete", "ifood", "rappi",
                    "hortifruti", "acougue", "açougue"],
    "Saúde": ["farmacia", "farmácia", "drogaria", "droga raia", "drogasil",
              "pague menos", "hospital", "clinica", "clínica", "laboratorio",
              "laboratório", "unimed", "amil", "bradesco saude", "dentista"],
    "Educação": ["faculdade", "universidade", "escola", "curso", "udemy",
                 "alura", "coursera", "livraria"],
    "Lazer": ["cinema", "netflix", "spotify", "steam", "playstation", "xbox",
              "bar ", "pub", "viagem", "hotel", "airbnb", "booking", "latam",
              "gol linhas", "azul linhas"],
    "Beleza": ["barbearia", "salao", "salão", "cabeleireiro", "manicure",
               "estetica", "estética"],
    "Pet": ["petshop", "pet shop", "petz", "cobasi", "veterinaria", "veterinária"],
    "Financeiro": ["pagamento de fatura", "fatura cartao", "fatura cartão",
                   "transferencia", "transferência", "ted ", "doc ", "pix env",
                   "pix enviado", "emprestimo", "empréstimo", "juros", "tarifa",
                   "anuidade", "iof"],
    "Assinaturas": ["assinatura", "google one", "icloud", "microsoft", "adobe",
                    "amazon prime", "hbo", "disney", "vivo", "claro", "tim ",
                    "oi fibra", "internet"],
    "Trabalho": ["coworking", "escritorio", "escritório"],
}

ESSENTIAL_CATEGORIES = {"Moradia", "Saúde", "Alimentação", "Transporte"}


def guess_category(memo: str, categories: list[dict]) -> tuple[int | None, bool]:
    """Palpite por palavra-chave: (categoria_id, essencial).

    Usado quando não há IA conectada ou quando a chamada falha — melhor que
    jogar o extrato inteiro em "Outros".
    """
    text = memo.lower()
    by_name = {c["name"]: c["id"] for c in categories}
    for name, keywords in KEYWORD_CATEGORIES.items():
        if name not in by_name:
            continue
        if any(word in text for word in keywords):
            return by_name[name], name in ESSENTIAL_CATEGORIES
    return by_name.get("Outros"), False


def extract_json_array(raw: str) -> list | None:
    """Primeiro array JSON da resposta, tolerando cercas e texto em volta."""
    text = raw.strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-z]*\s*|\s*```$", "", text, flags=re.S)
    match = re.search(r"\[.*\]", text, re.S)
    if not match:
        return None
    try:
        parsed = json.loads(match.group(0))
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, list) else None


def build_categorize_message(transactions: list[dict], categories: list[dict],
                             examples: list[tuple[str, str]]) -> str:
    """Monta o pedido: categorias disponíveis, exemplos do próprio usuário e
    as transações a classificar."""
    cats = "\n".join(f"  {c['id']} = {c['name']}" for c in categories)
    lines = "\n".join(
        f"  {index}. {t['posted']} | {t['amount']} | {t['memo']}"
        for index, t in enumerate(transactions)
    )
    learned = ""
    if examples:
        pairs = "\n".join(f"  \"{desc}\" → {cat}" for desc, cat in examples)
        learned = (
            "\nComo ESTE usuário já classificou lançamentos parecidos "
            "(siga o padrão dele quando encaixar):\n" + pairs + "\n"
        )
    return (
        f"Categorias disponíveis (use o id):\n{cats}\n{learned}\n"
        f"Transações do extrato (índice. data | valor | descrição do banco):\n"
        f"{lines}\n\nResponda com o array JSON, {len(transactions)} objetos."
    )


async def categorize_transactions(provider: str, api_key: str, model: str | None,
                                  transactions: list[dict], categories: list[dict],
                                  examples: list[tuple[str, str]],
                                  batch_size: int = 40) -> dict[int, dict]:
    """Classifica as transações pela IA do usuário, em lotes.

    Devolve {índice global: sugestão}. Índice ausente = a IA não respondeu por
    ele; quem chama decide o fallback. Um lote que falha não derruba os outros.
    """
    suggestions: dict[int, dict] = {}
    for start in range(0, len(transactions), batch_size):
        chunk = transactions[start:start + batch_size]
        message = build_categorize_message(chunk, categories, examples)
        try:
            raw = await call_user_ai(provider, api_key, model,
                                     CATEGORIZE_SYSTEM_PROMPT,
                                     [{"role": "user", "content": message}])
        except Exception:
            continue
        parsed = extract_json_array(raw)
        if not parsed:
            continue
        for item in parsed:
            if not isinstance(item, dict):
                continue
            local = item.get("i")
            if not isinstance(local, int) or not 0 <= local < len(chunk):
                continue
            suggestions[start + local] = item
    return suggestions
