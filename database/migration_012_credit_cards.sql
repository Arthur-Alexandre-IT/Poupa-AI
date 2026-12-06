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
