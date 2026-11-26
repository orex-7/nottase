-- Migration: remove a funcionalidade de calendário — dropa a tabela `events`.
-- Ação destrutiva (autorizada): a tabela `events` não tem FKs de outros módulos.
-- Aplicar com: supabase db push

-- O trigger reaproveita `public.set_updated_at`, que continua em uso pelas
-- demais tabelas — por isso apenas o trigger é removido, não a função.
drop trigger if exists events_set_updated_at on public.events;

drop table if exists public.events;
