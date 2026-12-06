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
