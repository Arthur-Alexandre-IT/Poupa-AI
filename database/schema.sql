-- ============================================================================
-- SISTEMA DE GERENCIAMENTO DE FINANÇAS PESSOAIS
-- Schema PostgreSQL (Supabase)
-- Modelado a partir da planilha "Finanças.xlsx"
-- ============================================================================

-- Extensão para UUIDs (já habilitada por padrão no Supabase)
create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- USUÁRIOS
-- Autenticação própria (e-mail + senha com hash bcrypt) e vínculo com Telegram
-- ----------------------------------------------------------------------------
create table if not exists users (
    id               uuid primary key default gen_random_uuid(),
    name             text        not null,
    email            text        not null unique,
    password_hash    text        not null,
    -- Vínculo com o Telegram: preenchido quando o usuário envia /start <código>
    telegram_chat_id bigint      unique,
    telegram_link_code text      unique,          -- código temporário gerado pela web
    created_at       timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- CATEGORIAS DE GASTO
-- Espelha os grupos da planilha (🏠 Moradia, 🚗 Transporte, ...)
-- ----------------------------------------------------------------------------
create table if not exists categories (
    id         serial primary key,
    user_id    uuid references users(id) on delete cascade,  -- null = categoria global (seed)
    name       text not null,
    icon       text not null default '📁',
    unique (user_id, name)
);

-- ----------------------------------------------------------------------------
-- RENDAS (fixa = salário / extra = vendas, freelas, etc.)
-- ----------------------------------------------------------------------------
create type income_type as enum ('fixa', 'extra');

create table if not exists incomes (
    id          uuid primary key default gen_random_uuid(),
    user_id     uuid        not null references users(id) on delete cascade,
    type        income_type not null default 'extra',
    amount      numeric(12, 2) not null check (amount > 0),
    description text,
    date        date        not null default current_date,
    created_at  timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- GASTOS
-- Cada lançamento equivale a uma célula preenchida da planilha,
-- com status (Pago/Pendente) e dia de vencimento das contas fixas
-- ----------------------------------------------------------------------------
create type expense_status as enum ('pago', 'pendente');

create table if not exists expenses (
    id          uuid primary key default gen_random_uuid(),
    user_id     uuid           not null references users(id) on delete cascade,
    category_id int            not null references categories(id),
    amount      numeric(12, 2) not null check (amount > 0),
    description text,
    status      expense_status not null default 'pago',
    due_day     smallint       check (due_day between 1 and 31),  -- ex: "Todo dia 25"
    date        date           not null default current_date,
    created_at  timestamptz    not null default now()
);

-- ----------------------------------------------------------------------------
-- METAS DE ECONOMIA
-- Na planilha: "Meta de Economia (%)" = 10% do salário do mês
-- Uma meta por usuário/mês; target_percent aplicado sobre a renda total
-- ----------------------------------------------------------------------------
create table if not exists savings_goals (
    id             serial primary key,
    user_id        uuid          not null references users(id) on delete cascade,
    year           int           not null,
    month          int           not null check (month between 1 and 12),
    target_percent numeric(5, 2) not null check (target_percent between 0 and 100),
    unique (user_id, year, month)
);

-- ----------------------------------------------------------------------------
-- COFRE / RESERVA ("Guardado no Cofre" da planilha)
-- Depósitos de poupança/investimento; o acumulado gera o gráfico de evolução
-- ----------------------------------------------------------------------------
create table if not exists vault_deposits (
    id          uuid primary key default gen_random_uuid(),
    user_id     uuid           not null references users(id) on delete cascade,
    amount      numeric(12, 2) not null check (amount > 0),
    description text,
    date        date           not null default current_date,
    created_at  timestamptz    not null default now()
);

-- ----------------------------------------------------------------------------
-- ÍNDICES para as consultas do dashboard (filtros por usuário + período)
-- ----------------------------------------------------------------------------
create index if not exists idx_expenses_user_date on expenses (user_id, date);
create index if not exists idx_incomes_user_date  on incomes  (user_id, date);
create index if not exists idx_vault_user_date    on vault_deposits (user_id, date);

-- ----------------------------------------------------------------------------
-- SEED: categorias globais extraídas da planilha
-- ----------------------------------------------------------------------------
insert into categories (user_id, name, icon) values
    (null, 'Moradia',     '🏠'),
    (null, 'Transporte',  '🚗'),
    (null, 'Alimentação', '🍽️'),
    (null, 'Trabalho',    '💼'),
    (null, 'Saúde',       '💊'),
    (null, 'Educação',    '🎓'),
    (null, 'Lazer',       '🎭'),
    (null, 'Beleza',      '💈'),
    (null, 'Pet',         '🐾'),
    (null, 'Financeiro',  '💳'),
    (null, 'Assinaturas', '📱'),
    (null, 'Outros',      '🔧')
on conflict do nothing;

-- ----------------------------------------------------------------------------
-- VIEW: resumo mensal (equivale à aba "📊 Resumo Anual")
-- Renda total, gasto total, saldo, guardado no cofre — por usuário/mês
-- ----------------------------------------------------------------------------
create or replace view monthly_summary as
with months as (
    select user_id, date_trunc('month', date)::date as month from incomes
    union
    select user_id, date_trunc('month', date)::date from expenses
    union
    select user_id, date_trunc('month', date)::date from vault_deposits
)
select
    m.user_id,
    m.month,
    coalesce((select sum(i.amount) from incomes i
              where i.user_id = m.user_id
                and date_trunc('month', i.date) = m.month), 0)          as total_income,
    coalesce((select sum(e.amount) from expenses e
              where e.user_id = m.user_id
                and date_trunc('month', e.date) = m.month), 0)          as total_expenses,
    coalesce((select sum(v.amount) from vault_deposits v
              where v.user_id = m.user_id
                and date_trunc('month', v.date) = m.month), 0)          as total_saved
from months m;
-- ============================================================================
-- MIGRATION 002 — Contas a pagar (vencimentos) e lembretes
-- Execute no SQL Editor do Supabase se o schema.sql original já foi aplicado.
-- ============================================================================

-- Conta a pagar. Dois modos:
--   recorrente (recurring = true):  vence todo mês no dia `due_day`
--   única      (recurring = false): vence uma vez em `due_date`
create table if not exists bills (
    id          uuid primary key default gen_random_uuid(),
    user_id     uuid           not null references users(id) on delete cascade,
    category_id int            references categories(id),
    name        text           not null,
    amount      numeric(12, 2) not null check (amount > 0),
    recurring   boolean        not null default true,
    due_day     smallint       check (due_day between 1 and 31),
    due_date    date,
    active      boolean        not null default true,
    created_at  timestamptz    not null default now(),
    check (
        (recurring = true  and due_day  is not null) or
        (recurring = false and due_date is not null)
    )
);

-- Pagamento de uma conta em um mês específico.
-- Uma conta recorrente fica "pré-cadastrada" em todos os meses futuros:
-- a instância do mês é considerada pendente até existir uma linha aqui.
create table if not exists bill_payments (
    id         serial primary key,
    bill_id    uuid not null references bills(id) on delete cascade,
    year       int  not null,
    month      int  not null check (month between 1 and 12),
    paid_at    date not null default current_date,
    expense_id uuid references expenses(id) on delete set null,
    unique (bill_id, year, month)
);

create index if not exists idx_bills_user_active on bills (user_id, active);
-- ============================================================================
-- MIGRATION 003 — Conexão com a IA do usuário (BYOK: a chave é do usuário)
-- Execute no SQL Editor do Supabase.
-- ============================================================================

-- Configuração da IA por usuário: provedor, chave, modelo e system prompt.
-- ⚠️ Em produção, criptografe api_key (ex: pgsodium/Vault do Supabase).
create table if not exists ai_settings (
    id            serial primary key,
    user_id       uuid not null unique references users(id) on delete cascade,
    provider      text not null check (provider in ('anthropic', 'gemini', 'openai')),
    api_key       text not null,
    model         text,            -- null = modelo padrão do provedor
    system_prompt text,            -- null = prompt padrão do sistema
    updated_at    timestamptz not null default now()
);
-- ============================================================================
-- MIGRATION 004 — Essencial + Prioridade em gastos e contas
-- Execute no SQL Editor do Supabase.
-- ============================================================================

-- Essencial = gasto de sobrevivência que não pode ser cortado (padrão: não).
-- Prioridade = alta | media | baixa (padrão: media).

alter table expenses
    add column if not exists essential boolean not null default false,
    add column if not exists priority  text    not null default 'media'
        check (priority in ('alta', 'media', 'baixa'));

alter table bills
    add column if not exists essential boolean not null default false,
    add column if not exists priority  text    not null default 'media'
        check (priority in ('alta', 'media', 'baixa'));
-- ============================================================================
-- MIGRATION 005 — Recorrência com data final
-- Execute no SQL Editor do Supabase.
-- ============================================================================

-- null = recorrente para sempre; preenchido = último mês em que a conta
-- se repete (ex: 2026-11-01 ⇒ vence todo mês ATÉ novembro/2026, inclusive)
alter table bills
    add column if not exists recurring_until date;
-- ============================================================================
-- MIGRATION 006 — Orçamento por categoria
-- Execute no SQL Editor do Supabase.
-- ============================================================================

-- Limite mensal de gasto por categoria (vale para todos os meses).
create table if not exists category_budgets (
    id            serial primary key,
    user_id       uuid not null references users(id) on delete cascade,
    category_id   int  not null references categories(id) on delete cascade,
    monthly_limit numeric(12, 2) not null check (monthly_limit > 0),
    unique (user_id, category_id)
);
-- ============================================================================
-- MIGRATION 007 — Planejador de Compras
-- Execute no SQL Editor do Supabase.
-- ============================================================================

-- Compra que o usuário PRETENDE fazer: preço, quando, em quantas parcelas e
-- se pretende tirar do cofre. Vira gasto de verdade só ao marcar como comprada.
create table if not exists purchase_plans (
    id           uuid primary key default gen_random_uuid(),
    user_id      uuid not null references users(id) on delete cascade,
    name         text not null,
    amount       numeric(12, 2) not null check (amount > 0),
    category_id  int references categories(id),
    target_date  date not null,                 -- quando pretendo comprar
    installments smallint not null default 1 check (installments between 1 and 60),
    priority     text not null default 'media'
        check (priority in ('alta', 'media', 'baixa')),
    use_vault    boolean not null default false, -- pretende usar a reserva
    notes        text,
    status       text not null default 'planejada'
        check (status in ('planejada', 'comprada', 'descartada')),
    created_at   timestamptz default now()
);

create index if not exists purchase_plans_user_target_idx
    on purchase_plans (user_id, target_date);
-- ============================================================================
-- MIGRATION 008 — Importação de extrato OFX
-- Execute no SQL Editor do Supabase.
-- ============================================================================

-- Cada transação do extrato tem um FITID único no banco. Guardar quais já
-- foram importados é o que impede lançamento duplicado quando o usuário
-- reimporta um extrato com período sobreposto.
create table if not exists ofx_imports (
    id          bigserial primary key,
    user_id     uuid not null references users(id) on delete cascade,
    fitid       text not null,
    expense_id  uuid references expenses(id) on delete cascade,
    income_id   uuid references incomes(id) on delete cascade,
    imported_at timestamptz default now(),
    unique (user_id, fitid)
);

create index if not exists ofx_imports_user_idx on ofx_imports (user_id);
-- ============================================================================
-- MIGRATION 009 — Recuperação de senha por e-mail
-- Execute no SQL Editor do Supabase.
-- ============================================================================

-- Guardamos o HASH do token, nunca o token em si: quem ler o banco não
-- consegue redefinir a senha de ninguém.
create table if not exists password_resets (
    id         bigserial primary key,
    user_id    uuid not null references users(id) on delete cascade,
    token_hash text not null unique,
    expires_at timestamptz not null,
    used_at    timestamptz,           -- preenchido = token já queimado
    created_at timestamptz default now()
);

create index if not exists password_resets_user_idx on password_resets (user_id);
-- ============================================================================
-- MIGRATION 010 — Saque do cofre
-- Execute no SQL Editor do Supabase.
-- ============================================================================

-- O cofre só aceitava entrada (check amount > 0), então o saldo só subia e não
-- havia como registrar uso da reserva. Agora o sinal do valor diz o sentido:
-- positivo = depósito, negativo = saque. Zero continua proibido.
alter table vault_deposits
    drop constraint if exists vault_deposits_amount_check;

alter table vault_deposits
    add constraint vault_deposits_amount_check check (amount <> 0);

comment on column vault_deposits.amount is
    'Positivo = depósito, negativo = saque da reserva';
-- ============================================================================
-- MIGRATION 011 — Renda recorrente
-- Execute no SQL Editor do Supabase.
-- ============================================================================

-- Contas já eram recorrentes, renda não — salário precisava ser lançado à mão
-- todo mês. Uma renda recorrente é um MOLDE: a linha existe uma vez e vale
-- para todos os meses a partir da sua data, até `recurring_until` (inclusive).
alter table incomes
    add column if not exists recurring       boolean  not null default false,
    add column if not exists recurring_day   smallint,
    add column if not exists recurring_until date;

alter table incomes
    drop constraint if exists incomes_recurring_day_check;
alter table incomes
    add constraint incomes_recurring_day_check
        check (recurring_day is null or recurring_day between 1 and 31);

-- Renda recorrente precisa saber em que dia do mês cai
alter table incomes
    drop constraint if exists incomes_recurring_needs_day;
alter table incomes
    add constraint incomes_recurring_needs_day
        check (not recurring or recurring_day is not null);

create index if not exists idx_incomes_user_recurring
    on incomes (user_id, recurring);
-- ============================================================================
-- MIGRATION 012 — Cartão de crédito e fatura
-- Execute no SQL Editor do Supabase.
-- ============================================================================

-- Compra no cartão sai do bolso na data da FATURA, não na data da compra.
-- Sem isso, gasto de 20/08 num cartão que vence 10/09 aparecia como saída de
-- agosto — deslocando o mês inteiro para quem usa cartão como meio principal.
create table if not exists credit_cards (
    id          uuid primary key default gen_random_uuid(),
    user_id     uuid not null references users(id) on delete cascade,
    name        text not null,
    closing_day smallint not null check (closing_day between 1 and 31),
    due_day     smallint not null check (due_day between 1 and 31),
    card_limit  numeric(12, 2) check (card_limit is null or card_limit > 0),
    active      boolean not null default true,
    created_at  timestamptz default now()
);

create index if not exists idx_credit_cards_user on credit_cards (user_id, active);

-- Gasto pago no cartão aponta para ele; null = dinheiro/débito/pix
alter table expenses
    add column if not exists card_id uuid references credit_cards(id) on delete set null;

create index if not exists idx_expenses_card on expenses (card_id, date);
