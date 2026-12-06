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
