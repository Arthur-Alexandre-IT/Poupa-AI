# Testes

```bash
python3 tests/run_all.py        # todos
python3 tests/test_ofx.py       # um só
```

**Não precisa instalar nada.** Nem pytest, nem sqlalchemy, nem as dependências
do projeto — `_stubs.py` substitui o que for externo. O que está sendo testado é
a regra de negócio de dinheiro, data e recorrência, que não depende de banco.

| Arquivo | Cobre |
|---|---|
| `test_ofx.py` | Parser de extrato OFX (SGML e XML), sem stub nenhum |
| `test_ofx_ai.py` | Categorização por IA: JSON tolerante, lotes, fallback |
| `test_overdue.py` | Contas vencidas no lembrete do bot |
| `test_purchase_impact.py` | Projeção do Planejador de Compras |
| `test_recurring_income.py` | Renda recorrente: meses válidos, dia, totais |
| `test_reset.py` | Recuperação de senha: e-mail e garantias do router |

## O que NÃO está coberto

Nada aqui toca Postgres, Telegram ou provedor de IA. Rotas, migrations e
integrações continuam verificadas só manualmente — os testes protegem o
cálculo, não o encanamento.
