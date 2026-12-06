"""Camada de IA da importação de OFX: parser tolerante, fallback e lotes.

`call_user_ai` é trocado por um fake — nada de rede.
Roda: python3 test_ofx_ai.py
"""
import asyncio
import sys

from _stubs import Checker, install, install_config

install()
install_config()

from app import ai  # noqa: E402

check = Checker("Categorização de extrato")

CATEGORIES = [
    {"id": 1, "name": "Moradia"}, {"id": 2, "name": "Transporte"},
    {"id": 3, "name": "Alimentação"}, {"id": 5, "name": "Saúde"},
    {"id": 10, "name": "Financeiro"}, {"id": 12, "name": "Outros"},
]

# ------------------------------------------------- parser tolerante de JSON
check("array puro",
      ai.extract_json_array('[{"i":0,"tipo":"gasto"}]'), [{"i": 0, "tipo": "gasto"}])
check("array em cerca de código",
      ai.extract_json_array('```json\n[{"i":0}]\n```'), [{"i": 0}])
check("array com texto em volta",
      ai.extract_json_array('Claro! Aqui está:\n[{"i":0}]\nEspero ter ajudado.'),
      [{"i": 0}])
check("resposta sem array vira None", ai.extract_json_array("não consegui"), None)
check("JSON quebrado vira None", ai.extract_json_array('[{"i":0,}]'), None)
check("objeto solto não é aceito", ai.extract_json_array('{"i":0}'), None)

# --------------------------------------------------- fallback por palavra-chave
check("supermercado → Alimentação",
      ai.guess_category("SUPERMERCADO PAO DE ACUCAR", CATEGORIES), (3, True))
check("posto → Transporte",
      ai.guess_category("POSTO IPIRANGA COMBUSTIVEL", CATEGORIES), (2, True))
check("drogaria → Saúde",
      ai.guess_category("DROGARIA SAO PAULO", CATEGORIES), (5, True))
check("aluguel → Moradia",
      ai.guess_category("PAGTO ALUGUEL IMOBILIARIA", CATEGORIES), (1, True))
check("transferência → Financeiro, não essencial",
      ai.guess_category("TED TRANSFERENCIA JOAO", CATEGORIES), (10, False))
check("desconhecido cai em Outros",
      ai.guess_category("XPTO 4471 COMPRA", CATEGORIES), (12, False))
check("é case-insensitive",
      ai.guess_category("supermercado extra", CATEGORIES), (3, True))
check("categoria ausente na lista do usuário é pulada",
      ai.guess_category("PETSHOP AMIGO FIEL", CATEGORIES), (12, False))

# ------------------------------------------------------- montagem do prompt
msg = ai.build_categorize_message(
    [{"posted": "03/08/2026", "amount": "-189.90", "memo": "MERCADO X"}],
    CATEGORIES,
    [("Mercado do bairro", "Alimentação")],
)
check("prompt lista os ids das categorias", "3 = Alimentação" in msg, True)
check("prompt inclui a transação", "MERCADO X" in msg, True)
check("prompt inclui exemplos do usuário",
      '"Mercado do bairro" → Alimentação' in msg, True)
check("prompt pede a contagem certa", "1 objetos" in msg, True)

sem_exemplos = ai.build_categorize_message(
    [{"posted": "03/08/2026", "amount": "-1", "memo": "X"}], CATEGORIES, [])
check("sem histórico, não inventa seção de exemplos",
      "já classificou" in sem_exemplos, False)


# ------------------------------------------------------------ loteamento
def fake_ai(responses):
    """Devolve uma resposta por lote, na ordem. Exception = lote que falhou."""
    calls = {"n": 0}

    async def call(provider, api_key, model, system, messages):
        index = calls["n"]
        calls["n"] += 1
        result = responses[index] if index < len(responses) else "[]"
        if isinstance(result, Exception):
            raise result
        return result

    return call, calls


async def main():
    transactions = [
        {"posted": "01/08/2026", "amount": "-10", "memo": f"COMPRA {i}"}
        for i in range(5)
    ]

    # lote único
    ai.call_user_ai, calls = fake_ai([
        '[{"i":0,"tipo":"gasto","categoria_id":3},'
        ' {"i":1,"tipo":"gasto","categoria_id":2}]'
    ])
    got = await ai.categorize_transactions("anthropic", "k", None, transactions[:2],
                                           CATEGORIES, [], batch_size=40)
    check("um lote só quando cabe", calls["n"], 1)
    check("sugestões indexadas pela posição", sorted(got), [0, 1])
    check("categoria vem da IA", got[1]["categoria_id"], 2)

    # dois lotes: o índice do 2º lote é deslocado para o global
    # 5 transações em lotes de 2 = 3 lotes; o "i":2 do 2º lote está fora do
    # intervalo daquele lote e deve ser descartado
    ai.call_user_ai, calls = fake_ai([
        '[{"i":0,"categoria_id":3},{"i":1,"categoria_id":3}]',
        '[{"i":0,"categoria_id":5},{"i":1,"categoria_id":5},{"i":2,"categoria_id":5}]',
        '[{"i":0,"categoria_id":1}]',
    ])
    got = await ai.categorize_transactions("anthropic", "k", None, transactions,
                                           CATEGORIES, [], batch_size=2)
    check("quebra em lotes pelo batch_size", calls["n"], 3)
    check("índices dos lotes seguintes viram globais",
          sorted(got), [0, 1, 2, 3, 4])
    check("o deslocamento aponta para a sugestão certa",
          got[2]["categoria_id"], 5)
    check("último lote parcial também é mapeado", got[4]["categoria_id"], 1)

    # um lote que falha não derruba os outros
    ai.call_user_ai, calls = fake_ai([
        RuntimeError("429 rate limit"),
        '[{"i":0,"categoria_id":5},{"i":1,"categoria_id":5}]',
    ])
    got = await ai.categorize_transactions("anthropic", "k", None, transactions[:4],
                                           CATEGORIES, [], batch_size=2)
    check("lote que falha é pulado, não aborta", sorted(got), [2, 3])

    # resposta com lixo dentro do array
    ai.call_user_ai, calls = fake_ai([
        '[{"i":0,"categoria_id":3}, "lixo", {"i":99,"categoria_id":1}, {"categoria_id":2}]'
    ])
    got = await ai.categorize_transactions("anthropic", "k", None, transactions[:2],
                                           CATEGORIES, [], batch_size=40)
    check("item fora de formato ou fora do intervalo é descartado",
          sorted(got), [0])

    # resposta que não é JSON nenhum
    ai.call_user_ai, calls = fake_ai(["desculpe, não consegui classificar"])
    got = await ai.categorize_transactions("anthropic", "k", None, transactions[:2],
                                           CATEGORIES, [], batch_size=40)
    check("resposta sem JSON devolve vazio (quem chama usa o fallback)", got, {})

    return check.report()


sys.exit(asyncio.run(main()))
