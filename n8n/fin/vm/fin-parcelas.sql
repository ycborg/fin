-- Número da parcela em colunas próprias (2026-11-05). Aditivo e idempotente: pode rodar mais de uma vez.
-- Antes, a parcela ficava no texto: "Monitor gamer - parcela 3/10". Agora a descrição fica limpa
-- ("Monitor gamer") e a posição vai para parcela/parcelas. À vista: as duas colunas nulas.
-- Pré-requisito: fin-compra-id.sql (coluna compra_id).
begin;

alter table lancamentos add column if not exists parcela smallint;
alter table lancamentos add column if not exists parcelas smallint;

-- Ou as duas nulas (à vista), ou 1 <= parcela <= parcelas, com 2 a 48 parcelas (o limite do app).
-- "1 de 1" não existe: à vista tem uma forma só. Os "is not null" são necessários: num CHECK,
-- uma comparação com null dá null, e null passa (parcela = 1 com parcelas nula seria aceita).
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'lancamentos_parcela_ck') then
    alter table lancamentos add constraint lancamentos_parcela_ck check (
      (parcela is null and parcelas is null)
      or (parcela is not null and parcelas is not null
          and parcelas between 2 and 48 and parcela between 1 and parcelas));
  end if;
end $$;

-- Parcelas que ainda não têm compra_id (gravadas por um painel antigo sem o id da compra):
-- mesma dedução do fin-compra-id.sql, para o painel continuar juntando as parcelas
-- depois que o texto " - parcela i/n" sumir da descrição.
with casadas as (
  select id, compra_id, data, origem, criado_em,
         regexp_match(descricao, '^(.+) - parcela (\d{1,9})/(\d{1,9})$') as m
  from lancamentos
  where parcela is null
),
parcelas as (
  select id, compra_id, m[1] as base, m[3]::int as n,
         (date_trunc('month', data::timestamp) - make_interval(months => m[2]::int - 1))::date as mes,
         case when origem = 'app' then criado_em end as lote
  from casadas
  where m is not null
),
grupos as (
  select base, n, mes, lote,
         coalesce((array_agg(compra_id) filter (where compra_id is not null))[1], gen_random_uuid()) as compra_id
  from parcelas
  group by base, n, mes, lote
)
update lancamentos l set compra_id = g.compra_id
from parcelas p
join grupos g on g.base = p.base and g.n = p.n and g.mes = p.mes and g.lote is not distinct from p.lote
where l.id = p.id and l.compra_id is null;

-- Move "i/n" do texto para as colunas e limpa a descrição. Só linhas ainda sem parcela
-- (é isso que torna o script repetível: uma descrição limpa nunca é cortada de novo)
-- e só posições coerentes; o resto fica como está e aparece na conferência abaixo.
with casadas as (
  select id, m[1] as base, m[2]::int as i, m[3]::int as n
  from lancamentos, regexp_match(descricao, '^(.+) - parcela (\d{1,9})/(\d{1,9})$') as m
  where parcela is null and m is not null
)
update lancamentos l set descricao = c.base, parcela = c.i, parcelas = c.n
from casadas c
where l.id = c.id and c.n between 2 and 48 and c.i between 1 and c.n;

commit;

-- Conferência 1: descrições que ainda terminam em " - parcela i/n" (posição fora de 1..n, "1/1"
-- ou mais de 48 parcelas). Deve voltar vazia; o que aparecer o painel ainda lê pelo texto.
select id, descricao, data, origem, excluido_em is not null as excluido
from lancamentos
where descricao ~ ' - parcela \d+/\d+$';

-- Conferência 2: compras com parcela repetida, mais parcelas que o total, total diferente
-- entre as parcelas ou parcela sem compra_id. Só deve sobrar algo entre as linhas do Notion.
select compra_id, min(descricao) as exemplo, count(*) as linhas, min(parcelas) as total,
       string_agg(distinct origem, ',') as origem
from lancamentos
where parcela is not null and excluido_em is null
group by compra_id
having compra_id is null
    or count(*) > count(distinct parcela)
    or count(*) > max(parcelas)
    or min(parcelas) <> max(parcelas);

-- Para desfazer (devolve o texto à descrição; rode ANTES de voltar o painel e o fluxo antigos):
--   begin;
--   update lancamentos set descricao = left(descricao, 1980) || ' - parcela ' || parcela || '/' || parcelas
--     where parcela is not null;
--   alter table lancamentos drop constraint if exists lancamentos_parcela_ck;
--   alter table lancamentos drop column if exists parcela, drop column if exists parcelas;
--   commit;
