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
