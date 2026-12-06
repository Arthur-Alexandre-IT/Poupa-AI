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
