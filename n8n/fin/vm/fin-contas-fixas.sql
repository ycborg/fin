-- Contas fixas do Fin (2026-11-04): o que se repete todo mês, com valor e dia previstos.
create table if not exists contas_fixas (
  id          uuid primary key default gen_random_uuid(),
  descricao   text not null check (length(descricao) between 1 and 200),
  valor       numeric(12,2) not null check (valor >= 0),
  dia         smallint not null check (dia between 1 and 31),
  categoria   text not null,
  tipo        text not null check (tipo in ('income', 'expense')),
  -- Sugestão recusada ("não é conta fixa"): não volta a ser sugerida
  ignorada    boolean not null default false,
  criado_em   timestamptz not null default now(),
  excluido_em timestamptz
);
-- Lançamento registrado pelo botão "Registrar" de uma conta fixa
alter table lancamentos add column if not exists conta_fixa_id uuid references contas_fixas (id);
