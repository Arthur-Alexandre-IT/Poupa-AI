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
