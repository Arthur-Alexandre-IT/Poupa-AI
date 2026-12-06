-- ============================================================================
-- MIGRATION 003 — Conexão com a IA do usuário (BYOK: a chave é do usuário)
-- Execute no SQL Editor do Supabase.
-- ============================================================================

-- Configuração da IA por usuário: provedor, chave, modelo e system prompt.
-- ⚠️ Em produção, criptografe api_key (ex: pgsodium/Vault do Supabase).
create table if not exists ai_settings (
    id            serial primary key,
    user_id       uuid not null unique references users(id) on delete cascade,
    provider      text not null check (provider in ('anthropic', 'gemini', 'openai')),
    api_key       text not null,
    model         text,            -- null = modelo padrão do provedor
    system_prompt text,            -- null = prompt padrão do sistema
    updated_at    timestamptz not null default now()
);
