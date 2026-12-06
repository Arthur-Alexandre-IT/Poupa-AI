-- ============================================================================
-- MIGRATION 005 — Recorrência com data final
-- Execute no SQL Editor do Supabase.
-- ============================================================================

-- null = recorrente para sempre; preenchido = último mês em que a conta
-- se repete (ex: 2026-11-01 ⇒ vence todo mês ATÉ novembro/2026, inclusive)
alter table bills
    add column if not exists recurring_until date;
