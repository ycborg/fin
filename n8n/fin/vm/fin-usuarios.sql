-- Dono de cada lançamento e conta fixa (2026-11-05): o Fin passa a ter mais de um usuário (maria e bia).
-- O dono é o usuário do login do Caddy, que chega ao n8n no cabeçalho X-Fin-Usuario.
-- Aditivo e idempotente: pode rodar mais de uma vez. Tudo o que já existe é do maria.
--
-- O default 'maria' é só para a transição (o fluxo antigo continua gravando enquanto o novo não
-- é publicado). Depois de publicar o fluxo novo, rode a parte final (fin-usuarios-fim.sql),
-- que tira o default: a partir daí, gravar sem dono dá erro em vez de cair no maria.
begin;

alter table lancamentos add column if not exists usuario text not null default 'maria';
alter table contas_fixas add column if not exists usuario text not null default 'maria';

-- Mesmo formato que os scripts de login aceitam
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'lancamentos_usuario_ck') then
    alter table lancamentos add constraint lancamentos_usuario_ck check (usuario ~ '^[a-z][a-z0-9]{1,30}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'contas_fixas_usuario_ck') then
    alter table contas_fixas add constraint contas_fixas_usuario_ck check (usuario ~ '^[a-z][a-z0-9]{1,30}$');
  end if;
end $$;

-- Toda consulta agora filtra pelo dono
drop index if exists lancamentos_data_idx;
create index if not exists lancamentos_usuario_data_idx on lancamentos (usuario, data desc) where excluido_em is null;
create index if not exists contas_fixas_usuario_idx on contas_fixas (usuario) where excluido_em is null;

commit;
