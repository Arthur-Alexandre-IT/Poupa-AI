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
