-- Banco do Fin (Postgres na VM, serviço "postgres" do docker-compose)
create table if not exists lancamentos (
  id          uuid primary key default gen_random_uuid(),
  descricao   text not null check (length(descricao) between 1 and 2000),
  valor       numeric(12,2) not null check (valor >= 0),
  data        date not null,
  categoria   text not null,
  tipo        text not null check (tipo in ('income', 'expense')),
  criado_em   timestamptz not null default now(),
  -- Exclusão é lógica (como a lixeira do Notion): dá para recuperar
  excluido_em timestamptz,
  -- 'notion' para o que veio da migração, 'app' para o resto
  origem      text not null default 'app'
);
create index if not exists lancamentos_data_idx on lancamentos (data desc) where excluido_em is null;
