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
