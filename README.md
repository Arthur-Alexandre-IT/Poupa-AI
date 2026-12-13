# 💰 Sistema de Gerenciamento de Finanças Pessoais

Evolução da planilha **Finanças.xlsx** para uma aplicação web completa, com
entrada rápida de dados pelo **Telegram**.

## Arquitetura

```
┌─────────────┐     comandos /gasto, /renda      ┌──────────────────────┐
│  Telegram    │ ───────────────────────────────▶ │  FastAPI + Bot       │
│  (celular)   │ ◀─────── confirmação ─────────── │  (mesmo processo,    │
└─────────────┘                                   │   polling no lifespan)│
                                                  └─────────┬────────────┘
┌─────────────┐      REST + JWT                            │ SQLAlchemy
│  React (TS)  │ ◀──────────────────────────────▶ ┌─────────▼────────────┐
│  Recharts    │                                  │  Supabase PostgreSQL │
└─────────────┘                                  └──────────────────────┘
```

| Camada    | Tecnologia                                             |
|-----------|--------------------------------------------------------|
| Banco     | Supabase (PostgreSQL) — `database/schema.sql`          |
| Backend   | FastAPI + SQLAlchemy async + python-telegram-bot       |
| Auth      | Usuário/senha (bcrypt) + JWT                           |
| Frontend  | React + TypeScript (Vite) + Recharts                   |

## Modelo de dados (derivado da planilha)

- **users** — conta com e-mail/senha e vínculo com o chat do Telegram
- **categories** — 12 categorias seed da planilha (🏠 Moradia, 🚗 Transporte, ...)
- **incomes** — renda `fixa` (salário) e `extra`
- **expenses** — gastos com categoria, status (pago/pendente) e dia de vencimento
- **savings_goals** — meta de economia em % da renda por mês (padrão 10%)
- **vault_deposits** — "Guardado no Cofre" (poupança/investimento)
- **bills** — contas a pagar: recorrentes (todo mês no `due_day`) ou únicas (`due_date`)
- **bill_payments** — quitação de cada conta por mês (recorrente sem linha = pendente)
- **ai_settings** — conexão com a IA do usuário (BYOK): provedor, chave, modelo e prompt

## Setup

### 1. Banco (Supabase)

1. Crie um projeto em [supabase.com](https://supabase.com)
2. No **SQL Editor**, execute `database/schema.sql`
3. Copie a connection string em *Settings ▸ Database* (formato URI)

### 2. Bot do Telegram

1. Fale com o [@BotFather](https://t.me/BotFather) e envie `/newbot`
2. Guarde o token gerado

### 3. Backend

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env       # preencha DATABASE_URL, TELEGRAM_BOT_TOKEN e JWT_SECRET
uvicorn app.main:app --reload --port 8000
```

Docs interativas em `http://localhost:8000/docs`. O bot sobe junto (polling).

### 4. Frontend

```bash
cd frontend
npm install
npm run dev                # http://localhost:5173 (proxy /api -> :8000)
```

## Fluxo de uso

1. **Cadastre-se** na web (nome, e-mail, senha) e faça login
2. No dashboard, clique em **"Gerar código de vínculo"** e envie ao bot:
   `/start <código>` — isso amarra seu chat do Telegram à sua conta
3. Lance pelo celular (o texto após a categoria/valor vira a **descrição**):
   - **Linguagem natural (com IA conectada)**: escreva livremente, sem comando —
     `almoço 35,90`, `recebi 500 de um freela`, `tv 1200 em 6x` — a IA do
     usuário interpreta valor, categoria, essencial, prioridade e parcelas,
     lança sozinha e confirma.
   - **Áudio** 🎙: mande uma mensagem de voz (até 60s) — ex.: "gastei 40 no
     Uber". O bot transcreve, responde `🎙 Entendi: «…»` e lança pelo mesmo
     caminho do texto livre. Precisa de **Gemini ou OpenAI** conectado (Claude
     não aceita áudio); a OpenAI usa `gpt-4o-mini-transcribe`.
   - **Foto do cupom** 🧾: mande a foto do cupom fiscal ou comprovante (a
     legenda vira contexto). A IA lê o **total pago**, o estabelecimento e a
     categoria e lança; se não achar o total, pede o valor por texto. Funciona
     com os 3 provedores (visão).
   - `/gasto 35.90 Alimentação Almoço no centro`
   - **Flags opcionais no fim** (qualquer ordem): `essencial` · `alta`/`baixa`
     (prioridade) · `pendente` (status) · `6x` (parcelado) —
     ex: `/gasto 600 Moradia Aluguel essencial alta`
   - `/renda 500 Venda de item` · `/renda 5000,00 fixa Salário do mês`
   - `/conta 99.90 12 Internet` — conta **recorrente**, vence todo dia 12
     - Flags: `#categoria` · `essencial` · `alta`/`baixa` · `ate 11/2026`
       (repete até nov/2026, inclusive) —
       ex: `/conta 99.90 12 Internet #moradia essencial ate 11/2026`
   - `/conta 250 15/08 IPVA` — conta **única**, vence em 15/08
   - `/editar <nome> [mudanças]` — edita a conta: `valor 120` · `dia 15` ·
     `data 20/08` · `ate 11/2026` / `sempre` · `essencial`/`naoessencial` ·
     `alta`/`media`/`baixa` · `#categoria` —
     ex: `/editar Internet dia 15 valor 120 essencial`
   - `/contas` — vencimentos do mês com status (✅ paga · ⏰ hoje · 🟡 a vencer · 🔴 vencida)
   - `/pagar Internet` — quita a conta do mês e lança o gasto automaticamente
   - `/teto` — % do teto de gastos já usado, com barra de progresso
   - `/saldo` — resumo do mês direto no chat
   - `/desfazer` — mostra o último lançamento (gasto ou renda, feito pelo bot
     ou pela web) e apaga só depois do clique em **🗑 Apagar**. Compra parcelada
     sai inteira (todas as parcelas); se o gasto veio de `/pagar`, a conta volta
     a ficar pendente no mês.

### Insight mensal automático

**Todo dia 1º** (no horário dos lembretes), o bot envia a cada usuário o
fechamento do mês que terminou: renda, gastos, saldo, variação % vs. o mês
anterior, categoria que mais cresceu e maior gasto. Com a **IA conectada**, o
texto é escrito por ela (com uma recomendação prática para o mês que começa);
sem IA — ou se a chamada falhar — vai o resumo calculado. Job `run_monthly`
do JobQueue (`app/bot/insights.py`).

### Teto de gastos e alertas

O teto do mês é `renda × (100 − meta%)` — ex.: meta de guardar 20% ⇒ teto de
80% da renda. Cada `/gasto` responde com o % do teto já usado, e o bot alerta
no lançamento que **cruza 90%** do teto ("faltam menos de 10%") e no que
**bate o teto**. O alerta dispara só no cruzamento, sem repetir em todo gasto.

### Assistente IA (traga sua própria chave)

Em **Perfil ▸ Inteligência Artificial**, o usuário conecta a própria IA —
**Claude (Anthropic)**, **Gemini (Google)** ou **OpenAI** — informando sua chave
de API. O sistema:

1. Especializa a IA em finanças com um **system prompt editável** (o usuário
   controla e pode restaurar o padrão no perfil);
2. Injeta no contexto um resumo de **todos os dados**: renda, gastos por
   categoria, contas com vencimento, meta, teto e lançamentos recentes;
3. Expõe na aba **✨ Assistente**: o botão **"Analisar minhas finanças"**
   (diagnóstico + onde economizar, quantificado) e um **chat** com respostas
   contextualizadas.

Modelos padrão: `claude-opus-4-8`, `gemini-2.5-flash`, `gpt-4o-mini` — o campo
"Modelo" no perfil sobrescreve. ⚠️ A chave fica na tabela `ai_settings`; em
produção, criptografe-a (ex.: pgsodium/Vault do Supabase). A API nunca devolve
a chave — só os últimos 4 caracteres.

### Essencial, prioridade e custo de sobrevivência

Gastos e contas têm dois campos extras:

- **🛡️ Essencial** (padrão: desmarcado) — marca o que é necessário para
  sobreviver e não pode ser cortado (aluguel, mercado...). A página inicial
  mostra o **Custo de sobrevivência** do mês = gastos essenciais lançados +
  contas essenciais ainda não pagas (ao pagar, a conta vira gasto essencial —
  sem contagem dupla). O valor também vai no contexto da IA.
- **Prioridade** (alta / média / baixa, padrão média) — exibida como badge nas
  tabelas de Lançamentos e Contas.

Tudo é **editável depois de criado** (botão ✏️ abre o modal pré-preenchido —
gastos, rendas e contas), e reverter um pagamento é um clique:

- Lançamentos: clicar no badge de status alterna **Pago ⇄ Pendente**;
- Contas pagas: **↩ Desfazer** remove a quitação do mês e o gasto gerado
  (conta única volta a ficar ativa) — `DELETE /bills/{id}/pay`.

### Tema claro/escuro

Botão 🌙/☀️ na sidebar alterna o tema (persistido em `localStorage`; o padrão
segue o sistema). O atributo `data-theme` na raiz + `color-scheme` garantem que
controles nativos (selects, date pickers) e estados de hover fiquem legíveis
nos dois temas.

### Exportar e importar planilhas (CSV)

- **Exportar**: botões ⬇ CSV em Lançamentos (gastos/rendas), Contas e no
  relatório anual.
- **Importar**: botão **⬆ Importar** em Lançamentos lê um CSV (exportado do
  Excel/Google Sheets) e cadastra tudo sozinho em lote (`POST /expenses/bulk`
  e `/incomes/bulk`, máx. 500 linhas). Aceita separador `;` ou `,`, datas
  `DD/MM/AAAA` ou `AAAA-MM-DD`, valores `1.234,56` e casa a categoria pelo
  nome (sem acento; não achou ⇒ "Outros"). Há um **modelo para baixar** com as
  colunas esperadas; linhas com problema são listadas e ignoradas.

### Relatório anual (janeiro a dezembro)

Em **Relatórios**: gráfico de barras agrupadas **Renda × Gastos** mês a mês +
tabela com os 12 meses, saldo colorido e linha de TOTAL do ano, com exportação
CSV. Os dados vêm de `/dashboard/savings-evolution` (agora com `income` e
`expenses` por mês).

### Recorrência com data final

Contas recorrentes (e gastos criados como recorrentes) têm o campo opcional
**"Repetir até"** (mês/ano): a conta vence todo mês no dia configurado **até o
mês escolhido, inclusive** — depois some das listas e dos lembretes do bot.
Vazio = repete para sempre. Coluna `recurring_until` em `bills`
(`database/migration_005_recurring_until.sql`).

### Orçamento por categoria

Card **"🎯 Orçamento por categoria"** no Início: defina um limite mensal por
categoria (ex: Alimentação R$ 600/mês) e acompanhe barras de progresso com
% usado, quanto resta ou quanto estourou. O bot alerta no lançamento que
**cruza 90%** e no que **estoura** o limite da categoria (junto com o alerta
do teto global). Tabela `category_budgets`
(`database/migration_006_category_budgets.sql`), rotas `GET/PUT /budgets`.

### Parcelamentos

- **Web**: no modal de gasto, ligue **"💳 Compra parcelada"** e informe o nº de
  parcelas (2–48). O valor TOTAL é dividido em parcelas mensais (a última
  absorve os centavos): a 1ª entra na data escolhida e as futuras entram como
  **pendentes** nos meses seguintes, com descrição "(1/6)", "(2/6)"…
- **Bot**: termine o comando com `Nx` — ex:
  `/gasto 1200 Financeiro TV nova 6x` ⇒ 6× de R$ 200,00.

### Comparativo mês a mês

Em **Relatórios**: tabela "Comparativo — mês anterior vs. mês selecionado" com
gastos por categoria e **setas de variação** (↑ vermelho = gastou mais,
↓ verde = gastou menos, "novo" para categorias que não existiam), mais as
linhas de Total de gastos, Renda e Saldo (nessas, subir é verde). Exporta CSV.

### Confirmação de exclusão

Toda exclusão (gasto, renda, conta, categoria e desconectar a IA) abre um modal
**"Quer mesmo excluir? Sim / Não"** antes de executar — nada é apagado com um
clique acidental.

### Filtros e ordenação

Barra de filtros nas tabelas:

- **Lançamentos (gastos)**: pesquisa por nome/descrição (também casa o nome da
  categoria), filtro por categoria, status (pago/pendente), prioridade,
  essencial, e ordenação por mais recentes, maior valor ou prioridade.
  Rendas: pesquisa + ordenação.
- **Contas**: pesquisa por nome, status (pendentes/vencidas/pagas), prioridade,
  essencial, e ordenação por vencimento, prioridade, valor ou nome.

O botão "✕ Limpar filtros" aparece quando algum filtro está ativo, e a
exportação CSV respeita os filtros aplicados.

### Categorias personalizadas

Em **Perfil ▸ Categorias**, o usuário cria categorias próprias (nome + emoji) e
exclui as que criou (se não estiverem em uso por lançamentos). As 12 categorias
seed do sistema são compartilhadas e não podem ser excluídas.

### Lembretes de vencimento

Todo dia às 09:00 (America/Sao_Paulo — configurável via `REMINDER_HOUR` e
`REMINDER_TZ` no `.env`), o bot envia a cada usuário as contas **não pagas**
em três blocos: as que estão **em atraso**, as que vencem **hoje** e as que
vencem **amanhã**. Só entram na mensagem os blocos que têm conta.

O bloco de atraso varre o mês corrente e os 3 anteriores
(`OVERDUE_LOOKBACK_MONTHS`), então uma recorrente esquecida cobra uma linha por
mês em aberto, com a data e há quantos dias venceu, mais o total acumulado:

```
🔴 EM ATRASO:
  • Aluguel — R$ 1.850,00 (05/07, venceu há 50 dias)
  • Aluguel — R$ 1.850,00 (05/08, venceu há 19 dias)
  Total em atraso: R$ 3.700,00
```

Meses anteriores à criação da conta são ignorados, para uma recorrente
recém-cadastrada não nascer "atrasada". Contas recorrentes ficam pré-cadastradas
em todos os meses seguintes automaticamente; ao `/pagar`, o gasto entra na
categoria da conta (padrão: 💳 Financeiro).
4. O dashboard mostra:
   - **Donut 1**: Gastos vs. Renda Restante (com % da renda gasto no centro)
   - **Donut 2**: distribuição de gastos por categoria
   - **Barras + linha**: guardado no mês e acumulado no cofre
   - Indicadores: renda, gastos, saldo e status da meta (mesma regra da
     planilha: `saldo + cofre >= renda × meta%`)

### Planejador de Compras

Lista do que você **pretende** comprar — nada aqui vira gasto até você marcar
`✔ Comprei`. Cada item tem preço, **categoria**, data em que pretende comprar,
parcelamento, prioridade, observação e a marcação de que a ideia é tirar do cofre.

**Custo da lista** aparece em quatro indicadores no topo: total planejado, total
do recorte filtrado, peso na renda (a lista equivale a *N* meses de renda) e
saldo do cofre com a próxima compra agendada. Abaixo, uma quebra do custo por
categoria com barras de participação.

**Impacto no orçamento** (`GET /purchase-plans/impact`) projeta mês a mês:

| Campo | O que é |
|-------|---------|
| `income` | renda do mês — real se já lançada, senão a média dos 3 últimos meses |
| `committed` | gastos lançados + contas não pagas; em mês futuro, no mínimo o gasto médio histórico |
| `survival` | custo de sobrevivência (essenciais) do mês |
| `planned` | parcelas das compras planejadas que caem no mês |
| `free_after` | `income − committed − planned` |
| `vault_needed` / `vault_after` | quanto sai do cofre e como ele fica |
| `verdict` | semáforo do mês |

O semáforo vai de `ok` (cabe e ainda bate a meta de economia) a `meta` (cabe,
mas come o que seria guardado), `cofre` (não cabe na renda, a reserva absorve) e
`critico` — que é `planned > income − survival`, ou seja, **mesmo cortando todo
o supérfluo a compra invade o custo de sobrevivência**, ou nem o cofre cobre.

Meses futuros são estimativa: só as contas recorrentes são conhecidas de
antemão, então mercado, combustível e afins entram pela média dos 3 últimos
meses fechados. Sem isso a projeção diria que cabe compra que não cabe. Esses
meses aparecem marcados com `estimado` na interface.

Por item o app ainda mostra o veredito, quanto guardar por mês para comprar à
vista na data desejada, e — só para compra à vista — em que mês ela caberia se
fosse adiada. Parcelamento não recebe sugestão de adiar: deslocar o cronograma
inteiro não se descreve com um mês só.

Filtros: busca por nome/observação, categoria, prioridade, situação
(planejada/comprada/descartada), faixa de preço e período de compra. Ordenação
por data desejada, preço, prioridade, categoria ou nome. O CSV exporta o recorte
filtrado com uma linha de total.

`✔ Comprei` converte o plano em gasto real — parcelado vira N lançamentos (o 1º
pago, os demais pendentes nos meses seguintes), mesma regra do parcelamento em
Lançamentos.

### Importar extrato do banco (OFX)

Em Lançamentos, o botão **🏦 Extrato OFX** lê o extrato exportado pelo banco e
a IA que você conectou no Perfil classifica cada transação — categoria,
descrição legível, essencial e prioridade.

O fluxo tem **duas etapas de propósito**: `POST /imports/ofx/preview` só lê e
classifica, e `POST /imports/ofx/confirm` grava as linhas que você aprovou. IA
erra e texto de extrato é sujo; gravar direto encheria o histórico de lançamento
errado difícil de desfazer. Na tela de revisão dá para editar descrição, tipo,
categoria, prioridade e essencial de cada linha, e desmarcar o que não quer.

**Formatos**: OFX 1.x (SGML, tags sem fechamento — o que a maioria dos bancos
brasileiros exporta) e OFX 2.x (XML), de conta corrente ou cartão. O arquivo é
decodificado tentando UTF-8, cp1252 e latin-1, nessa ordem. Teto de 5 MB e 500
transações por importação.

**Sem duplicata**: cada transação tem um `FITID` único no banco, e a tabela
`ofx_imports` (migration 008) guarda os que já entraram. Reimportar um extrato
com período sobreposto mostra as linhas repetidas marcadas como "já importado",
desmarcadas e bloqueadas — e o `confirm` ignora FITID repetido mesmo se forçado.

**O sinal do valor manda**: `TRNAMT` negativo é gasto, positivo é renda. A IA
opina sobre categoria e descrição, nunca sobre entrada vs. saída — errar isso
inverteria o saldo do mês. (Você ainda pode trocar o tipo na revisão, para casos
como estorno.)

**Aprende com você**: o prompt inclui até 25 pares "descrição → categoria" dos
seus lançamentos recentes, então a IA copia a sua forma de classificar.

**Degrada em vez de quebrar**: sem IA conectada, ou se a chamada falhar, a
classificação cai num palpite por palavra-chave (`guess_category` em `ai.py`,
com os estabelecimentos brasileiros mais comuns) e a tela avisa. As transações
vão em lotes de 40; um lote que falha não derruba os outros.

### Esqueci minha senha

Na tela de login, **Esqueci minha senha** pede o e-mail e envia um link para
`/redefinir-senha?token=…`, onde o usuário escolhe a nova senha.

Decisões de segurança:

- O banco guarda **só o SHA-256 do token** (`password_resets`, migration 009).
  Quem ler o banco não consegue redefinir a senha de ninguém.
- Token de `secrets.token_urlsafe(32)`, válido por `RESET_TOKEN_TTL_MINUTES`
  (padrão 60) e de **uso único**.
- Pedir um link novo invalida os anteriores; redefinir invalida todos.
- `/auth/forgot-password` responde **sempre a mesma coisa**, exista o e-mail ou
  não. Dizer "esse e-mail não existe" entregaria a lista de usuários para quem
  ficasse testando endereços.
- Máximo de `RESET_MAX_PER_HOUR` pedidos por conta por hora, para ninguém usar
  o app para encher a caixa de entrada alheia.

**E-mail por SMTP genérico** (`app/mailer.py`): funciona com Gmail (senha de
app), Brevo, Resend ou qualquer servidor, só trocando variáveis de ambiente —
ver `.env.example`. Para 5 usuários, onde isso acontece meia dúzia de vezes por
ano, qualquer camada gratuita sobra e nada prende o projeto a um fornecedor.

Sem SMTP configurado o envio não quebra: o link vai para o log do servidor, o
que também serve para desenvolvimento local.

### Cofre: guardar e tirar

O cofre aceita os dois sentidos (migration 010). Antes só havia depósito, com
`check (amount > 0)` no banco — o saldo só subia e quem usasse a reserva não
tinha como registrar. Agora o sinal do valor diz o sentido: positivo é depósito,
negativo é saque, e o saldo é a soma simples dos movimentos.

Saque acima do saldo é recusado com mensagem explicando quanto há disponível.
`GET /vault` devolve saldo, total depositado, total sacado e o extrato.

**Fecha o laço com o Planejador**: uma compra marcada como "vou usar o cofre",
ao ser confirmada com `✔ Comprei`, **registra o saque de verdade** — antes o
planejador projetava um movimento que o app não sabia anotar. Parcelado tira só
a parcela que sai hoje; as demais viram gastos dos meses em que caírem.

### Renda recorrente

Contas já eram recorrentes, renda não — salário precisava ser lançado à mão todo
mês (migration 011 resolve). Uma renda recorrente é um **molde**: uma linha no
banco, válida do mês em que foi cadastrada até `recurring_until` inclusive,
caindo no `recurring_day` de cada mês (limitado ao último dia, como nas contas).

Não materializamos cópias — editar o salário viraria editar doze registros. Por
isso `month_income_total()` substituiu `month_total(Income)` em todos os pontos
que somam renda: resumo do mês, teto de gastos, série anual, projeção do
Planejador, `/saldo` do bot e insight mensal.

Na lista de Lançamentos a renda recorrente aparece com 🔁, e a exclusão avisa
que ela sai de **todos** os meses.

### Cartão de crédito e fatura

Compra no cartão sai do bolso na data da fatura, não na da compra (migration
012). Cada cartão tem dia de fechamento e de vencimento; o gasto ganha um
`card_id` opcional (null = dinheiro/débito/pix).

A janela da fatura que vence em (ano, mês) vai do fechamento anterior
(exclusivo) ao fechamento (inclusivo) — compra no dia do fechamento entra nesta
fatura, a do dia seguinte vai para a próxima. Se o cartão fecha antes de vencer
no mês (fecha 3, vence 10), o fechamento é no próprio mês; se fecha depois
(fecha 25, vence 5), a fatura que vence agora fechou no mês passado.

> **A fatura é uma LEITURA, não um novo movimento.** Os gastos continuam
> contando no mês da compra em todo o resto do app. Gerar uma conta a pagar a
> partir da fatura contaria o mesmo dinheiro duas vezes, então isso não é feito
> — a fatura responde só "quanto sai no dia do vencimento".

Cartões são cadastrados no Perfil; as faturas do mês aparecem no Início.

### Avisos e carregamento

Salvar, pagar e excluir agora confirmam com um toast no canto da tela — antes a
lista só se atualizava e não dava para saber se deu certo. Erro fica mais tempo
na tela que sucesso, porque quem errou precisa ler. As telas principais mostram
esqueleto enquanto carregam, em vez de ficarem vazias.

Ambos respeitam `prefers-reduced-motion`.

## Endpoints principais

| Método | Rota                          | Descrição                                |
|--------|-------------------------------|------------------------------------------|
| POST   | `/auth/register`              | Cria conta                               |
| POST   | `/auth/login`                 | Login (OAuth2 form) → JWT                |
| POST   | `/auth/telegram-link`         | Gera código para vincular o Telegram     |
| POST   | `/auth/forgot-password`       | Envia o link de redefinição por e-mail   |
| POST   | `/auth/reset-password`        | Troca a senha usando o token do e-mail   |
| GET    | `/categories`                 | Categorias globais + do usuário          |
| POST   | `/incomes` / `/expenses`      | Lança renda / gasto                      |
| GET    | `/incomes` / `/expenses`      | Lista por `?year=&month=`                |
| PUT    | `/incomes/{id}` / `/expenses/{id}` | Edita renda / gasto (parcial)       |
| PUT    | `/bills/{id}`                 | Edita conta (parcial)                    |
| DELETE | `/bills/{id}/pay`             | Desfaz o pagamento do mês                |
| POST   | `/vault`                      | Depósito no cofre                        |
| GET    | `/dashboard/summary`          | Indicadores + teto de gastos + categorias|
| GET    | `/dashboard/savings-evolution`| Série mensal de poupança (12 meses)      |
| PUT    | `/dashboard/goal`             | Define meta de economia (%) do mês       |
| POST   | `/bills`                      | Cadastra conta (recorrente ou única)     |
| GET    | `/bills`                      | Contas do mês com vencimento e status    |
| POST   | `/bills/{id}/pay`             | Quita a conta do mês (gera o gasto)      |
| DELETE | `/bills/{id}`                 | Desativa a conta                         |
| POST   | `/categories`                 | Cria categoria própria                   |
| DELETE | `/categories/{id}`            | Exclui categoria própria (se sem uso)    |
| GET/PUT| `/ai/settings`                | Conexão com a IA (provedor/chave/prompt) |
| DELETE | `/ai/settings`                | Desconecta a IA (remove a chave)         |
| POST   | `/ai/analyze`                 | Análise financeira completa pela IA      |
| POST   | `/ai/chat`                    | Chat com a IA (contexto financeiro)      |
| GET    | `/purchase-plans`             | Lista de compras planejadas              |
| POST   | `/purchase-plans`             | Cadastra uma compra planejada            |
| GET    | `/purchase-plans/impact`      | Projeção mês a mês do impacto            |
| PUT    | `/purchase-plans/{id}`        | Edita (inclusive situação)               |
| POST   | `/purchase-plans/{id}/buy`    | Comprei — vira gasto (parcelado ou não)  |
| DELETE | `/purchase-plans/{id}`        | Remove da lista                          |
| POST   | `/imports/ofx/preview`       | Lê o extrato e classifica (não grava)    |
| POST   | `/imports/ofx/confirm`       | Grava as linhas aprovadas                |
| POST   | `/vault`                      | Depósito ou saque do cofre (`kind`)      |
| GET    | `/vault`                      | Saldo e extrato da reserva               |
| GET    | `/cards`                      | Cartões de crédito ativos                |
| GET    | `/cards/invoices`             | Faturas que vencem em `?year=&month=`    |

## Produção (webhook em vez de polling)

O bot roda em polling para desenvolvimento. Com domínio público, troque em
`app/bot/runner.py` para webhook (`set_webhook`) e exponha uma rota POST no
FastAPI que repasse os updates — comentário no arquivo indica o ponto.
