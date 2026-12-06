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
